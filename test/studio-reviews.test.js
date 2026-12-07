import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../server/api.js';

const saveProfile = (base, cookie, profile) => fetch(base + '/account/profile', {
  method: 'PUT', headers: {'Content-Type': 'application/json', cookie}, body: JSON.stringify(profile),
});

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
    assert.equal((await write(trama, 4, cookie)).status, 403);
    assert.equal((await saveProfile(base, cookie, {firstName: ' ', lastName: 'Teste'})).status, 400);
    assert.equal((await saveProfile(base, cookie, {firstName: 'Ana', lastName: 'Teste', phone: 'abc'})).status, 400);
    const saved = await (await saveProfile(base, cookie, {
      firstName: ' Ana ', lastName: 'Nota ' + stars, phone: '+55 21 99999-0000', address: 'Rua Exemplo, 10',
    })).json();
    assert.deepEqual(saved.user.profile, {firstName: 'Ana', lastName: 'Nota ' + stars, phone: '+55 21 99999-0000', address: 'Rua Exemplo, 10', photo: null});
    assert.equal((await write(trama, 5.5, cookie)).status, 400);
    assert.equal((await write(trama, 1, cookie)).status, 200);
    const updated = await (await write(trama, stars, cookie)).json();
    assert.equal(updated.reviews.filter(review => review.mine).length, 1);
    assert.equal(updated.reviews.find(review => review.mine).author, 'Ana Nota ' + stars);
    if (stars === 5) {
      const photo = 'data:image/png;base64,iVBORw0KGgo=';
      assert.equal((await saveProfile(base, cookie, {firstName: 'Ana', lastName: 'Renomeada', photo: 'data:text/html;base64,PGI+'})).status, 400);
      const renamed = await (await saveProfile(base, cookie, {firstName: 'Ana', lastName: 'Renomeada', photo})).json();
      assert.equal(renamed.user.profile.photo, photo);
      const kept = await (await saveProfile(base, cookie, {firstName: 'Ana', lastName: 'Renomeada'})).json();
      assert.equal(kept.user.profile.photo, photo);
    }
  }
  const result = await (await fetch(route(trama))).json();
  assert.equal(result.average, 4.5);
  assert.equal(result.reviews.length, 3);
  assert(result.reviews.every(review => !review.mine && !('account_id' in review) && !('email' in review)));
  assert(!JSON.stringify(result).includes('99999') && !JSON.stringify(result).includes('Rua Exemplo'));
  assert.deepEqual(result.reviews.map(review => review.author).sort(), ['Ana Nota 4', 'Ana Nota 4.5', 'Ana Renomeada']);
  assert.deepEqual(result.reviews.map(review => review.photo), [null, null, null].map((empty, index) =>
    result.reviews[index].author === 'Ana Renomeada' ? 'data:image/png;base64,iVBORw0KGgo=' : empty));
  assert.deepEqual(await (await fetch(route('maker-BR-Barro de Sol'))).json(), {average: null, reviews: []});
});

test('a gravação com versão esperada recusa uma avaliação alterada em outra sessão', async t => {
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
  const route = base + '/studios/' + encodeURIComponent('maker-BR-Trama Carioca') + '/reviews';
  const account = await fetch(base + '/account/register', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email: 'conflito@example.test', password: 'local-test-only'}),
  });
  const cookie = account.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await saveProfile(base, cookie, {firstName: 'Pessoa', lastName: 'de teste'})).status, 200);
  const write = (stars, expected) => fetch(route, {
    method: 'PUT', headers: {'Content-Type': 'application/json', cookie},
    body: JSON.stringify({stars, author: 'Pessoa de teste', comment: 'Nota ' + stars, expected}),
  });
  assert.equal((await write(4, 'velha')).status, 400);
  assert.equal((await write(4, 123)).status, 409);
  const first = await write(4, null);
  assert.equal(first.status, 200);
  const version = (await first.json()).reviews[0].version;
  assert(Number.isSafeInteger(version));
  assert.equal((await write(3, null)).status, 409);
  const second = await write(5, version);
  assert.equal(second.status, 200);
  const latest = (await second.json()).reviews[0].version;
  assert(latest > version);
  const stale = await write(2, version);
  assert.equal(stale.status, 409);
  const conflict = await stale.json();
  assert.equal(conflict.error, 'review_conflict');
  assert.equal(conflict.reviews[0].stars, 5);
  assert.equal(conflict.reviews[0].version, latest);
  const publicView = await (await fetch(route)).json();
  assert(!('version' in publicView.reviews[0]));
});

test('o ateliê usa um identificador público, aceita o link antigo e guarda a foto', async t => {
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
  const account = await fetch(base + '/account/register', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({email: 'ateliê@example.test', password: 'local-test-only'}),
  });
  const cookie = account.headers.getSetCookie()[0].split(';')[0];
  const {user} = await account.json();
  const sell = body => fetch(base + '/account/sell', {
    method: 'POST', headers: {'Content-Type': 'application/json', cookie},
    body: JSON.stringify({name: 'Ateliê da Foto', country: 'BR', city: 'Rio de Janeiro', story: '', handmade: true, ...body}),
  });
  const photo = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal((await sell({photo: 'data:text/html;base64,PGI+'})).status, 400);
  const {seller} = await (await sell({photo})).json();
  assert.match(seller.shop.handle, /^[a-z0-9]{12}$/);
  assert.equal(seller.shop.photo, photo);
  assert.equal((await (await sell({})).json()).seller.shop.photo, photo);

  const studio = '/studios/shop-' + seller.shop.handle;
  const profile = await (await fetch(base + studio)).json();
  assert.deepEqual(profile, {maker: 'Ateliê da Foto', story: '', city: 'Rio de Janeiro', country: 'BR',
    key: 'shop-' + seller.shop.handle, photo});
  assert.equal((await saveProfile(base, cookie, {firstName: 'Dona', lastName: 'Foto'})).status, 200);
  const saved = await fetch(base + studio + '/reviews', {
    method: 'PUT', headers: {'Content-Type': 'application/json', cookie}, body: JSON.stringify({stars: 4, comment: 'Ok'}),
  });
  assert.equal(saved.status, 200);
  const publicReviews = await (await fetch(base + studio + '/reviews')).json();
  assert.equal(publicReviews.reviews.length, 1);
  assert(!JSON.stringify(profile).includes(user.id) && !JSON.stringify(publicReviews).includes(user.id));

  const legacy = await (await fetch(base + '/studios/shop-' + user.id)).json();
  assert.equal(legacy.key, 'shop-' + seller.shop.handle);
  assert.deepEqual(await (await fetch(base + '/studios/shop-' + user.id + '/reviews')).json(), publicReviews);
  assert.equal((await fetch(base + '/studios/shop-zzzzzzzzzzzz')).status, 404);
});
