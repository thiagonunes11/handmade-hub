import { randomUUID } from 'node:crypto';
import { studioKey } from '../src/catalog.js';

export function mountReviews(app, db, demoCatalog, shopFor) {
  const route = '/studios/:key';
  async function resolveStudio(request, response, next) {
    const {key} = request.params;
    let profile;
    if (/^shop-[a-f0-9-]{36}$/i.test(key)) {
      const sellerId = key.slice(5);
      const shop = await shopFor(sellerId);
      if (shop) {
        profile = {maker: shop.name, story: shop.story, city: shop.city, country: shop.country};
      } else {
        const row = await db.one('SELECT payload FROM handmade.listings WHERE seller_id = $1 ORDER BY created DESC, id LIMIT 1', [sellerId]);
        if (row) {
          const {maker, story, city, country} = JSON.parse(row.payload);
          profile = {maker, story, city, country};
        }
      }
    } else if (key.startsWith('maker-')) {
      const demo = (await demoCatalog.list()).find(item => studioKey(item) === key);
      if (demo) {
        const {maker, story, city, country} = demo;
        profile = {maker, story, city, country};
      }
    }
    if (!profile) return response.status(404).json({error: 'studio_unavailable'});
    request.studio = key;
    request.studioProfile = profile;
    next();
  }

  async function listReviews(request) {
    const rows = await db.all('SELECT id, author, comment, half_stars, account_id, updated FROM handmade.studio_reviews ' +
      'WHERE studio = $1 ORDER BY updated DESC, id', [request.studio]);
    return {
      average: rows.length ? rows.reduce((total, row) => total + row.half_stars, 0) / (2 * rows.length) : null,
      reviews: rows.map(row => {
        const mine = row.account_id === request.account?.id;
        return {
          id: row.id, author: row.author, comment: row.comment, stars: row.half_stars / 2, mine,
          ...(mine && {version: Number(row.updated)}),
        };
      }),
    };
  }

  async function reviews(request, response) {
    response.json(await listReviews(request));
  }

  app.get(route, resolveStudio, (request, response) => response.json(request.studioProfile));
  app.get(route + '/reviews', resolveStudio, reviews);
  app.put(route + '/reviews', resolveStudio, async (request, response, next) => {
    if (!request.account) return response.status(401).json({error: 'account_login_required'});
    const {stars, author, comment, expected} = request.body ?? {};
    if (typeof stars !== 'number' || !Number.isInteger(stars * 2) || stars < 0.5 || stars > 5 ||
        typeof author !== 'string' || !author.trim() || author.trim().length > 55 ||
        typeof comment !== 'string' || comment.trim().length > 500 ||
        (expected !== undefined && expected !== null && !Number.isSafeInteger(expected))) {
      return response.status(400).json({error: 'invalid_review'});
    }
    // `expected` is the version the buyer edited; null means they saw no review of theirs.
    const saved = await db.transaction(async tx => {
      await tx.lock(['review:' + request.studio + ':' + request.account.id]);
      const current = await tx.one('SELECT updated FROM handmade.studio_reviews WHERE studio = $1 AND account_id = $2',
        [request.studio, request.account.id]);
      const version = current ? Number(current.updated) : null;
      if (expected !== undefined && expected !== version) return false;
      await tx.run('INSERT INTO handmade.studio_reviews (studio, account_id, id, half_stars, author, comment, updated) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (studio, account_id) DO UPDATE SET ' +
        'half_stars = excluded.half_stars, author = excluded.author, comment = excluded.comment, updated = excluded.updated',
        [request.studio, request.account.id, randomUUID(), stars * 2, author.trim(), comment.trim(),
          Math.max(Date.now(), (version ?? 0) + 1)]);
      return true;
    });
    if (!saved) return response.status(409).json({error: 'review_conflict', ...await listReviews(request)});
    next();
  }, reviews);
}
