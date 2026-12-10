// Banco e buckets DESCARTÁVEIS no Supabase local para cada API de teste: nunca o banco `postgres`, o schema `handmade`,
// o seed nem os buckets do ambiente de QA. Nomes: hhtest_<execução>_<pid>_<n>[_l|_a]. Removidos ao final do processo
// (beforeExit), em SIGINT/SIGTERM e, em último caso, pelo runner (testkit/run.mjs) ou por testkit/sweep.mjs.
// Responsáveis: DBA = o SQL daqui (CREATE DATABASE, destroy, appConnections) e todo o testkit/local.mjs;
// Developer = o `env` entregue ao app, o seed pelo app, o ciclo de vida no processo de teste, run.mjs, sweep.mjs e os scripts.
import { createRequire } from 'node:module';
import { openDatabase } from '../server/database.js';
import { importDemoCatalog } from '../server/demoCatalog.js';
import { PREFIX, dropBucket, dropDatabase, ensureRole, loadConfig, storageOf } from './local.mjs';

const require = createRequire(import.meta.url);
const pg = require('pg');

const config = loadConfig();
const base = process.env.HHTEST_RUN || PREFIX + Date.now().toString(36);
const live = new Set();
let counter = 0;
let cleaning;

async function destroy(backend) {
  if (backend.destroyed) return;
  backend.destroyed = true;
  const admin = new pg.Client({connectionString: config.adminUrl});
  await backend.pool.end().catch(() => {});
  await admin.connect();
  try {
    await dropDatabase(admin, backend.name);
  } finally {
    await admin.end();
  }
  const storage = storageOf(config);
  for (const bucket of backend.buckets) await dropBucket(storage, bucket);
  live.delete(backend);
}

export function cleanupAll() {
  cleaning ??= (async () => {
    for (const backend of [...live]) {
      try { await destroy(backend); } catch (error) { console.error('Limpeza de ' + backend.name + ' falhou: ' + error.message); process.exitCode ||= 1; }
    }
    cleaning = undefined;
  })();
  return cleaning;
}

process.on('beforeExit', () => cleanupAll());
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => cleanupAll().finally(() => process.exit(signal === 'SIGINT' ? 130 : 143)));
}

// Devolve {env, query, one, name}: `env` vai direto para createApi; `query` lê/escreve no banco descartável.
// Por padrão o banco já recebe o schema e o catálogo de demonstração (como `npm run import:demo`, que o SQLite
// dispensa por ler o catálogo da memória); `{seed: false}` entrega um banco vazio.
export async function startBackend({seed = true} = {}) {
  const name = base + '_' + process.pid + '_' + ++counter;
  const backend = {name, buckets: [name + '_l', name + '_a'], destroyed: false, pool: null};
  live.add(backend);
  await ensureRole(config);
  const admin = new pg.Client({connectionString: config.adminUrl});
  await admin.connect();
  try {
    await admin.query('CREATE DATABASE "' + name + '"');
  } finally {
    await admin.end();
  }
  const databaseUrl = config.databaseUrl(name);
  if (seed) {
    const db = await openDatabase('supabase', {SUPABASE_DB_URL: databaseUrl});
    try {
      await importDemoCatalog(db);
    } finally {
      await db.close();
    }
  }
  backend.pool = new pg.Pool({connectionString: databaseUrl, max: 2, application_name: 'hhtest-query'});
  const query = async (text, values) => (await backend.pool.query(text, values)).rows;
  return {
    name,
    env: {
      HANDMADE_BACKEND: 'supabase',
      SUPABASE_DB_URL: databaseUrl,
      SUPABASE_URL: config.supabaseUrl,
      SUPABASE_SECRET_KEY: config.secretKey,
      SUPABASE_STORAGE_BUCKET: backend.buckets[0],
      SUPABASE_AVATAR_BUCKET: backend.buckets[1],
      // Firebase e Resend reais ficam desativados: só contas locais do app.
      FIREBASE_API_KEY: '', FIREBASE_AUTH_DOMAIN: '', FIREBASE_PROJECT_ID: '', FIREBASE_APP_ID: '', RESEND_API_KEY: '',
    },
    databaseUrl,
    query,
    one: async (text, values) => (await query(text, values))[0],
    // Conexões abertas neste banco por quem NÃO é o teste (o pool da API); espera até 3 s o servidor registrar o fim.
    async appConnections() {
      let count;
      for (let attempt = 0; attempt < 30; attempt++) {
        count = (await query("SELECT count(*)::int AS n FROM pg_stat_activity WHERE datname = current_database() AND application_name <> 'hhtest-query'"))[0].n;
        if (count === 0) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      return count;
    },
    // Remove já, sem esperar o fim do processo (feche a API antes).
    destroy: () => destroy(backend),
  };
}
