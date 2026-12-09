import { createHash, randomUUID } from 'node:crypto';
import { countries } from '../src/catalog.js';
import { fulfillmentFor, pickupInstructionsFor, shippingCents, unitCents } from '../src/commerce.js';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const tokenPattern = /^[a-f0-9]{64}$/i;
const hash = value => createHash('sha256').update(value).digest('hex');

const orderToken = request => (request.get('authorization') ?? '').match(/^Bearer ([a-f0-9]{64})$/i)?.[1];

function canAccessOrder(row, accountId, token) {
  if (!row) return false;
  return row.account_id ? row.account_id === accountId : Boolean(token && row.token === hash(token));
}

function validatedText(value, max) {
  return typeof value === 'string' && value.trim() && value.trim().length <= max ? value.trim() : null;
}

function readDraft(body) {
  if (!body || typeof body.id !== 'string' || !uuid.test(body.id) ||
      typeof body.token !== 'string' || !tokenPattern.test(body.token) ||
      !Object.hasOwn(countries, body.country) || !Array.isArray(body.items) ||
      !body.items.length || body.items.length > 30) return null;
  const {deliveryMethod = 'delivery'} = body;
  if (deliveryMethod !== 'delivery' && deliveryMethod !== 'pickup') return null;
  const contact = deliveryMethod === 'pickup' ? {
    name: validatedText(body.pickupContact?.name, 90),
    phone: validatedText(body.pickupContact?.phone, 30),
  } : {
    name: validatedText(body.address?.name, 90),
    street: validatedText(body.address?.street, 180),
    city: validatedText(body.address?.city, 90),
    postalCode: validatedText(body.address?.postalCode, 20),
  };
  if (Object.values(contact).some(value => !value)) return null;
  const seen = new Set();
  const items = [];
  for (const line of body.items) {
    if (!line || typeof line.id !== 'string' || !/^(?:\d{1,2}|[a-f0-9-]{36})$/i.test(line.id) ||
        seen.has(line.id) || !Number.isInteger(line.quantity) || line.quantity < 1 || line.quantity > 99 ||
        typeof line.personalization !== 'string' || line.personalization.trim().length > 160) return null;
    seen.add(line.id);
    items.push({id: line.id, quantity: line.quantity, personalization: line.personalization.trim()});
  }
  return {
    id: body.id, token: hash(body.token), country: body.country, deliveryMethod, items,
    ...(deliveryMethod === 'pickup' ? {pickupContact: contact} : {address: contact}),
  };
}

function lineStatus(line, method) {
  return method === 'pickup' ? {pickupCompleted: Boolean(line.shipped)} : {shipped: Boolean(line.shipped)};
}

