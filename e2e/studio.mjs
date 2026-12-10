import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import express from 'express';
import { chromium } from 'playwright';
import { createApi } from '../server/api.js';
import { startBackend } from '../testkit/backend.mjs';

let backend, api, server, browser, origin;

// No Supabase the API stores a photo in the Storage bucket and serves its public URL, not the data URL that was sent.
// Returns the data URL when the stored object holds exactly those bytes, and the value untouched otherwise.
async function same(value, dataUrl) {
  if (typeof value !== 'string' || !value.startsWith('http')) return value;
  const stored = Buffer.from(await (await fetch(value)).arrayBuffer());
  return stored.equals(Buffer.from(dataUrl.split(',')[1], 'base64')) ? dataUrl : value;
}
// A saved photo is either a data URL or a public Storage URL that serves a non-empty image.
async function photoOf(value) {
  if (typeof value !== 'string' || !value.startsWith('http')) return value;
  const response = await fetch(value);
  const bytes = Buffer.from(await response.arrayBuffer());
  return response.ok && bytes.length > 0 ? 'data:' + response.headers.get('content-type') : value;
}
const studio = '/?view=studio&studio=maker-BR-Trama%20Carioca';

test('o coração e o link compartilhável funcionam no detalhe da peça', async t => {
  const page = await openPage(t, 'pt-BR', 390);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {value: async data => { window.sharedListing = data; }});
  });
  await page.goto('/');
  const item = 'Bolsa pequena Arpoador';
  await page.locator('.item-open').filter({hasText: item}).click();
  const dialog = page.getByRole('dialog');
  const save = dialog.getByRole('button', {name: 'Salvar ' + item});
  await save.click();
  assert.equal(await save.getAttribute('aria-pressed'), 'true');
  await dialog.getByRole('button', {name: 'Compartilhar peça'}).click();
  const shared = await page.evaluate(() => window.sharedListing);
  assert.equal(shared.title, item);
  const recipient = await openPage(t, 'en', 1440);
  await recipient.goto(shared.url);
  await recipient.getByRole('dialog').getByRole('heading', {name: 'Arpoador Crochet Pouch'}).waitFor();
  await recipient.getByRole('dialog').getByRole('button', {name: 'Close', exact: true}).click();
  await recipient.waitForURL(url => !url.searchParams.has('item'));
  await dialog.getByRole('button', {name: 'Fechar', exact: true}).click();
  await page.getByRole('button', {name: 'Salvos'}).click();
  await page.locator('.item-open').filter({hasText: item}).waitFor();
});

test('criar conta abre o catálogo e Vender abre o cadastro curto da loja', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.46'});
  await page.goto('/?view=account');
  await page.getByRole('button', {name: 'Criar conta'}).click();
  await page.getByLabel('E-mail').fill(randomUUID() + '@example.test');
  await page.getByLabel('Senha', {exact: true}).fill(randomUUID());
  await page.getByRole('button', {name: 'Criar conta'}).click();
  await page.getByRole('searchbox').waitFor();
  assert.equal(new URL(page.url()).searchParams.get('view'), null);
  await page.getByRole('button', {name: 'Vender', exact: true}).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Nome da loja').fill('Ateliê de um passo');
  await dialog.getByLabel('Vou vender peças feitas por mim.').check();
  await dialog.getByRole('button', {name: 'Abrir loja', exact: true}).click();
  await dialog.getByRole('heading', {name: 'Sua loja está aberta'}).waitFor();
  await dialog.getByRole('button', {name: 'Anunciar a primeira peça'}).click();
  assert.equal(await dialog.getByLabel('Quantidade em estoque').inputValue(), '1');
});

before(async () => {
  backend = await startBackend();
  api = await createApi({...backend.env, HANDMADE_TRUST_PROXY: '1'});
  server = express().use('/api', api.app).use(express.static('dist')).listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = await chromium.launch();
  const order = await fetch(origin + '/api/orders', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({
      id: randomUUID(), token: randomBytes(32).toString('hex'), country: 'BR',
      address: {name: 'Visitante', street: 'Rua Um, 2', city: 'Rio de Janeiro', postalCode: '20000-000'},
      items: [{id: '2', quantity: 1, personalization: ''}],
    }),
  });
  assert.equal(order.status, 201);
});

after(async () => {
  await browser?.close();
  await server?.[Symbol.asyncDispose]();
  await api?.close();
});

async function openPage(t, locale, width, extraHTTPHeaders) {
  const page = await browser.newPage({baseURL: origin, locale, viewport: {width, height: 850}, extraHTTPHeaders});
  t.after(() => page.context().close());
  page.setDefaultTimeout(8000);
  return page;
}

for (const width of [390, 1440]) {
  for (const [locale, sold, add, link, category] of [
    ['pt-BR', 'Esgotado', 'Adicionar ao carrinho', 'Ver ateliê', 'Crochê'],
    ['en', 'Sold out', 'Add to cart', 'View studio', 'Crochet'],
    ['es', 'Agotado', 'Añadir al carrito', 'Ver taller', 'Crochet'],
  ]) {
    test('vitrine, estoque, salvos e carrinho em ' + locale + ' a ' + width + ' px', async t => {
      const page = await openPage(t, locale, width);
      await page.goto('/');
      const ipanema = page.locator('article').filter({hasText: 'Ipanema'});
      const arpoador = page.locator('.item-open').filter({hasText: 'Arpoador'});
      await arpoador.waitFor();
      await ipanema.waitFor({state: 'detached'});
      await page.locator('.location').click();
      await page.locator('dialog select[name="city"]').selectOption('Rio de Janeiro');
      await page.locator('dialog button[type="submit"]').click();
      await page.locator('.filter-button').click();
      await page.locator('dialog input[type="number"]').first().fill('10');
      await page.locator('dialog button[type="submit"]').click();
      const search = page.getByRole('searchbox');
      await search.fill('Arpoador');
      const crochet = page.getByRole('button', {name: category, exact: true});
      await crochet.click();
      await arpoador.press('Enter');
      await page.getByRole('link', {name: link}).press('Enter');
      assert.equal(page.url(), origin + studio);
      await page.waitForFunction(() => document.activeElement === document.querySelector('.studio-heading h1'));
      await page.keyboard.press('Tab');
      assert(await page.locator('.studio-rating').evaluate(button => button === document.activeElement));
      await page.locator('.studio-profile a').click();
      await search.waitFor();
      assert.equal(await search.inputValue(), 'Arpoador');
      assert.equal(await crochet.getAttribute('aria-pressed'), 'true');
      assert.equal(await page.locator('.location-label').innerText(), 'Rio de Janeiro, BR');
      await page.locator('.filter-button').click();
      assert.equal(await page.locator('dialog input[type="number"]').first().inputValue(), '10');
      await page.keyboard.press('Escape');
      await page.goBack();
      assert.equal(page.url(), origin + studio);
      await page.goForward();
      assert.equal(await search.inputValue(), 'Arpoador');
      await page.goBack();
      await page.reload();
      await ipanema.getByText(sold, {exact: true}).waitFor();
      await ipanema.locator('.heart').click();
      await ipanema.locator('.item-open').click();
      await page.locator('dialog').getByText(sold, {exact: true}).waitFor();
      assert.equal(await page.getByRole('button', {name: add}).count(), 0);
      assert.equal(await page.getByRole('link', {name: link}).count(), 0);
      await page.keyboard.press('Escape');
      await arpoador.click();
      assert.equal(await page.getByRole('link', {name: link}).count(), 0);
      await page.getByRole('button', {name: add}).click();
      await page.goto('/?view=cart');
      await page.locator('.commerce-card').filter({hasText: 'Arpoador'}).waitFor();
      await page.goto('/?view=saved');
      await ipanema.getByText(sold, {exact: true}).waitFor();
      await page.goto('/?view=studio&studio=invalid');
      await page.locator('.studio-profile h1').waitFor();
      await page.locator('.studio-profile a').click();
      await page.getByRole('searchbox').waitFor();
    });
  }
}

