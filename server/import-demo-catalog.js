import { loadEnv } from 'vite';
import { openDatabase } from './database.js';
import { importDemoCatalog } from './demoCatalog.js';

const env = {...loadEnv('development', process.cwd(), ''), ...process.env};
const db = await openDatabase('supabase', env);
try {
  const {inserted, total} = await importDemoCatalog(db);
  console.log(`Catálogo de demonstração no Postgres. Inseridos: ${inserted}. Total: ${total}.`);
} finally {
  await db.close();
}
