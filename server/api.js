import express from 'express';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { categories, countries, seed } from '../src/catalog.js';
import { createOrders } from './orders.js';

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

export function createApi() {
  const file = resolve(process.env.HANDMADE_DB_PATH || 'server/data/handmade.sqlite');
  mkdirSync(dirname(file), {recursive: true});
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  db.exec(
    'CREATE TABLE IF NOT EXISTS sellers (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE, salt TEXT NOT NULL, hash TEXT NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, seller_id TEXT NOT NULL REFERENCES sellers(id), expires INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS listings (id TEXT PRIMARY KEY, seller_id TEXT NOT NULL REFERENCES sellers(id), payload TEXT NOT NULL, created INTEGER NOT NULL);'
  );
  const orders = createOrders(db);

  const sellerByEmail = db.prepare('SELECT id, email, salt, hash FROM sellers WHERE email = ?');
  const sellerBySession = db.prepare('SELECT sellers.id, sellers.email FROM sessions JOIN sellers ON seller_id = sellers.id WHERE token = ? AND expires > ?');
  const addSeller = db.prepare('INSERT OR IGNORE INTO sellers (id, email, salt, hash) VALUES (?, ?, ?, ?)');
  const addSession = db.prepare('INSERT INTO sessions (token, seller_id, expires) VALUES (?, ?, ?)');
  const removeSession = db.prepare('DELETE FROM sessions WHERE token = ?');
  const removeExpired = db.prepare('DELETE FROM sessions WHERE expires <= ?');
  const addListing = db.prepare('INSERT INTO listings (id, seller_id, payload, created) VALUES (?, ?, ?, ?)');
  const publicListings = db.prepare('SELECT id, payload FROM listings ORDER BY created DESC');
  const ownedListings = db.prepare('SELECT id, payload FROM listings WHERE seller_id = ? ORDER BY created DESC');

  const listing = row => ({...JSON.parse(row.payload), id: row.id});
  const account = seller => seller
    ? {
      seller: {email: seller.email},
      items: orders.withAvailability(ownedListings.all(seller.id).map(listing)),
      orders: orders.forSeller(seller.id),
    }
    : {seller: null, items: [], orders: []};

  const cookieOptions = request => ({httpOnly: true, sameSite: 'strict', path: '/api', secure: request.secure});
  const attempts = new Map();
  const app = express();
  app.disable('x-powered-by');

  app.use((request, response, next) => {
    response.set('Cache-Control', 'no-store');
    if (request.method === 'POST') {
      const origin = request.get('origin');
      const expectedOrigin = request.protocol + '://' + request.get('host');
      if ((origin && origin !== expectedOrigin) || request.get('sec-fetch-site') === 'cross-site') {
        return response.status(403).json({error: 'forbidden'});
      }
    }
    const token = sessionToken(request);
    if (token) request.seller = sellerBySession.get(tokenHash(token), Date.now());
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

  function signIn(request, response, seller) {
    const previous = sessionToken(request);
    if (previous) removeSession.run(tokenHash(previous));
    const now = Date.now();
    removeExpired.run(now);
    const token = randomBytes(32).toString('hex');
    addSession.run(tokenHash(token), seller.id, now + sessionAge);
    response.cookie(cookieName, token, {...cookieOptions(request), maxAge: sessionAge});
    response.json(account(seller));
  }

  app.get('/seller/session', (request, response) => response.json(account(request.seller)));

  app.post('/seller/register', limitAuthentication, async (request, response) => {
    const email = cleanText(request.body?.email, 254)?.toLowerCase();
    const password = request.body?.password;
    if (!email || !emailPattern.test(email) || typeof password !== 'string' || password.length < 8 || password.length > 128) {
      return response.status(400).json({error: 'invalid_signup'});
    }
    const salt = randomBytes(16).toString('hex');
    const hash = await deriveKey(password, salt, 64);
    const seller = {id: randomUUID(), email};
    if (!addSeller.run(seller.id, seller.email, salt, hash.toString('hex')).changes) {
      return response.status(409).json({error: 'email_exists'});
    }
    signIn(request, response, seller);
  });

  app.post('/seller/login', limitAuthentication, async (request, response) => {
    const email = cleanText(request.body?.email, 254)?.toLowerCase();
    const password = request.body?.password;
    if (!email || typeof password !== 'string' || password.length > 128) {
      return response.status(401).json({error: 'invalid_login'});
    }
    const seller = sellerByEmail.get(email);
    const hash = await deriveKey(password, seller?.salt ?? 'handmade-seller-invalid-email', 64);
    if (!seller || !timingSafeEqual(hash, Buffer.from(seller.hash, 'hex'))) {
      return response.status(401).json({error: 'invalid_login'});
    }
    signIn(request, response, seller);
  });

  app.post('/seller/logout', (request, response) => {
    const token = sessionToken(request);
    if (token) removeSession.run(tokenHash(token));
    response.clearCookie(cookieName, cookieOptions(request)).json(account(null));
  });

  app.get('/listings', (request, response) => response.json(orders.withAvailability([...publicListings.all().map(listing), ...seed])));

  app.post('/listings', (request, response) => {
    if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
    const draft = cleanListing(request.body);
    if (!draft) return response.status(400).json({error: 'invalid_listing'});
    const id = randomUUID();
    addListing.run(id, request.seller.id, JSON.stringify(draft), Date.now());
    response.status(201).json(orders.withAvailability([{...draft, id}])[0]);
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
