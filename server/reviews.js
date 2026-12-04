import { randomUUID } from 'node:crypto';
import { studioKey } from '../src/catalog.js';

// Resolve identity from a public listing so a renamed shop keeps its reviews.
export function mountReviews(app, db, demoCatalog) {
  const route = '/listings/:id/studio-reviews';
  async function resolveStudio(request, response, next) {
    const {id} = request.params;
    const row = await db.one('SELECT l.payload, s.account_id AS shop_id FROM handmade.listings l ' +
      'LEFT JOIN handmade.shops s ON s.account_id = l.seller_id WHERE l.id = $1', [id]);
    const item = row ? {...JSON.parse(row.payload), shopId: row.shop_id} : await demoCatalog.find(db, id);
    if (!item || item.paused) return response.status(404).json({error: 'listing_unavailable'});
    request.studio = studioKey(item);
    next();
  }

  async function reviews(request, response) {
    const rows = await db.all('SELECT id, author, comment, half_stars, account_id FROM handmade.studio_reviews ' +
      'WHERE studio = $1 ORDER BY updated DESC, id', [request.studio]);
    response.json({
      average: rows.length ? rows.reduce((total, row) => total + row.half_stars, 0) / (2 * rows.length) : null,
      reviews: rows.map(row => ({
        id: row.id, author: row.author, comment: row.comment, stars: row.half_stars / 2, mine: row.account_id === request.account?.id,
      })),
    });
  }

  app.get(route, resolveStudio, reviews);
  app.put(route, resolveStudio, async (request, response, next) => {
    if (!request.account) return response.status(401).json({error: 'account_login_required'});
    const {stars, author, comment} = request.body ?? {};
    if (typeof stars !== 'number' || !Number.isInteger(stars * 2) || stars < 0.5 || stars > 5 ||
        typeof author !== 'string' || !author.trim() || author.trim().length > 55 ||
        typeof comment !== 'string' || comment.trim().length > 500) {
      return response.status(400).json({error: 'invalid_review'});
    }
    await db.run('INSERT INTO handmade.studio_reviews (studio, account_id, id, half_stars, author, comment, updated) ' +
      'VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (studio, account_id) DO UPDATE SET ' +
      'half_stars = excluded.half_stars, author = excluded.author, comment = excluded.comment, updated = excluded.updated',
      [request.studio, request.account.id, randomUUID(), stars * 2, author.trim(), comment.trim(), Date.now()]);
    next();
  }, reviews);
}
