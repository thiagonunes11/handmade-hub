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

let directory, api, server, browser, origin, ip = 0;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'handmade-restock-'));
  api = await createApi({HANDMADE_BACKEND: 'sqlite', HANDMADE_DB_PATH: join(directory, 'test.sqlite'), HANDMADE_TRUST_PROXY: '1'});
  server = express().use('/api', api.app).use(express.static('dist')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await server?.[Symbol.asyncDispose]();
  await api?.close();
  if (directory) await rm(directory, {recursive: true, force: true});
});

const copy = {
  'pt-BR': {bell: 'Notificações', back: 'voltou ao estoque.', view: 'Ver peça', sold: 'Esgotado', add: 'Adicionar ao carrinho', save: 'Salvar', empty: 'Você não tem notificações.', away: 'Esta peça não está disponível no momento.'},
  en: {bell: 'Notifications', back: 'is back in stock.', view: 'View item', sold: 'Sold out', add: 'Add to cart', save: 'Save', empty: 'You have no notifications.', away: 'This item is not available right now.'},
  es: {bell: 'Notificaciones', back: 'volvió a estar en stock.', view: 'Ver pieza', sold: 'Agotado', add: 'Añadir al carrito', save: 'Guardar', empty: 'No tienes notificaciones.', away: 'Esta pieza no está disponible en este momento.'},
};

async function openPage(t, locale, width) {
  const context = await browser.newContext({baseURL: origin, locale, viewport: {width, height: 850}, extraHTTPHeaders: {'X-Forwarded-For': '203.0.113.' + ++ip}});
  t.after(() => context.close());
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  return page;
}

// A fresh seller session with one listing. Returns helpers that change its stock.
async function sellerWith(t, title, fulfillment = {mode: 'ready', stock: 1}) {
  const seller = await openPage(t, 'pt-BR', 1440);
  const shop = {name: 'Loja ' + title, country: 'BR', city: 'João Pessoa', story: 'Teste', handmade: true};
  assert.equal((await seller.request.post('/api/account/register', {data: {email: randomUUID() + '@example.test', password: randomUUID()}})).status(), 200);
  assert.equal((await seller.request.post('/api/account/sell', {data: shop})).status(), 200);
  const created = await seller.request.post('/api/listings', {data: {
    ...shop, title, description: '', price: 18, category: 'Crochê', image: 'data:image/png;base64,iVBORw0KGgo=', fulfillment,
  }});
  assert.equal(created.status(), 201);
  const item = await created.json();
  const patch = async changes => assert.equal((await seller.request.patch('/api/seller/listings/' + item.id, {data: changes})).status(), 200);
  const vacation = async vacation => assert.equal(
    (await seller.request.patch('/api/seller/vacation', {data: {vacation}})).status(), 200);
  return {item, stock: availableStock => patch({availableStock}), pause: paused => patch({paused}), vacation};
}

const heart = (page, title) => page.getByRole('button', {name: new RegExp('^(Salvar|Save|Guardar) ' + title + '$')});
// Opening or returning to the app is what refreshes the catalog; a focus event is the same trigger.
const comeBack = async page => {
  const done = page.waitForResponse(response => response.url().endsWith('/api/listings'));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await done;
};
const bell = (page, locale) => page.getByRole('button', {name: copy[locale].bell, exact: true});
const unread = async page => (await page.locator('.notification-count:visible').allTextContents()).join();
const stored = page => page.evaluate(() => JSON.parse(localStorage.getItem('handmade-hub-demo-v1')));

