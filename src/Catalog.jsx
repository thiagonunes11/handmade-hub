import { categories, formatPrice } from './catalog.js';
import { fulfillmentLabel, remainingStock } from './commerce.js';

export function ProductPhoto({ item }) {
  if (item.image) return <img className="photo" src={item.image} alt="" />;
  return (
    <span
      className={item.country === 'BR' ? 'photo' : 'photo market-photo'}
      style={{'--position': item.position, '--photo-color': item.color}}
      aria-hidden="true"
    />
  );
}

export default function Catalog({ items, locale, text, currency, converted, query, category, buyerView, favorites, onSearch, onCategory, onItem, onFavorite, filterCount, onFilters }) {
  const exploring = buyerView === 'explore';
  const titles = {explore: 'Peças perto de você', saved: 'Peças salvas', studio: 'Peças do ateliê'};
  const emptyMessages = {
    explore: 'Nenhuma peça encontrada com esses filtros.',
    studio: 'Este ateliê ainda não tem peças na vitrine.',
    saved: 'Toque no coração de uma peça para salvá-la.',
  };
  return (
    <section id="catalogo" aria-labelledby="catalog-title">
      <div className="catalog-head">
        <h2 id="catalog-title">{text(titles[buyerView])}</h2>
        {exploring && <div className="catalog-tools">
          <label className="search">
            <span aria-hidden="true">⌕</span>
            <input
              type="search"
              aria-label={text('Buscar uma peça, artesão ou cidade')}
              placeholder={text('Buscar peças')}
              value={query}
              onChange={event => onSearch(event.target.value)}
            />
          </label>
          <button type="button" className="secondary filter-button" onClick={onFilters}>
            {text('Filtros')}{filterCount > 0 && <span className="filter-count">{filterCount}</span>}
          </button>
        </div>}
      </div>
      {exploring && <div className="categories" role="group" aria-label={text('Filtrar por categoria')}>
        {categories.map(choice => (
          <button key={choice} type="button" className="chip" aria-pressed={choice === category} onClick={() => onCategory(choice)}>
            {text(choice)}
          </button>
        ))}
      </div>}
      <p className="listing-count" aria-live="polite">
        {items.length} {text(items.length === 1 ? 'peça' : 'peças')}
        {converted && <> · {text('Câmbio ilustrativo')} ({currency})</>}
      </p>
      <div className="grid">
        {!items.length && <p className="empty">{text(emptyMessages[buyerView])}</p>}
        {items.map(item => {
          const saved = favorites.includes(item.id);
          return (
            <article className="item" key={item.id}>
              <button className="item-open" type="button" onClick={() => onItem(item.id)}>
                <ProductPhoto item={item} />
                <span className="item-title">{item.title}</span>
                <span className="meta">{item.maker} · {item.city}</span>
                <span className="price">{formatPrice(item, locale, currency)}</span>
                <span className="seller-status">{text(item.legacy ? 'Somente consulta' : item.shopVacation ? 'Modo férias' : remainingStock(item) === 0 ? 'Esgotado' : fulfillmentLabel(item))}</span>
              </button>
              <button
                type="button"
                className="heart"
                aria-label={text('Salvar') + ' ' + item.title}
                aria-pressed={saved}
                onClick={() => onFavorite(item.id)}
              >
                {saved ? '♥' : '♡'}
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
