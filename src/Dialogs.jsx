import { useEffect, useRef, useState } from 'react';
import { categories, countries, formatPrice } from './catalog.js';
import { ProductPhoto } from './Catalog.jsx';
import { preparePhoto } from './storage.js';
import SellerLogin from './SellerLogin.jsx';
import { serverMessage } from './api.js';
import { Checkout, FulfillmentFields, ProductPurchase, ProductionTime } from './Commerce.jsx';
import { amountInCents, fulfillmentFor, fulfillmentLabel, remainingStock } from './commerce.js';

function LocationFields({ selection, onChange, text, countryName, selling = false, existingItems = [] }) {
  const { country, city } = selection;
  const cities = [...new Set([
    ...countries[country].cities,
    ...existingItems.filter(item => item.country === country).map(item => item.city),
  ])];
  return (
    <div className="row location-fields">
      <label>
        {text(selling ? 'País de envio' : 'País')}
        <select
          name="country"
          value={country}
          onChange={event => {
            const nextCountry = event.target.value;
            onChange({country: nextCountry, city: selling ? countries[nextCountry].cities[0] : ''});
          }}
        >
          {Object.keys(countries).map(code => <option key={code} value={code}>{countryName(code)}</option>)}
        </select>
      </label>
      <label>
        {text(selling ? 'Cidade de envio' : 'Cidade')}
        <select name="city" value={city} onChange={event => onChange({country, city: event.target.value})}>
          {!selling && <option value="">{text('Todas as cidades')}</option>}
          {cities.map(choice => <option key={choice}>{choice}</option>)}
        </select>
      </label>
    </div>
  );
}

function LocationForm({ location, items, text, countryName, onApply, close }) {
  const [selection, setSelection] = useState(location);
  return (
    <>
      <h2 id="panel-title">{text('Onde você quer buscar?')}</h2>
      <form className="form" onSubmit={event => {
        event.preventDefault();
        onApply(selection);
        close();
      }}>
        <LocationFields selection={selection} onChange={setSelection} text={text} countryName={countryName} existingItems={items} />
        <button className="primary" type="submit">{text('Ver peças')}</button>
      </form>
    </>
  );
}

function FilterForm({ filters, currency, text, onApply, close }) {
  const [draft, setDraft] = useState(filters);
  const invalid = draft.min !== '' && draft.max !== '' && Number(draft.min) > Number(draft.max);

  function submit(event) {
    event.preventDefault();
    if (invalid) return;
    onApply(draft);
    close();
  }

  return (
    <>
      <h2 id="panel-title">{text('Filtros')}</h2>
      <form className="form" onSubmit={submit}>
        <fieldset className="price-filter">
          <legend>{text('Faixa de preço')} · {currency}</legend>
          <div className="row">
            <label>{text('Mínimo')}
              <input type="number" min="0" step="0.01" value={draft.min} onChange={event => setDraft({...draft, min: event.target.value})} />
            </label>
            <label>{text('Máximo')}
              <input type="number" min="0" step="0.01" value={draft.max} onChange={event => setDraft({...draft, max: event.target.value})} />
            </label>
          </div>
          {invalid && <p role="alert">{text('O valor máximo deve ser igual ou maior que o mínimo.')}</p>}
        </fieldset>
        <label>{text('Ordenar por')}
          <select value={draft.order} onChange={event => setDraft({...draft, order: event.target.value})}>
            <option value="default">{text('Ordem padrão')}</option>
            <option value="low">{text('Menor preço')}</option>
            <option value="high">{text('Maior preço')}</option>
          </select>
        </label>
        <div className="actions">
          <button type="button" className="secondary" onClick={() => setDraft({min: '', max: '', order: 'default'})}>{text('Limpar filtros')}</button>
          <button type="submit" className="primary" disabled={invalid}>{text('Aplicar filtros')}</button>
        </div>
      </form>
    </>
  );
}

function ListingForm({ location, text, countryName, onPublish, close }) {
  const pickupCities = countries[location.country].cities;
  const [selection, setSelection] = useState(() => ({
    country: location.country,
    city: pickupCities.includes(location.city) ? location.city : pickupCities[0],
  }));
  const [photoName, setPhotoName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = data.get('title').trim();
    const maker = data.get('maker').trim();
    setError('');
    if (!title || !maker) {
      setError('Preencha o título e o nome do ateliê.');
      return;
    }

    setSubmitting(true);
    let image;
    try {
      image = await preparePhoto(data.get('photo'));
    } catch {
      setError('Não foi possível abrir essa foto. Escolha outra imagem.');
      setSubmitting(false);
      return;
    }

    const fulfillment = data.get('fulfillmentMode') === 'made' ? {
      mode: 'made',
      productionDays: Number(data.get('productionDays')),
      personalizationFeeCents: amountInCents(Number(data.get('personalizationFee') ?? 0)),
    } : {mode: 'ready', stock: Number(data.get('stock'))};
    try {
      await onPublish({
        ...selection, fulfillment,
        title, maker, image,
        category: data.get('category'),
        price: Number(data.get('price')),
        description: data.get('description').trim(),
        story: data.get('story').trim(),
      });
      close();
    } catch (failure) {
      setError(serverMessage(failure));
      setSubmitting(false);
    }
  }

  return (
    <>
      <h2 id="panel-title">{text('Anunciar uma peça')}</h2>
      <form className="form" onSubmit={submit}>
        <label className="photo-field">
          {text('Foto da peça')}
          <input
            className="photo-input"
            type="file"
            name="photo"
            accept="image/*"
            aria-label={text('Foto da peça')}
            required
            onChange={event => setPhotoName(event.target.files[0]?.name ?? '')}
          />
          <span className="photo-trigger">
            <span>{text('Selecionar foto')}</span>
            {photoName && <span className="photo-filename">{photoName}</span>}
          </span>
        </label>
        <label>{text('Título')}<input name="title" maxLength={75} required placeholder={text('Ex.: Bolsa de crochê Areia')} /></label>
        <div className="row">
          <label>{text('Preço em') + ' ' + countries[selection.country].currency}
            <input name="price" type="number" min="0.01" max="999999" step="0.01" required />
          </label>
          <label>{text('Categoria')}
            <select name="category">
              {categories.slice(1).map(choice => <option key={choice} value={choice}>{text(choice)}</option>)}
            </select>
          </label>
        </div>
        <label>{text('Nome do ateliê')}<input name="maker" maxLength={55} required /></label>
        <LocationFields selection={selection} onChange={setSelection} text={text} countryName={countryName} selling />
        <FulfillmentFields currency={countries[selection.country].currency} text={text} />
        <details className="listing-details">
          <summary>{text('Descrição e história do ateliê (opcional)')}</summary>
          <label>{text('Descrição da peça')}<textarea name="description" rows={2} maxLength={320} /></label>
          <label>{text('História do ateliê')}<textarea name="story" rows={3} maxLength={480} /></label>
        </details>
        <label className="check"><input name="handmade" type="checkbox" required />{text('Eu fiz esta peça.')}</label>
        <button className="primary" type="submit" disabled={submitting}>{text('Publicar no catálogo de demonstração')}</button>
        {error && <p role="alert">{text(error)}</p>}
      </form>
    </>
  );
}

