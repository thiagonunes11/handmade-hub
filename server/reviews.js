import { randomUUID } from 'node:crypto';
import { studioKey } from '../src/catalog.js';

export function mountReviews(app, db, demoCatalog, shopFor, photos, studios) {
  const route = '/studios/:key';
  async function resolveStudio(request, response, next) {
    const {key} = request.params;
    let profile;
    let studio = key;
    // `shop-<handle>` is the public link; `shop-<account id>` is the older form, still accepted.
    const handle = /^shop-([a-z0-9]{12})$/.exec(key)?.[1];
    const legacy = /^shop-([a-f0-9-]{36})$/i.exec(key)?.[1];
    const found = handle ? await studios.byHandle(handle) : legacy ? await studios.byAccount(legacy) : null;
    if (found) {
      const sellerId = found.account_id;
      const shop = await shopFor(sellerId);
      if (shop) {
        profile = {maker: shop.name, story: shop.story, city: shop.city, country: shop.country,
          ...(shop.vacation && {vacation: true})};
      } else {
        const row = await db.one('SELECT payload FROM handmade.listings WHERE seller_id = $1 ORDER BY created DESC, id LIMIT 1', [sellerId]);
        if (row) {
          const {maker, story, city, country} = JSON.parse(row.payload);
          profile = {maker, story, city, country};
        }
      }
      if (profile) Object.assign(profile, {key: 'shop-' + found.handle, photo: photos.url(found.photo)});
      // Reviews stay stored under the account, so links of either form share them.
      studio = 'shop-' + sellerId;
    } else if (key.startsWith('maker-')) {
      const demo = (await demoCatalog.list()).find(item => studioKey(item) === key);
      if (demo) {
        const {maker, story, city, country} = demo;
        profile = {maker, story, city, country};
      }
    }
    if (!profile) return response.status(404).json({error: 'studio_unavailable'});
    request.studio = studio;
    request.studioProfile = profile;
    next();
  }

  async function listReviews(request) {
    // `author` is the name the review was published with. Reviews marked `follows_profile` carry the profile's name
    // and photo; an older public nickname stays as chosen, without the photo, even if the profile takes that name.
    const rows = await db.all('SELECT r.id, r.author, r.comment, r.half_stars, r.account_id, r.updated, ' +
      'CASE WHEN r.follows_profile = 1 THEN d.photo END AS photo FROM handmade.studio_reviews AS r ' +
      'LEFT JOIN handmade.account_details AS d ON d.account_id = r.account_id ' +
      'WHERE r.studio = $1 ORDER BY r.updated DESC, r.id', [request.studio]);
    return {
      average: rows.length ? rows.reduce((total, row) => total + row.half_stars, 0) / (2 * rows.length) : null,
      reviews: rows.map(row => {
        const mine = row.account_id === request.account?.id;
        return {
          id: row.id, author: row.author, photo: photos.url(row.photo), comment: row.comment, stars: row.half_stars / 2, mine,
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
    const {stars, comment, expected} = request.body ?? {};
    if (typeof stars !== 'number' || !Number.isInteger(stars * 2) || stars < 0.5 || stars > 5 ||
        typeof comment !== 'string' || comment.trim().length > 500 ||
        (expected !== undefined && expected !== null && !Number.isSafeInteger(expected))) {
      return response.status(400).json({error: 'invalid_review'});
    }
    // `expected` is the version the buyer edited; null means they saw no review of theirs.
    const saved = await db.transaction(async tx => {
      // The name is read under the profile's lock, so a rename saved meanwhile is not overwritten with the old name.
      await tx.lock(['account:details:' + request.account.id, 'review:' + request.studio + ':' + request.account.id]);
      const details = await tx.one('SELECT first_name, last_name FROM handmade.account_details WHERE account_id = $1', [request.account.id]);
      if (!details) return 'profile_required';
      // Demo profiles made from an older one-word review name have no last name.
      const author = [details.first_name, details.last_name].filter(Boolean).join(' ');
      const current = await tx.one('SELECT updated FROM handmade.studio_reviews WHERE studio = $1 AND account_id = $2',
        [request.studio, request.account.id]);
      const version = current ? Number(current.updated) : null;
      if (expected !== undefined && expected !== version) return false;
      // The review is signed with the profile name, so from now on it follows the profile.
      await tx.run('INSERT INTO handmade.studio_reviews (studio, account_id, id, half_stars, author, comment, updated, follows_profile) ' +
        'VALUES ($1,$2,$3,$4,$5,$6,$7,1) ON CONFLICT (studio, account_id) DO UPDATE SET ' +
        'half_stars = excluded.half_stars, author = excluded.author, comment = excluded.comment, updated = excluded.updated, follows_profile = 1',
        [request.studio, request.account.id, randomUUID(), stars * 2, author, comment.trim(),
          Math.max(Date.now(), (version ?? 0) + 1)]);
      return true;
    });
    if (saved === 'profile_required') return response.status(403).json({error: 'profile_required'});
    if (!saved) return response.status(409).json({error: 'review_conflict', ...await listReviews(request)});
    next();
  }, reviews);
}