export function createOrders(db, demoCatalog) {
  const findOrder = 'SELECT o.id, o.token, o.payload, b.account_id FROM handmade.orders AS o ' +
    'LEFT JOIN handmade.buyer_orders AS b ON b.order_id = o.id WHERE o.id = $1';

  async function summary(row, client = db) {
    const lines = await client.all(
      'SELECT li.payload, li.shipped, li.seller_id, r.line_id AS receipt FROM handmade.order_lines AS li ' +
      'LEFT JOIN handmade.order_receipts AS r ON r.line_id = li.id WHERE li.order_id = $1', [row.id],
    );
    const {deliveryMethod = 'delivery', ...order} = JSON.parse(row.payload);
    return {
      ...order, id: row.id, deliveryMethod,
      items: lines.map(line => ({
        ...JSON.parse(line.payload), ...lineStatus(line, deliveryMethod),
        received: Boolean(line.receipt),
        canConfirmReceipt: Boolean(line.seller_id && line.shipped && !line.receipt),
      })),
    };
  }

  function purchase(draft, accountId, sellerId) {
    return db.transaction(async tx => {
      await tx.lock(['order:' + draft.id, ...draft.items.map(item => 'listing:' + item.id)]);
      const existing = await tx.one(findOrder, [draft.id]);
      if (existing) {
        if (existing.token !== draft.token || (existing.account_id && existing.account_id !== accountId)) {
          return {error: 'order_unavailable', status: 409};
        }
        return {order: {...await summary(existing, tx), accountOrder: Boolean(existing.account_id)}};
      }
      const requestedRows = await Promise.all(draft.items.map(item =>
        tx.one('SELECT id, seller_id, payload FROM handmade.listings WHERE id = $1', [item.id]),
      ));
      const sellers = [...new Set(requestedRows.flatMap(row => row ? [row.seller_id] : []))];
      if (sellers.length) {
        await tx.lock(sellers.map(seller => 'shop:' + seller));
        for (const seller of sellers) {
          if (await tx.one('SELECT 1 FROM handmade.shop_vacations WHERE account_id = $1', [seller])) {
            return {error: 'shop_on_vacation', status: 409};
          }
        }
      }

      const lines = [];
      for (const [index, requested] of draft.items.entries()) {
        const row = requestedRows[index];
        const item = row ? {...JSON.parse(row.payload), id: row.id} : await demoCatalog.find(tx, requested.id);
        const seller = row?.seller_id ?? null;
        if (!item || item.paused || item.country !== draft.country) return {error: 'checkout_unavailable', status: 409};
        if (seller && seller === sellerId) return {error: 'own_listing', status: 409};
        const pickupInstructions = draft.deliveryMethod === 'pickup' && seller ? pickupInstructionsFor(item) : '';
        if (draft.deliveryMethod === 'pickup' && !pickupInstructions) return {error: 'pickup_unavailable', status: 409};
        const delivery = fulfillmentFor(item);
        if (delivery.mode === 'ready') {
          const sold = await tx.one('SELECT COALESCE(SUM(quantity), 0) AS count FROM handmade.order_lines WHERE listing_id = $1', [item.id]);
          if (Number(sold.count) + requested.quantity > delivery.stock) {
            return {error: 'stock_unavailable', status: 409};
          }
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
            ...(pickupInstructions && {pickupInstructions}),
          },
        });
      }
      const subtotalCents = lines.reduce((total, line) => total + line.data.quantity * line.data.unitCents, 0);
      const created = Date.now();
      const pickup = draft.deliveryMethod === 'pickup';
      const shipping = pickup ? 0 : shippingCents[draft.country];
      const payload = {
        created, country: draft.country, currency: countries[draft.country].currency,
        deliveryMethod: draft.deliveryMethod, subtotalCents, shippingCents: shipping, totalCents: subtotalCents + shipping,
        ...(pickup ? {pickupContact: draft.pickupContact} : {address: draft.address}),
      };
      const order = {id: draft.id, token: draft.token, payload: JSON.stringify(payload)};
      await tx.run('INSERT INTO handmade.orders (id, token, payload, created) VALUES ($1, $2, $3, $4)', [order.id, order.token, order.payload, created]);
      if (accountId) {
        await tx.run('INSERT INTO handmade.buyer_orders (order_id, account_id) VALUES ($1, $2)', [order.id, accountId]);
      }
      for (const {seller, data} of lines) {
        await tx.run(
          'INSERT INTO handmade.order_lines (id, order_id, listing_id, seller_id, quantity, payload) VALUES ($1, $2, $3, $4, $5, $6)',
          [randomUUID(), order.id, data.itemId, seller, data.quantity, JSON.stringify(data)],
        );
      }
      return {order: {...await summary(order, tx), accountOrder: Boolean(accountId)}};
    });
  }

  async function forSeller(sellerId) {
    const lines = await db.all(
      'SELECT li.id, li.order_id, li.payload, li.shipped, o.payload AS order_payload, r.line_id AS receipt ' +
      'FROM handmade.order_lines AS li JOIN handmade.orders AS o ON o.id = li.order_id ' +
      'LEFT JOIN handmade.order_receipts AS r ON r.line_id = li.id WHERE li.seller_id = $1 ORDER BY o.created DESC',
      [sellerId],
    );
    return lines.map(row => {
      const {address, country, currency, created, deliveryMethod = 'delivery', pickupContact} = JSON.parse(row.order_payload);
      return {
        ...JSON.parse(row.payload), id: row.id, orderId: row.order_id, ...lineStatus(row, deliveryMethod),
        received: Boolean(row.receipt),
        delivery: {method: deliveryMethod, address, pickupContact, country, currency, created},
      };
    });
  }

  async function walletForSeller(sellerId) {
    const lines = await db.all(
      'SELECT li.quantity, li.payload, o.payload AS order_payload FROM handmade.order_receipts AS r ' +
      'JOIN handmade.order_lines AS li ON li.id = r.line_id JOIN handmade.orders AS o ON o.id = li.order_id ' +
      'WHERE li.seller_id = $1', [sellerId],
    );
    const balances = new Map();
    for (const line of lines) {
      const {currency} = JSON.parse(line.order_payload);
      const {unitCents} = JSON.parse(line.payload);
      balances.set(currency, (balances.get(currency) ?? 0) + unitCents * line.quantity);
    }
    return [...balances].sort(([first], [second]) => first.localeCompare(second))
      .map(([currency, balanceCents]) => ({currency, balanceCents}));
  }

  async function confirmReceipt(request, response) {
    const token = orderToken(request);
    if (!request.account && !token) return response.status(401).json({error: 'account_login_required'});
    const result = await db.transaction(async tx => {
      const order = await tx.one(findOrder, [request.params.id]);
      if (!canAccessOrder(order, request.account?.id, token)) return {status: 404, error: 'order_unavailable'};
      const line = await tx.one(
        'SELECT id FROM handmade.order_lines WHERE order_id = $1 AND listing_id = $2 AND shipped = 1 AND seller_id IS NOT NULL',
        [order.id, request.params.itemId],
      );
      if (!line) return {status: 409, error: 'receipt_unavailable'};
      await tx.run('INSERT INTO handmade.order_receipts (line_id) VALUES ($1) ON CONFLICT (line_id) DO NOTHING', [line.id]);
      return {order: await summary(order, tx)};
    });
    return result.error ? response.status(result.status).json({error: result.error}) : response.json(result.order);
  }

  function completeFor(method) {
    return async (request, response) => {
      if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
      const params = [request.params.id, request.seller.id];
      const row = await db.one(
        'SELECT o.payload FROM handmade.order_lines AS li JOIN handmade.orders AS o ON o.id = li.order_id ' +
        'WHERE li.id = $1 AND li.seller_id = $2', params,
      );
      if (!row) return response.status(404).json({error: 'order_unavailable'});
      const {deliveryMethod = 'delivery'} = JSON.parse(row.payload);
      if (deliveryMethod !== method) return response.status(409).json({error: 'order_method_mismatch'});

      await db.run('UPDATE handmade.order_lines SET shipped = 1 WHERE id = $1 AND seller_id = $2', params);
      return response.json({orders: await forSeller(request.seller.id)});
    };
  }

  return {
    async withAvailability(items) {
      const sold = await db.all('SELECT listing_id, SUM(quantity) AS count FROM handmade.order_lines GROUP BY listing_id');
      const counts = new Map(sold.map(row => [row.listing_id, Number(row.count)]));
      return items.map(item => {
        const fulfillment = fulfillmentFor(item);
        return {...item, fulfillment, availableStock: fulfillment.mode === 'ready'
          ? Math.max(0, fulfillment.stock - (counts.get(item.id) ?? 0))
          : null};
      });
    },
    forSeller,
    walletForSeller,
    mount(app) {
      app.post('/orders', async (request, response) => {
        const draft = readDraft(request.body);
        if (!draft) return response.status(400).json({error: 'invalid_checkout'});
        if (request.body.guest === false && !request.account) {
          return response.status(401).json({error: 'account_login_required'});
        }
        const result = await purchase(draft, request.body.guest === true ? null : request.account?.id, request.seller?.id);
        return result.error
          ? response.status(result.status).json({error: result.error})
          : response.status(201).json(result.order);
      });
      app.get('/orders', async (request, response) => {
        if (!request.account) return response.status(401).json({error: 'account_login_required'});
        const rows = await db.all(
          'SELECT o.id, o.payload FROM handmade.buyer_orders AS b JOIN handmade.orders AS o ON o.id = b.order_id ' +
          'WHERE b.account_id = $1 ORDER BY o.created DESC', [request.account.id],
        );
        response.json(await Promise.all(rows.map(row => summary(row))));
      });
      app.get('/orders/:id', async (request, response) => {
        const token = orderToken(request);
        const row = token || request.account ? await db.one(findOrder, [request.params.id]) : null;
        if (!canAccessOrder(row, request.account?.id, token)) return response.status(404).json({error: 'order_unavailable'});
        response.json(await summary(row));
      });
      app.post('/orders/:id/items/:itemId/receive', confirmReceipt);
      app.post('/seller/order-items/:id/ship', completeFor('delivery'));
      app.post('/seller/order-items/:id/pickup', completeFor('pickup'));
    },
  };
}