test('publicação e edição de avaliação atualizam o total e a média em outra sessão', async t => {
  const guest = await openPage(t, 'pt-BR', 390);
  await guest.clock.install();
  const registration = await guest.request.post('/api/account/register', {data: {
    email: 'leitora@example.test', password: randomUUID(),
  }});
  assert.equal(registration.status(), 200);
  assert.equal((await guest.request.put('/api/account/profile', {data: {firstName: 'Leitora', lastName: 'Teste'}})).status(), 200);
  await guest.goto(studio);
  const badge = guest.locator('.studio-rating');
  await badge.filter({hasText: '(0)'}).click();
  const draftComment = guest.getByLabel('Comentário (opcional)');
  const draftStars = guest.getByRole('radio', {name: '3 / 5', exact: true});
  await draftComment.fill('Comentário em edição');
  await draftStars.check();
  const author = await openPage(t, 'pt-BR', 1440);
  await author.clock.install();
  await author.goto(studio);
  await author.locator('.studio-rating').click();
  await author.getByRole('button', {name: 'Entrar para avaliar'}).click();
  await author.getByRole('button', {name: 'Criar conta'}).click();
  await author.getByLabel('E-mail').fill('compradora@example.test');
  await author.getByLabel('Senha', {exact: true}).fill(randomUUID());
  await author.getByRole('button', {name: 'Criar conta'}).click();
  assert.equal(await author.getByLabel('Nome público').count(), 0);
  await author.getByText('Adicione seu nome e sobrenome no perfil para avaliar.').waitFor();
  await author.getByRole('button', {name: 'Editar perfil'}).click();
  await author.getByLabel('Nome', {exact: true}).fill('Compradora');
  await author.getByLabel('Sobrenome').fill('Teste');
  await author.getByLabel('Telefone (opcional)').fill('+55 21 99999-0000');
  await author.getByRole('button', {name: 'Salvar perfil'}).click();
  await author.getByText('Compradora Teste').waitFor();
  await author.goto(studio);
  await author.locator('.studio-rating').click();
  await author.getByRole('radio', {name: '4,5 / 5', exact: true}).check();
  await author.getByLabel('Comentário (opcional)').fill('Gostei da trama.');
  await author.getByRole('button', {name: 'Salvar avaliação'}).click();
  await author.locator('.studio-reviews li').getByText('Gostei da trama.').waitFor();
  assert.match(await author.locator('.studio-reviews li').innerText(), /Compradora Teste/);
  await guest.clock.fastForward(31000);
  await guest.locator('.studio-reviews li').getByText('Gostei da trama.').waitFor();
  assert.equal(await draftComment.inputValue(), 'Comentário em edição');
  assert(await draftStars.isChecked());
  const reviewsPath = '/api/studios/maker-BR-Trama%20Carioca/reviews';
  const captured = Promise.withResolvers();
  const release = Promise.withResolvers();
  await author.route('**' + reviewsPath, async route => {
    if (route.request().method() !== 'GET') return route.continue();
    const oldResult = await route.fetch();
    captured.resolve();
    await release.promise;
    await route.fulfill({response: oldResult});
  });
  await author.clock.fastForward(31000);
  await captured.promise;
  const delayedResponse = author.waitForResponse(response =>
    response.url().endsWith(reviewsPath) && response.request().method() === 'GET');
  try {
    await author.getByRole('button', {name: 'Editar avaliação'}).click();
    await author.getByRole('radio', {name: '5 / 5', exact: true}).check();
    await author.getByLabel('Comentário (opcional)').fill('Avaliação editada');
    await author.getByRole('button', {name: 'Salvar avaliação'}).click();
    await author.locator('.studio-reviews li').getByText('Avaliação editada').waitFor();
  } finally {
    release.resolve();
  }
  await (await delayedResponse).finished();
  await author.clock.runFor(100);
  assert.match(await author.locator('.studio-reviews li').innerText(), /Avaliação editada/);
  await guest.clock.fastForward(31000);
  await guest.locator('.studio-reviews li').getByText('Avaliação editada').waitFor();
  assert.equal(await guest.locator('.studio-reviews li').count(), 1);
  await guest.keyboard.press('Escape');
  await badge.filter({hasText: '★ 5 (1)'}).waitFor();
});

test('link da loja mantém perfil e avaliações após renomear e separa o ateliê demo homônimo', async t => {
  const page = await openPage(t, 'pt-BR', 390);
  const request = page.request;
  const shop = {name: 'Trama Carioca', country: 'BR', city: 'João Pessoa', story: 'Nossa história', handmade: true};
  const account = await request.post('/api/account/register', {data: {email: 'atelier@example.test', password: randomUUID()}});
  assert.equal(account.status(), 200);
  assert.equal((await request.post('/api/account/sell', {data: shop})).status(), 200);
  const response = await request.post('/api/listings', {data: {
    ...shop, title: 'Peça da loja cadastrada', description: '', price: 18, category: 'Crochê',
    image: 'data:image/png;base64,iVBORw0KGgo=', fulfillment: {mode: 'ready', stock: 1},
  }});
  assert.equal(response.status(), 201);
  const item = await response.json();
  assert.equal((await request.put('/api/account/profile', {data: {firstName: 'Conta', lastName: 'de teste'}})).status(), 200);
  const review = await request.put('/api/studios/shop-' + item.shopId + '/reviews', {data: {
    stars: 3, author: 'Conta de teste', comment: 'Avaliação da loja cadastrada',
  }});
  assert.equal(review.status(), 200);
  const guest = await openPage(t, 'pt-BR', 390);
  await guest.goto('/');
  await guest.locator('.item-open').filter({hasText: item.title}).click();
  await guest.getByRole('link', {name: 'Ver ateliê'}).click();
  const share = guest.url();
  assert(share.includes('shop-' + item.shopId));
  await guest.locator('.studio-rating').filter({hasText: '★ 3 (1)'}).waitFor();
  for (const width of [390, 1440]) {
    for (const [locale, loading, error, retry, empty] of [
      ['pt-BR', 'Carregando peças…', 'Não foi possível carregar as peças.', 'Tentar novamente', 'Este ateliê ainda não tem peças na vitrine.'],
      ['en', 'Loading items…', 'Could not load the items.', 'Try again', 'This studio has no items on display yet.'],
      ['es', 'Cargando piezas…', 'No se pudieron cargar las piezas.', 'Volver a intentar', 'Este taller aún no tiene piezas en su catálogo.'],
    ]) {
      const visitor = await openPage(t, locale, width);
      const failure = Promise.withResolvers();
      await visitor.route('**/api/listings', async route => {
        await failure.promise;
        await route.fulfill({status: 503, json: {error: 'server_error'}});
      }, {times: 3});
      try {
        await visitor.goto(share);
        await visitor.getByRole('heading', {name: shop.name, exact: true}).waitFor();
        await visitor.getByText(loading).waitFor();
        assert.equal(await visitor.getByText(empty).count(), 0);
      } finally {
        failure.resolve();
      }
      await visitor.getByRole('alert').getByText(error).waitFor();
      assert.equal(await visitor.getByText(empty).count(), 0);
      await visitor.locator('.studio-rating').filter({hasText: '★ 3 (1)'}).waitFor();
      await visitor.getByRole('button', {name: retry, exact: true}).click();
      await visitor.locator('.item-open').filter({hasText: item.title}).waitFor();
      assert.equal(visitor.url(), share);
      assert.equal(await visitor.getByText(error).count(), 0);
    }
  }
  assert.equal(await guest.locator('.item-open').count(), 1);
  assert.equal((await request.post('/api/account/sell', {data: {...shop, name: 'Loja renomeada', story: 'Nova história'}})).status(), 200);
  await guest.goto(share);
  await guest.getByRole('heading', {name: 'Loja renomeada'}).waitFor();
  await guest.getByText('Nova história').waitFor();
  await guest.locator('.studio-rating').click();
  await guest.getByText('Avaliação da loja cadastrada').waitFor();
  assert.equal((await request.patch('/api/seller/listings/' + item.id, {data: {paused: true}})).status(), 200);
  await guest.goto(share);
  await guest.getByRole('heading', {name: 'Loja renomeada'}).waitFor();
  await guest.getByText('Este ateliê ainda não tem peças na vitrine.').waitFor();
  await guest.locator('.studio-rating').click();
  await guest.getByText('Avaliação da loja cadastrada').waitFor();
  await page.goto(share);
  await page.getByText('Este ateliê ainda não tem peças na vitrine.').waitFor();
  await page.locator('.studio-rating').click();
  await page.getByText('Você já avaliou este ateliê.', {exact: false}).waitFor();
  assert.equal(await page.getByLabel('Comentário (opcional)').count(), 0);
  await page.getByRole('button', {name: 'Editar avaliação'}).click();
  const comment = page.getByLabel('Comentário (opcional)');
  await comment.fill('Rascunho durante a atualização');
  const profilePath = '**/api/studios/shop-' + item.shopId;
  await page.route(profilePath, route => route.fulfill({status: 503, json: {error: 'server_error'}}), {times: 1});
  const recovered = page.waitForResponse(response => response.url().endsWith('/api/studios/shop-' + item.shopId) && response.ok());
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await recovered;
  assert.equal(await comment.inputValue(), 'Rascunho durante a atualização');
  assert.equal(await page.getByRole('button', {name: 'Tentar novamente', includeHidden: true}).count(), 0);
  await page.keyboard.press('Escape');
  await page.getByRole('heading', {name: 'Loja renomeada'}).waitFor();
  await guest.goto(studio);
  await guest.getByRole('heading', {name: 'Trama Carioca'}).waitFor();
  assert.equal(await guest.locator('.item-open').filter({hasText: item.title}).count(), 0);
});

