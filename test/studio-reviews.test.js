import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../server/api.js';

test('a avaliação do ateliê é única por conta e a média é pública', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'studio-reviews-'));
  const api = await createApi({HANDMADE_BACKEND: 'sqlite', HANDMADE_DB_PATH: join(dir, 'reviews.sqlite')});
  const server = api.app.listen(0, '127.0.0.1');
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    await api.close();
    await rm(dir, {recursive: true, force: true});
  });
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  const trama = 'maker-BR-Trama Carioca';
  const route = studio => base + '/studios/' + encodeURIComponent(studio) + '/reviews';
  const write = (id, stars, cookie) => fetch(route(id), {
    method: 'PUT', headers: {'Content-Type': 'application/json', cookie},
    body: JSON.stringify({stars, author: 'Pessoa de teste', comment: 'Gostei da trama.'}),
  });

  assert.equal((await write(trama, 4, '')).status, 401);
  for (const stars of [4, 4.5, 5]) {
    const account = await fetch(base + '/account/register', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({email: 'review-' + stars + '@example.test', password: 'local-test-only'}),
    });
    assert.equal(account.status, 200);
    const cookie = account.headers.getSetCookie()[0].split(';')[0];
    assert.equal((await write(trama, 5.5, cookie)).status, 400);
    assert.equal((await write(trama, 1, cookie)).status, 200);
    const updated = await (await write(trama, stars, cookie)).json();
    assert.equal(updated.reviews.filter(review => review.mine).length, 1);
  }
  const result = await (await fetch(route(trama))).json();
  assert.equal(result.average, 4.5);
  assert.equal(result.reviews.length, 3);
  assert(result.reviews.every(review => !review.mine && !('account_id' in review) && !('email' in review)));
  assert.deepEqual(await (await fetch(route('maker-BR-Barro de Sol'))).json(), {average: null, reviews: []});
});
