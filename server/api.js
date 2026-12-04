import express from 'express';
import { randomUUID } from 'node:crypto';
import { mountAccounts } from './accounts.js';
import { categories, countries } from '../src/catalog.js';
import { openDemoCatalog } from './demoCatalog.js';
import { createOrders } from './orders.js';
import { openDatabase } from './database.js';
import { openImageStorage } from './images.js';

function cleanText(value, max) {
  return typeof value === 'string' && value.trim().length <= max ? value.trim() : null;
}

function cleanFulfillment(details) {
  if (!details) return {mode: 'ready', stock: 1};
  if (details.mode === 'ready' && Number.isInteger(details.stock) && details.stock >= 1 && details.stock <= 999) {
    return {mode: 'ready', stock: details.stock};
  }
  if (details.mode === 'made' && Number.isInteger(details.productionDays) && details.productionDays >= 1 &&
      details.productionDays <= 365 && Number.isInteger(details.personalizationFeeCents) &&
      details.personalizationFeeCents >= 0 && details.personalizationFeeCents <= 99_999_900) {
    return {mode: 'made', productionDays: details.productionDays, personalizationFeeCents: details.personalizationFeeCents};
  }
  return null;
}

function cleanListing(body = {}) {
  const title = cleanText(body.title, 75);
  const maker = cleanText(body.maker, 55);
  const description = cleanText(body.description, 320);
  const story = cleanText(body.story, 480);
  const {country, city, category, price, image} = body;
  const fulfillment = cleanFulfillment(body.fulfillment);
  if (!title || !maker || description === null || story === null ||
      !Object.hasOwn(countries, country) || !countries[country].cities.includes(city) ||
      !fulfillment || !categories.slice(1).includes(category) || !Number.isFinite(price) || price <= 0 || price > 999999 ||
      typeof image !== 'string' || image.length > 1_650_000 ||
      !/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) return null;
  return {title, maker, description, story, country, city, category, price, image, fulfillment};
}

export async function createApi(env = process.env) {
  const mode = env.HANDMADE_BACKEND || 'sqlite';
  if (mode !== 'supabase' && mode !== 'sqlite') throw new Error('HANDMADE_BACKEND deve ser sqlite ou supabase.');
  if (mode === 'supabase') {
    const required = ['SUPABASE_DB_URL', 'SUPABASE_URL', 'SUPABASE_SECRET_KEY'];
    const missing = required.filter(key => !env[key]?.trim());
    if (missing.length) throw new Error('Configure estas variáveis do Supabase: ' + missing.join(', '));
    if (env.SUPABASE_SECRET_KEY.startsWith('sb_publishable_')) {
      throw new Error('Use a chave secreta de servidor do Supabase em SUPABASE_SECRET_KEY.');
    }
  }

  const images = await openImageStorage(mode, env);
  const db = await openDatabase(mode, env);
  const demoCatalog = openDemoCatalog(db, mode);
  const orders = createOrders(db, demoCatalog);
  const listings = 'SELECT l.id, l.payload, s.account_id AS shop_id, s.name AS shop_name, s.story AS shop_story, ' +
    's.city AS shop_city, s.country AS shop_country FROM handmade.listings AS l LEFT JOIN handmade.shops AS s ON s.account_id = l.seller_id';
  const shopFor = id => db.one('SELECT name, country, city, story FROM handmade.shops WHERE account_id = $1', [id]);
  const listing = row => {
    const item = {...JSON.parse(row.payload), id: row.id};
    if (row.shop_id) {
      item.maker = row.shop_name;
      item.story = row.shop_story;
      item.shopId = row.shop_id;
      item.shopCity = row.shop_city;
      item.shopCountry = row.shop_country;
    }
    return images.resolve(item);
  };

  async function sellerDetails(seller) {
    const [rows, sellerOrders, shop] = await Promise.all([
      db.all(listings + ' WHERE l.seller_id = $1 ORDER BY l.created DESC', [seller.id]),
      orders.forSeller(seller.id),
      shopFor(seller.id),
    ]);
    return {shop: shop ?? null, items: await orders.withAvailability(rows.map(listing)), orders: sellerOrders};
  }

  const app = express();
  app.disable('x-powered-by');
  if (env.HANDMADE_TRUST_PROXY === '1') app.set('trust proxy', 1);

  app.use(async (request, response, next) => {
    response.set('Cache-Control', 'no-store');
    if (request.method === 'POST') {
      const origin = request.get('origin');
      const expectedOrigin = request.protocol + '://' + request.get('host');
      if ((origin && origin !== expectedOrigin) || request.get('sec-fetch-site') === 'cross-site') {
        return response.status(403).json({error: 'forbidden'});
      }
    }
    next();
  });

  app.use(express.json({limit: '2mb'}));
  mountAccounts(app, db, env, sellerDetails);

  app.get('/listings', async (request, response) => {
    const [rows, examples] = await Promise.all([db.all(listings + ' ORDER BY l.created DESC'), demoCatalog.list()]);
    response.json(await orders.withAvailability([...rows.map(listing), ...examples]));
  });

  app.post('/listings', async (request, response) => {
    if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
    const shop = await shopFor(request.seller.id);
    if (shop && request.body?.handmade !== true) return response.status(400).json({error: 'seller_terms_required'});
    const draft = cleanListing(shop ? {...request.body, maker: shop.name, story: shop.story} : (request.body ?? {}));
    if (!draft) return response.status(400).json({error: 'invalid_listing'});
    const {image, ...details} = draft;
    const id = randomUUID();
    let photo;
    try {
      photo = await images.write(id, image);
    } catch (error) {
      const status = {image_too_large: 413, invalid_listing: 400, photo_upload_failed: 503}[error.message];
      if (status) return response.status(status).json({error: error.message});
      throw error;
    }

    const item = {...details, ...photo, id};
    try {
      await db.run(
        'INSERT INTO handmade.listings (id, seller_id, payload, created) VALUES ($1, $2, $3, $4)',
        [id, request.seller.id, JSON.stringify({...details, ...photo}), Date.now()],
      );
    } catch (error) {
      if (images.remove) await images.remove(photo.imageKey).catch(() => {});
      throw error;
    }
    const availableStock = item.fulfillment.mode === 'ready' ? item.fulfillment.stock : null;
    const shopInfo = shop ? {shopId: request.seller.id, shopCity: shop.city, shopCountry: shop.country} : {};
    response.status(201).json(images.resolve({...item, ...shopInfo, availableStock}));
  });

  orders.mount(app);

  app.use((request, response) => response.status(404).json({error: 'not_found'}));
  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (error.type === 'entity.too.large') return response.status(413).json({error: 'image_too_large'});
    const status = error.status === 400 ? 400 : 500;
    response.status(status).json({error: status === 400 ? 'invalid_request' : 'server_error'});
  });

  return {app, close: () => db.close()};
}
