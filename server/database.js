import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { socialSchema } from './social.js';

const schema = [
  'CREATE TABLE IF NOT EXISTS handmade.sellers (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.account_profiles (account_id TEXT PRIMARY KEY REFERENCES handmade.sellers(id), firebase_uid TEXT UNIQUE, can_sell INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.account_details (account_id TEXT PRIMARY KEY REFERENCES handmade.sellers(id), ' +
    "first_name TEXT NOT NULL, last_name TEXT NOT NULL, phone TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '', " +
    "photo TEXT NOT NULL DEFAULT '')",
  // Public studio handle (used in links instead of the account id) and studio photo.
  'CREATE TABLE IF NOT EXISTS handmade.studio_profiles (account_id TEXT PRIMARY KEY REFERENCES handmade.sellers(id), ' +
    "handle TEXT NOT NULL UNIQUE, photo TEXT NOT NULL DEFAULT '')",
  'CREATE TABLE IF NOT EXISTS handmade.shops (account_id TEXT PRIMARY KEY REFERENCES handmade.sellers(id), name_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL, country TEXT NOT NULL, city TEXT NOT NULL, story TEXT NOT NULL, accepted BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.studio_reviews (' +
    'studio TEXT NOT NULL, account_id TEXT NOT NULL REFERENCES handmade.sellers(id), id TEXT NOT NULL UNIQUE, ' +
    'half_stars INTEGER NOT NULL CHECK (half_stars BETWEEN 1 AND 10), author TEXT NOT NULL, comment TEXT NOT NULL, ' +
    'updated BIGINT NOT NULL, follows_profile INTEGER, PRIMARY KEY (studio, account_id))',
  'CREATE TABLE IF NOT EXISTS handmade.sessions (token TEXT PRIMARY KEY, seller_id TEXT NOT NULL REFERENCES handmade.sellers(id), expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.listings (id TEXT PRIMARY KEY, seller_id TEXT NOT NULL REFERENCES handmade.sellers(id), payload TEXT NOT NULL, created BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.demo_catalog (' +
    'id INTEGER PRIMARY KEY, title TEXT NOT NULL, maker TEXT NOT NULL, country TEXT NOT NULL, city TEXT NOT NULL, ' +
    'category TEXT NOT NULL, price NUMERIC(10, 2) NOT NULL CHECK (price > 0), position TEXT NOT NULL, color TEXT NOT NULL, ' +
    'description TEXT NOT NULL, story TEXT NOT NULL, stock INTEGER NOT NULL DEFAULT 1 CHECK (stock >= 0), ' +
    "translations JSONB NOT NULL DEFAULT '{}')",
  'CREATE TABLE IF NOT EXISTS handmade.orders (id TEXT PRIMARY KEY, token TEXT NOT NULL, payload TEXT NOT NULL, created BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.order_lines (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES handmade.orders(id), listing_id TEXT NOT NULL, seller_id TEXT REFERENCES handmade.sellers(id), quantity INTEGER NOT NULL, payload TEXT NOT NULL, shipped INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS handmade.buyer_orders (order_id TEXT PRIMARY KEY REFERENCES handmade.orders(id), account_id TEXT NOT NULL REFERENCES handmade.sellers(id))',
  'CREATE TABLE IF NOT EXISTS handmade.shop_vacations (account_id TEXT PRIMARY KEY REFERENCES handmade.shops(account_id))',
  'CREATE TABLE IF NOT EXISTS handmade.order_receipts (line_id TEXT PRIMARY KEY REFERENCES handmade.order_lines(id))',
  'CREATE TABLE IF NOT EXISTS handmade.password_resets (token TEXT PRIMARY KEY, account_id TEXT NOT NULL UNIQUE REFERENCES handmade.sellers(id), expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.firebase_credential_versions (account_id TEXT PRIMARY KEY REFERENCES handmade.sellers(id), version TEXT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.firebase_reset_operations (account_id TEXT PRIMARY KEY REFERENCES handmade.sellers(id), version TEXT NOT NULL, expires BIGINT NOT NULL)',
  'CREATE TABLE IF NOT EXISTS handmade.password_reset_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires BIGINT NOT NULL)',
  ...socialSchema,
  'CREATE INDEX IF NOT EXISTS buyer_orders_account ON handmade.buyer_orders(account_id)',
  'CREATE INDEX IF NOT EXISTS order_lines_listing ON handmade.order_lines(listing_id)',
  'CREATE INDEX IF NOT EXISTS order_lines_seller ON handmade.order_lines(seller_id)',
].join(';\n') + ';';

const localSql = sql => sql.replaceAll('handmade.', '');

