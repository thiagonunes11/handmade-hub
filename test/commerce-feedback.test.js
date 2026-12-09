import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApi } from '../server/api.js';

async function startApi(t) {
  const directory = await mkdtemp(join(tmpdir(), 'handmade-commerce-'));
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
  server = api.app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  return async (path, {body, cookie, method = body === undefined ? 'GET' : 'POST', headers} = {}) => {
    const response = await fetch(origin + path, {
      method,
      headers: {'Content-Type': 'application/json', ...(cookie && {Cookie: cookie}), ...headers},
      body: JSON.stringify(body),
    });
    return {
      status: response.status,
      cookie: response.headers.getSetCookie()[0]?.split(';')[0],
      data: await response.json(),
    };
  };
}

async function register(request, name, seller = false) {
  const account = await request('/account/register', {body: {email: name + '@example.test', password: randomUUID()}});
  assert.equal(account.status, 200);
  if (seller) {
    const shop = await request('/account/sell', {cookie: account.cookie, body: {
      name, country: 'BR', city: 'João Pessoa', story: '', handmade: true,
    }});
    assert.equal(shop.status, 200);
  }
  return account.cookie;
}

async function publish(request, cookie, title, fields) {
  const listing = await request('/listings', {cookie, body: {
    handmade: true, title, description: '', country: 'BR', city: 'João Pessoa', category: 'Cerâmica', price: 24.50,
    image: 'data:image/png;base64,iVBORw0KGgo=', fulfillment: {mode: 'ready', stock: 5},
    ...fields,
  }});
  assert.equal(listing.status, 201, JSON.stringify(listing.data));
  return listing.data.id;
}

function checkout(ids, fields) {
  return {
    id: randomUUID(), token: randomBytes(32).toString('hex'), country: 'BR',
    address: {name: 'Pessoa de teste', street: 'Rua de teste, 1', city: 'João Pessoa', postalCode: '58000-000'},
    items: ids.map(id => ({id, quantity: 2, personalization: ''})),
    ...fields,
  };
}

test('modo férias mantém todos os anúncios visíveis e bloqueia novos pedidos da loja', async t => {
  const request = await startApi(t);
  const seller = await register(request, 'atelier-ferias', true);
  const otherSeller = await register(request, 'atelier-aberto', true);
  const first = await publish(request, seller, 'Caneca');
  const second = await publish(request, seller, 'Prato');
  const other = await publish(request, otherSeller, 'Travessa');
  const prior = checkout([first]);
  assert.equal((await request('/orders', {body: prior})).status, 201);

  const vacation = (enabled, cookie) => request('/seller/vacation', {method: 'PATCH', cookie, body: {vacation: enabled}});
  assert.equal((await vacation(true)).status, 401);
  assert.equal((await vacation(true, seller)).status, 200);
  let publicListings = (await request('/listings')).data;
  assert.equal(publicListings.find(item => item.id === first).shopVacation, true);
  assert.equal(publicListings.find(item => item.id === second).shopVacation, true);
  assert.equal(Boolean(publicListings.find(item => item.id === other).shopVacation), false);
  assert.equal((await request('/orders', {body: prior})).status, 201);

  const blocked = await request('/orders', {body: checkout([other, second])});
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error, 'shop_on_vacation');
  assert.equal((await request('/orders', {body: checkout([other])})).status, 201);
  publicListings = (await request('/listings')).data;
  assert.equal(publicListings.find(item => item.id === other).availableStock, 3);
  assert.equal(publicListings.find(item => item.id === second).availableStock, 5);

  assert.equal((await vacation(false, seller)).status, 200);
  publicListings = (await request('/listings')).data;
  assert.equal(Boolean(publicListings.find(item => item.id === first).shopVacation), false);
  assert.equal((await request('/orders', {body: checkout([second])})).status, 201);
});

test('a conta ou o comprovante do comprador autoriza o recebimento e credita a peça uma única vez', async t => {
  const request = await startApi(t);
  const seller = await register(request, 'atelier-vendedor', true);
  const otherSeller = await register(request, 'atelier-parceiro', true);
  const buyer = await register(request, 'compradora');
  const first = await publish(request, seller, 'Caneca');
  const second = await publish(request, otherSeller, 'Prato');
  const purchase = checkout([first, second], {guest: false, currency: 'USD'});
  const session = async cookie => (await request('/seller/session', {cookie})).data;
  const receipt = (cookie, order = purchase, token) => request('/orders/' + order.id + '/items/' + first + '/receive', {
    body: {}, cookie, headers: token && {Authorization: 'Bearer ' + token},
  });

  const placed = await request('/orders', {body: purchase, cookie: buyer});
  assert.equal(placed.status, 201);
  assert.equal(placed.data.currency, 'BRL');
  assert.equal(placed.data.totalCents, 11090);
  assert.equal(placed.data.items.find(line => line.itemId === first).canConfirmReceipt, false);
  assert.deepEqual((await session(seller)).wallet, []);
  assert.equal((await receipt()).status, 401);
  assert.equal((await receipt(undefined, purchase, purchase.token)).status, 404);
  assert.equal((await receipt(otherSeller, purchase, purchase.token)).status, 404);
  assert.equal((await receipt(buyer)).status, 409);

  const ship = line => request('/seller/order-items/' + line.id + '/ship', {body: {}, cookie: seller});
  assert.equal((await ship((await session(seller)).orders[0])).status, 200);
  assert.deepEqual((await session(seller)).wallet, []);
  const buyerHistory = (await request('/orders', {cookie: buyer})).data;
  assert.equal(buyerHistory[0].items.find(line => line.itemId === first).canConfirmReceipt, true);
  assert.equal(buyerHistory[0].items.find(line => line.itemId === second).canConfirmReceipt, false);

  for (const response of await Promise.all([receipt(buyer), receipt(buyer)])) {
    assert.equal(response.status, 200);
    const line = response.data.items.find(entry => entry.itemId === first);
    assert.equal(line.received, true);
    assert.equal(line.canConfirmReceipt, false);
  }
  assert.equal((await session(seller)).orders[0].received, true);
  assert.deepEqual((await session(seller)).wallet, [{currency: 'BRL', balanceCents: 4900}]);
  assert.deepEqual((await session(otherSeller)).wallet, []);

  const guest = checkout([first], {guest: true});
  assert.equal((await request('/orders', {body: guest, cookie: buyer})).status, 201);
  const guestLine = (await session(seller)).orders.find(line => line.orderId === guest.id);
  assert.equal((await ship(guestLine)).status, 200);
  assert.equal((await receipt(buyer, guest)).status, 404);
  assert.equal((await receipt(undefined, guest, purchase.token)).status, 404);
  const fulfilledGuestOrder = await request('/orders/' + guest.id, {headers: {Authorization: 'Bearer ' + guest.token}});
  assert.equal(fulfilledGuestOrder.data.items[0].canConfirmReceipt, true);
  const confirmedGuest = await receipt(undefined, guest, guest.token);
  assert.equal(confirmedGuest.status, 200);
  assert.equal(confirmedGuest.data.items[0].received, true);
  assert.deepEqual((await session(seller)).wallet, [{currency: 'BRL', balanceCents: 9800}]);
});
