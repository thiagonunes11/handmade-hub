// OPT-IN (npm run test:sqlite): versão original em SQLite isolado, fora do gate padrão (que roda só no Supabase local).
// Cópia congelada de test/account-photos.test.js antes da migração para o Supabase; não acompanha as novas funcionalidades.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import express from 'express';
import { mountAccounts } from '../server/accounts.js';
import { openDatabase } from '../server/database.js';
import { mountReviews } from '../server/reviews.js';

const image = 'data:image/png;base64,iVBORw0KGgo=';

// Stands in for the Supabase bucket: records which keys were written and removed.
function fakeBucket() {
  const bucket = {written: [], removed: [], write: async () => {
    const key = 'foto-' + (bucket.written.length + 1) + '.png';
    bucket.written.push(key);
    return key;
  }, remove: async key => { if (key) bucket.removed.push(key); }, url: key => key || null};
  return bucket;
}

async function start(t, failWrites) {
  const dir = await mkdtemp(join(tmpdir(), 'account-photos-'));
  const db = await openDatabase('sqlite', {HANDMADE_DB_PATH: join(dir, 'photos.sqlite')});
  const failing = {...db, transaction: async work => {
    if (failWrites.on) throw new Error('database_down');
    // `hold` pauses the next transaction until released, so a concurrent request can commit first.
    const hold = failWrites.hold;
    if (hold) {
      failWrites.hold = null;
      hold.reached();
      await hold.released;
    }
    return db.transaction(work);
  }};
  const photos = fakeBucket();
  const studios = {ensure: async accountId => {
    await db.run('INSERT INTO handmade.studio_profiles (account_id, handle) VALUES ($1, $2) ON CONFLICT (account_id) DO NOTHING',
      [accountId, 'abcdefghijkl']);
    return db.one('SELECT handle, photo FROM handmade.studio_profiles WHERE account_id = $1', [accountId]);
  }};
  const app = express().use(express.json());
  mountAccounts(app, failing, {}, async () => ({shop: null, items: [], orders: []}), photos, studios);
  mountReviews(app, failing, {list: async () => [{country: 'BR', maker: 'Trama'}]}, async () => null, photos, studios);
  app.use((error, request, response, next) => response.status(500).json({error: error.message}));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    await db.close();
    await rm(dir, {recursive: true, force: true});
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const account = await fetch(base + '/account/register', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email: 'foto@example.test', password: 'local-test-only'}),
  });
  assert.equal(account.status, 200);
  const cookie = account.headers.getSetCookie()[0].split(';')[0];
  const send = (method, path, body) => fetch(base + path, {method, headers: {'Content-Type': 'application/json', cookie}, body: JSON.stringify(body)});
  return {photos, send, db};
}

test('a foto enviada some do Storage quando o perfil não é gravado', async t => {
  const failWrites = {on: false};
  const {photos, send} = await start(t, failWrites);
  assert.equal((await send('PUT', '/account/profile', {firstName: 'Ana', lastName: 'Foto', photo: image})).status, 200);
  failWrites.on = true;
  assert.equal((await send('PUT', '/account/profile', {firstName: 'Ana', lastName: 'Foto', photo: image})).status, 500);
  assert.deepEqual(photos.written, ['foto-1.png', 'foto-2.png']);
  assert.deepEqual(photos.removed, ['foto-2.png']);
});

test('a foto do ateliê some do Storage quando a loja não é gravada', async t => {
  const failWrites = {on: false};
  const {photos, send} = await start(t, failWrites);
  failWrites.on = true;
  const shop = {name: 'Loja da Foto', country: 'BR', city: 'Rio de Janeiro', story: '', handmade: true, photo: image};
  assert.equal((await send('POST', '/account/sell', shop)).status, 500);
  assert.deepEqual(photos.removed, photos.written);
});

function holdNextTransaction(failWrites) {
  const hold = {};
  const reached = new Promise(resolve => { hold.reached = resolve; });
  hold.released = new Promise(resolve => { hold.release = resolve; });
  failWrites.hold = hold;
  return {reached, release: hold.release};
}