function openSqlite(env) {
  const file = resolve(env.HANDMADE_DB_PATH || 'server/data/handmade.sqlite');
  mkdirSync(dirname(file), {recursive: true});
  const connection = new DatabaseSync(file);
  try {
    connection.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
    connection.exec(localSql(schema));
    // Databases from before `follows_profile` get the column; SQLite has no ADD COLUMN IF NOT EXISTS.
    if (!connection.prepare("SELECT 1 FROM pragma_table_info('studio_reviews') WHERE name = 'follows_profile'").get()) {
      connection.exec('ALTER TABLE studio_reviews ADD COLUMN follows_profile INTEGER');
    }
  } catch (error) {
    // A start that fails here still releases the file.
    connection.close();
    throw error;
  }

  // Keep other requests off this connection until an asynchronous transaction finishes.
  let pending = Promise.resolve();
  function enqueue(work) {
    const result = pending.then(work);
    pending = result.catch(() => {});
    return result;
  }

  function execute(sql, values, method) {
    const args = [];
    const statement = localSql(sql).replace(/\$(\d+)/g, (match, index) => {
      args.push(values[Number(index) - 1]);
      return '?';
    });
    return connection.prepare(statement)[method](...args);
  }

  const transactionClient = {
    all: (sql, values = []) => execute(sql, values, 'all'),
    one: (sql, values = []) => execute(sql, values, 'get'),
    run: (sql, values = []) => execute(sql, values, 'run').changes,
    lock: () => {}, // BEGIN IMMEDIATE serializes writers in SQLite.
  };

  return {
    all: (sql, values) => enqueue(() => transactionClient.all(sql, values)),
    one: (sql, values) => enqueue(() => transactionClient.one(sql, values)),
    run: (sql, values) => enqueue(() => transactionClient.run(sql, values)),
    transaction: work => enqueue(async () => {
      connection.exec('BEGIN IMMEDIATE');
      try {
        const result = await work(transactionClient);
        connection.exec('COMMIT');
        return result;
      } catch (error) {
        connection.exec('ROLLBACK');
        throw error;
      }
    }),
    close: () => enqueue(() => connection.close()),
  };
}

function pgQueries(connection) {
  return {
    all: async (sql, values) => (await connection.query(sql, values)).rows,
    one: async (sql, values) => (await connection.query(sql, values)).rows[0],
    run: async (sql, values) => (await connection.query(sql, values)).rowCount,
  };
}

async function openPostgres(env) {
  let url;
  try {
    url = new URL(env.SUPABASE_DB_URL);
    if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') throw new Error();
  } catch {
    throw new Error('SUPABASE_DB_URL deve ser uma URL de conexão do Postgres.');
  }
  if (!url.searchParams.has('sslmode')) url.searchParams.set('sslmode', 'verify-full');
  const isSupabaseHost = url.hostname.endsWith('.pooler.supabase.com') || /^db\.[a-z0-9]+\.supabase\.co$/.test(url.hostname);
  if (isSupabaseHost && !url.searchParams.has('sslrootcert')) {
    const cert = fileURLToPath(new URL('./certs/supabase-root-2021.crt', import.meta.url));
    url.searchParams.set('sslrootcert', cert);
  }
  const pool = new pg.Pool({
    connectionString: url.toString(),
    max: 5,
    connectionTimeoutMillis: 10_000,
  });
  pool.on('error', () => console.error('Handmade Hub: uma conexão ociosa com o Postgres foi encerrada.'));

  async function transaction(work) {
    const connection = await pool.connect();
    try {
      await connection.query('BEGIN');
      const result = await work({
        ...pgQueries(connection),
        lock: keys => connection.query(
          'SELECT pg_advisory_xact_lock(lock_id) FROM ' +
          '(SELECT DISTINCT hashtextextended(value, 0) AS lock_id FROM unnest($1::text[]) AS value ORDER BY lock_id) AS locks',
          [keys],
        ),
      });
      await connection.query('COMMIT');
      return result;
    } catch (error) {
      await connection.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      connection.release();
    }
  }

  try {
    await transaction(async client => {
      await client.lock(['handmade:schema']);
      await client.run('CREATE SCHEMA IF NOT EXISTS handmade');
      await client.run('REVOKE ALL ON SCHEMA handmade FROM PUBLIC');
      // Keep seller data and order addresses inaccessible to Supabase's API roles.
      await client.run(
        "DO $$ BEGIN " +
        "IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'anon') THEN REVOKE ALL ON SCHEMA handmade FROM anon; END IF; " +
        "IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'authenticated') THEN REVOKE ALL ON SCHEMA handmade FROM authenticated; END IF; " +
        "END $$;",
      );
      await client.run(schema);
      // Databases from before `follows_profile` get the column.
      await client.run('ALTER TABLE handmade.studio_reviews ADD COLUMN IF NOT EXISTS follows_profile INTEGER');
    });
  } catch (error) {
    await pool.end();
    throw error;
  }

  return {...pgQueries(pool), transaction, close: () => pool.end()};
}

export function openDatabase(mode, env) {
  return mode === 'supabase' ? openPostgres(env) : openSqlite(env);
}