test('desfavoritar numa aba interrompe o aviso de reposição em outra aba da mesma conta', async t => {
  const title = 'Peça removida em outra aba';
  const {item, stock} = await sellerWith(t, title);
  const a = await openPage(t, 'pt-BR', 390);
  const {user} = await (await a.request.post('/api/account/register', {
    data: {email: randomUUID() + '@example.test', password: randomUUID()},
  })).json();
  assert.equal((await a.request.put('/api/listings/' + item.id + '/favorite', {data: {saved: true}})).status(), 200);
  const b = await a.context().newPage();
  for (const page of [a, b]) {
    await page.goto('/?view=saved');
    await heart(page, title).waitFor();
  }
  await stock(0);
  await comeBack(a);
  await a.waitForFunction(({owner, id}) => JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).accountWatch[owner]?.seen[id] === 'out',
    {owner: user.id, id: item.id});

  await heart(b, title).click();
  await heart(b, title).waitFor({state: 'detached'});
  await heart(a, title).waitFor({state: 'detached'});
  await stock(2);
  const favorites = a.waitForResponse(response => response.url().endsWith('/api/favorites'));
  await comeBack(a);
  assert.deepEqual(await (await favorites).json(), {ids: []});
  const saved = await stored(a);
  assert.equal(saved.accountWatch[user.id].seen[item.id], undefined);
  assert.deepEqual(saved.accountWatch[user.id].notifications, []);
});

test('a loja em férias adia o aviso e remove o atalho de um aviso antigo', async t => {
  const title = 'Peça de uma loja em férias';
  const {item, stock, vacation} = await sellerWith(t, title);
  const buyer = await openPage(t, 'pt-BR', 390);
  await buyer.goto('/');
  await heart(buyer, title).click();
  await stock(0);
  await comeBack(buyer);
  await buyer.waitForFunction(id => JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).stockSeen[id] === 'out', item.id);

  await vacation(true);
  await stock(2);
  const previous = (await stored(buyer)).stockSeenAt;
  await comeBack(buyer);
  await buyer.waitForFunction(at => JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).stockSeenAt > at, previous);
  assert.equal((await stored(buyer)).stockSeen[item.id], 'out');
  assert.equal(await unread(buyer), '');
  await vacation(false);
  await comeBack(buyer);
  await buyer.locator('.notification-count:visible').waitFor();
  assert.equal(await unread(buyer), '1');

  await vacation(true);
  await comeBack(buyer);
  await bell(buyer, 'pt-BR').click();
  const notice = buyer.getByRole('listitem').filter({hasText: title});
  await notice.getByText('Esta peça não está disponível no momento.').waitFor();
  assert.equal(await notice.getByRole('button', {name: 'Ver peça'}).count(), 0);
});

for (const width of [1440, 390]) {
  for (const locale of ['pt-BR', 'en', 'es']) {
    test('aviso de reposição de peça salva em ' + locale + ' a ' + width + ' px', async t => {
      const text = copy[locale];
      const title = 'Peça reposição ' + locale + width;
      const {item, stock} = await sellerWith(t, title);
      const buyer = await openPage(t, locale, width);
      await buyer.goto('/');
      await buyer.locator('.item-open').filter({hasText: title}).waitFor();
      await heart(buyer, title).click();
      assert.equal(await unread(buyer), '');
      await stock(0);
      await comeBack(buyer);
      await buyer.waitForFunction(id => JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).stockSeen[id] === 'out', item.id);
      await buyer.goto('/?view=saved');
      await buyer.locator('.item').filter({hasText: title}).getByText(text.sold).waitFor();
      assert.equal(await unread(buyer), '');

      await stock(2);
      await comeBack(buyer);
      await buyer.locator('.notification-count:visible').waitFor();
      assert.equal(await unread(buyer), '1');
      assert.equal(await bell(buyer, locale).getAttribute('aria-describedby') !== null, true);
      if (width === 1440) {
        const account = await buyer.locator('.account-launch').boundingBox();
        const launch = await bell(buyer, locale).boundingBox();
        const language = await buyer.locator('.language-select').boundingBox();
        assert(account.x + account.width <= launch.x + 1 && launch.x + launch.width <= language.x + 1, 'sino entre Minha conta e idioma');
        assert(Math.abs((account.y + account.height / 2) - (launch.y + launch.height / 2)) < 6);
      } else {
        const language = await buyer.locator('.language-select').boundingBox();
        const launch = await bell(buyer, locale).boundingBox();
        assert(language.x + language.width <= launch.x + 1, 'sino à direita do idioma');
        assert(Math.abs((language.y + language.height / 2) - (launch.y + launch.height / 2)) < 6);
        assert(launch.x >= 0 && launch.x + launch.width <= 390, 'sino inteiro dentro da tela');
        assert.equal(await bell(buyer, locale).count(), 1);
        assert.equal(await buyer.locator('.mobile-nav .notification-launch, .mobile-nav .bell-icon').count(), 0);
        assert.equal(await buyer.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      }

      await bell(buyer, locale).focus();
      await buyer.keyboard.press('Enter');
      const panel = buyer.getByRole('dialog', {name: text.bell});
      await panel.getByText(title).waitFor();
      await panel.getByText(text.back).waitFor();
      assert.equal(await unread(buyer), '');
      await buyer.waitForFunction(() => JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).notifications.every(notice => notice.read));
      await buyer.keyboard.press('Escape');
      await panel.waitFor({state: 'hidden'});

      await buyer.reload();
      await buyer.locator('.item').filter({hasText: title}).waitFor();
      assert.equal(await unread(buyer), '');
      await bell(buyer, locale).click();
      await panel.getByText(title).waitFor();
      await panel.getByRole('button', {name: text.view}).click();
      await buyer.getByRole('button', {name: text.add}).click();
      assert.equal((await stored(buyer)).cart.some(line => line.id === item.id), true);
      assert.equal(await unread(buyer), '');
    });
  }
}