test('vendedores antigos homônimos têm páginas e avaliações próprias antes e depois de abrir loja', async t => {
  const seller = await openPage(t, 'pt-BR', 1440);
  const other = await openPage(t, 'pt-BR', 1440);
  const shop = {maker: 'Trama Carioca', country: 'BR', city: 'Rio de Janeiro', story: 'História legada'};
  async function publishLegacy(client, title, email) {
    const registration = await client.post('/api/account/register', {data: {email, password: randomUUID()}});
    assert.equal(registration.status(), 200);
    const {user} = await registration.json();
    assert.equal((await client.put('/api/account/profile', {data: {firstName: 'Pessoa', lastName: 'de teste'}})).status(), 200);
    await backend.query('UPDATE handmade.account_profiles SET can_sell = 1 WHERE account_id = $1', [user.id]);
    const listing = await client.post('/api/listings', {data: {
      ...shop, title, description: '', price: 20, category: 'Crochê', image: 'data:image/png;base64,iVBORw0KGgo=',
    }});
    assert.equal(listing.status(), 201);
    const piece = await listing.json();
    assert.match(piece.shopId, /^[a-z0-9]{12}$/);
    assert(!JSON.stringify(piece).includes(user.id));
    return piece;
  }

  const first = await publishLegacy(seller.request, 'Primeira peça legada', 'legado1@example.test');
  const second = await publishLegacy(other.request, 'Segunda peça legada', 'legado2@example.test');
  const reviews = item => '/api/studios/shop-' + item.shopId + '/reviews';
  const save = await other.request.put(reviews(first), {data: {stars: 4, author: 'Pessoa compradora', comment: 'Avaliação legada'}});
  assert.equal(save.status(), 200);
  const guest = await openPage(t, 'pt-BR', 390);
  await guest.goto('/');
  await guest.locator('.item-open').filter({hasText: first.title}).click();
  await guest.getByRole('link', {name: 'Ver ateliê'}).click();
  const share = guest.url();
  await guest.locator('.studio-rating').filter({hasText: '★ 4 (1)'}).waitFor();
  assert.equal(await guest.locator('.item-open').count(), 1);
  const unrelated = await guest.request.get(reviews(second));
  assert.deepEqual(await unrelated.json(), {average: null, reviews: []});
  const demo = await guest.request.get('/api/studios/maker-BR-Trama%20Carioca/reviews');
  assert.equal((await demo.json()).reviews.some(review => review.comment === 'Avaliação legada'), false);
  const opened = await seller.request.post('/api/account/sell', {data: {...shop, name: 'Loja do primeiro vendedor', handmade: true}});
  assert.equal(opened.status(), 200);
  await guest.goto(share);
  await guest.getByRole('heading', {name: 'Loja do primeiro vendedor'}).waitFor();
  await guest.locator('.studio-rating').filter({hasText: '★ 4 (1)'}).waitFor();
});

test('ateliê salvo no navegador abre localmente e respeita o histórico', async t => {
  const page = await openPage(t, 'pt-BR', 390);
  const sample = (await (await page.request.get('/api/listings')).json())[0];
  const local = {...sample, id: 'local-1', maker: 'Ateliê local', title: 'Peça local', translations: null};
  await page.addInitScript(item => localStorage.setItem('handmade-hub-demo-v1',
    JSON.stringify({items: [item], favorites: [item.id]})), local);
  await page.route('**/api/listings', route => route.fulfill({status: 503, json: {error: 'server_error'}}));
  await page.goto('/?view=saved');
  await page.locator('.item-open').click();
  const dialog = page.getByRole('dialog');
  assert.equal(await dialog.getByRole('link', {name: 'Ver ateliê'}).count(), 0);
  await dialog.getByRole('button', {name: 'Ver ateliê'}).click();
  const heading = page.getByRole('heading', {name: local.maker, exact: true});
  await heading.waitFor();
  await page.locator('.item-open').filter({hasText: local.title}).waitFor();
  assert.equal(page.url(), origin + '/?view=saved');
  await page.goBack();
  await page.locator('.item-open').waitFor();
  assert.equal(await heading.count(), 0);
  await page.goForward();
  await heading.waitFor();
});

async function createStudio(request, name) {
  const signup = await request.post('/api/account/register', {data: {
    email: randomUUID() + '@example.test', password: randomUUID(),
  }});
  assert.equal(signup.status(), 200);
  const {user} = await signup.json();
  assert.equal((await request.put('/api/account/profile', {data: {firstName: 'Pessoa', lastName: 'de teste'}})).status(), 200);
  const shop = {name, country: 'BR', city: 'João Pessoa', story: '', handmade: true};
  const opened = await request.post('/api/account/sell', {data: shop});
  assert.equal(opened.status(), 200);
  const {handle} = (await opened.json()).seller.shop;
  assert.match(handle, /^[a-z0-9]{12}$/);
  return {path: '/api/studios/shop-' + handle, url: '/?view=studio&studio=shop-' + handle, legacyPath: '/api/studios/shop-' + user.id};
}

test('resposta atrasada de A preserva o perfil e as avaliações de B', async t => {
  const page = await openPage(t, 'pt-BR', 390);
  const seller = await openPage(t, 'pt-BR', 1440);
  const a = await createStudio(seller.request, 'Cerâmica Aurora');
  const b = await createStudio(page.request, 'Bordados Brisa');
  const listing = await seller.request.post('/api/listings', {data: {
    country: 'BR', city: 'João Pessoa', handmade: true, title: 'Vaso Aurora', description: '', price: 18, category: 'Cerâmica',
    image: 'data:image/png;base64,iVBORw0KGgo=', fulfillment: {mode: 'ready', stock: 1},
  }});
  assert.equal(listing.status(), 201);
  for (const [shop, comment] of [[a, 'Comentário da Aurora'], [b, 'Comentário da Brisa']]) {
    assert.equal((await page.request.put(shop.path + '/reviews', {data: {
      author: 'Visitante', stars: 4, comment,
    }})).status(), 200);
  }
  await page.goto(b.url);
  const heading = page.getByRole('heading', {name: 'Bordados Brisa', exact: true});
  await heading.waitFor();
  await page.getByRole('link', {name: 'Voltar ao catálogo'}).click();
  await page.locator('.item-open').filter({hasText: 'Vaso Aurora'}).click();
  await page.getByRole('link', {name: 'Ver ateliê'}).click();
  await page.locator('.studio-rating').click();
  await page.getByRole('button', {name: 'Editar avaliação'}).click();
  const comment = page.getByLabel('Comentário (opcional)');
  await comment.fill('Rascunho exclusivo da Aurora');
  const release = Promise.withResolvers();
  const delivered = Promise.withResolvers();
  await page.route('**' + a.path, async route => {
    try {
      const response = await route.fetch();
      await release.promise;
      await route.fulfill({response});
    } finally {
      delivered.resolve();
    }
  });
  const writePath = a.path + '/reviews';
  await page.route('**' + writePath, async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({response});
  });
  const write = page.waitForRequest(request => request.url().endsWith(writePath) && request.method() === 'PUT');
  const saved = page.waitForResponse(response => response.url().endsWith(writePath) && response.request().method() === 'PUT');
  await page.getByRole('button', {name: 'Salvar avaliação'}).click();
  await write;
  const pending = page.waitForRequest('**' + a.path);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  try {
    await pending;
    await page.goBack();
    await page.getByRole('searchbox').waitFor();
    await page.goBack();
    await heading.waitFor();
    await page.locator('.studio-rating').click();
    await page.getByRole('listitem').getByText('Comentário da Brisa', {exact: true}).waitFor();
  } finally {
    release.resolve();
  }
  await delivered.promise;
  await (await saved).finished();
  assert.equal((await (await page.request.get(writePath)).json()).reviews[0].comment, 'Rascunho exclusivo da Aurora');
  await page.getByRole('button', {name: 'Editar avaliação'}).click();
  assert.equal(await comment.inputValue(), 'Comentário da Brisa');
  assert.equal(await page.getByText('Comentário da Aurora', {exact: true}).count(), 0);
  await page.keyboard.press('Escape');
  assert.equal(await heading.count(), 1);
  assert.equal(page.url(), origin + b.url);
});

