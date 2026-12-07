import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import express from 'express';
import { mountAccounts } from '../server/accounts.js';
import { openDatabase } from '../server/database.js';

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
    return db.transaction(work);
  }};
  const photos = fakeBucket();
  const studios = {ensure: async () => ({handle: 'abcdefghijkl', photo: ''})};
  const app = express().use(express.json());
  mountAccounts(app, failing, {}, async () => ({shop: null, items: [], orders: []}), photos, studios);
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
  return {photos, send};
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
