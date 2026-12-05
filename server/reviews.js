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

  app.get(route, resolveStudio, (request, response) => response.json(request.studioProfile));
  app.get(route + '/reviews', resolveStudio, reviews);
  app.put(route + '/reviews', resolveStudio, async (request, response, next) => {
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
