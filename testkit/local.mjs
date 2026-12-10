// Configuração e limpeza dos testes contra o Supabase LOCAL (Postgres + Storage). Sem segredos no repositório:
// as credenciais vêm do ambiente ou de um arquivo JSON fora do Git, lidas em tempo de execução.
import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const pg = require('pg');
const {createClient} = require('@supabase/supabase-js');

// Tudo que os testes criam (banco e buckets) começa com este prefixo. Nada fora dele é tocado.
export const PREFIX = 'hhtest_';
export const ROLE = 'hhtest_runner';
// Banco: hhtest_<execução>_<pid>_<n> (ou _tpl). Bucket: o nome do banco mais _l (fotos) ou _a (avatares).
const databaseName = /^hhtest_[a-z0-9]+_[0-9]+(_[0-9]+|_tpl)$/;
const bucketName = /^hhtest_[a-z0-9]+_[0-9]+_[0-9]+_[la]$/;
const loopback = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

export function loadConfig(env = process.env) {
  let password = env.HHTEST_PG_PASSWORD;
  let secretKey = env.HHTEST_SUPABASE_SECRET_KEY;
  if (env.HHTEST_CREDENTIALS_FILE && (!password || !secretKey)) {
    const file = JSON.parse(readFileSync(env.HHTEST_CREDENTIALS_FILE, 'utf8'));
    password ??= file.postgres_password;
    secretKey ??= file.service_role_key;
  }
  if (!password || !secretKey) {
    throw new Error(
      'Testes de integração usam o Supabase local (contêineres hhqa de pé). Defina HHTEST_CREDENTIALS_FILE com o JSON ' +
      '(postgres_password, service_role_key) ou HHTEST_PG_PASSWORD e HHTEST_SUPABASE_SECRET_KEY. Veja o README.');
  }
  const host = env.HHTEST_PG_HOST || '127.0.0.1';
  const port = env.HHTEST_PG_PORT || '54422';
  const supabaseUrl = env.HHTEST_SUPABASE_URL || 'http://127.0.0.1:54421';
  // Estes testes criam e apagam bancos e buckets: só rodam em loopback, nunca num Supabase hospedado.
  if (!loopback.has(host) || !loopback.has(new URL(supabaseUrl).hostname)) {
    throw new Error('Os testes só rodam contra o Supabase local em loopback (127.0.0.1/localhost).');
  }
  const url = (user, secret, database) => 'postgres://' + user + ':' + encodeURIComponent(secret) + '@' + host + ':' + port + '/' + database + '?sslmode=disable';
  // Senha do papel de teste derivada da do `postgres` (nada novo para guardar nem imprimir).
  // `:v2`: a senha da v1 ficou em texto no log do hhqa-db (log_statement=ddl); a v2 nunca vai ao servidor em texto.
  const runnerPassword = createHmac('sha256', password).update(ROLE + ':v2').digest('hex');
  return {
    // Só cria/atualiza o papel de teste (CREATEROLE); nunca apaga nada.
    ownerUrl: url('postgres', password, 'postgres'),
    // Papel sem superusuário que cria e apaga os bancos de teste: só consegue apagar o que ele mesmo criou.
    adminUrl: url(ROLE, runnerPassword, 'postgres'),
    databaseUrl: database => url(ROLE, runnerPassword, database),
    runnerPassword, supabaseUrl, secretKey,
  };
}

function assertDatabase(name) {
  if (!databaseName.test(name)) throw new Error('Nome recusado (só se apaga o que segue hhtest_<execução>_<pid>_<n>): ' + name);
  return name;
}
function assertBucket(name) {
  if (!bucketName.test(name)) throw new Error('Bucket recusado (só se apaga hhtest_..._l ou _a): ' + name);
  return name;
}

