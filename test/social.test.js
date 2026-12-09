import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import express from 'express';
import { createApi } from '../server/api.js';
import { studioKey } from '../src/catalog.js';

async function marketplace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'handmade-social-'));
  const api = await createApi({HANDMADE_BACKEND: 'sqlite', HANDMADE_DB_PATH: join(directory, 'test.sqlite')});
  const server = express().use('/api', api.app).listen(0, '127.0.0.1');
  t.after(async () => {
    try {
      if (server.listening) await server[Symbol.asyncDispose]();
    } finally {
      await api.close();
      await rm(directory, {recursive: true, force: true});
    }
  });
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port + '/api';
  return async function request(path, {account, body, method = body === undefined ? 'GET' : 'POST', expected} = {}) {
    const response = await fetch(origin + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(account && {Cookie: account.cookie, 'X-Account-Id': expected ?? account.id}),
      },
      body: JSON.stringify(body),
    });
    return {status: response.status, data: await response.json(), headers: response.headers};
  };
}

async function accountFor(request, name, sell = false) {
  const user = await request('/account/register', {body: {email: randomUUID() + '@example.test', password: randomUUID()}});
  assert.equal(user.status, 200);
  const account = {id: user.data.user.id, cookie: user.headers.getSetCookie()[0].split(';')[0]};
  if (!sell) return account;
  const seller = await request('/account/sell', {account, body: {name, country: 'BR', city: 'João Pessoa', handmade: true}});
  assert.equal(seller.status, 200);
  return {...account, studio: 'shop-' + seller.data.seller.shop.handle};
}

async function publish(request, account, title) {
  const result = await request('/listings', {account, body: {
    title, handmade: true, description: '', story: '', country: 'BR', city: 'João Pessoa', category: 'Cerâmica',
    price: 24.5, image: 'data:image/png;base64,iVBORw0KGgo=',
  }});
  assert.equal(result.status, 201);
  return result.data.id;
}

test('mensagens privadas conservam contexto, ofertas, respostas e reenvios', async t => {
  const request = await marketplace(t);
  const seller = await accountFor(request, 'Ateliê Sol', true);
  const buyer = await accountFor(request, 'cliente');
  const other = await accountFor(request, 'outra');
  const listingId = await publish(request, seller, 'Caneca original');
  const studioId = seller.studio;
  const context = '/messages/context?' + new URLSearchParams({studioId, listingId});
  assert.equal((await request(context)).status, 401);
  assert.equal((await request(context, {account: seller})).data.error, 'own_studio');
  assert.equal((await request('/messages/context?studioId=maker-BR-Trama%20Carioca', {account: buyer})).data.error, 'messaging_unavailable');
  const preview = await request(context, {account: buyer});
  assert.deepEqual(preview.data, {studioId, maker: 'Ateliê Sol', listingId, title: 'Caneca original', currency: 'BRL'});
  const offer = {studioId, listingId, id: randomUUID(), kind: 'offer', text: '', amountCents: 2200};
  const writes = await Promise.all([request('/messages', {account: buyer, body: offer}), request('/messages', {account: buyer, body: offer})]);
  assert.deepEqual(writes.map(result => result.status), [200, 200]);
  assert.equal(writes[0].data.id, writes[1].data.id);
  assert.equal(writes[1].data.messages.length, 1);
  const thread = '/messages/' + writes[0].data.id;
  assert.equal((await request(thread, {account: other})).status, 404);
  assert.equal((await request(thread, {account: seller, expected: buyer.id})).data.error, 'account_changed');
  assert.equal((await request('/messages', {account: other})).data.conversations.length, 0);
  assert.equal((await request('/messages', {account: seller})).data.conversations[0].role, 'seller');
  const decision = {body: {status: 'accepted'}, method: 'PUT'};
  const offerPath = thread + '/offers/' + offer.id;
  assert.equal((await request(offerPath, {account: buyer, ...decision})).status, 404);
  assert.equal((await request(offerPath, {account: other, ...decision})).status, 404);
  const accepted = await request(offerPath, {account: seller, ...decision});
  assert.equal(accepted.data.messages[0].status, 'accepted');
  assert.equal(accepted.data.messages[0].mine, false);
  assert.equal((await request(offerPath, {account: seller, ...decision, body: {status: 'declined'}})).status, 409);
  const customization = await request(thread, {account: buyer, body: {id: randomUUID(), kind: 'customization', text: 'Iniciais A e B'}});
  assert.equal(customization.status, 200);
  const paused = await request('/seller/listings/' + listingId, {account: seller, method: 'PATCH', body: {paused: true}});
  assert.equal(paused.status, 200);
  assert.equal((await request(context, {account: other})).status, 404);
  const reply = await request(thread, {account: seller, body: {id: randomUUID(), kind: 'message', text: 'Sim, posso incluir as iniciais.'}});
  assert.equal(reply.status, 200);
  const history = await request(context, {account: buyer});
  assert.equal(history.data.conversation.title, 'Caneca original');
  assert.deepEqual(history.data.conversation.messages.map(message => [message.kind, message.mine]), [
    ['offer', true], ['customization', true], ['message', false],
  ]);
});

