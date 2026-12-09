import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import express from 'express';
import { chromium } from 'playwright';
import { createApi } from '../server/api.js';

let directory, api, server, browser, baseURL;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'handmade-social-browser-'));
  api = await createApi({HANDMADE_BACKEND: 'sqlite', HANDMADE_DB_PATH: join(directory, 'test.db'), HANDMADE_TRUST_PROXY: '1'});
  server = express().use('/api', api.app).use(express.static('dist')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseURL = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await server?.[Symbol.asyncDispose]();
  await api?.close();
  if (directory) await rm(directory, {recursive: true, force: true});
});

for (const row of [
  ['pt-BR', 390, 'Seguir ateliê', 'Deixar de seguir', 'Publicações recentes', 'Enviar mensagem', 'Tipo de mensagem', 'Valor da oferta', 'Enviar', 'Aceitar oferta', 'Oferta aceita', 'Detalhes da personalização'],
  ['en', 1440, 'Follow studio', 'Unfollow studio', 'Recent listings', 'Send a message', 'Message type', 'Offer amount', 'Send', 'Accept offer', 'Offer accepted', 'Customization details'],
  ['es', 390, 'Seguir taller', 'Dejar de seguir', 'Publicaciones recientes', 'Enviar mensaje', 'Tipo de mensaje', 'Importe de la oferta', 'Enviar', 'Aceptar oferta', 'Oferta aceptada', 'Detalles de la personalización'],
]) {
  const [locale, width, follow, unfollow, recent, message, kind, amount, send, accept, accepted, details] = row;
  test('seguir, negociar com o vendedor e ler a conversa em ' + locale + ' a ' + width + ' px', {timeout: 30000}, async t => {
    const [sellerContext, buyerContext] = await Promise.all(['1', '2'].map(octet => browser.newContext({
      baseURL, locale, viewport: {width, height: 850}, extraHTTPHeaders: {'X-Forwarded-For': '203.0.113.' + octet},
    })));
    t.after(async () => Promise.all([sellerContext.close(), buyerContext.close()]));
    async function post(context, path, data, status) {
      const response = await context.request.post('/api' + path, {data});
      assert.equal(response.status(), status, await response.text());
      return response.json();
    }
    for (const context of [sellerContext, buyerContext]) {
      await post(context, '/account/register', {email: randomUUID() + '@example.test', password: randomUUID()}, 200);
    }
    const name = 'Estúdio Social ' + locale;
    const listingName = 'Xícara Rosa ' + locale;
    const seller = await post(sellerContext, '/account/sell', {name, country: 'BR', city: 'João Pessoa', handmade: true}, 200);
    const studioId = 'shop-' + seller.seller.shop.handle;
    const buyer = await buyerContext.newPage();
    buyer.setDefaultTimeout(8000);
    await buyer.goto('/?view=studio&studio=' + studioId);
    await buyer.getByRole('button', {name: follow, exact: true}).click();
    await buyer.getByRole('button', {name: unfollow, exact: true}).waitFor();

    const item = await post(sellerContext, '/listings', {
      title: listingName, handmade: true, description: '', story: '', country: 'BR', city: 'João Pessoa', category: 'Cerâmica',
      price: 24.5, image: 'data:image/png;base64,iVBORw0KGgo=',
    }, 201);
    // The general catalog can still be stale when the followed-studio feed sees the publication.
    await buyer.route('**/api/listings', async route => {
      const response = await route.fetch();
      const items = await response.json();
      await route.fulfill({response, json: items.filter(listing => listing.id !== item.id)});
    });
    const [catalog] = await Promise.all([
      buyer.waitForResponse(response => response.url().endsWith('/api/listings')),
      buyer.goto('/?view=following'),
    ]);
    assert.equal((await catalog.json()).some(listing => listing.id === item.id), false);
    await buyer.getByRole('heading', {name: recent}).waitFor();
    await buyer.locator('.item-open').filter({hasText: listingName}).click();
    const dialog = buyer.getByRole('dialog');
    await dialog.getByRole('heading', {name: listingName}).waitFor();
    const [saved] = await Promise.all([
      buyer.waitForResponse(response => response.url().endsWith('/listings/' + item.id + '/favorite')),
      dialog.locator('.actions button[aria-pressed]').click(),
    ]);
    assert.equal(saved.status(), 200);
    await dialog.getByRole('button', {name: message, exact: true}).click();
    await dialog.getByLabel(kind).selectOption('offer');
    await dialog.getByLabel(amount).fill('20.50');
    await dialog.getByRole('button', {name: send, exact: true}).click();
    await dialog.getByRole('log').waitFor();
    await dialog.getByLabel(kind).selectOption('customization');
    await dialog.getByLabel(details).fill('AB');
    await dialog.getByRole('button', {name: send, exact: true}).click();
    await dialog.getByRole('log').getByText('AB', {exact: true}).waitFor();

    const sellerPage = await sellerContext.newPage();
    sellerPage.setDefaultTimeout(8000);
    await sellerPage.goto('/?view=messages');
    await sellerPage.getByRole('button', {name: new RegExp(listingName)}).click();
    await sellerPage.getByRole('button', {name: accept}).click();
    await sellerPage.getByRole('log').getByText(accepted, {exact: true}).waitFor();
    await buyer.goto('/?view=messages');
    await buyer.getByRole('button', {name: new RegExp(listingName)}).click();
    await buyer.getByRole('log').getByText(accepted, {exact: true}).waitFor();
    const {followers, listings} = await (await sellerContext.request.get('/api/seller/analytics')).json();
    assert.equal(followers, 1);
    assert.deepEqual(listings[item.id], {views: 1, favorites: 1});
    if (locale === 'en') {
      const conversation = buyer.getByRole('button', {name: new RegExp(listingName)});
      const messageText = 'Vou buscar no sábado.';
      const submitted = [];
      const retryStarted = Promise.withResolvers();
      const allowCommit = Promise.withResolvers();
      const committed = Promise.withResolvers();
      const release = Promise.withResolvers();
      const intercept = async route => {
        if (route.request().method() !== 'POST') return route.continue();
        submitted.push(route.request().postDataJSON().id);
        if (submitted.length === 2) {
          retryStarted.resolve();
          await allowCommit.promise;
          const response = await route.fetch();
          assert.equal(response.status(), 200);
          committed.resolve();
          await release.promise;
        }
        return route.fulfill({status: 503, json: {error: 'unavailable'}});
      };
      await buyer.route('**/api/messages/*', intercept);
      const messageField = buyer.getByRole('textbox', {name: 'Message', exact: true});
      await messageField.fill(messageText);
      await buyer.getByRole('button', {name: 'Send', exact: true}).click();
      await buyer.getByRole('button', {name: 'Try again', exact: true}).waitFor();
      await buyer.getByRole('button', {name: 'Back to conversations'}).click();
      await conversation.click();
      assert.equal(await messageField.inputValue(), messageText);
      try {
        await buyer.getByRole('button', {name: 'Try again', exact: true}).click();
        await retryStarted.promise;
        await buyer.getByRole('button', {name: 'Back to conversations'}).click();
        await conversation.click();
        await messageField.waitFor();
        assert.equal(await messageField.inputValue(), messageText);
        assert.equal(await messageField.isDisabled(), true);
        allowCommit.resolve();
        await committed.promise;
        await buyer.getByRole('button', {name: 'Back to conversations'}).click();
        await conversation.click();
        await buyer.getByRole('log').getByText(messageText, {exact: true}).waitFor();
        assert.equal(await messageField.inputValue(), '');
        assert.equal(submitted[0], submitted[1]);
        await sellerPage.reload();
        await sellerPage.getByRole('button', {name: new RegExp(listingName)}).click();
        await sellerPage.getByRole('log').getByText(messageText, {exact: true}).waitFor();
        assert.equal(await sellerPage.getByRole('log').getByText(messageText, {exact: true}).count(), 1);
      } finally {
        allowCommit.resolve();
        release.resolve();
      }
      await buyer.unroute('**/api/messages/*', intercept);
      await buyer.unroute('**/api/listings');

      const second = await post(buyerContext, '/account/register',
        {email: randomUUID() + '@example.test', password: randomUUID()}, 200);
      const [loadedFavorites] = await Promise.all([
        buyer.waitForResponse(response => response.url().endsWith('/api/favorites')),
        buyer.goto('/?view=saved'),
      ]);
      assert.deepEqual(await loadedFavorites.json(), {ids: []});
      await buyer.getByRole('heading', {name: 'Saved items', exact: true}).waitFor();
      assert.equal(await buyer.locator('.item-open').filter({hasText: listingName}).count(), 0);
      await Promise.all([
        buyer.waitForResponse(response => response.url().endsWith('/api/favorites')),
        buyer.goto('/?item=' + item.id),
      ]);
      const heart = buyer.getByRole('dialog').locator('.actions button[aria-pressed]');
      assert.equal(await heart.getAttribute('aria-pressed'), 'false');
      await buyer.route('**/api/listings/' + item.id + '/favorite', route => route.fulfill({status: 503}));
      await heart.click();
      await buyer.getByText('Could not sync favorites.').waitFor();
      assert.equal(await heart.getAttribute('aria-pressed'), 'false');
      const secondFavorites = await buyerContext.request.get('/api/favorites', {headers: {'X-Account-Id': second.user.id}});
      assert.deepEqual(await secondFavorites.json(), {ids: []});
      const sellerAnalytics = await sellerContext.request.get('/api/seller/analytics');
      assert.equal((await sellerAnalytics.json()).listings[item.id].favorites, 1);

      const guest = await browser.newPage({baseURL, locale});
      t.after(() => guest.context().close());
      await guest.addInitScript(() => Object.defineProperty(globalThis.crypto, 'randomUUID', {value: undefined}));
      const errors = [];
      guest.on('pageerror', error => errors.push(error.message));
      await guest.goto('/?item=' + item.id);
      const guestDialog = guest.getByRole('dialog');
      await guestDialog.getByRole('heading', {name: listingName}).waitFor({timeout: 5000});
      await guestDialog.getByRole('button', {name: 'Add to cart'}).click({timeout: 5000});
      assert.deepEqual(errors, []);
    }
  });
}