test('novo ciclo de esgotamento e reposição gera outro aviso e a contagem soma os não lidos', async t => {
  const title = 'Peça ciclos';
  const {stock} = await sellerWith(t, title);
  const buyer = await openPage(t, 'pt-BR', 1440);
  await buyer.goto('/');
  await heart(buyer, title).click();
  await stock(0);
  await comeBack(buyer);
  await stock(1);
  await comeBack(buyer);
  await buyer.locator('.notification-count:visible').waitFor();
  assert.equal(await unread(buyer), '1');
  await stock(0);
  await comeBack(buyer);
  assert.equal(await unread(buyer), '1');
  await stock(4);
  await comeBack(buyer);
  await buyer.locator('.notification-count:visible').filter({hasText: '2'}).waitFor();
  await bell(buyer, 'pt-BR').click();
  const panel = buyer.getByRole('dialog', {name: 'Notificações'});
  assert.equal(await panel.getByText('voltou ao estoque.').count(), 2);
  assert.equal(await unread(buyer), '');
  await buyer.waitForFunction(() => JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).notifications.every(notice => notice.read));
  await buyer.keyboard.press('Escape');
  assert.equal(await unread(buyer), '');
  // Out of stock again: the saved messages stay but no longer offer the product.
  await stock(0);
  await comeBack(buyer);
  await bell(buyer, 'pt-BR').click();
  await panel.getByText('Esta peça não está disponível no momento.').first().waitFor();
  assert.equal(await panel.getByRole('button', {name: 'Ver peça'}).count(), 0);
  await buyer.keyboard.press('Escape');
});