test('feed segue ateliês e o painel conta interações apenas nos próprios anúncios', async t => {
  const request = await marketplace(t);
  const seller = await accountFor(request, 'Ateliê Sol', true);
  const otherSeller = await accountFor(request, 'Ateliê Lua', true);
  const buyer = await accountFor(request, 'cliente');
  const first = await publish(request, seller, 'Caneca');
  const second = await publish(request, seller, 'Tigela');
  const outside = await publish(request, otherSeller, 'Copos');
  const follow = '/studios/' + seller.studio + '/follow';
  const setFollow = {account: buyer, method: 'PUT', body: {following: true}};
  assert.equal((await request('/following')).status, 401);
  assert.equal((await request(follow, {...setFollow, account: seller})).status, 403);
  assert.equal((await request(follow, setFollow)).data.following, true);
  assert.equal((await request(follow, setFollow)).data.following, true);
  const legacyLink = '/studios/shop-' + seller.id + '/follow';
  assert.equal((await request(legacyLink, {account: buyer})).data.following, true);

  const examples = (await request('/listings')).data.filter(item => !item.shopId);
  const demo = studioKey(examples[0]);
  assert.equal((await request('/studios/' + encodeURIComponent(demo) + '/follow', setFollow)).status, 200);
  const feed = await request('/following?city=Lisboa', {account: buyer});
  assert.deepEqual(feed.data.items.slice(0, 2).map(item => item.id), [second, first]);
  assert.equal(feed.data.items.some(item => item.id === outside), false);
  assert.equal(feed.data.items.some(item => item.id === examples[0].id), true);
  assert.equal((await request('/following', {account: otherSeller})).data.studios.length, 0);
  await request('/seller/listings/' + second, {account: seller, method: 'PATCH', body: {paused: true}});
  assert.equal((await request('/following', {account: buyer})).data.items.some(item => item.id === second), false);

  const view = {body: {visitorId: randomUUID()}};
  await request('/listings/' + first + '/view', view);
  await request('/listings/' + first + '/view', view);
  await request('/listings/' + first + '/view', {...view, account: seller});
  await request('/listings/' + first + '/view', {...view, account: buyer, body: {visitorId: randomUUID()}});
  await request('/listings/' + first + '/view', {...view, account: buyer});
  const favorite = '/listings/' + first + '/favorite';
  await request(favorite, {account: buyer, method: 'PUT', body: {saved: true}});
  assert.deepEqual((await request('/favorites', {account: buyer})).data, {ids: [first]});
  assert.deepEqual((await request('/favorites', {account: seller})).data, {ids: []});
  await request(favorite, {account: buyer, method: 'PUT', body: {saved: true}});
  await request(favorite, {account: seller, method: 'PUT', body: {saved: true}});
  assert.equal((await request('/seller/analytics', {account: buyer})).status, 401);
  assert.equal((await request('/seller/analytics', {account: otherSeller, expected: seller.id})).status, 409);
  assert.deepEqual((await request('/seller/analytics', {account: seller})).data, {followers: 1, listings: {
    [first]: {views: 2, favorites: 1}, [second]: {views: 0, favorites: 0},
  }});
  await request(favorite, {account: buyer, method: 'PUT', body: {saved: false}});
  await request(follow, {...setFollow, body: {following: false}});
  const analytics = (await request('/seller/analytics', {account: seller})).data;
  assert.equal(analytics.followers, 0);
  assert.equal(analytics.listings[first].favorites, 0);
});
