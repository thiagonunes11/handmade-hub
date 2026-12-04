import { itemCopy, seed } from '../src/catalog.js';

export function importDemoCatalog(db) {
  return db.transaction(async tx => {
    let inserted = 0;
    for (const item of seed) {
      const translations = Object.fromEntries(['en', 'es'].map(locale => {
        const {title, description, story} = itemCopy(item, locale);
        return [locale, [title, description, story]];
      }));
      inserted += await tx.run(
        'INSERT INTO handmade.demo_catalog ' +
        '(id, title, maker, country, city, category, price, position, color, description, story, translations) ' +
        'VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT (id) DO NOTHING',
        [Number(item.id), item.title, item.maker, item.country, item.city, item.category, item.price,
          item.position, item.color, item.description, item.story, JSON.stringify(translations)],
      );
    }
    const {count} = await tx.one('SELECT COUNT(*) AS count FROM handmade.demo_catalog');
    return {inserted, total: Number(count)};
  });
}

const select = 'SELECT id, title, maker, country, city, category, price, position, color, description, story, stock, translations FROM handmade.demo_catalog';

function readProduct({id, price, stock, ...details}) {
  return {...details, id: String(id), price: Number(price), fulfillment: {mode: 'ready', stock}};
}

export function openDemoCatalog(db, mode) {
  if (mode === 'sqlite') {
    const examples = new Map(seed.map(item => [item.id, item]));
    return {list: () => seed, find: (_transaction, id) => examples.get(id)};
  }

  return {
    async list() {
      return (await db.all(select + ' ORDER BY id')).map(readProduct);
    },
    async find(transaction, id) {
      if (!/^[1-9][0-9]?$/.test(id)) return undefined;
      const row = await transaction.one(select + ' WHERE id = $1', [Number(id)]);
      return row ? readProduct(row) : undefined;
    },
  };
}