// Verificador SCRAM-SHA-256 calculado aqui: o servidor e o log (log_statement=ddl) nunca recebem a senha em texto.
function scramVerifier(secret, iterations = 4096) {
  const salt = randomBytes(16);
  const salted = pbkdf2Sync(secret.normalize('NFKC'), salt, iterations, 32, 'sha256');
  const storedKey = createHash('sha256').update(createHmac('sha256', salted).update('Client Key').digest()).digest();
  const serverKey = createHmac('sha256', salted).update('Server Key').digest();
  return 'SCRAM-SHA-256$' + iterations + ':' + salt.toString('base64') + '$' + storedKey.toString('base64') + ':' + serverKey.toString('base64');
}

const roleAttributes = 'SELECT r.rolsuper, r.rolbypassrls, r.rolcreaterole, r.rolcreatedb, r.rolconfig, ' +
  '(SELECT count(*)::int FROM pg_auth_members m WHERE m.member = r.oid) AS memberships FROM pg_roles r WHERE r.rolname = $1';
// Papel seguro: sem superusuário, sem BYPASSRLS, sem CREATEROLE, com CREATEDB e sem herdar outro papel.
const safeRole = row => Boolean(row) && !row.rolsuper && !row.rolbypassrls && !row.rolcreaterole && row.rolcreatedb && row.memberships === 0;
const tunedRole = row => ['statement_timeout=60s', 'idle_in_transaction_session_timeout=60s'].every(item => row.rolconfig?.includes(item));

// Já pronto? Entra como o papel de teste; se a senha bate e os atributos estão certos, não envia DDL nenhum.
async function runnerReady(config) {
  const client = new pg.Client({connectionString: config.adminUrl});
  try {
    await client.connect();
    const row = (await client.query(roleAttributes, [ROLE])).rows[0];
    return safeRole(row) && tunedRole(row);
  } catch (error) {
    if (error.code === '28P01' || error.code === '28000') return false; // senha antiga ou papel ausente
    throw error;
  } finally {
    await client.end().catch(() => {});
  }
}

let roleReady;
// Cria (ou confirma) o papel de teste. Idempotente: o `reset` do hhqa apaga os papéis junto com o volume.
// Recusa seguir se o papel existir com atributos ou vínculos inesperados (não corrige nada sozinho).
export function ensureRole(config) {
  roleReady ??= (async () => {
    if (await runnerReady(config)) return;
    const owner = new pg.Client({connectionString: config.ownerUrl});
    await owner.connect();
    try {
      await owner.query("SELECT pg_advisory_lock(hashtextextended('hhtest:role', 0))");
      const row = (await owner.query(roleAttributes, [ROLE])).rows[0];
      if (!row) await owner.query('CREATE ROLE ' + ROLE + ' LOGIN CREATEDB NOSUPERUSER NOCREATEROLE NOBYPASSRLS CONNECTION LIMIT 40');
      else if (!safeRole(row)) throw new Error(ROLE + ' existe com atributos ou vínculos inesperados; nada foi alterado. Fale com o DBA.');
      // Só o verificador SCRAM (base64, sem aspas) vai no comando.
      await owner.query('ALTER ROLE ' + ROLE + " PASSWORD '" + scramVerifier(config.runnerPassword) + "'");
      await owner.query('ALTER ROLE ' + ROLE + " SET statement_timeout = '60s'");
      await owner.query('ALTER ROLE ' + ROLE + " SET idle_in_transaction_session_timeout = '60s'");
    } finally {
      await owner.end();
    }
  })();
  // Falha não fica em cache: a próxima chamada tenta de novo.
  roleReady.catch(() => { roleReady = undefined; });
  return roleReady;
}

export const storageOf = config => createClient(config.supabaseUrl, config.secretKey, {
  auth: {persistSession: false, autoRefreshToken: false},
}).storage;