test('primeira visita recupera perfil e peças e só oferece nova tentativa após falha persistente', async t => {
  const page = await openPage(t, 'pt-BR', 1440);
  const shop = await createStudio(page.request, 'Ateliê sem peças');
  const retry = page.getByRole('button', {name: 'Tentar novamente', exact: true});
  const empty = page.getByText('Este ateliê ainda não tem peças na vitrine.');
  const heading = page.getByRole('heading', {name: 'Ateliê sem peças'});
  for (const [profileFailures, itemFailures] of [[1, 2], [3, 0], [0, 3], [3, 3]]) {
    const paths = [shop.path, '/api/listings'];
    const failures = [profileFailures, itemFailures];
    const calls = [0, 0];
    for (const [i, path] of paths.entries()) {
      await page.route('**' + path, route => {
        calls[i]++;
        return calls[i] <= failures[i]
          ? route.fulfill({status: 503, body: 'Service unavailable'})
          : route.continue();
      });
    }
    await page.goto(shop.url);
    assert.equal(await retry.count(), 0);
    if (failures.includes(3)) {
      if (profileFailures === 3 && itemFailures === 3) await page.getByText('Não foi possível carregar o ateliê.').waitFor();
      await retry.waitFor();
      assert.equal(await retry.count(), 1);
      assert.deepEqual(calls, failures.map(n => Math.min(3, n + 1)));
      await retry.click();
    }
    await heading.waitFor();
    await empty.waitFor();
    assert.equal(await retry.count(), 0);
    assert.deepEqual(calls, failures.map(n => n + 1));
    for (const path of paths) await page.unroute('**' + path);
  }
});

test('perfil inexistente encerra a consulta imediatamente', async t => {
  const page = await openPage(t, 'pt-BR', 390);
  const key = 'shop-' + randomUUID();
  let requests = 0;
  page.on('request', request => { if (request.url().endsWith('/api/studios/' + key)) requests++; });
  await page.goto('/?view=studio&studio=' + key);
  await page.getByRole('heading', {name: 'Ateliê não encontrado.'}).waitFor();
  assert.equal(await page.getByRole('button', {name: 'Tentar novamente'}).count(), 0);
  assert.equal(requests, 1);
});

test('503 vazio na primeira visita permite recuperar o perfil após três tentativas', async t => {
  const page = await openPage(t, 'pt-BR', 390);
  const shop = await createStudio(page.request, 'Ateliê do primeiro acesso');
  // A resposta sintética preserva statusText vazio, como ocorre em HTTP/2.
  await page.addInitScript(path => {
    const fetch = window.fetch.bind(window);
    let failures = 0;
    window.fetch = (url, options) => {
      if (url === path && ++failures <= 3) return Promise.resolve(new Response(null, {status: 503}));
      return fetch(url, options);
    };
  }, shop.path);
  await page.goto(shop.url);
  await page.getByRole('heading', {name: 'Não foi possível carregar o perfil.'}).waitFor();
  await page.getByRole('button', {name: 'Tentar novamente'}).click();
  await page.getByRole('heading', {name: 'Ateliê do primeiro acesso'}).waitFor();
});

test('falha persistente com o rascunho aberto conserva texto e nota', async t => {
  const page = await openPage(t, 'pt-BR', 390);
  const shop = await createStudio(page.request, 'Ateliê do rascunho');
  await page.goto(shop.url);
  await page.locator('.studio-rating').click();
  const dialog = page.getByRole('dialog');
  const comment = dialog.getByLabel('Comentário (opcional)');
  const stars = dialog.getByRole('radio', {name: '4,5 / 5', exact: true});
  await comment.fill('A textura da cerâmica ficou linda.');
  await stars.check();
  let attempts = 0;
  await page.route('**' + shop.path, route => {
    attempts++;
    return route.fulfill({status: 503, body: ''});
  });
  const exhausted = page.waitForResponse(response =>
    response.url().endsWith(shop.path) && response.status() === 503 && attempts === 3);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await (await exhausted).finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(attempts, 3);
  assert(await dialog.isVisible());
  assert.equal(await comment.inputValue(), 'A textura da cerâmica ficou linda.');
  assert(await stars.isChecked());
});

for (const failFirst of [false, true]) {
  const outcome = failFirst ? 'falha' : 'sucesso';
  test('fechar e reabrir durante o envio mantém uma única gravação até ' + outcome, async t => {
    const page = await openPage(t, 'pt-BR', failFirst ? 390 : 1440);
    const shop = await createStudio(page.request, 'Ateliê do envio com ' + outcome);
    const path = shop.path + '/reviews';
    const release = Promise.withResolvers();
    const first = page.waitForRequest(request => request.url().endsWith(path) && request.method() === 'PUT');
    let writes = 0;
    await page.route('**' + path, async route => {
      if (route.request().method() !== 'PUT' || ++writes !== 1) return route.continue();
      const response = failFirst ? null : await route.fetch();
      await release.promise;
      return response ? route.fulfill({response}) : route.fulfill({status: 503, body: ''});
    });
    await page.goto(shop.url);
    const badge = page.locator('.studio-rating');
    await badge.click();
    const save = page.getByRole('button', {name: 'Salvar avaliação'});
    const comment = page.getByLabel('Comentário (opcional)');
    const stars = page.getByRole('radio', {name: '4,5 / 5', exact: true});
    await comment.fill('Primeira versão');
    await stars.check();
    try {
      await save.click();
      await first;
      await page.keyboard.press('Escape');
      await badge.click();
      await save.waitFor();
      assert(await save.isDisabled());
        assert.equal(await comment.inputValue(), 'Primeira versão');
      assert(await stars.isChecked());
      // Exercita também a guarda do manipulador, independentemente do botão.
      await save.evaluate(button => button.form.requestSubmit());
    } finally {
      release.resolve();
    }
    const feedback = failFirst ? 'Não foi possível conectar ao servidor. Tente novamente.' : 'Avaliação salva.';
    await page.getByRole('status').getByText(feedback).waitFor();
    if (!failFirst) {
      assert.equal(await comment.count(), 0);
      await page.getByRole('button', {name: 'Editar avaliação'}).click();
    }
    assert.equal(writes, 1);
    assert(await save.isEnabled());
    assert.equal(await comment.inputValue(), 'Primeira versão');
    assert(await stars.isChecked());
    await comment.fill('Segunda versão');
    await page.getByRole('radio', {name: '5 / 5', exact: true}).check();
    await save.click();
    await page.getByRole('listitem').getByText('Segunda versão').waitFor();
    assert.equal(writes, 2);
    const {reviews, average} = await (await page.request.get(path)).json();
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0].comment, 'Segunda versão');
    assert.equal(average, 5);
  });
}

test('envio concluído com o formulário fechado reabre com a avaliação salva em outra sessão', async t => {
  // Outro endereço de origem evita o limite de autenticação já consumido pelos testes anteriores.
  const network = {'X-Forwarded-For': '203.0.113.7'};
  const page = await openPage(t, 'pt-BR', 390, network);
  const shop = await createStudio(page.request, 'Ateliê de duas sessões');
  const path = shop.path + '/reviews';
  const credentials = {email: randomUUID() + '@example.test', password: randomUUID()};
  assert.equal((await page.request.post('/api/account/register', {data: credentials})).status(), 200);
  assert.equal((await page.request.put('/api/account/profile', {data: {firstName: 'Pessoa', lastName: 'de teste'}})).status(), 200);
  const other = await openPage(t, 'pt-BR', 1440, network);
  assert.equal((await other.request.post('/api/account/login', {data: credentials})).status(), 200);
  const release = Promise.withResolvers();
  const delivered = Promise.withResolvers();
  await page.route('**' + path, async route => {
    if (route.request().method() !== 'PUT') return route.continue();
    const response = await route.fetch();
    await release.promise;
    await route.fulfill({response});
    delivered.resolve();
  });
  await page.goto(shop.url);
  const badge = page.locator('.studio-rating');
  await badge.click();
  const comment = page.getByLabel('Comentário (opcional)');
  await comment.fill('Inicial');
  await page.getByRole('radio', {name: '3 / 5', exact: true}).check();
  const saved = page.waitForResponse(response => response.url().endsWith(path) && response.request().method() === 'PUT');
  await page.getByRole('button', {name: 'Salvar avaliação'}).click();
  await page.keyboard.press('Escape');
  release.resolve();
  await delivered.promise;
  await (await saved).finished();
  await page.unroute('**' + path);
  await badge.filter({hasText: '★ 3 (1)'}).waitFor();
  const update = await other.request.put(path, {data: {stars: 5, author: 'Compradora', comment: 'Editado na outra sessão'}});
  assert.equal(update.status(), 200);
  const updated = await update.json();
  assert.equal(updated.average, 5);
  assert.equal(updated.reviews[0].comment, 'Editado na outra sessão');
  await badge.click();
  await page.getByRole('listitem').getByText('Editado na outra sessão').waitFor();
  await page.getByRole('button', {name: 'Editar avaliação'}).click();
  assert.equal(await comment.inputValue(), 'Editado na outra sessão');
  assert(await page.getByRole('radio', {name: '5 / 5', exact: true}).isChecked());
  await comment.fill('Só o comentário mudou');
  await page.getByRole('button', {name: 'Salvar avaliação'}).click();
  await page.getByRole('listitem').getByText('Só o comentário mudou').waitFor();
  const {reviews, average} = await (await page.request.get(path)).json();
  assert.equal(reviews.length, 1);
  assert.equal(reviews[0].stars, 5);
  assert.equal(average, 5);
});

