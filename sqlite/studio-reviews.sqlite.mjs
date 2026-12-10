// OPT-IN (npm run test:sqlite): versão original em SQLite isolado, fora do gate padrão (que roda só no Supabase local).
// Cópia congelada de test/studio-reviews.test.js antes da migração para o Supabase; não acompanha as novas funcionalidades.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readdirSync, readlinkSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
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
    const withoutProfile = await write(trama, 4, cookie);
    assert.equal(withoutProfile.status, 403);
    assert.equal((await withoutProfile.json()).error, 'profile_required');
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

async function startApi(t, file) {
  const api = await createApi({HANDMADE_BACKEND: 'sqlite', HANDMADE_DB_PATH: file});
  const server = api.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let stopped;
  const stop = () => stopped ??= (async () => {
    await server[Symbol.asyncDispose]();
    await api.close();
  })();
  t.after(stop);
  return {base: 'http://127.0.0.1:' + server.address().port, stop};
}

// node:test runs t.after hooks in registration order, so the directory must be removed after
// everything else: closers run last-in first-out, then no handle may still point into the directory.
// Open SQLite files make rm fail with EBUSY on Windows; the handle check also catches that on Linux.
async function tempScope(t) {
  const dir = await mkdtemp(join(tmpdir(), 'studio-reviews-'));
  const closers = [];
  t.after(async () => {
    try {
      for (const close of closers.reverse()) await close();
      if (process.platform === 'linux') {
        const open = readdirSync('/proc/self/fd').flatMap(fd => { try { return [readlinkSync('/proc/self/fd/' + fd)]; } catch { return []; } });
        assert.deepEqual(open.filter(path => path.startsWith(dir)), []);
      }
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
  return {dir, after: close => closers.push(close)};
}

async function register(base, email) {
  const account = await fetch(base + '/account/register', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({email, password: 'local-test-only'}),
  });
  return {cookie: account.headers.getSetCookie()[0].split(';')[0], user: (await account.json()).user};
}

test('contas com avaliação anterior ao perfil ganham um perfil de demonstração com o nome informado', async t => {
  const scope = await tempScope(t);
  const file = join(scope.dir, 'reviews.sqlite');
  const first = await startApi(scope, file);
  const accounts = [await register(first.base, 'ju@example.test'), await register(first.base, 'marta@example.test')];
  await first.stop();
  const db = new DatabaseSync(file);
  scope.after(() => db.close());
  // A database from before reviews recorded whether they follow the profile.
  db.exec('ALTER TABLE studio_reviews DROP COLUMN follows_profile');
  // Reviews saved before profiles existed, under the public name each buyer typed.
  const insert = db.prepare('INSERT INTO studio_reviews (studio, account_id, id, half_stars, author, comment, updated) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insert.run('maker-BR-Trama Carioca', accounts[0].user.id, 'ju-velha', 6, 'Ju Antiga', 'Mais antiga', 1);
  insert.run('maker-BR-Barro de Sol', accounts[0].user.id, 'ju', 8, 'Ju', 'Antiga', 2);
  // The API used to trim only the ends, so a name could keep a double space inside.
  insert.run('maker-BR-Trama Carioca', accounts[1].user.id, 'marta', 10, 'Marta  Souza Lima', 'Ótima', 3);

  const {base} = await startApi(scope, file);
  const session = async ({cookie}) => (await (await fetch(base + '/account/session', {headers: {cookie}})).json()).user.profile;
  assert.deepEqual(await session(accounts[0]), {firstName: 'Ju', lastName: '', phone: '', address: '', photo: null});
  assert.deepEqual(await session(accounts[1]), {firstName: 'Marta', lastName: 'Souza Lima', phone: '', address: '', photo: null});
  const route = studio => base + '/studios/' + encodeURIComponent(studio) + '/reviews';
  assert.equal((await (await fetch(route('maker-BR-Barro de Sol'))).json()).reviews[0].author, 'Ju');
  // A migrated review signed with the profile name follows a rename without being saved again.
  const marta = 'data:image/png;base64,iVBORw0KGgp=';
  assert.equal((await saveProfile(base, accounts[1].cookie, {firstName: 'Marta', lastName: 'Lima', photo: marta})).status, 200);
  const martaReview = (await (await fetch(route('maker-BR-Trama Carioca'))).json()).reviews.find(review => review.id === 'marta');
  assert.deepEqual([martaReview.author, martaReview.photo], ['Marta Lima', marta]);

  const photo = 'data:image/png;base64,iVBORw0KGgo=';
  const edited = await fetch(route('maker-BR-Barro de Sol'), {
    method: 'PUT', headers: {'Content-Type': 'application/json', cookie: accounts[0].cookie}, body: JSON.stringify({stars: 5, comment: 'Editada'}),
  });
  assert.equal(edited.status, 200);
  assert.equal((await edited.json()).reviews[0].author, 'Ju');
  assert.equal((await saveProfile(base, accounts[0].cookie, {firstName: 'Juliana', lastName: 'Lima', photo})).status, 200);
  assert.deepEqual((await (await fetch(route('maker-BR-Barro de Sol'))).json()).reviews.map(review => [review.author, review.photo]),
    [['Juliana Lima', photo]]);
  const trama = async () => (await (await fetch(route('maker-BR-Trama Carioca'))).json()).reviews;
  assert.deepEqual((await trama()).map(review => review.author).sort(), ['Ju Antiga', 'Marta Lima']);
  // The older nickname stays apart from the profile even when the profile takes the same name.
  assert.equal((await saveProfile(base, accounts[0].cookie, {firstName: 'Ju', lastName: 'Antiga'})).status, 200);
  assert.deepEqual((await trama()).find(review => review.author === 'Ju Antiga').photo, null);
  assert.equal((await saveProfile(base, accounts[0].cookie, {firstName: 'Ju', lastName: 'Nova'})).status, 200);
  assert.deepEqual((await trama()).map(review => review.author).sort(), ['Ju Antiga', 'Marta Lima']);
  assert.equal((await (await fetch(route('maker-BR-Barro de Sol'))).json()).reviews[0].author, 'Ju Nova');
});

test('vendedores sem identificador público recebem um ao iniciar, e ele se mantém', async t => {
  const scope = await tempScope(t);
  const file = join(scope.dir, 'reviews.sqlite');
  const first = await startApi(scope, file);
  const {cookie, user} = await register(first.base, 'antigo@example.test');
  const opened = await fetch(first.base + '/account/sell', {
    method: 'POST', headers: {'Content-Type': 'application/json', cookie},
    body: JSON.stringify({name: 'Loja Antiga', country: 'BR', city: 'Rio de Janeiro', story: '', handmade: true}),
  });
  assert.equal(opened.status, 200);
  await first.stop();
  const db = new DatabaseSync(file);
  scope.after(() => db.close());
  // As if the shop was opened before public handles existed.
  db.prepare('DELETE FROM studio_profiles WHERE account_id = ?').run(user.id);

  const second = await startApi(scope, file);
  const {handle} = db.prepare('SELECT handle FROM studio_profiles WHERE account_id = ?').get(user.id);
  assert.match(handle, /^[a-z0-9]{12}$/);
  assert.equal((await (await fetch(second.base + '/studios/shop-' + user.id)).json()).key, 'shop-' + handle);
  await second.stop();
  await startApi(scope, file);
  assert.equal(db.prepare('SELECT handle FROM studio_profiles WHERE account_id = ?').get(user.id).handle, handle);
});

test('uma migração que falha ao iniciar a API fecha o banco', async t => {
  const scope = await tempScope(t);
  const file = join(scope.dir, 'broken.sqlite');
  const db = new DatabaseSync(file);
  // A view in place of the profiles table makes the start-up migration fail when it adds a profile.
  db.exec('CREATE TABLE sellers (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL); ' +
    "CREATE VIEW account_details AS SELECT id AS account_id, '' AS first_name, '' AS last_name, '' AS phone, '' AS address, '' AS photo FROM sellers WHERE 0; " +
    'CREATE TABLE studio_reviews (studio TEXT NOT NULL, account_id TEXT NOT NULL, id TEXT NOT NULL UNIQUE, half_stars INTEGER NOT NULL, ' +
    'author TEXT NOT NULL, comment TEXT NOT NULL, updated BIGINT NOT NULL, PRIMARY KEY (studio, account_id)); ' +
    "INSERT INTO sellers VALUES ('conta', 'conta@example.test', 's', 'h'); " +
    "INSERT INTO studio_reviews VALUES ('maker-BR-X', 'conta', 'r', 8, 'Ana', '', 1);");
  db.close();
  await assert.rejects(createApi({HANDMADE_BACKEND: 'sqlite', HANDMADE_DB_PATH: file}));
  // tempScope fails if any handle still points into the directory.
});

test('se a coluna nova não pode ser criada ao abrir o SQLite, a conexão é fechada', {timeout: 20000}, async t => {
  const scope = await tempScope(t);
  const file = join(scope.dir, 'locked.sqlite');
  const first = await startApi(scope, file);
  await first.stop();
  const db = new DatabaseSync(file);
  scope.after(() => db.close());
  // An older database without the column, kept locked by another writer past the busy timeout.
  db.exec('ALTER TABLE studio_reviews DROP COLUMN follows_profile');
  db.exec('BEGIN IMMEDIATE');
  scope.after(() => db.exec('ROLLBACK'));
  await assert.rejects(createApi({HANDMADE_BACKEND: 'sqlite', HANDMADE_DB_PATH: file}));
  // tempScope fails if the failed start left a handle into the directory.
});

// Um formulário aberto como Ana e salvo depois que outra aba entrou como Bruno chega com o cookie do
// Bruno e o cabeçalho da Ana: a API recusa sem gravar nada na conta do Bruno.
test('um formulário de outra conta é recusado sem gravar no perfil, na loja ou na avaliação', async t => {
  const scope = await tempScope(t);
  const {base} = await startApi(scope, join(scope.dir, 'contas.sqlite'));
  const ana = await register(base, 'ana@example.test');
  const bruno = await register(base, 'bruno@example.test');
  assert.equal((await saveProfile(base, bruno.cookie, {firstName: 'Bruno', lastName: 'Original'})).status, 200);
  const send = (method, path, body, account) => fetch(base + path, {
    method, headers: {'Content-Type': 'application/json', cookie: bruno.cookie, 'X-Account-Id': account}, body: JSON.stringify(body),
  });
  const writes = [
    ['PUT', '/account/profile', {firstName: 'Ana', lastName: 'Trocada'}],
    ['POST', '/account/sell', {name: 'Loja da Ana', country: 'BR', city: 'Rio de Janeiro', story: '', handmade: true}],
    ['PUT', '/studios/' + encodeURIComponent('maker-BR-Trama Carioca') + '/reviews', {stars: 5, comment: 'Da Ana', expected: null}],
  ];
  for (const [method, path, body] of writes) {
    const refused = await send(method, path, body, ana.user.id);
    assert.equal(refused.status, 409, path);
    assert.deepEqual(await refused.json(), {error: 'account_changed'});
  }
  const session = await (await fetch(base + '/account/session', {headers: {cookie: bruno.cookie}})).json();
  assert.deepEqual([session.user.profile.firstName, session.user.profile.lastName], ['Bruno', 'Original']);
  assert.equal(session.seller, null);
  assert.deepEqual((await (await fetch(base + writes[2][1])).json()).reviews, []);
  // O cabeçalho da conta certa grava normalmente.
  assert.equal((await send(...writes[0], bruno.user.id)).status, 200);
});