// Só apaga o que passa nas três regras do DBA: nome no padrão, dono `hhtest_runner` e fora de postgres/template*.
// O comando sai de format('%I'), nunca de concatenação. Devolve false se o banco não existe (ou não passa no filtro).
export async function dropDatabase(admin, name) {
  assertDatabase(name);
  const {rows} = await admin.query(
    "SELECT format('DROP DATABASE %I WITH (FORCE)', datname) AS command FROM pg_database WHERE datname = $1 " +
    "AND datname ~ '^hhtest_[a-z0-9]+_[0-9]+(_[0-9]+|_tpl)$' AND datdba = 'hhtest_runner'::regrole " +
    "AND datname NOT IN ('postgres', 'template0', 'template1')", [name]);
  if (!rows[0]) return false;
  await admin.query(rows[0].command);
  return true;
}

// O Storage só se limpa pela API (os gatilhos recusam DELETE por SQL): esvazia, confere que ficou vazio e remove.
export async function dropBucket(storage, name) {
  assertBucket(name);
  for (let attempt = 0; ; attempt++) {
    const {error: emptyError} = await storage.emptyBucket(name);
    if (emptyError && Number(emptyError.statusCode ?? emptyError.status) === 404) return;
    const {data = [], error: listError} = await storage.from(name).list('', {limit: 1});
    if (!emptyError && !listError && data.length === 0) break;
    if (attempt >= 20) throw new Error('Bucket ' + name + ' não esvaziou: ' + (emptyError?.message ?? listError?.message ?? 'ainda tem objetos'));
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  const {error} = await storage.deleteBucket(name);
  if (error && Number(error.statusCode ?? error.status) !== 404) throw error;
}

// Valida uma vez, no início do runner, que a API aceita o formato dos nomes (com `_`), esvazia e remove um bucket de prova.
export async function probeBucketNames(prefix, config = loadConfig()) {
  const storage = storageOf(config);
  const name = prefix + '0_0_l';
  const {error} = await storage.createBucket(name, {public: true});
  if (error && !/exists/i.test(error.message)) throw new Error('A API do Storage recusou o nome de bucket ' + name + ': ' + error.message);
  await dropBucket(storage, name);
}

// Filtro em duas camadas (nome e dono). `$1` = prefixo, `$2` = tamanho do prefixo.
const candidates = "SELECT datname FROM pg_database WHERE left(datname, $2) = $1 AND datname ~ '^hhtest_[a-z0-9]+_[0-9]+(_[0-9]+|_tpl)$' " +
  "AND datdba = 'hhtest_runner'::regrole AND datname NOT IN ('postgres', 'template0', 'template1')";

// Remove bancos e buckets descartáveis cujo nome começa com `prefix` (que precisa começar com hhtest_).
// Devolve o que sobrou, vazio quando tudo foi removido.
export async function sweep(prefix = PREFIX, config = loadConfig()) {
  if (!/^hhtest_[a-z0-9_]*$/.test(prefix)) throw new Error('Prefixo recusado: ' + prefix);
  await ensureRole(config);
  const admin = new pg.Client({connectionString: config.adminUrl});
  await admin.connect();
  const storage = storageOf(config);
  const removed = {databases: [], buckets: [], errors: []};
  try {
    const {rows} = await admin.query(candidates, [prefix, prefix.length]);
    for (const {datname} of rows) {
      try { await dropDatabase(admin, datname); removed.databases.push(datname); } catch (error) { removed.errors.push(datname + ': ' + error.message); }
    }
    const {data = [], error} = await storage.listBuckets();
    if (error) removed.errors.push('listBuckets: ' + error.message);
    for (const bucket of data.filter(bucket => bucket.id.startsWith(prefix))) {
      try { await dropBucket(storage, bucket.id); removed.buckets.push(bucket.id); } catch (error) { removed.errors.push(bucket.id + ': ' + (error.message ?? error)); }
    }
    const left = (await admin.query('SELECT datname FROM pg_database WHERE left(datname, $2) = $1', [prefix, prefix.length])).rows.map(row => row.datname);
    const leftBuckets = ((await storage.listBuckets()).data ?? []).filter(bucket => bucket.id.startsWith(prefix)).map(bucket => bucket.id);
    return {...removed, left, leftBuckets};
  } finally {
    await admin.end();
  }
}