test('fechar depois de uma falha já exibida conserva o rascunho para reenviar', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.8'});
  const shop = await createStudio(page.request, 'Ateliê da falha exibida');
  const path = shop.path + '/reviews';
  let writes = 0;
  await page.route('**' + path, route => route.request().method() === 'PUT' && ++writes === 1
    ? route.fulfill({status: 503, body: ''}) : route.continue());
  await page.goto(shop.url);
  const badge = page.locator('.studio-rating');
  await badge.click();
  const comment = page.getByLabel('Comentário (opcional)');
  const stars = page.getByRole('radio', {name: '3,5 / 5', exact: true});
  await comment.fill('Rascunho depois da falha');
  await stars.check();
  await page.getByRole('button', {name: 'Salvar avaliação'}).click();
  await page.getByRole('status').getByText('Não foi possível conectar ao servidor. Tente novamente.').waitFor();
  await page.keyboard.press('Escape');
  await badge.click();
  await page.getByRole('status').getByText('Não foi possível conectar ao servidor. Tente novamente.').waitFor();
  assert.equal(await comment.inputValue(), 'Rascunho depois da falha');
  assert(await stars.isChecked());
  await page.getByRole('button', {name: 'Salvar avaliação'}).click();
  await page.getByRole('listitem').getByText('Rascunho depois da falha').waitFor();
  assert.equal(writes, 2);
  const {reviews, average} = await (await page.request.get(path)).json();
  assert.equal(reviews.length, 1);
  assert.equal(average, 3.5);
});

test('rascunho após falha não sobrescreve sem aviso a avaliação salva em outra sessão', async t => {
  const network = {'X-Forwarded-For': '203.0.113.9'};
  const page = await openPage(t, 'pt-BR', 1440, network);
  const shop = await createStudio(page.request, 'Ateliê do conflito');
  const path = shop.path + '/reviews';
  const credentials = {email: randomUUID() + '@example.test', password: randomUUID()};
  assert.equal((await page.request.post('/api/account/register', {data: credentials})).status(), 200);
  assert.equal((await page.request.put('/api/account/profile', {data: {firstName: 'Pessoa', lastName: 'de teste'}})).status(), 200);
  const other = await openPage(t, 'pt-BR', 390, network);
  assert.equal((await other.request.post('/api/account/login', {data: credentials})).status(), 200);
  let writes = 0;
  await page.route('**' + path, route => route.request().method() === 'PUT' && ++writes === 1
    ? route.fulfill({status: 503, body: ''}) : route.continue());
  await page.goto(shop.url);
  const badge = page.locator('.studio-rating');
  await badge.click();
  const comment = page.getByLabel('Comentário (opcional)');
  const stars = page.getByRole('radio', {name: '2 / 5', exact: true});
  const save = page.getByRole('button', {name: 'Salvar avaliação'});
  await comment.fill('Rascunho antigo');
  await stars.check();
  await save.click();
  await page.getByRole('status').getByText('Não foi possível conectar ao servidor. Tente novamente.').waitFor();
  await page.keyboard.press('Escape');
  const update = await other.request.put(path, {data: {stars: 5, author: 'Compradora', comment: 'Novo da sessão B'}});
  assert.equal(update.status(), 200);
  await badge.click();
  await page.getByRole('listitem').getByText('Novo da sessão B').waitFor();
  assert.equal(await comment.inputValue(), 'Rascunho antigo');
  await save.click();
  await page.getByRole('status').getByText('Sua avaliação foi alterada em outra sessão.', {exact: false}).waitFor();
  assert.equal(writes, 2);
  let current = await (await page.request.get(path)).json();
  assert.equal(current.reviews[0].stars, 5);
  assert.equal(current.reviews[0].comment, 'Novo da sessão B');
  assert.equal(await comment.inputValue(), 'Rascunho antigo');
  assert(await stars.isChecked());
  await save.click();
  await page.getByRole('status').getByText('Avaliação salva.').waitFor();
  current = await (await page.request.get(path)).json();
  assert.equal(current.reviews.length, 1);
  assert.equal(current.reviews[0].stars, 2);
  assert.equal(current.reviews[0].comment, 'Rascunho antigo');
});

for (const [width, ip] of [[390, '203.0.113.21'], [1440, '203.0.113.22']]) {
  test('clicar fora de Editar loja só fecha o diálogo e o logo leva à home a ' + width + ' px', async t => {
    const page = await openPage(t, 'pt-BR', width, {'X-Forwarded-For': ip});
    await createStudio(page.request, 'Ateliê do logo ' + width);
    await page.goto('/?view=account');
    await page.getByRole('button', {name: 'Painel do vendedor'}).click();
    const dashboard = page.locator('.seller-dashboard');
    await dashboard.waitFor();
    // E-mail e Editar loja ficam entre o nome do ateliê e o título, sem Sair da conta no painel.
    const order = await dashboard.evaluate(section => ['.seller-shop-name', '.seller-account', '#seller-title']
      .map(selector => section.querySelector(selector)).every((element, index, list) =>
        element && (index === 0 || list[index - 1].compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING)));
    assert(order);
    assert.equal(await dashboard.getByRole('button', {name: 'Sair da conta'}).count(), 0);
    const heading = page.getByRole('heading', {name: 'Editar loja'});
    const openSetup = async () => {
      await dashboard.getByRole('button', {name: 'Editar loja'}).click();
      await heading.waitFor();
    };
    await openSetup();
    // Clique real do mouse: o actionability do Playwright recusa alvos cobertos pelo dialog modal.
    const dialogBox = await page.locator('dialog[open]').boundingBox();
    await page.mouse.click(dialogBox.x + 12, dialogBox.y + 12);
    assert.equal(await heading.count(), 1);
    const brand = await page.locator('a.brand').boundingBox();
    await page.mouse.click(brand.x + brand.width / 2, brand.y + brand.height / 2);
    await heading.waitFor({state: 'detached'});
    assert.equal(await page.locator('header.top--seller').count(), 1);
    await openSetup();
    // Canto superior direito: fora do painel, que no celular fica preso à base da tela.
    await page.mouse.click(page.viewportSize().width - 3, 3);
    await heading.waitFor({state: 'detached'});
    assert.equal(await page.locator('header.top--seller').count(), 1);
    await page.locator('a.brand').click();
    await dashboard.waitFor({state: 'detached'});
    assert.equal(await page.locator('header.top--seller').count(), 0);
  });
}

test('clicar fora do diálogo de avaliações e do login nele fecha o diálogo', async t => {
  const page = await openPage(t, 'pt-BR', 1440, {'X-Forwarded-For': '203.0.113.30'});
  const studio = await createStudio(page.request, 'Ateliê clique fora avaliações');
  await page.context().clearCookies();
  await page.goto(studio.url);
  const dialog = page.locator('dialog[open]');
  const outside = async () => {
    // Clique real do mouse no canto da janela, fora do painel modal.
    await page.mouse.click(page.viewportSize().width - 3, 3);
    await dialog.waitFor({state: 'detached'});
  };
  await page.locator('.studio-rating').click();
  await page.getByRole('heading', {name: 'Avaliações do ateliê'}).waitFor();
  await outside();
  await page.locator('.studio-rating').click();
  await page.getByRole('button', {name: 'Entrar para avaliar'}).click();
  await page.getByRole('button', {name: 'Criar conta'}).waitFor();
  await outside();
});

test('editar o perfil mostra só o formulário', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.24'});
  const signup = await page.request.post('/api/account/register', {data: {email: 'perfil@example.test', password: randomUUID()}});
  assert.equal(signup.status(), 200);
  assert.equal((await page.request.put('/api/account/profile', {data: {firstName: 'Rita', lastName: 'Perfil'}})).status(), 200);
  await page.goto('/?view=account');
  const title = page.getByRole('heading', {name: 'Minha conta'});
  await title.waitFor();
  await page.getByRole('button', {name: 'Editar perfil'}).click();
  const editTitle = page.getByRole('heading', {name: 'Editar perfil', level: 1});
  await editTitle.waitFor();
  // O título da edição é o h1 da página e recebe o foco, que volta para Minha conta ao cancelar.
  await page.waitForFunction(() => document.activeElement?.matches('h1#profile-title'));
  assert.equal(await title.count(), 0);
  assert.equal(await page.getByText('perfil@example.test').count(), 0);
  assert.equal(await page.locator('.account-name').count(), 0);
  await page.getByRole('button', {name: 'Cancelar'}).click();
  await title.waitFor();
  await page.waitForFunction(() => document.activeElement?.matches('h1#account-title'));
  await page.getByText('perfil@example.test').waitFor();
});

