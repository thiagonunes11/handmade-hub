import express from 'express';
import { randomBytes, randomUUID } from 'node:crypto';
import { mountReviews } from './reviews.js';
import { mountAccounts } from './accounts.js';
import { mountSocial } from './social.js';
import { categories, countries } from '../src/catalog.js';
import { fulfillmentFor, isPickupLocation } from '../src/commerce.js';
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

function cleanPickup(pickup, location) {
  if (pickup === null) return null;
  const instructions = cleanText(pickup?.instructions, 180);
  return instructions && isPickupLocation(location) ? {instructions} : undefined;
}

function validPrice(price) {
  return Number.isFinite(price) && price > 0 && price <= 999999;
}

function cleanListing(body = {}) {
  const title = cleanText(body.title, 75);
  const maker = cleanText(body.maker, 55);
  const description = cleanText(body.description, 320);
  const story = cleanText(body.story, 480);
  const {country, city, category, price, image} = body;
  const fulfillment = cleanFulfillment(body.fulfillment);
  const pickup = cleanPickup(body.pickup ?? null, {country, city});
  if (!title || !maker || description === null || story === null ||
      !Object.hasOwn(countries, country) || !countries[country].cities.includes(city) ||
      !fulfillment || pickup === undefined || !categories.slice(1).includes(category) ||
      !validPrice(price) ||
      typeof image !== 'string' || image.length > 1_650_000 ||
      !/^data:image\/(?:webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(image)) return null;
  return {title, maker, description, story, country, city, category, price, image, fulfillment, pickup};
}

const listingPatchFields = ['title', 'description', 'price', 'category', 'paused', 'pickup',
  'availableStock', 'productionDays', 'personalizationFeeCents'];

function editListing(item, patch) {
  const updated = {...item};
  const has = key => Object.hasOwn(patch, key);
  if (has('title')) {
    updated.title = cleanText(patch.title, 75);
    if (!updated.title) return null;
  }
  if (has('description')) {
    updated.description = cleanText(patch.description, 320);
    if (updated.description === null) return null;
  }
  if (has('price')) {
    if (!validPrice(patch.price)) return null;
    updated.price = patch.price;
  }
  if (has('category')) {
    if (!categories.slice(1).includes(patch.category)) return null;
    updated.category = patch.category;
  }
  if (has('paused')) {
    if (typeof patch.paused !== 'boolean') return null;
    updated.paused = patch.paused;
  }
  if (has('pickup')) {
    updated.pickup = cleanPickup(patch.pickup, item);
    if (updated.pickup === undefined) return null;
  }
  const fulfillment = fulfillmentFor(item);
  if (has('productionDays') || has('personalizationFeeCents')) {
    if (fulfillment.mode !== 'made') return null;
    updated.fulfillment = cleanFulfillment({
      ...fulfillment,
      ...(has('productionDays') && {productionDays: patch.productionDays}),
      ...(has('personalizationFeeCents') && {personalizationFeeCents: patch.personalizationFeeCents}),
    });
    if (!updated.fulfillment) return null;
  }
  if (has('availableStock') && (fulfillment.mode !== 'ready' ||
      !Number.isInteger(patch.availableStock) || patch.availableStock < 0 || patch.availableStock > 999)) return null;
  return updated;
}

export async function createApi(env = process.env, {deliverPasswordReset} = {}) {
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
  // Profile photos live in their own bucket, named by a random id that reveals nothing about the account.
  const avatars = await openImageStorage(mode, env, {bucket: env.SUPABASE_AVATAR_BUCKET || 'profile-photos', maxBytes: 300_000});
  const db = await openDatabase(mode, env);
  const demoCatalog = openDemoCatalog(db, mode);
  const orders = createOrders(db, demoCatalog);
  const listings = 'SELECT l.id, l.payload, l.seller_id, s.account_id AS shop_id, s.name AS shop_name, s.story AS shop_story, ' +
    's.city AS shop_city, s.country AS shop_country, p.handle, ' +
    'EXISTS (SELECT 1 FROM handmade.shop_vacations v WHERE v.account_id = l.seller_id) AS shop_vacation FROM handmade.listings AS l ' +
    'LEFT JOIN handmade.shops AS s ON s.account_id = l.seller_id LEFT JOIN handmade.studio_profiles AS p ON p.account_id = l.seller_id';
  const shopFor = id => db.one('SELECT s.name, s.country, s.city, s.story, ' +
    'EXISTS (SELECT 1 FROM handmade.shop_vacations v WHERE v.account_id = s.account_id) AS vacation ' +
    'FROM handmade.shops s WHERE s.account_id = $1', [id]);
  // Every seller gets a random public handle, so studio links and listings never carry the account id.
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const studios = {
    async ensure(accountId) {
      const handle = Array.from(randomBytes(12), byte => alphabet[byte % alphabet.length]).join('');
      await db.run('INSERT INTO handmade.studio_profiles (account_id, handle) VALUES ($1, $2) ON CONFLICT (account_id) DO NOTHING',
        [accountId, handle]);
      return db.one('SELECT handle, photo FROM handmade.studio_profiles WHERE account_id = $1', [accountId]);
    },
    byHandle: handle => db.one('SELECT account_id, handle, photo FROM handmade.studio_profiles WHERE handle = $1', [handle]),
    byAccount: accountId => db.one('SELECT account_id, handle, photo FROM handmade.studio_profiles WHERE account_id = $1', [accountId]),
  };
  try {
    await migrate();
  } catch (error) {
    // A start that fails after opening the database still releases it.
    await db.close();
    throw error;
  }

  async function migrate() {
  // Only sellers from before public handles still lack one, so a normal start runs a single query.
  const unhandled = await db.all('SELECT id FROM (SELECT seller_id AS id FROM handmade.listings UNION SELECT account_id FROM handmade.shops) AS sellers ' +
    'WHERE NOT EXISTS (SELECT 1 FROM handmade.studio_profiles AS p WHERE p.account_id = sellers.id)');
  for (const {id} of unhandled) await studios.ensure(id);
  // Demo data: accounts whose reviews predate profiles get a profile named as their latest review was signed,
  // so those reviews work like new ones. A single word becomes the first name and the last name stays empty.
  const unnamed = await db.all('SELECT r.account_id, r.author FROM handmade.studio_reviews AS r WHERE NOT EXISTS ' +
    '(SELECT 1 FROM handmade.account_details AS d WHERE d.account_id = r.account_id) ORDER BY r.updated DESC');
  const named = new Set();
  for (const {account_id: accountId, author} of unnamed) {
    if (named.has(accountId)) continue;
    named.add(accountId);
    const [firstName, ...rest] = author.trim().split(/\s+/);
    await db.run('INSERT INTO handmade.account_details (account_id, first_name, last_name) VALUES ($1, $2, $3) ON CONFLICT (account_id) DO NOTHING',
      [accountId, firstName, rest.join(' ')]);
  }
  // Reviews from before `follows_profile` are linked to the profile once, when signed with its name at
  // this point; any other public name stays a separate nickname, even if the profile takes it later.
  // New reviews are written with the flag set, so this only touches rows still without one.
  // Names are compared with spaces collapsed, as the profile made from a review splits its name on them.
  const words = name => (name ?? '').trim().split(/\s+/).filter(Boolean).join(' ');
  const undecided = await db.all('SELECT r.id, r.author, d.first_name, d.last_name FROM handmade.studio_reviews AS r ' +
    'LEFT JOIN handmade.account_details AS d ON d.account_id = r.account_id WHERE r.follows_profile IS NULL');
  for (const row of undecided) {
    const follows = Boolean(row.first_name) && words(row.author) === words(row.first_name + ' ' + row.last_name);
    await db.run('UPDATE handmade.studio_reviews SET follows_profile = $1 WHERE id = $2 AND follows_profile IS NULL', [follows ? 1 : 0, row.id]);
  }
  }
  const listing = row => {
    const item = {...JSON.parse(row.payload), id: row.id, shopId: row.handle};
    if (row.shop_vacation) item.shopVacation = true;
    if (row.shop_id) {
      item.maker = row.shop_name;
      item.story = row.shop_story;
      item.shopCity = row.shop_city;
      item.shopCountry = row.shop_country;
    }
    return images.resolve(item);
  };

  async function sellerDetails(seller) {
    const [rows, sellerOrders, shop, studio, wallet] = await Promise.all([
      db.all(listings + ' WHERE l.seller_id = $1 ORDER BY l.created DESC', [seller.id]),
      orders.forSeller(seller.id),
      shopFor(seller.id),
      studios.byAccount(seller.id),
      orders.walletForSeller(seller.id),
    ]);
    return {shop: shop ? {...shop, vacation: Boolean(shop.vacation), handle: studio?.handle, photo: photos.url(studio?.photo)} : null,
      items: await orders.withAvailability(rows.map(listing)), orders: sellerOrders, wallet};
  }

  const app = express();
  app.disable('x-powered-by');
  if (env.HANDMADE_TRUST_PROXY === '1') app.set('trust proxy', 1);

  app.use(async (request, response, next) => {
    response.set('Cache-Control', 'no-store');
    if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(request.method)) {
      const origin = request.get('origin');
      const expectedOrigin = request.protocol + '://' + request.get('host');
      if ((origin && origin !== expectedOrigin) || request.get('sec-fetch-site') === 'cross-site') {
        return response.status(403).json({error: 'forbidden'});
      }
    }
    next();
  });

  app.use(express.json({limit: '2mb'}));
  // A stored photo is a Storage key on Supabase and the data URL itself on SQLite.
  const photos = {
    url: stored => stored ? avatars.resolve({image: stored, imageKey: stored}).image : null,
    write: async image => {
      const photo = await avatars.write(randomUUID(), image);
      return photo.imageKey ?? photo.image;
    },
    remove: async stored => {
      // A failed removal leaves the old file in the bucket; log its random key so it can be cleaned up.
      if (stored && !stored.startsWith('data:') && avatars.remove) await avatars.remove(stored)
        .catch(error => console.error('Handmade Hub: falha ao apagar a foto ' + stored + '.', error.message));
    },
  };
  mountAccounts(app, db, env, sellerDetails, photos, studios, deliverPasswordReset);
  mountSocial(app, db, {listings, listing, orders, demoCatalog});

  app.get('/listings', async (request, response) => {
    const [rows, examples] = await Promise.all([db.all(listings + ' ORDER BY l.created DESC'), demoCatalog.list()]);
    response.json(await orders.withAvailability([...rows.map(listing).filter(item => !item.paused), ...examples]));
  });

  app.patch('/seller/vacation', async (request, response) => {
    if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
    const {vacation} = request.body ?? {};
    if (typeof vacation !== 'boolean') return response.status(400).json({error: 'invalid_shop'});
    const id = request.seller.id;
    const exists = await db.transaction(async tx => {
      await tx.lock(['shop:' + id]);
      if (!await tx.one('SELECT 1 FROM handmade.shops WHERE account_id = $1', [id])) return false;
      await tx.run(vacation
        ? 'INSERT INTO handmade.shop_vacations (account_id) VALUES ($1) ON CONFLICT (account_id) DO NOTHING'
        : 'DELETE FROM handmade.shop_vacations WHERE account_id = $1', [id]);
      return true;
    });
    return exists ? response.json({vacation}) : response.status(404).json({error: 'invalid_shop'});
  });

  app.patch('/seller/listings/:id', async (request, response) => {
    if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
    const {id} = request.params;
    const sellerId = request.seller.id;
    const patch = request.body;
    const keys = Object.keys(patch ?? {});
    if (!keys.length || keys.some(key => !listingPatchFields.includes(key))) {
      return response.status(400).json({error: 'invalid_listing'});
    }
    const result = await db.transaction(async tx => {
      await tx.lock(['listing:' + id]);
      const row = await tx.one(listings + ' WHERE l.id = $1 AND l.seller_id = $2', [id, sellerId]);
      if (!row) return {status: 404, error: 'listing_unavailable'};
      const updated = editListing(JSON.parse(row.payload), patch);
      if (!updated) return {status: 400, error: 'invalid_listing'};

      let fulfillment = fulfillmentFor(updated);
      let availableStock = null;
      if (fulfillment.mode === 'ready') {
        const sold = await tx.one('SELECT COALESCE(SUM(quantity), 0) AS count FROM handmade.order_lines WHERE listing_id = $1', [id]);
        const soldCount = Number(sold.count);
        if (Object.hasOwn(patch, 'availableStock')) {
          fulfillment = {...fulfillment, stock: soldCount + patch.availableStock};
          updated.fulfillment = fulfillment;
        }
        availableStock = Math.max(0, fulfillment.stock - soldCount);
      }
      const payload = JSON.stringify(updated);
      await tx.run('UPDATE handmade.listings SET payload = $3 WHERE id = $1 AND seller_id = $2', [id, sellerId, payload]);
      return {item: {...listing({...row, payload}), fulfillment, availableStock}};
    });
    return result.error ? response.status(result.status).json({error: result.error}) : response.json(result.item);
  });

  app.post('/listings', async (request, response) => {
    if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
    const shop = await shopFor(request.seller.id);
    if (shop && request.body?.handmade !== true) return response.status(400).json({error: 'seller_terms_required'});
    const draft = cleanListing(shop ? {...request.body, maker: shop.name, story: shop.story} : (request.body ?? {}));
    if (!draft) return response.status(400).json({error: 'invalid_listing'});
    const {image, ...details} = draft;
    const {handle} = await studios.ensure(request.seller.id);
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
    const shopInfo = shop ? {shopCity: shop.city, shopCountry: shop.country, ...(shop.vacation && {shopVacation: true})} : {};
    response.status(201).json(images.resolve({...item, ...shopInfo, shopId: handle, availableStock}));
  });

  mountReviews(app, db, demoCatalog, shopFor, photos, studios);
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