test('casos sem aviso: não salva, já disponível, saldo já positivo, catálogo com falha, ausente, desfavoritada, sob encomenda', async t => {
  const buyer = await openPage(t, 'pt-BR', 1440);
  const unsaved = await sellerWith(t, 'Peça não salva');
  const available = await sellerWith(t, 'Peça disponível', {mode: 'ready', stock: 3});
  const failing = await sellerWith(t, 'Peça com catálogo falho');
  const paused = await sellerWith(t, 'Peça pausada');
  const dropped = await sellerWith(t, 'Peça desfavoritada');
  const custom = await sellerWith(t, 'Peça sob encomenda', {mode: 'made', productionDays: 5, personalizationFeeCents: 0});
  await buyer.goto('/');
  for (const title of ['Peça disponível', 'Peça com catálogo falho', 'Peça pausada', 'Peça desfavoritada', 'Peça sob encomenda']) {
    await buyer.locator('.item-open').filter({hasText: title}).waitFor();
    await heart(buyer, title).click();
  }
  await unsaved.stock(0);
  await failing.stock(0);
  await paused.stock(0);
  await dropped.stock(0);
  await comeBack(buyer);
  await unsaved.stock(5);
  await available.stock(9);
  await comeBack(buyer);
  assert.equal(await unread(buyer), '');

  // A failing catalog is never read as zero or as stock.
  await failing.stock(2);
  await buyer.route('**/api/listings', route => route.fulfill({status: 503, json: {error: 'server_error'}}));
  await buyer.evaluate(() => window.dispatchEvent(new Event('focus')));
  await buyer.waitForResponse(response => response.url().endsWith('/api/listings') && response.status() === 503);
  assert.equal(await unread(buyer), '');
  await buyer.unroute('**/api/listings');

  // Paused means absent from the catalog: still no alert while it is hidden.
  await paused.pause(true);
  await paused.stock(3);
  await buyer.getByRole('button', {name: /Salvos/}).first().click();
  await heart(buyer, 'Peça desfavoritada').click();
  await dropped.stock(6);
  await comeBack(buyer);
  // The answer arrives before the app saves what it saw, so wait for the save instead of reading right away.
  await buyer.waitForFunction(() => JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).notifications.length > 0);
  assert.equal((await stored(buyer)).notifications.map(notice => notice.title).sort().join(), 'Peça com catálogo falho');
  assert.equal(await unread(buyer), '1');
});

test('uma segunda aba do mesmo navegador adota o aviso já lido', async t => {
  const title = 'Peça duas abas';
  const {stock} = await sellerWith(t, title);
  const first = await openPage(t, 'pt-BR', 1440);
  await first.goto('/');
  await heart(first, title).click();
  await stock(0);
  await comeBack(first);
  await stock(1);
  const second = await first.context().newPage();
  await second.goto('/');
  await second.locator('.notification-count:visible').waitFor();
  await bell(second, 'pt-BR').click();
  await second.getByRole('dialog', {name: 'Notificações'}).getByText(title).waitFor();
  await second.keyboard.press('Escape');
  await first.bringToFront();
  await first.waitForFunction(() => !document.querySelector('.notification-count'));
  assert.equal(await unread(first), '');
});