test('salvar o perfil aberto como Ana depois de entrar como Bruno em outra aba não grava no Bruno', async t => {
  const context = await browser.newContext({baseURL: origin, locale: 'pt-BR', viewport: {width: 390, height: 850}, extraHTTPHeaders: {'X-Forwarded-For': '203.0.113.39'}});
  t.after(() => context.close());
  context.setDefaultTimeout(8000);
  const page = await context.newPage();
  const bruno = {email: 'bruno-aba@example.test', password: randomUUID()};
  assert.equal((await page.request.post('/api/account/register', {data: bruno})).status(), 200);
  assert.equal((await page.request.put('/api/account/profile', {data: {firstName: 'Bruno', lastName: 'Original'}})).status(), 200);
  assert.equal((await page.request.post('/api/account/register', {data: {email: 'ana-aba@example.test', password: randomUUID()}})).status(), 200);
  assert.equal((await page.request.put('/api/account/profile', {data: {firstName: 'Ana', lastName: 'Aba'}})).status(), 200);
  await page.goto('/?view=account');
  await page.getByRole('button', {name: 'Editar perfil'}).click();
  await page.getByLabel('Sobrenome').fill('Editada');

  // A outra aba compartilha o cookie e entra como Bruno.
  const other = await context.newPage();
  assert.equal((await other.request.post('/api/account/login', {data: bruno})).status(), 200);
  await other.goto('/?view=account');
  await other.getByText(bruno.email).waitFor();

  const saved = page.waitForResponse(response => response.url().endsWith('/api/account/profile') && response.request().method() === 'PUT');
  await page.getByRole('button', {name: 'Salvar perfil'}).click();
  assert.equal((await saved).status(), 409);
  await page.getByRole('alert').getByText('A conta mudou em outra aba. Confira os dados antes de salvar de novo.').waitFor();
  const {user} = await (await page.request.get('/api/account/session')).json();
  assert.equal(user.email, bruno.email);
  assert.deepEqual([user.profile.firstName, user.profile.lastName], ['Bruno', 'Original']);
});

for (const [caseName, pendingSave, ip] of [
  ['quando a aba volta ao foco', false, '203.0.113.40'],
  ['quando um envio pendente é recusado', true, '203.0.113.41'],
]) {
  test('Editar loja fecha após a troca de conta ' + caseName, {timeout: 15000}, async t => {
    const context = await browser.newContext({baseURL: origin, locale: 'pt-BR', viewport: {width: 1440, height: 850},
      extraHTTPHeaders: {'X-Forwarded-For': ip}});
    t.after(() => context.close());
    context.setDefaultTimeout(8000);
    const page = await context.newPage();
    const credentials = () => ({email: randomUUID() + '@example.test', password: randomUUID()});
    const bruno = credentials();
    const ana = credentials();
    const shopName = 'Loja de Bruno ' + ip;
    let owner;
    for (const [account, name] of [[bruno, shopName], [ana, 'Loja de Ana ' + ip]]) {
      const registration = await page.request.post('/api/account/register', {data: account});
      assert.equal(registration.status(), 200);
      owner = (await registration.json()).user.id;
      const shop = await page.request.post('/api/account/sell', {
        data: {name, country: 'BR', city: 'João Pessoa', story: '', handmade: true},
      });
      assert.equal(shop.status(), 200);
    }

    await page.goto('/?view=account');
    await page.getByRole('button', {name: 'Painel do vendedor'}).click();
    await page.getByRole('button', {name: 'Editar loja'}).click();
    const dialog = page.locator('dialog[open]');
    await dialog.getByLabel('Nome da loja').fill('Rascunho da Ana');
    const sessions = pendingSave ? await holdSessionChecks(page) : null;
    const other = await page.context().newPage();
    assert.equal((await other.request.post('/api/account/login', {data: bruno})).status(), 200);

    if (sessions) {
      const response = page.waitForResponse(result => result.url().endsWith('/api/account/sell') && result.request().method() === 'POST');
      const refreshed = sessions.next(() => dialog.getByRole('button', {name: 'Salvar alterações'}).click());
      const refused = await response;
      assert.equal(refused.status(), 409);
      assert.deepEqual(await refused.json(), {error: 'account_changed'});
      assert.equal(refused.request().headers()['x-account-id'], owner);
      const check = await refreshed;
      assert.equal(check.email, bruno.email);
      sessions.stop();
      await sessions.releaseAll();
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    }

    await page.locator('.seller-account').getByText(bruno.email).waitFor();
    await dialog.waitFor({state: 'detached'});
    const {seller} = await (await other.request.get('/api/account/session')).json();
    assert.equal(seller.shop.name, shopName);
  });
}

for (const [caseName, submitBeforeRefresh, ip] of [
  ['quando a aba volta ao foco', false, '203.0.113.42'],
  ['quando a publicação chega antes da consulta de sessão', true, '203.0.113.43'],
]) {
  test('Anunciar uma peça protege a loja após a troca de conta ' + caseName, async t => {
    const context = await browser.newContext({baseURL: origin, locale: 'pt-BR',
      viewport: {width: submitBeforeRefresh ? 390 : 1440, height: 850}, extraHTTPHeaders: {'X-Forwarded-For': ip}});
    t.after(() => context.close());
    context.setDefaultTimeout(8000);
    const page = await context.newPage();
    const [bruno, ana] = Array.from({length: 2}, () => ({email: randomUUID() + '@example.test', password: randomUUID()}));
    let owner;
    for (const [credentials, name] of [[bruno, 'Bruno'], [ana, 'Ana']]) {
      const registration = await page.request.post('/api/account/register', {data: credentials});
      assert.equal(registration.status(), 200);
      owner = (await registration.json()).user.id;
      assert.equal((await page.request.post('/api/account/sell', {
        data: {name: 'Loja de ' + name + ' ' + ip, country: 'BR', city: 'João Pessoa', story: '', handmade: true},
      })).status(), 200);
    }

    await page.goto('/?view=account');
    await page.getByRole('button', {name: 'Painel do vendedor'}).click();
    await page.getByRole('button', {name: 'Anunciar uma peça'}).click();
    const dialog = page.locator('dialog[open]');
    const title = 'Peça preparada pela Ana';
    await dialog.getByLabel('Título').fill(title);
    await dialog.getByLabel('Preço em BRL').fill('20');
    await dialog.getByLabel('Eu fiz esta peça.').check();
    await dialog.getByLabel('Foto da peça').setInputFiles({
      name: 'foto.png', mimeType: 'image/png',
      buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'),
    });
    const other = await context.newPage();
    assert.equal((await other.request.post('/api/account/login', {data: bruno})).status(), 200);

    if (submitBeforeRefresh) {
      const response = page.waitForResponse(result => result.url().endsWith('/api/listings') && result.request().method() === 'POST');
      await dialog.getByRole('button', {name: 'Publicar no catálogo de demonstração'}).click();
      const refused = await response;
      assert.equal(refused.request().headers()['x-account-id'], owner);
      assert.equal(refused.status(), 409);
      assert.deepEqual(await refused.json(), {error: 'account_changed'});
    } else {
      await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    }

    await page.locator('.seller-account').getByText(bruno.email).waitFor();
    await dialog.waitFor({state: 'detached'});
    const {items} = await (await other.request.get('/api/account/session')).json();
    assert.equal(items.length, 0);
    assert.equal(await page.getByText(title, {exact: true}).count(), 0);
  });
}

test('o lápis edita a versão mostrada depois de outra sessão salvar', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.20'});
  const {path} = await createStudio(page.request, 'Ateliê do Lápis');
  const reviews = path + '/reviews';
  const first = await page.request.put(reviews, {data: {stars: 4, comment: 'Primeira versão', expected: null}});
  const {version} = (await first.json()).reviews.find(review => review.mine);
  await page.goto(path.replace('/api/studios/', '/?view=studio&studio='));
  await page.locator('.studio-rating').click();
  await page.locator('.studio-reviews li').getByText('Primeira versão').waitFor();
  assert.equal((await page.request.put(reviews, {data: {stars: 5, comment: 'Salva em outra sessão', expected: version}})).status(), 200);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.locator('.studio-reviews li').getByText('Salva em outra sessão').waitFor();
  await page.getByRole('button', {name: 'Editar avaliação'}).click();
  const comment = page.getByLabel('Comentário (opcional)');
  assert.equal(await comment.inputValue(), 'Salva em outra sessão');
  await comment.fill('Editada pelo lápis');
  const saved = page.waitForResponse(response => response.url().endsWith(reviews) && response.request().method() === 'PUT');
  await page.getByRole('button', {name: 'Salvar avaliação'}).click();
  assert.equal((await saved).status(), 200);
  await page.locator('.studio-reviews li').getByText('Editada pelo lápis').waitFor();
});

test('o link antigo com o id da conta troca o endereço pelo link público', async t => {
  const page = await openPage(t, 'pt-BR', 1440, {'X-Forwarded-For': '203.0.113.23'});
  const {url, legacyPath} = await createStudio(page.request, 'Ateliê do Link Antigo');
  await page.goto(legacyPath.replace('/api/studios/', '/?view=studio&studio='));
  await page.getByRole('heading', {name: 'Ateliê do Link Antigo', exact: true}).waitFor();
  await page.waitForURL(origin + url);
  assert(!page.url().includes(legacyPath.slice('/api/studios/shop-'.length)));
  await page.reload();
  await page.getByRole('heading', {name: 'Ateliê do Link Antigo', exact: true}).waitFor();
});

