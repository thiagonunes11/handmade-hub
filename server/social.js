import { randomUUID } from 'node:crypto';
import { countries, studioKey } from '../src/catalog.js';

export const socialSchema = [
  'CREATE TABLE IF NOT EXISTS handmade.studio_follows (' +
    'account_id TEXT NOT NULL REFERENCES handmade.sellers(id), studio_key TEXT NOT NULL, followed BIGINT NOT NULL, ' +
    'PRIMARY KEY (account_id, studio_key))',
  'CREATE INDEX IF NOT EXISTS studio_follows_studio ON handmade.studio_follows(studio_key)',
  'CREATE TABLE IF NOT EXISTS handmade.listing_views (' +
    'listing_id TEXT NOT NULL REFERENCES handmade.listings(id), viewer TEXT NOT NULL, PRIMARY KEY (listing_id, viewer))',
  'CREATE TABLE IF NOT EXISTS handmade.listing_favorites (' +
    'listing_id TEXT NOT NULL REFERENCES handmade.listings(id), account_id TEXT NOT NULL REFERENCES handmade.sellers(id), ' +
    'PRIMARY KEY (listing_id, account_id))',
  'CREATE TABLE IF NOT EXISTS handmade.conversations (' +
    'id TEXT PRIMARY KEY, buyer_id TEXT NOT NULL REFERENCES handmade.sellers(id), seller_id TEXT NOT NULL REFERENCES handmade.sellers(id), ' +
    'listing_key TEXT NOT NULL, listing_title TEXT, currency TEXT, updated BIGINT NOT NULL, UNIQUE (buyer_id, seller_id, listing_key))',
  'CREATE INDEX IF NOT EXISTS conversations_seller ON handmade.conversations(seller_id)',
  'CREATE TABLE IF NOT EXISTS handmade.conversation_messages (' +
    'conversation_id TEXT NOT NULL REFERENCES handmade.conversations(id), id TEXT NOT NULL, sender_id TEXT NOT NULL REFERENCES handmade.sellers(id), ' +
    "kind TEXT NOT NULL CHECK (kind IN ('message', 'offer', 'customization')), body TEXT NOT NULL, amount_cents INTEGER, " +
    "offer_status TEXT CHECK (offer_status IN ('pending', 'accepted', 'declined')), created BIGINT NOT NULL, PRIMARY KEY (conversation_id, id))",
  'CREATE INDEX IF NOT EXISTS conversation_messages_history ON handmade.conversation_messages(conversation_id, created)',
];

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const uuidValue = value => typeof value === 'string' && uuid.test(value);
const realStudio = /^shop-([a-z0-9]{12})$/;
const legacyStudio = /^shop-([a-f0-9-]{36})$/i;
const conversationRows = 'SELECT c.*, p.handle, s.name AS shop_name, d.first_name, d.last_name, ' +
  'CASE WHEN s.name IS NULL THEN (SELECT payload FROM handmade.listings AS l WHERE l.seller_id = c.seller_id ' +
  'ORDER BY l.created DESC, l.id LIMIT 1) END AS latest_listing ' +
  'FROM handmade.conversations AS c JOIN handmade.studio_profiles AS p ON c.seller_id = p.account_id ' +
  'LEFT JOIN handmade.shops AS s ON c.seller_id = s.account_id LEFT JOIN handmade.account_details AS d ON c.buyer_id = d.account_id';

function conversationSummary(row, userId) {
  const role = row.buyer_id === userId ? 'buyer' : 'seller';
  return {
    id: row.id,
    studioId: 'shop-' + row.handle,
    maker: row.shop_name || (row.latest_listing && JSON.parse(row.latest_listing).maker),
    buyerName: [row.first_name, row.last_name].filter(Boolean).join(' '),
    listingId: row.listing_key || null,
    title: row.listing_title,
    currency: row.currency,
    updated: Number(row.updated),
    role,
  };
}