// Two tabs of one browser share the saved state. These helpers hold each real /api/listings answer after the server
// produced it, so a test decides in which order the tabs receive them (the stock in each answer is the stock at request time).
const until = async (condition, what) => {
  for (let attempt = 0; attempt < 120; attempt++) {
    if (await condition()) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.fail('tempo esgotado: ' + what);
};
const holdListings = async page => {
  const held = [];
  await page.route('**/api/listings', async route => {
    try {
      const response = await route.fetch();
      held.push(() => route.fulfill({response}));
    } catch {
      // The page gave up on this request.
    }
  });
  return {arrived: count => until(() => held.length >= count, 'respostas retidas'), release: index => held[index]()};
};
const requestStock = page => page.evaluate(() => window.dispatchEvent(new Event('focus')));
const watchRecord = page => stored(page).then(saved => Object.values(saved.accountWatch ?? {})[0] ?? {seen: saved.stockSeen, notifications: saved.notifications});
const soldOut = (page, title) => page.locator('.item').filter({hasText: title}).getByText(copy['pt-BR'].sold);

// Same browser, two tabs, one saved piece; as a visitor or signed in.
async function twoTabs(t, title, holder) {
  const first = await openPage(t, 'pt-BR', 1440);
  if (holder === 'conta') {
    assert.equal((await first.request.post('/api/account/register', {data: {email: randomUUID() + '@example.test', password: randomUUID()}})).status(), 200);
  }
  await first.goto('/');
  await first.locator('.item-open').filter({hasText: title}).waitFor();
  const saved = holder === 'conta' ? first.waitForResponse(response => response.url().includes('/favorite') && response.request().method() === 'PUT') : null;
  await heart(first, title).click();
  await saved;
  // The saved list shows the stock state of each piece, which is how the tests see which answer a tab applied.
  await first.goto('/?view=saved');
  await first.locator('.item').filter({hasText: title}).waitFor();
  const second = await first.context().newPage();
  second.setDefaultTimeout(8000);
  await second.goto('/?view=saved');
  await second.locator('.item').filter({hasText: title}).waitFor();
  return {first, second};
}

for (const holder of ['visitante', 'conta']) {
  test('resposta antiga atrasada de outra aba não desfaz a reposição nem duplica o aviso (' + holder + ')', async t => {
    const title = 'Peça corrida ' + holder;
    const {item, stock} = await sellerWith(t, title);
    const {first, second} = await twoTabs(t, title, holder);
    // The first tab sees the piece sold out; the second tab still shows the old, positive answer.
    await stock(0);
    await comeBack(first);
    await until(async () => (await watchRecord(first)).seen[item.id] === 'out', 'peça vista esgotada');
    const late = await holdListings(second);
    const fresh = await holdListings(first);
    await requestStock(second);
    await late.arrived(1);                 // answer with stock 0, produced now
    await stock(2);
    await requestStock(first);
    await fresh.arrived(1);                // answer with stock 2, produced later
    await fresh.release(0);
    await first.locator('.notification-count:visible').waitFor();
    await second.locator('.notification-count:visible').waitFor();   // the second tab adopted the saved notice
    assert.equal(await unread(first), '1');
    // The old answer reaches the second tab only now and shows it sold out, but cannot undo what was saved.
    await late.release(0);
    await soldOut(second, title).waitFor();
    const afterLate = await watchRecord(first);
    assert.equal(afterLate.seen[item.id], 'in');
    assert.equal(afterLate.notifications.length, 1);
    assert.equal(await unread(first), '1');
    // The next normal refresh must not announce the same restock again.
    await second.unroute('**/api/listings');
    await comeBack(second);
    await first.unroute('**/api/listings');
    await comeBack(first);
    const final = await watchRecord(first);
    assert.equal(final.seen[item.id], 'in');
    assert.equal(final.notifications.length, 1);
    assert.equal(await unread(first), '1');
    assert.equal(await unread(second), '1');
  });
}

test('duas respostas válidas simultâneas de duas abas geram um só aviso', async t => {
  const title = 'Peça simultânea';
  const {item, stock} = await sellerWith(t, title);
  const {first, second} = await twoTabs(t, title, 'visitante');
  await stock(0);
  await comeBack(first);
  await comeBack(second);
  await until(async () => (await watchRecord(first)).seen[item.id] === 'out', 'peça vista esgotada');
  await soldOut(first, title).waitFor();
  await soldOut(second, title).waitFor();
  const holdFirst = await holdListings(first);
  const holdSecond = await holdListings(second);
  await stock(2);
  await Promise.all([requestStock(first), requestStock(second)]);
  await Promise.all([holdFirst.arrived(1), holdSecond.arrived(1)]);
  await Promise.all([holdFirst.release(0), holdSecond.release(0)]);
  await first.locator('.notification-count:visible').waitFor();
  await second.locator('.notification-count:visible').waitFor();
  await until(async () => (await soldOut(first, title).count()) + (await soldOut(second, title).count()) === 0, 'as duas abas aplicaram a resposta');
  await first.unroute('**/api/listings');
  await second.unroute('**/api/listings');
  await comeBack(first);
  await comeBack(second);
  const record = await watchRecord(first);
  assert.equal(record.notifications.length, 1);
  assert.equal(await unread(first), '1');
  assert.equal(await unread(second), '1');
});

test('duas reposições de verdade vistas por duas abas geram dois avisos, um por reposição', async t => {
  const title = 'Peça duas reposições';
  const {item, stock} = await sellerWith(t, title);
  const {first, second} = await twoTabs(t, title, 'visitante');
  await stock(0);
  await comeBack(first);
  await stock(3);
  await comeBack(second);
  await first.locator('.notification-count:visible').waitFor();
  assert.equal(await unread(first), '1');
  await stock(0);
  await comeBack(first);
  await until(async () => (await watchRecord(second)).seen[item.id] === 'out', 'segundo esgotamento visto');
  await stock(2);
  await comeBack(second);
  await first.locator('.notification-count:visible').filter({hasText: '2'}).waitFor();
  await second.locator('.notification-count:visible').filter({hasText: '2'}).waitFor();
  assert.equal((await watchRecord(first)).notifications.length, 2);
});

test('sino cabe a 320 px e o seletor de idioma segue funcional', async t => {
  const page = await openPage(t, 'pt-BR', 320);
  await page.goto('/');
  await page.getByLabel('Idioma').selectOption('en');
  await bell(page, 'en').waitFor();
  const launch = await bell(page, 'en').boundingBox();
  const language = await page.locator('.language-select').boundingBox();
  assert(language.x + language.width <= launch.x + 1 && launch.x + launch.width <= 320);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en');
});

test('sem avisos o painel diz isso e o contador não aparece', async t => {
  const page = await openPage(t, 'en', 390);
  await page.goto('/');
  await bell(page, 'en').click();
  await page.getByRole('dialog', {name: 'Notifications'}).getByText('You have no notifications.').waitFor();
  assert.equal(await unread(page), '');
});

test('o aviso de reposição é da conta que salvou a peça e não aparece para outra conta do mesmo navegador', async t => {
  const title = 'Peça duas contas';
  const {item, stock} = await sellerWith(t, title);
  const page = await openPage(t, 'pt-BR', 1440);
  const emailA = randomUUID() + '@example.test', passwordA = randomUUID();
  const emailB = randomUUID() + '@example.test', passwordB = randomUUID();
  const credentials = {A: {email: emailA, password: passwordA}, B: {email: emailB, password: passwordB}};
  assert.equal((await page.request.post('/api/account/register', {data: credentials.A})).status(), 200);
  await page.goto('/');
  const saved = page.waitForResponse(response => response.url().includes('/favorite') && response.request().method() === 'PUT');
  await page.locator('.item-open').filter({hasText: title}).waitFor();
  await heart(page, title).click();
  assert.equal((await saved).status(), 200);
  await stock(0);
  await comeBack(page);
  await page.waitForFunction(id => Object.values(JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).accountWatch ?? {}).some(watch => watch.seen[id] === 'out'), item.id);
  await stock(2);
  await comeBack(page);
  await page.locator('.notification-count:visible').waitFor();
  assert.equal(await unread(page), '1');
  const local = await stored(page);
  assert.deepEqual(local.notifications, []);
  assert.deepEqual(local.stockSeen, {});

  // Another account in the same browser sees neither the notice nor the saved piece.
  assert.equal((await page.request.post('/api/account/logout')).status(), 200);
  assert.equal((await page.request.post('/api/account/register', {data: credentials.B})).status(), 200);
  await page.reload();
  await page.locator('.item-open').filter({hasText: title}).waitFor();
  assert.equal(await unread(page), '');
  await bell(page, 'pt-BR').click();
  await page.getByRole('dialog', {name: 'Notificações'}).getByText('Você não tem notificações.').waitFor();
  await page.keyboard.press('Escape');
  await stock(0);
  await comeBack(page);
  await stock(3);
  await comeBack(page);
  assert.equal(await unread(page), '');

  // Signed out: the guest record is empty too.
  assert.equal((await page.request.post('/api/account/logout')).status(), 200);
  await page.reload();
  await page.locator('.item-open').filter({hasText: title}).waitFor();
  assert.equal(await unread(page), '');

  // The first account gets its own notice back.
  assert.equal((await page.request.post('/api/account/login', {data: credentials.A})).status(), 200);
  await page.reload();
  await page.locator('.notification-count:visible').waitFor();
  assert.equal(await unread(page), '1');
  await bell(page, 'pt-BR').click();
  await page.getByRole('dialog', {name: 'Notificações'}).getByText(title).waitFor();
});