test('as opções de Minha conta voltam para Minha conta', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.25'});
  await createStudio(page.request, 'Ateliê da Volta');
  await page.goto('/?view=account');
  const title = page.getByRole('heading', {name: 'Minha conta'});
  const back = page.getByRole('button', {name: 'Voltar para Minha conta'});
  for (const option of ['Editar perfil', 'Meus pedidos', 'Painel do vendedor']) {
    await title.waitFor();
    await page.getByRole('button', {name: option}).click();
    await back.click();
    await title.waitFor();
    assert.equal(await page.locator('header.top--seller').count(), 0);
  }
  assert.equal(await page.getByRole('button', {name: 'Voltar às compras'}).count(), 0);
  // Sair da conta e Remover foto têm aparência de botão, não de link.
  assert.match(await page.getByRole('button', {name: 'Sair da conta'}).getAttribute('class'), /\bsecondary\b/);
  await page.getByRole('button', {name: 'Editar perfil'}).click();
  await page.getByLabel('Adicionar foto').setInputFiles({name: 'foto.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')});
  assert.match(await page.getByRole('button', {name: 'Remover foto'}).getAttribute('class'), /\bsecondary\b/);
});

test('erro 500 ao salvar perfil ou loja mantém os dados para tentar de novo', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.26'});
  await createStudio(page.request, 'Ateliê do Erro');
  const png = {name: 'foto.png', mimeType: 'image/png',
    buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')};
  const failOnce = path => page.route('**/api' + path, route => route.fulfill({status: 500, json: {error: 'server_error'}}), {times: 1});
  const failure = page.getByRole('alert').getByText('Não foi possível conectar ao servidor. Tente novamente.');

  await page.goto('/?view=account');
  await page.getByRole('button', {name: 'Editar perfil'}).click();
  await page.getByLabel('Adicionar foto').setInputFiles(png);
  await page.getByLabel('Telefone (opcional)').fill('+55 83 98888-0000');
  await failOnce('/account/profile');
  await page.getByRole('button', {name: 'Salvar perfil'}).click();
  await failure.waitFor();
  assert.equal(await page.getByLabel('Telefone (opcional)').inputValue(), '+55 83 98888-0000');
  assert.equal(await page.getByRole('button', {name: 'Remover foto'}).count(), 1);
  await page.getByRole('button', {name: 'Salvar perfil'}).click();
  await page.getByRole('heading', {name: 'Minha conta'}).waitFor();
  const {user} = await (await page.request.get('/api/account/session')).json();
  assert.equal(user.profile.phone, '+55 83 98888-0000');
  assert.match(await photoOf(user.profile.photo), /^data:image\//);

  await page.getByRole('button', {name: 'Painel do vendedor'}).click();
  await page.getByRole('button', {name: 'Editar loja'}).click();
  await page.locator('dialog').getByLabel('Adicionar foto').setInputFiles(png);
  await failOnce('/account/sell');
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await page.locator('dialog').getByText('Não foi possível conectar ao servidor. Tente novamente.').waitFor();
  assert.equal(await page.locator('dialog').getByRole('button', {name: 'Remover foto'}).count(), 1);
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await page.getByRole('heading', {name: 'Editar loja'}).waitFor({state: 'detached'});
  const {seller} = await (await page.request.get('/api/account/session')).json();
  assert.match(await photoOf(seller.shop.photo), /^data:image\//);
});

test('salvar a loja espera o processamento da foto do ateliê', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.32'});
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    window.decodes = [];
    HTMLImageElement.prototype.decode = function () {
      return new Promise(resolve => window.decodes.push(resolve)).then(() => decode.call(this));
    };
  });
  await createStudio(page.request, 'Ateliê da Foto Lenta do Ateliê');
  const photo = {name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')};
  await page.goto('/?view=account');
  await page.getByRole('button', {name: 'Painel do vendedor'}).click();
  await page.getByRole('button', {name: 'Editar loja'}).click();
  await page.locator('dialog').getByLabel('Adicionar foto').setInputFiles(photo);
  await page.waitForFunction(() => window.decodes.length === 1);
  const save = page.getByRole('button', {name: 'Salvar alterações'});
  assert(await save.isDisabled());
  await page.evaluate(() => window.decodes[0]());
  await page.locator('dialog .profile-photo img').waitFor();
  assert(await save.isEnabled());
});

test('resposta atrasada ao salvar a loja não restaura a conta depois de sair', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.33'});
  await createStudio(page.request, 'Ateliê da Resposta Atrasada');
  let deliver;
  const held = new Promise(resolve => { deliver = resolve; });
  let answered;
  const delivered = new Promise(resolve => { answered = resolve; });
  await page.route('**/api/account/sell', async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({response});
    answered();
  }, {times: 1});
  await page.goto('/?view=account');
  await page.getByRole('button', {name: 'Painel do vendedor'}).click();
  await page.getByRole('button', {name: 'Editar loja'}).click();
  await page.locator('dialog').getByLabel('Nome da loja').fill('Ateliê Renomeado');
  await page.getByRole('button', {name: 'Salvar alterações'}).click();
  await page.keyboard.press('Escape');
  await page.getByRole('heading', {name: 'Editar loja'}).waitFor({state: 'detached'});
  await page.getByRole('button', {name: 'Voltar para Minha conta'}).click();
  await page.getByRole('button', {name: 'Sair da conta'}).click();
  await page.getByRole('button', {name: 'Entrar'}).waitFor();
  deliver();
  await delivered;
  await page.waitForTimeout(300);
  assert.equal(await page.getByText('Alterações da loja salvas.').count(), 0);
  assert.equal(await page.locator('header.top--seller').count(), 0);
  assert.equal(await page.getByRole('button', {name: 'Sair da conta'}).count(), 0);
});

test('atualizar a lista mantém aberto o rascunho da primeira avaliação e o conflito aparece ao salvar', async t => {
  const network = {'X-Forwarded-For': '203.0.113.27'};
  const page = await openPage(t, 'pt-BR', 1440, network);
  const shop = await createStudio(page.request, 'Ateliê do rascunho aberto');
  const path = shop.path + '/reviews';
  const credentials = {email: randomUUID() + '@example.test', password: randomUUID()};
  assert.equal((await page.request.post('/api/account/register', {data: credentials})).status(), 200);
  assert.equal((await page.request.put('/api/account/profile', {data: {firstName: 'Pessoa', lastName: 'de teste'}})).status(), 200);
  const other = await openPage(t, 'pt-BR', 390, network);
  assert.equal((await other.request.post('/api/account/login', {data: credentials})).status(), 200);
  await page.goto(shop.url);
  await page.locator('.studio-rating').click();
  const comment = page.getByLabel('Comentário (opcional)');
  await comment.fill('Rascunho em andamento');
  await page.getByRole('radio', {name: '3 / 5', exact: true}).check();
  assert.equal((await other.request.put(path, {data: {stars: 5, comment: 'Publicada na sessão B'}})).status(), 200);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await page.getByRole('listitem').getByText('Publicada na sessão B').waitFor();
  assert.equal(await comment.inputValue(), 'Rascunho em andamento');
  await page.getByRole('button', {name: 'Salvar avaliação'}).click();
  await page.getByRole('status').getByText('Sua avaliação foi alterada em outra sessão.', {exact: false}).waitFor();
  assert.equal(await comment.inputValue(), 'Rascunho em andamento');
  const current = await (await page.request.get(path)).json();
  assert.equal(current.reviews[0].comment, 'Publicada na sessão B');
});

test('salvar espera o processamento da foto e usa só a última escolhida', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.28'});
  // Cada decodificação de imagem espera ser liberada pelo teste.
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode;
    window.decodes = [];
    HTMLImageElement.prototype.decode = function () {
      return new Promise(resolve => window.decodes.push(resolve)).then(() => decode.call(this));
    };
  });
  await createStudio(page.request, 'Ateliê da Foto Lenta');
  const png = data => ({name: 'foto.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64')});
  const first = png('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');
  const second = png('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAD0lEQVR4nGNgYPgPRmAKABf2A/1+6zfzAAAAAElFTkSuQmCC');
  const release = index => page.evaluate(index => window.decodes[index](), index);
  await page.goto('/?view=account');
  await page.getByRole('button', {name: 'Editar perfil'}).click();
  const input = page.locator('.profile-photo input[type=file]');
  await input.setInputFiles(first);
  await page.waitForFunction(() => window.decodes.length === 1);
  await input.setInputFiles(second);
  await page.waitForFunction(() => window.decodes.length === 2);
  const save = page.getByRole('button', {name: 'Salvar perfil'});
  assert(await save.isDisabled());
  await release(1);
  const preview = page.locator('.profile-photo img');
  await preview.waitFor();
  const latest = await preview.getAttribute('src');
  await release(0);
  await page.waitForTimeout(300);
  assert.equal(await preview.getAttribute('src'), latest);
  await save.click();
  await page.getByRole('heading', {name: 'Minha conta'}).waitFor();
  const {user} = await (await page.request.get('/api/account/session')).json();
  assert.equal(await same(user.profile.photo, latest), latest);
});

