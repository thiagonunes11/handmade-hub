import { createHash, randomUUID } from 'node:crypto';
import { countries, seed } from '../src/catalog.js';
import { fulfillmentFor, shippingCents, unitCents } from '../src/commerce.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^[a-f0-9]{64}$/i;
const hash = value => createHash('sha256').update(value).digest('hex');

function validatedText(value, max) {
  return typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : null;
}

function readDraft(body) {
  if (!body || typeof body.id !== 'string' || !uuid.test(body.id) ||
      typeof body.token !== 'string' || !tokenPattern.test(body.token) ||
      !Object.hasOwn(countries, body.country) || !Array.isArray(body.items) ||
      !body.items.length || body.items.length > 30) return null;
  const address = {
    name: validatedText(body.address?.name, 90),
    street: validatedText(body.address?.street, 180),
    city: validatedText(body.address?.city, 90),
    postalCode: validatedText(body.address?.postalCode, 20),
  };
  if (Object.values(address).some(value => !value)) return null;
  const seen = new Set();
  const items = [];
  for (const line of body.items) {
    if (!line || typeof line.id !== 'string' || !/^(?:\d{1,2}|[a-f0-9-]{36})$/i.test(line.id) ||
        seen.has(line.id) || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99 ||
        typeof line.personalization !== 'string' || line.personalization.trim().length > 160) return null;
    seen.add(line.id);
    items.push({id: line.id, quantity: line.quantity, personalization: line.personalization.trim()});
  }
  return {id: body.id, token: hash(body.token), country: body.country, address, items};
}

export function createOrders(db) {
  db.exec(
    'CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY, token TEXT NOT NULL, payload TEXT NOT NULL, created INTEGER NOT NULL);' +
    'CREATE TABLE IF NOT EXISTS order_lines (id TEXT PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders(id), listing_id TEXT NOT NULL, seller_id TEXT REFERENCES sellers(id), quantity INTEGER NOT NULL, payload TEXT NOT NULL, shipped INTEGER NOT NULL DEFAULT 0);' +
    'CREATE INDEX IF NOT EXISTS order_lines_listing ON order_lines(listing_id);' +
    'CREATE INDEX IF NOT EXISTS order_lines_seller ON order_lines(seller_id);'
  );
  const insertOrder = db.prepare('INSERT INTO orders (id, token, payload, created) VALUES (?, ?, ?, ?)');
  const insertLine = db.prepare('INSERT INTO order_lines (id, order_id, listing_id, seller_id, quantity, payload) VALUES (?, ?, ?, ?, ?, ?)');
  const ordersById = db.prepare('SELECT id, token, payload FROM orders WHERE id = ?');
  const orderLines = db.prepare('SELECT id, payload, shipped FROM order_lines WHERE order_id = ?');
  const sold = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS count FROM order_lines WHERE listing_id = ?');
  const soldByListing = db.prepare('SELECT listing_id, SUM(quantity) AS count FROM order_lines GROUP BY listing_id');
  const listingById = db.prepare('SELECT id, seller_id, payload FROM listings WHERE id = ?');
  const sellerLines = db.prepare('SELECT order_lines.id, order_lines.order_id, order_lines.payload, shipped, orders.payload AS order_payload FROM order_lines JOIN orders ON orders.id = order_id WHERE seller_id = ? ORDER BY orders.created DESC');
  const markShipped = db.prepare('UPDATE order_lines SET shipped = 1 WHERE id = ? AND seller_id = ?');
  const exampleListings = new Map(seed.map(item => [item.id, item]));
  const summary = row => ({
    ...JSON.parse(row.payload),
    id: row.id,
    items: orderLines.all(row.id).map(line => ({...JSON.parse(line.payload), shipped: Boolean(line.shipped)})),
  });

  function purchase(draft, sellerId) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const existing = ordersById.get(draft.id);
      if (existing) {
        db.exec('COMMIT');
        return existing.token === draft.token ? {order: summary(existing)} : {error: 'order_unavailable', status: 409};
      }
      const lines = [];
      for (const requested of draft.items) {
        const row = listingById.get(requested.id);
        const item = row ? {...JSON.parse(row.payload), id: row.id} : exampleListings.get(requested.id);
        const seller = row?.seller_id ?? null;
        if (!item || item.country !== draft.country) return {error: 'checkout_unavailable', status: 409};
        if (seller && seller === sellerId) return {error: 'own_listing', status: 409};
        const delivery = fulfillmentFor(item);
        if (delivery.mode === 'ready' && sold.get(item.id).count + requested.quantity > delivery.stock) {
          return {error: 'stock_unavailable', status: 409};
        }
        if (requested.personalization && (delivery.mode !== 'made' || !delivery.personalizationFeeCents)) {
          return {error: 'personalization_unavailable', status: 409};
        }
        lines.push({
          seller,
          data: {
            itemId: item.id,
            title: item.title,
            quantity: requested.quantity,
            unitCents: unitCents(item, requested.personalization),
            personalization: requested.personalization,
            mode: delivery.mode,
            productionDays: delivery.productionDays ?? 0,
          },
        });
      }
      const subtotalCents = lines.reduce((total, line) => total + line.data.quantity * line.data.unitCents, 0);
      const created = Date.now();
      const shipping = shippingCents[draft.country];
      const payload = {
        created, country: draft.country, currency: countries[draft.country].currency,
        address: draft.address, subtotalCents, shippingCents: shipping, totalCents: subtotalCents + shipping,
      };
      const order = {id: draft.id, token: draft.token, payload: JSON.stringify(payload)};
      insertOrder.run(order.id, order.token, order.payload, created);
      for (const {seller, data} of lines) {
        insertLine.run(randomUUID(), order.id, data.itemId, seller, data.quantity, JSON.stringify(data));
      }
      db.exec('COMMIT');
      return {order: summary(order)};
    } finally {
      if (db.isTransaction) db.exec('ROLLBACK');
    }
  }

  return {
    withAvailability(items) {
      const counts = new Map(soldByListing.all().map(row => [row.listing_id, row.count]));
      return items.map(item => {
        const fulfillment = fulfillmentFor(item);
        return {...item, fulfillment, availableStock: fulfillment.mode === 'ready'
          ? Math.max(0, fulfillment.stock - (counts.get(item.id) ?? 0))
          : null};
      });
    },
    forSeller(sellerId) {
      return sellerLines.all(sellerId).map(row => {
        const {address, country, currency, created} = JSON.parse(row.order_payload);
        return {
          ...JSON.parse(row.payload), id: row.id, orderId: row.order_id, shipped: Boolean(row.shipped),
          delivery: {address, country, currency, created},
        };
      });
    },
    mount(app) {
      app.post('/orders', (request, response) => {
        const draft = readDraft(request.body);
        if (!draft) return response.status(400).json({error: 'invalid_checkout'});
        const result = purchase(draft, request.seller?.id);
        return result.error
          ? response.status(result.status).json({error: result.error})
          : response.status(201).json(result.order);
      });
      app.get('/orders/:id', (request, response) => {
        const token = (request.get('authorization') ?? '').match(/^Bearer ([a-f0-9]{64})$/i)?.[1];
        const row = ordersById.get(request.params.id);
        if (!row || !token || row.token !== hash(token)) return response.status(404).json({error: 'order_unavailable'});
        response.json(summary(row));
      });
      app.post('/seller/order-items/:id/ship', (request, response) => {
        if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
        if (!markShipped.run(request.params.id, request.seller.id).changes) {
          return response.status(404).json({error: 'order_unavailable'});
        }
        response.json({orders: this.forSeller(request.seller.id)});
      });
    },
  };
}