for (const width of [1440, 390]) {
  for (const locale of ['pt-BR', 'es']) {
    test('o sino também fica no painel do vendedor e Ver peça volta à vitrine em ' + locale + ' a ' + width + ' px', async t => {
      const text = copy[locale];
      const title = 'Peça painel ' + locale + width;
      const {item, stock} = await sellerWith(t, title);
      // This account owns a shop of its own and saves the piece of another seller as a buyer.
      const page = await openPage(t, locale, width);
      assert.equal((await page.request.post('/api/account/register', {data: {email: randomUUID() + '@example.test', password: randomUUID()}})).status(), 200);
      assert.equal((await page.request.post('/api/account/sell', {data: {name: 'Loja do comprador ' + width + locale, country: 'BR', city: 'João Pessoa', story: 'Teste', handmade: true}})).status(), 200);
      await page.goto('/');
      const saved = page.waitForResponse(response => response.url().includes('/favorite') && response.request().method() === 'PUT');
      await page.locator('.item-open').filter({hasText: title}).waitFor();
      await heart(page, title).click();
      assert.equal((await saved).status(), 200);
      await stock(0);
      await comeBack(page);
      await page.waitForFunction(id => Object.values(JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).accountWatch ?? {}).some(watch => watch.seen[id] === 'out'), item.id);
      await stock(2);
      await comeBack(page);
      await page.locator('.notification-count:visible').waitFor();
      assert.equal(await unread(page), '1');

      await page.getByRole('button', {name: /^(Vender|Sell)$/}).click();
      await page.locator('.top--seller').waitFor();
      assert.equal(await page.locator('.mobile-nav').count(), 0);
      assert.equal(await bell(page, locale).count(), 1);
      assert.equal(await unread(page), '1');
      const launch = await bell(page, locale).boundingBox();
      const language = await page.locator('.language-select').boundingBox();
      if (width === 1440) assert(launch.x + launch.width <= language.x + 1, 'sino antes do idioma');
      else assert(language.x + language.width <= launch.x + 1, 'sino à direita do idioma');
      assert(Math.abs((language.y + language.height / 2) - (launch.y + launch.height / 2)) < 6);
      assert(launch.x >= 0 && launch.x + launch.width <= width, 'sino inteiro dentro da tela');
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);

      // Open, read, close.
      await bell(page, locale).focus();
      await page.keyboard.press('Enter');
      const panel = page.getByRole('dialog', {name: text.bell});
      await panel.getByText(title).waitFor();
      await panel.getByText(text.back).waitFor();
      assert.equal(await unread(page), '');
      await page.waitForFunction(() => Object.values(JSON.parse(localStorage.getItem('handmade-hub-demo-v1')).accountWatch).every(watch => watch.notifications.every(notice => notice.read)));
      await page.keyboard.press('Escape');
      await panel.waitFor({state: 'hidden'});
      await page.locator('.top--seller').waitFor();
      assert.equal(await unread(page), '');

      // A notice stays readable after a reload and still offers the piece.
      await page.reload();
      await page.locator('.top--seller').waitFor();
      await bell(page, locale).click();
      await panel.getByText(title).waitFor();
      await panel.getByRole('button', {name: text.view}).click();
      await page.getByRole('button', {name: text.add}).waitFor();
      assert.equal(await page.locator('.top--seller').count(), 0, 'Ver peça sai do painel do vendedor');
      assert.equal(await page.locator('.mobile-nav').count(), 1);
      assert.equal((await stored(page)).role, 'buyer');
      assert.equal(await unread(page), '');
    });
  }
}