export default function Dialogs({ view, location, items, purchasable, owned, cartLines, locale, text, countryName, filters, currency, onView, onLocation, onPublish, onAdd, onOrder, onOrders, onFilters, onAuthenticate }) {
  const dialogRef = useRef(null);
  const close = () => dialogRef.current.close();
  const isOpen = Boolean(view);

  useEffect(() => {
    if (isOpen && !dialogRef.current.open) dialogRef.current.showModal();
  }, [isOpen]);

  const item = items.find(piece => piece.id === view?.id);
  let content;

  if (view?.type === 'seller-login') {
    content = <SellerLogin text={text} onAuthenticate={onAuthenticate} close={close} />;
  } else if (view?.type === 'location') {
    content = <LocationForm location={location} items={items} text={text} countryName={countryName} onApply={onLocation} close={close} />;
  } else if (view?.type === 'filters') {
    content = <FilterForm filters={filters} currency={currency} text={text} onApply={onFilters} close={close} />;
  } else if (view?.type === 'sell') {
    content = <ListingForm location={location} text={text} countryName={countryName} onPublish={onPublish} close={close} />;
  } else if (view?.type === 'checkout') {
    content = <Checkout lines={cartLines} locale={locale} text={text} countryName={countryName} onOrder={onOrder} />;
  } else if (view?.type === 'order-placed') {
    content = <>
      <h2 id="panel-title">{text('Pedido confirmado')}</h2>
      <p>{text('Pedido')} #{view.orderId.slice(0, 8).toUpperCase()}</p>
      <button type="button" className="primary" onClick={() => { onOrders(); close(); }}>{text('Ver meus pedidos')}</button>
    </>;
  } else if (item && view.type === 'product') {
    content = <>
      <h2 id="panel-title">{item.title}</h2>
      <ProductPhoto item={item} />
      <p className="meta">{text(item.category)} · {text('Envio de')} {item.city}</p>
      <p className="studio-story">{item.description}</p>
      <p className="price">{formatPrice(item, locale, currency)}
        {currency !== 'local' && currency !== countries[item.country].currency && (
          <span className="price-note meta"> · {text('Câmbio ilustrativo')} ({currency})</span>
        )}
      </p>
      <ProductPurchase
        key={item.id} item={item} commerce={purchasable.has(item.id)} ownListing={owned.has(item.id)} locale={locale} text={text}
        onAdd={(product, personalization) => { if (onAdd(product, personalization)) close(); }}
      />
      <div className="actions">
        <button className="secondary" type="button" onClick={() => onView({type: 'studio', id: item.id})}>
          {text('Ver ateliê')}
        </button>
      </div>
      {view.error && <p className="form-error" role="alert">{text(view.error)}</p>}
    </>;
  } else if (item && view.type === 'seller-product') {
    content = <>
      <h2 id="panel-title">{item.title}</h2>
      <ProductPhoto item={item} />
      <p className="meta">{text(item.category)} · {text('Envio de')} {item.city}</p>
      <p className="studio-story">{item.description}</p>
      <p className="price">{formatPrice(item, locale, 'local')}</p>
      <p className="item-availability">
        {text(fulfillmentLabel(item))} · {fulfillmentFor(item).mode === 'made'
          ? <ProductionTime days={fulfillmentFor(item).productionDays} text={text} />
          : remainingStock(item) + ' ' + text('em estoque')}
      </p>
    </>;
  } else if (item && view.type === 'studio') {
    content = <>
      <h2 id="panel-title">{item.maker}</h2>
      <p className="meta">{item.city} · {countryName(item.country)}</p>
      <h3>{text('Sobre o ateliê')}</h3>
      <p className="studio-story">{item.story}</p>
      <h3>{text('Peças do ateliê')}</h3>
      <div className="studio-grid">
        {items.filter(piece => piece.maker === item.maker && piece.country === item.country).map(piece => (
          <button key={piece.id} className="item-open" type="button" onClick={() => onView({type: 'product', id: piece.id})}>
            <ProductPhoto item={piece} />
            <span className="item-title">{piece.title}</span>
          </button>
        ))}
      </div>
    </>;
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="panel-title" onClose={() => onView(null)}>
      <button className="close" type="button" aria-label={text('Fechar')} onClick={close}>×</button>
      {content}
    </dialog>
  );
}
