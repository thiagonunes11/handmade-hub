import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import express from 'express';
import { createApi } from '../server/api.js';

async function startApi(t) {
  const directory = await mkdtemp(join(tmpdir(), 'handmade-api-'));
  let api;
  let server;
  t.after(async () => {
    try {
      if (server?.listening) await server[Symbol.asyncDispose]();
    } finally {
      await api?.close();
      await rm(directory, {recursive: true, force: true});
    }
  });

  api = await createApi({HANDMADE_BACKEND: 'sqlite', HANDMADE_DB_PATH: join(directory, 'test.sqlite')});
  server = express().use('/api', api.app).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  return async function request(path, {body, headers} = {}) {
    const response = await fetch(origin + '/api' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {'Content-Type': 'application/json', ...headers},
      body: JSON.stringify(body),
    });
    return {status: response.status, headers: response.headers, data: await response.json()};
  };
}

async function register(request, name = 'atelier') {
  const result = await request('/seller/register', {
    body: {email: name + '@example.test', password: randomUUID()},
  });
  assert.equal(result.status, 200);
  const headers = {Cookie: result.headers.getSetCookie()[0].split(';')[0]};
  const shop = await request('/account/sell', {headers, body: {
    name, city: 'João Pessoa', country: 'BR', handmade: true,
  }});
  assert.equal(shop.status, 200);
  return headers;
}

async function publish(request, headers, fulfillment = {mode: 'ready', stock: 1}) {
  const result = await request('/listings', {headers, body: {
    handmade: true, title: 'Caneca', maker: 'Ateliê', description: '', story: '',
    country: 'BR', city: 'João Pessoa', category: 'Cerâmica', price: 24.50,
    image: 'data:image/png;base64,iVBORw0KGgo=', fulfillment,
  }});
  assert.equal(result.status, 201);
  return result.data.id;
}

function checkout(id, quantity = 1, personalization = '') {
  return {
    id: randomUUID(), token: randomBytes(32).toString('hex'), country: 'BR',
    address: {name: 'Visitante', street: 'Rua de teste, 1', city: 'João Pessoa', postalCode: '58000-000'},
    items: [{id, quantity, personalization}],
  };
}

test('duas compras disputam a última unidade e apenas uma é confirmada', async t => {
  const request = await startApi(t);
  const seller = await register(request);
  const id = await publish(request, seller);
  const results = await Promise.all([
    request('/orders', {body: checkout(id)}),
    request('/orders', {body: checkout(id)}),
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
  assert.equal(results.find(result => result.status === 409).data.error, 'stock_unavailable');
  const {data} = await request('/seller/session', {headers: seller});
  assert.equal(data.orders.length, 1);
  assert.equal(data.items[0].availableStock, 0);
});

test('reenviar o checkout retorna o mesmo pedido e baixa o estoque uma vez', async t => {
  const request = await startApi(t);
  const seller = await register(request);
  const id = await publish(request, seller, {mode: 'ready', stock: 3});
  const body = checkout(id);
  const first = await request('/orders', {body});
  const retry = await request('/orders', {body});
  assert.equal(first.status, 201);
  assert.equal(retry.status, 201);
  assert.deepEqual(retry.data, first.data);
  const {data} = await request('/seller/session', {headers: seller});
  assert.equal(data.orders.length, 1);
  assert.equal(data.items[0].availableStock, 2);
});

test('encomenda aplica personalização por unidade e frete uma vez por pedido', async t => {
  const request = await startApi(t);
  const seller = await register(request);
  const id = await publish(request, seller, {mode: 'made', productionDays: 5, personalizationFeeCents: 350});
  for (const [message, unitCents] of [['Iniciais AB', 2800], ['', 2450]]) {
    const result = await request('/orders', {body: checkout(id, 2, message)});
    assert.equal(result.status, 201);
    assert.equal(result.data.currency, 'BRL');
    assert.equal(result.data.items[0].unitCents, unitCents);
    assert.equal(result.data.items[0].productionDays, 5);
    assert.equal(result.data.subtotalCents, 2 * unitCents);
    assert.equal(result.data.shippingCents, 1290);
    assert.equal(result.data.totalCents, 2 * unitCents + 1290);
  }
});

test('somente o vendedor da linha pode marcar o envio que o comprador consulta', async t => {
  const request = await startApi(t);
  const owner = await register(request);
  const other = await register(request, 'outro');
  const body = checkout(await publish(request, owner));
  assert.equal((await request('/orders', {body})).status, 201);
  const account = await request('/seller/session', {headers: owner});
  const path = '/seller/order-items/' + account.data.orders[0].id + '/ship';
  const orderPath = '/orders/' + body.id;
  const buyer = {Authorization: 'Bearer ' + body.token};

  assert.deepEqual((await request('/seller/session', {headers: other})).data.orders, []);
  assert.equal((await request(path, {body: {}})).status, 401);
  assert.equal((await request(path, {body: {}, headers: other})).status, 404);
  assert.equal((await request(orderPath)).status, 404);
  assert.equal((await request(orderPath, {headers: buyer})).data.items[0].shipped, false);
  assert.equal((await request(path, {body: {}, headers: owner})).status, 200);
  assert.equal((await request(orderPath, {headers: buyer})).data.items[0].shipped, true);
});