test('resposta atrasada ao salvar o perfil não restaura a conta depois de sair', async t => {
  const page = await openPage(t, 'pt-BR', 390, {'X-Forwarded-For': '203.0.113.29'});
  const email = randomUUID() + '@example.test';
  assert.equal((await page.request.post('/api/account/register', {data: {email, password: randomUUID()}})).status(), 200);
  assert.equal((await page.request.put('/api/account/profile', {data: {firstName: 'Rita', lastName: 'Atraso'}})).status(), 200);
  let deliver;
  const held = new Promise(resolve => { deliver = resolve; });
  let answered;
  const delivered = new Promise(resolve => { answered = resolve; });
  await page.route('**/api/account/profile', async route => {
    const response = await route.fetch();
    await held;
    await route.fulfill({response});
    answered();
  }, {times: 1});
  await page.goto('/?view=account');
  await page.getByRole('button', {name: 'Editar perfil'}).click();
  await page.getByLabel('Telefone (opcional)').fill('+55 83 97777-0000');
  await page.getByRole('button', {name: 'Salvar perfil'}).click();
  await page.getByRole('button', {name: 'Voltar para Minha conta'}).click();
  await page.getByRole('button', {name: 'Sair da conta'}).click();
  await page.getByRole('button', {name: 'Entrar'}).waitFor();
  deliver();
  await delivered;
  await page.waitForTimeout(300);
  assert.equal(await page.getByText(email).count(), 0);
  assert.equal(await page.getByRole('button', {name: 'Sair da conta'}).count(), 0);
  assert.equal(await page.getByText('Perfil salvo.').count(), 0);
});

for (const [order, address] of [['a consulta de sessão chega antes', '203.0.113.31'], ['o salvamento chega antes', '203.0.113.34']]) {
  test('saída em outra aba vence a resposta atrasada do perfil quando ' + order, {timeout: 30000}, async t => {
    const saveFirst = order === 'o salvamento chega antes';
    const context = await browser.newContext({baseURL: origin, locale: 'pt-BR', viewport: {width: 390, height: 850}, extraHTTPHeaders: {'X-Forwarded-For': address}});
    t.after(() => context.close());
    context.setDefaultTimeout(8000);
    const page = await context.newPage();
    const email = randomUUID() + '@example.test';
    assert.equal((await page.request.post('/api/account/register', {data: {email, password: randomUUID()}})).status(), 200);
    assert.equal((await page.request.put('/api/account/profile', {data: {firstName: 'Rita', lastName: 'Abas'}})).status(), 200);
    let deliver;
    const held = new Promise(resolve => { deliver = resolve; });
    let answered;
    const delivered = new Promise(resolve => { answered = resolve; });
    let saved;
    const savedOnServer = new Promise(resolve => { saved = resolve; });
    await page.route('**/api/account/profile', async route => {
      const response = await route.fetch();
      saved(response.status());
      await held;
      await route.fulfill({response});
      answered();
    }, {times: 1});
    await page.goto('/?view=account');
    await page.getByRole('button', {name: 'Editar perfil'}).click();
    await page.getByLabel('Telefone (opcional)').fill('+55 83 96666-0000');
    await page.getByRole('button', {name: 'Salvar perfil'}).click();
    // The save must succeed on the server before the other tab signs out.
    assert.equal(await savedOnServer, 200);
    const other = await context.newPage();
    await other.goto('/?view=account');
    await other.getByRole('button', {name: 'Sair da conta'}).click();
    await other.getByRole('button', {name: 'Entrar'}).first().waitFor();
    // Hold this tab's session check so the save answer can arrive first.
    let releaseSession;
    const sessionHeld = new Promise(resolve => { releaseSession = resolve; });
    let sessionAsked;
    const sessionRequested = new Promise(resolve => { sessionAsked = resolve; });
    if (saveFirst) await page.route('**/api/account/session', async route => {
      const response = await route.fetch();
      sessionAsked();
      await sessionHeld;
      await route.fulfill({response});
    });
    await page.bringToFront();
    await page.evaluate(() => window.dispatchEvent(new Event('focus')));
    if (saveFirst) {
      await sessionRequested;
      deliver();
      await delivered;
      // The save answer is in once the form closes. The "Perfil salvo." toast only lives a few milliseconds here,
      // because the favorites sync of the signed-out account replaces it right away, so it is not a stable signal.
      await page.getByRole('button', {name: 'Salvar perfil'}).waitFor({state: 'detached'});
      releaseSession();
    } else {
      await page.getByRole('button', {name: 'Entrar'}).first().waitFor();
      deliver();
      await delivered;
    }
    await page.getByRole('button', {name: 'Entrar'}).first().waitFor();
    await page.waitForTimeout(300);
    assert.equal(await page.getByText(email).count(), 0);
    assert.equal(await page.getByRole('button', {name: 'Sair da conta'}).count(), 0);
    if (!saveFirst) assert.equal(await page.getByText('Perfil salvo.').count(), 0);
    const {user} = await (await page.request.get('/api/account/session')).json();
    assert.equal(user, null);
  });
}

// Holds this page's session checks until the test releases each one.
async function holdSessionChecks(page) {
  const checks = [];
  let checked, holding = true;
  async function hold(route) {
    if (!holding) return route.continue();
    const response = await route.fetch();
    const {user} = await response.json();
    let open, done;
    const gate = new Promise(resolve => { open = resolve; });
    const fulfilled = new Promise(resolve => { done = resolve; });
    checks.push({email: user?.email ?? null, async release() { open(); await fulfilled; }});
    checked?.();
    await gate;
    await route.fulfill({response});
    done();
  }
  await page.route('**/api/account/session', hold);
  return {
    // Resolves with the next check this page makes; `start` triggers it (by default, a focus event).
    async next(start = () => page.evaluate(() => window.dispatchEvent(new Event('focus')))) {
      const count = checks.length;
      const arrived = new Promise(resolve => { checked = resolve; });
      await start();
      await arrived;
      return checks[count];
    },
    // Later checks reach the server without being held; checks already held stay held until released.
    stop() { holding = false; },
    releaseAll: () => Promise.all(checks.map(check => check.release())),
  };
}

// Records, on every change to the page, which of the two accounts is on screen.
async function traceAccounts(page, before, after) {
  await page.evaluate(([before, after]) => {
    const trace = window.accountTrace = [];
    function record() {
      const text = document.body.innerText;
      const state = text.includes(after) ? 'after' : text.includes(before) ? 'before' : 'none';
      if (trace.at(-1) !== state) trace.push(state);
    }
    record();
    new MutationObserver(record).observe(document.body, {subtree: true, childList: true, characterData: true});
  }, [before, after]);
  return () => page.evaluate(() => window.accountTrace);
}

for (const [order, staleFirst] of [['a consulta antiga chega antes', true], ['a consulta nova chega antes', false]]) {
  test('a consulta de sessão mais recente vence quando ' + order, {timeout: 30000}, async t => {
    const context = await browser.newContext({baseURL: origin, locale: 'pt-BR', viewport: {width: 390, height: 850}, extraHTTPHeaders: {'X-Forwarded-For': staleFirst ? '203.0.113.35' : '203.0.113.36'}});
    t.after(() => context.close());
    context.setDefaultTimeout(8000);
    const page = await context.newPage();
    const first = randomUUID() + '@example.test';
    const second = randomUUID() + '@example.test';
    assert.equal((await page.request.post('/api/account/register', {data: {email: first, password: randomUUID()}})).status(), 200);
    await page.goto('/?view=account');
    await page.getByText(first).waitFor();
    const sessions = await holdSessionChecks(page);
    // The other tab signs out, then this tab checks; the other tab signs in as someone else, then this tab checks again.
    assert.equal((await page.request.post('/api/account/logout', {data: {}})).status(), 200);
    const stale = await sessions.next();
    assert.equal(stale.email, null);
    assert.equal((await page.request.post('/api/account/register', {data: {email: second, password: randomUUID()}})).status(), 200);
    const fresh = await sessions.next();
    assert.equal(fresh.email, second);
    const trace = await traceAccounts(page, first, second);
    for (const check of staleFirst ? [stale, fresh] : [fresh, stale]) await check.release();
    await sessions.releaseAll();
    await page.getByText(second).waitFor();
    await page.waitForTimeout(300);
    // The older signed-out answer never shows on screen, in either order.
    assert.deepEqual(await trace(), ['before', 'after']);
    assert.equal(await page.getByRole('button', {name: 'Sair da conta'}).count() > 0, true);
  });
}