test('salvar só o texto do perfil enquanto outra requisição troca a foto mantém a foto nova', async t => {
  const failWrites = {on: false};
  const {photos, send, db} = await start(t, failWrites);
  const profile = {firstName: 'Ana', lastName: 'Foto'};
  assert.equal((await send('PUT', '/account/profile', {...profile, photo: image})).status, 200);
  const held = holdNextTransaction(failWrites);
  const textOnly = send('PUT', '/account/profile', {...profile, phone: '123'});
  try {
    await held.reached;
    assert.equal((await send('PUT', '/account/profile', {...profile, photo: image})).status, 200);
  } finally {
    held.release();
  }
  assert.equal((await textOnly).status, 200);
  const saved = await db.one('SELECT photo, phone FROM handmade.account_details');
  assert.deepEqual({...saved}, {photo: 'foto-2.png', phone: '123'});
  assert.deepEqual(photos.removed, ['foto-1.png']);
});

test('trocas simultâneas da foto do ateliê não deixam arquivos órfãos', async t => {
  const failWrites = {on: false};
  const {photos, send, db} = await start(t, failWrites);
  const shop = {name: 'Loja da Foto', country: 'BR', city: 'Rio de Janeiro', story: '', handmade: true, photo: image};
  assert.equal((await send('POST', '/account/sell', shop)).status, 200);
  const held = holdNextTransaction(failWrites);
  const first = send('POST', '/account/sell', shop);
  try {
    await held.reached;
    assert.equal((await send('POST', '/account/sell', shop)).status, 200);
  } finally {
    held.release();
  }
  assert.equal((await first).status, 200);
  const {photo} = await db.one('SELECT photo FROM handmade.studio_profiles');
  assert.deepEqual([...photos.removed].sort(), photos.written.filter(key => key !== photo).sort());
});

test('uma avaliação enviada durante a troca de nome do perfil é gravada com o nome novo', async t => {
  const failWrites = {on: false};
  const {send, db} = await start(t, failWrites);
  assert.equal((await send('PUT', '/account/profile', {firstName: 'Ana', lastName: 'Antiga'})).status, 200);
  const held = holdNextTransaction(failWrites);
  const review = send('PUT', '/studios/' + encodeURIComponent('maker-BR-Trama') + '/reviews', {stars: 5, comment: 'Lindo.', expected: null});
  try {
    await held.reached;
    assert.equal((await send('PUT', '/account/profile', {firstName: 'Ana', lastName: 'Nova'})).status, 200);
  } finally {
    held.release();
  }
  assert.equal((await review).status, 200);
  assert.equal((await db.one('SELECT author FROM handmade.studio_reviews')).author, 'Ana Nova');
});

// Uma avaliação antiga guardou o nome que a pessoa digitou. Se o perfil passar a ter esse mesmo nome,
// a próxima renomeação não pode arrastar o pseudônimo antigo junto.
test('renomear o perfil não altera uma avaliação antiga que só coincidia com o nome', async t => {
  const {send, db} = await start(t, {on: false});
  assert.equal((await send('PUT', '/account/profile', {firstName: 'Ana', lastName: 'Souza'})).status, 200);
  const {account_id: account} = await db.one('SELECT account_id FROM handmade.account_details');
  // Escrita antes deste PR, quando o cliente mandava o nome do autor.
  await db.run('INSERT INTO handmade.studio_reviews (studio, account_id, id, half_stars, author, comment, updated) ' +
    "VALUES ('maker-BR-Outro', $1, 'legado-1', 8, 'Ana Lima', 'Antiga.', 1)", [account]);
  assert.equal((await send('PUT', '/account/profile', {firstName: 'Ana', lastName: 'Lima'})).status, 200);
  assert.equal((await send('PUT', '/account/profile', {firstName: 'Ana', lastName: 'Costa'})).status, 200);
  assert.equal((await db.one("SELECT author FROM handmade.studio_reviews WHERE id = 'legado-1'")).author, 'Ana Lima');
});