function cleanMessage(body, currency, role) {
  const {id, kind, text, amountCents} = body ?? {};
  const content = typeof text === 'string' ? text.trim() : '';
  if (!uuidValue(id) || !['message', 'offer', 'customization'].includes(kind) || content.length > 2000) return null;
  if (kind === 'customization' && role !== 'buyer') return null;
  if (kind !== 'offer') return content && amountCents == null ? {id, kind, content, amount: null} : null;
  if (!currency || !Number.isSafeInteger(amountCents) || amountCents < 1 || amountCents > 99_999_900) return null;
  return {id, kind, content, amount: amountCents};
}

function requireAccount(request, response, next) {
  if (!request.account) return response.status(401).json({error: 'account_login_required'});
  const expected = request.get('X-Account-Id');
  if (expected !== undefined && expected !== String(request.account.id)) {
    return response.status(409).json({error: 'account_changed'});
  }
  next();
}

export function mountSocial(app, db, {listings, listing, orders, demoCatalog}) {
  async function studioProfile(key, client = db, examples) {
    if (typeof key !== 'string') return null;
    const handle = realStudio.exec(key)?.[1];
    const legacy = legacyStudio.exec(key)?.[1];
    if (handle || legacy) {
      const row = await client.one('SELECT p.account_id, p.handle, s.name, s.country, s.city FROM handmade.studio_profiles AS p ' +
        'LEFT JOIN handmade.shops AS s ON s.account_id = p.account_id WHERE ' + (handle ? 'p.handle' : 'p.account_id') + ' = $1', [handle || legacy]);
      if (!row) return null;
      const id = 'shop-' + row.handle;
      if (row.name) return {id, owner: row.account_id, maker: row.name, country: row.country, city: row.city};
      const latest = await client.one('SELECT payload FROM handmade.listings WHERE seller_id = $1 ORDER BY created DESC, id LIMIT 1', [row.account_id]);
      if (!latest) return null;
      const {maker, country, city} = JSON.parse(latest.payload);
      return {id, owner: row.account_id, maker, country, city};
    }
    if (!key.startsWith('maker-') || key.length > 160) return null;
    const example = (examples ?? await demoCatalog.list()).find(item => studioKey(item) === key);
    return example ? {id: key, maker: example.maker, country: example.country, city: example.city} : null;
  }

  async function followStudio(request, response) {
    const accountId = request.account.id;
    const studio = await studioProfile(request.params.key);
    if (!studio) return response.status(404).json({error: 'studio_unavailable'});
    if (request.method === 'PUT') {
      const {following} = request.body ?? {};
      if (typeof following !== 'boolean') return response.status(400).json({error: 'invalid_follow'});
      if (studio.owner === accountId) return response.status(403).json({error: 'own_studio'});
      if (following) {
        await db.run('INSERT INTO handmade.studio_follows (account_id, studio_key, followed) VALUES ($1, $2, $3) ' +
          'ON CONFLICT (account_id, studio_key) DO NOTHING', [accountId, studio.id, Date.now()]);
      } else {
        await db.run('DELETE FROM handmade.studio_follows WHERE account_id = $1 AND studio_key = $2', [accountId, studio.id]);
      }
      return response.json({following, own: false});
    }
    const row = await db.one('SELECT 1 FROM handmade.studio_follows WHERE account_id = $1 AND studio_key = $2', [accountId, studio.id]);
    return response.json({following: Boolean(row), own: studio.owner === accountId});
  }

  app.get('/studios/:key/follow', requireAccount, followStudio);
  app.put('/studios/:key/follow', requireAccount, followStudio);

  app.get('/following', requireAccount, async (request, response) => {
    const accountId = request.account.id;
    const followed = await db.all('SELECT studio_key FROM handmade.studio_follows WHERE account_id = $1 ORDER BY followed DESC, studio_key', [accountId]);
    if (!followed.length) return response.json({studios: [], items: []});
    const keys = new Set(followed.map(row => row.studio_key));
    const [rows, examples] = await Promise.all([
      db.all(listings + ' JOIN handmade.studio_follows AS f ON f.studio_key = \'shop-\' || p.handle ' +
        'WHERE f.account_id = $1 ORDER BY l.created DESC, l.id', [accountId]),
      followed.some(row => row.studio_key.startsWith('maker-')) ? demoCatalog.list() : [],
    ]);
    const studioRows = await Promise.all(followed.map(row => studioProfile(row.studio_key, db, examples)));
    const studios = studioRows.filter(Boolean).map(({owner, ...studio}) => studio);
    const items = rows.map(listing).filter(item => !item.paused).concat(examples.filter(item => keys.has(studioKey(item))));
    return response.json({studios, items: await orders.withAvailability(items)});
  });

  app.post('/listings/:id/view', async (request, response) => {
    const {id} = request.params;
    const {visitorId} = request.body ?? {};
    const viewerId = request.account?.id;
    if (!uuidValue(id) || !uuidValue(visitorId)) return response.status(400).json({error: 'invalid_view'});
    const row = await db.one('SELECT seller_id, payload FROM handmade.listings WHERE id = $1', [id]);
    if (!row || JSON.parse(row.payload).paused) return response.status(404).json({error: 'listing_unavailable'});
    if (viewerId !== row.seller_id) {
      const viewer = viewerId ? 'account:' + viewerId : 'browser:' + visitorId.toLowerCase();
      await db.run('INSERT INTO handmade.listing_views (listing_id, viewer) VALUES ($1, $2) ON CONFLICT DO NOTHING', [id, viewer]);
    }
    response.json({ok: true});
  });

  app.get('/favorites', requireAccount, async (request, response) => {
    const favorites = await db.all('SELECT listing_id FROM handmade.listing_favorites WHERE account_id = $1', [request.account.id]);
    response.json({ids: favorites.map(row => row.listing_id)});
  });

  app.put('/listings/:id/favorite', requireAccount, async (request, response) => {
    const {id} = request.params;
    const {saved} = request.body ?? {};
    if (!uuidValue(id) || typeof saved !== 'boolean') return response.status(400).json({error: 'invalid_favorite'});
    if (saved) {
      await db.run('INSERT INTO handmade.listing_favorites (listing_id, account_id) ' +
        'SELECT id, $2 FROM handmade.listings WHERE id = $1 AND seller_id <> $2 ON CONFLICT DO NOTHING', [id, request.account.id]);
      const favorite = await db.one('SELECT 1 FROM handmade.listing_favorites WHERE listing_id = $1 AND account_id = $2', [id, request.account.id]);
      return response.json({saved: Boolean(favorite)});
    } else {
      await db.run('DELETE FROM handmade.listing_favorites WHERE listing_id = $1 AND account_id = $2', [id, request.account.id]);
    }
    response.json({saved: false});
  });

  app.get('/seller/analytics', requireAccount, async (request, response) => {
    if (!request.seller) return response.status(401).json({error: 'seller_login_required'});
    const sellerId = request.seller.id;
    const [followers, metrics] = await Promise.all([
      db.one('SELECT COUNT(*) AS count FROM handmade.studio_follows AS f JOIN handmade.studio_profiles AS p ' +
        "ON f.studio_key = 'shop-' || p.handle WHERE p.account_id = $1", [sellerId]),
      db.all('SELECT l.id, (SELECT COUNT(*) FROM handmade.listing_views AS v WHERE v.listing_id = l.id) AS views, ' +
        '(SELECT COUNT(*) FROM handmade.listing_favorites AS f WHERE f.listing_id = l.id) AS favorites ' +
        'FROM handmade.listings AS l WHERE l.seller_id = $1', [sellerId]),
    ]);
    response.json({followers: Number(followers.count), listings: Object.fromEntries(metrics.map(row => [row.id, {
      views: Number(row.views), favorites: Number(row.favorites),
    }]))});
  });

  async function conversationFor(client, id, accountId) {
    return client.one(conversationRows + ' WHERE c.id = $1 AND (c.buyer_id = $2 OR c.seller_id = $2)', [id, accountId]);
  }

  async function conversationDetail(row, userId) {
    const [messages, listingRow] = await Promise.all([
      db.all('SELECT id, sender_id, kind, body, amount_cents, offer_status, created ' +
        'FROM handmade.conversation_messages WHERE conversation_id = $1 ORDER BY created, id', [row.id]),
      row.listing_key && db.one('SELECT payload FROM handmade.listings WHERE id = $1 AND seller_id = $2', [row.listing_key, row.seller_id]),
    ]);
    const listingAvailable = Boolean(listingRow && !JSON.parse(listingRow.payload).paused);
    return {...conversationSummary(row, userId), listingAvailable, messages: messages.map(message => ({
      id: message.id, mine: message.sender_id === userId, kind: message.kind, text: message.body,
      amountCents: message.amount_cents, status: message.offer_status, created: Number(message.created),
    }))};
  }

  async function messageContext(client, studioId, listingId, accountId) {
    // Conversations need a reachable seller. Demo studios have publicly browsable profiles.
    if (typeof studioId !== 'string' || !(realStudio.test(studioId) || legacyStudio.test(studioId))) {
      return {error: 'messaging_unavailable', status: 404};
    }
    const studio = await studioProfile(studioId, client);
    if (!studio) return {error: 'messaging_unavailable', status: 404};
    if (studio.owner === accountId) return {error: 'own_studio', status: 403};
    if (listingId && !uuidValue(listingId)) return {error: 'listing_unavailable', status: 404};
    const existing = await client.one(conversationRows + ' WHERE c.buyer_id = $1 AND c.seller_id = $2 AND c.listing_key = $3',
      [accountId, studio.owner, listingId]);
    if (existing) return {existing};
    let title = null;
    let currency = null;
    if (listingId) {
      const row = await client.one('SELECT payload FROM handmade.listings WHERE id = $1 AND seller_id = $2', [listingId, studio.owner]);
      const item = row && JSON.parse(row.payload);
      if (!item || item.paused) return {error: 'listing_unavailable', status: 404};
      title = item.title;
      currency = countries[item.country]?.currency ?? null;
    }
    return {studio, title, currency};
  }

  const sendError = (response, result) => response.status(result.status).json({error: result.error});

  async function writeMessage(tx, row, userId, message) {
    const previous = await tx.one('SELECT sender_id, kind, body, amount_cents FROM handmade.conversation_messages ' +
      'WHERE conversation_id = $1 AND id = $2', [row.id, message.id]);
    if (previous) {
      return previous.sender_id === userId && previous.kind === message.kind && previous.body === message.content &&
        previous.amount_cents === message.amount ? {id: row.id} : {error: 'message_conflict', status: 409};
    }
    const sent = Math.max(Date.now(), Number(row.updated) + 1);
    await tx.run('INSERT INTO handmade.conversation_messages ' +
      '(conversation_id, id, sender_id, kind, body, amount_cents, offer_status, created) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
      [row.id, message.id, userId, message.kind, message.content, message.amount, message.kind === 'offer' ? 'pending' : null, sent]);
    await tx.run('UPDATE handmade.conversations SET updated = $1 WHERE id = $2', [sent, row.id]);
    return {id: row.id};
  }

  app.get('/messages', requireAccount, async (request, response) => {
    const userId = request.account.id;
    const rows = await db.all(conversationRows + ' WHERE c.buyer_id = $1 OR c.seller_id = $1 ORDER BY c.updated DESC, c.id', [userId]);
    response.json({conversations: rows.map(row => conversationSummary(row, userId))});
  });

  app.get('/messages/context', requireAccount, async (request, response) => {
    const userId = request.account.id;
    const result = await messageContext(db, request.query.studioId, request.query.listingId ?? '', userId);
    if (result.error) return sendError(response, result);
    response.json(result.existing ? {conversation: await conversationDetail(result.existing, userId)} : {
      studioId: result.studio.id, maker: result.studio.maker, listingId: request.query.listingId || null,
      title: result.title, currency: result.currency,
    });
  });

  app.get('/messages/:id', requireAccount, async (request, response) => {
    const row = await conversationFor(db, request.params.id, request.account.id);
    if (!row) return response.status(404).json({error: 'conversation_unavailable'});
    response.json(await conversationDetail(row, request.account.id));
  });

  async function sendConversation(response, result, userId) {
    if (result.error) return sendError(response, result);
    const row = await conversationFor(db, result.id, userId);
    return response.json(await conversationDetail(row, userId));
  }

  app.post('/messages', requireAccount, async (request, response) => {
    const userId = request.account.id;
    const {studioId, listingId = ''} = request.body ?? {};
    if (typeof studioId !== 'string' || studioId.length > 160 || (listingId !== '' && !uuidValue(listingId))) {
      return response.status(400).json({error: 'invalid_message'});
    }
    const result = await db.transaction(async tx => {
      const locks = ['conversation-context:' + userId + ':' + studioId + ':' + listingId];
      if (listingId) locks.push('listing:' + listingId);
      await tx.lock(locks);
      const context = await messageContext(tx, studioId, listingId, userId);
      if (context.error) return context;
      const message = cleanMessage(request.body, context.existing?.currency ?? context.currency, 'buyer');
      if (!message) return {error: 'invalid_message', status: 400};
      let row = context.existing;
      if (!row) {
        await tx.run('INSERT INTO handmade.conversations ' +
          '(id, buyer_id, seller_id, listing_key, listing_title, currency, updated) VALUES ($1, $2, $3, $4, $5, $6, $7) ' +
          'ON CONFLICT (buyer_id, seller_id, listing_key) DO NOTHING',
          [randomUUID(), userId, context.studio.owner, listingId, context.title, context.currency, Date.now()]);
        row = (await messageContext(tx, context.studio.id, listingId, userId)).existing;
      }
      await tx.lock(['conversation:' + row.id]);
      return writeMessage(tx, await conversationFor(tx, row.id, userId), userId, message);
    });
    return sendConversation(response, result, userId);
  });

  app.post('/messages/:id', requireAccount, async (request, response) => {
    const userId = request.account.id;
    const result = await db.transaction(async tx => {
      await tx.lock(['conversation:' + request.params.id]);
      const row = await conversationFor(tx, request.params.id, userId);
      if (!row) return {error: 'conversation_unavailable', status: 404};
      const message = cleanMessage(request.body, row.currency, row.buyer_id === userId ? 'buyer' : 'seller');
      return message ? writeMessage(tx, row, userId, message) : {error: 'invalid_message', status: 400};
    });
    return sendConversation(response, result, userId);
  });

  app.put('/messages/:id/offers/:messageId', requireAccount, async (request, response) => {
    const {id, messageId} = request.params;
    const {status} = request.body ?? {};
    const userId = request.account.id;
    if (!['accepted', 'declined'].includes(status)) return response.status(400).json({error: 'invalid_offer'});
    const result = await db.transaction(async tx => {
      await tx.lock(['conversation:' + id]);
      const row = await conversationFor(tx, id, userId);
      if (!row) return {error: 'conversation_unavailable', status: 404};
      const offer = await tx.one('SELECT sender_id, offer_status FROM handmade.conversation_messages ' +
        "WHERE conversation_id = $1 AND id = $2 AND kind = 'offer'", [id, messageId]);
      if (!offer || offer.sender_id === userId) return {error: 'offer_unavailable', status: 404};
      if (offer.offer_status === status) return {id};
      if (offer.offer_status !== 'pending') return {error: 'offer_conflict', status: 409};
      await tx.run('UPDATE handmade.conversation_messages SET offer_status = $1 WHERE conversation_id = $2 AND id = $3', [status, id, messageId]);
      await tx.run('UPDATE handmade.conversations SET updated = $1 WHERE id = $2', [Math.max(Date.now(), Number(row.updated) + 1), id]);
      return {id};
    });
    return sendConversation(response, result, userId);
  });
}
