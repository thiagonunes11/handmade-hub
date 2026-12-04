import express from 'express';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { categories, countries, seed } from '../src/catalog.js';
import { createOrders } from './orders.js';
import { openDatabase } from './database.js';
import { openImageStorage } from './images.js';

const deriveKey = promisify(scrypt);
const sessionAge = 7 * 24 * 60 * 60 * 1000;
const minute = 60_000;
const cookieName = 'handmade_seller';
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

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

function sessionToken(request) {
  const pair = request.headers.cookie?.split(';').map(value => value.trim()).find(value => value.startsWith(cookieName + '='));
  const token = pair?.slice(cookieName.length + 1);
  return token && /^[a-f0-9]{64}$/.test(token) ? token : null;
}

const tokenHash = token => createHash('sha256').update(token).digest('hex');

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
  const orders = createOrders(db);
  const listing = row => images.resolve({...JSON.parse(row.payload), id: row.id});

  async function account(seller) {
    if (!seller) return {seller: null, items: [], orders: []};
    const [rows, sellerOrders] = await Promise.all([
      db.all('SELECT id, payload FROM handmade.listings WHERE seller_id = $1 ORDER BY created DESC', [seller.id]),
      orders.forSeller(seller.id),
    ]);
    return {seller: {email: seller.email}, items: await orders.withAvailability(rows.map(listing)), orders: sellerOrders};
  }

  const cookieOptions = request => ({httpOnly: true, sameSite: 'strict', path: '/api', secure: request.secure});
  const attempts = new Map();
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
    const token = sessionToken(request);
    if (token) request.seller = await db.one(
      'SELECT s.id, s.email FROM handmade.sessions AS t JOIN handmade.sellers AS s ON t.seller_id = s.id WHERE t.token = $1 AND t.expires > $2',
      [tokenHash(token), Date.now()],
    );
    next();
  });

  app.use(express.json({limit: '2mb'}));

  function limitAuthentication(request, response, next) {
    const now = Date.now();
    for (const [address, previous] of attempts) {
      if (previous.until <= now) attempts.delete(address);
    }
    const window = attempts.get(request.ip) ?? {count: 0, until: now + minute};
    if (window.count >= 12) return response.status(429).json({error: 'try_later'});
    window.count += 1;
    attempts.set(request.ip, window);
    next();
  }

  async function signIn(request, response, seller) {
    const previous = sessionToken(request);
    const now = Date.now();
    const token = randomBytes(32).toString('hex');
    await db.transaction(async tx => {
      if (previous) await tx.run('DELETE FROM handmade.sessions WHERE token = $1', [tokenHash(previous)]);
      await tx.run('DELETE FROM handmade.sessions WHERE expires <= $1', [now]);
      await tx.run('INSERT INTO handmade.sessions (token, seller_id, expires) VALUES ($1, $2, $3)', [tokenHash(token), seller.id, now + sessionAge]);
    });
    const sellerAccount = await account(seller);
    response.cookie(cookieName, token, {...cookieOptions(request), maxAge: sessionAge});
    response.json(sellerAccount);
  }

  app.get('/seller/session', async (request, response) => response.json(await account(request.seller)));

  app.post('/seller/register', limitAuthentication, async (request, response) => {
    const email = cleanText(request.body?.email, 254)?.toLowerCase();
    const password = request.body?.password;
    if (!email || !emailPattern.test(email) || typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return response.status(400).json({error: 'invalid_signup'});
    }
    const salt = randomBytes(16).toString('hex');
    const hash = await deriveKey(password, salt, 64);
    const seller = {id: randomUUID(), email};
    const added = await db.run(
      'INSERT INTO handmade.sellers (id, email, salt, hash) VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING',
      [seller.id, seller.email, salt, hash.toString('hex')],
    );
    if (!added) {
      return response.status(409).json({error: 'email_exists'});
    }
    await signIn(request, response, seller);
  });

  app.post('/seller/login', limitAuthentication, async (request, response) => {
    const email = cleanText(request.body?.email, 254)?.toLowerCase();
    const password = request.body?.password;
    if (!email || typeof password !== 'string' || password.length > 128) {
      return response.status(401).json({error: 'invalid_login'});
    }
    const seller = await db.one('SELECT id, email, salt, hash FROM handmade.sellers WHERE email = $1', [email]);
    const hash = await deriveKey(password, seller?.salt ?? 'handmade-seller-invalid-email', 64);
    if (!seller || !timingSafeEqual(hash, Buffer.from(seller.hash, 'hex'))) {
      return response.status(401).json({error: 'invalid_login'});
    }
    await signIn(request, response, seller);
  });

  app.post('/seller/logout', async (request, response) => {
    const token = sessionToken(request);
    if (token) await db.run('DELETE FROM handmade.sessions WHERE token = $1', [tokenHash(token)]);
    response.clearCookie(cookieName, cookieOptions(request)).json(await account(null));
  });

  app.get('/listings', async (request, response) => {
    const rows = await db.all('SELECT id, payload FROM handmade.listings ORDER BY created DESC');
    response.json(await orders.withAvailability([...rows.map(listing), ...seed]));
  });

  app.post('/listings', async (request, response) => {
    if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
    const draft = cleanListing(request.body);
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
    response.status(201).json(images.resolve({...item, availableStock}));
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
