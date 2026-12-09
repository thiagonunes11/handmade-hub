import { useEffect, useRef, useState } from 'react';
import { categories, countries, formatPrice, studioKey } from './catalog.js';
import { ProductPhoto } from './Catalog.jsx';
import { preparePhoto } from './storage.js';
import AccountLogin from './AccountLogin.jsx';
import { PhotoPicker } from './Avatar.jsx';
import { serverMessage } from './api.js';
import { Messages, isMessageableStudio } from './Social.jsx';
import { closeOnBackdropClick } from './backdrop.js';
import { NotificationsPanel } from './Notifications.jsx';
import { Checkout, FulfillmentFields, ProductPurchase, ProductionTime } from './Commerce.jsx';
import { amountInCents, fulfillmentFor, fulfillmentLabel, isPickupLocation, remainingStock } from './commerce.js';

function LocationFields({ selection, onChange, text, countryName, selling = false, shop = false, existingItems = [] }) {
  const { country, city } = selection;
  const cities = [...new Set([
    ...countries[country].cities,
    ...existingItems.filter(item => item.country === country).map(item => item.city),
  ])];
  return (
    <div className="row location-fields">
      <label>
        {text(selling && !shop ? 'País de envio' : 'País')}
        <select
          name="country"
          value={country}
          onChange={event => {
            const nextCountry = event.target.value;
            onChange({country: nextCountry, city: selling && !shop ? countries[nextCountry].cities[0] : ''});
          }}
        >
          {Object.keys(countries).map(code => <option key={code} value={code}>{countryName(code)}</option>)}
        </select>
      </label>
      <label>
        {text(selling && !shop ? 'Cidade de envio' : 'Cidade')}
        <select name="city" required={shop} value={city} onChange={event => onChange({country, city: event.target.value})}>
          {shop && <option value="">{text('Selecione uma cidade')}</option>}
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

function PickupFields({ pickup, text }) {
  const [enabled, setEnabled] = useState(Boolean(pickup));
  return (
    <fieldset className="commerce-fields">
      <legend>{text('Retirada local combinada')}</legend>
      <label className="check">
        <input name="pickupEnabled" type="checkbox" checked={enabled} onChange={event => setEnabled(event.target.checked)} />
        {text('Oferecer retirada em João Pessoa')}
      </label>
      {enabled && <label>{text('Instruções de retirada')}
        <textarea name="pickupInstructions" defaultValue={pickup?.instructions} rows={2} maxLength={180} required
          placeholder={text('Ex.: bairro ou ponto de retirada')} />
      </label>}
    </fieldset>
  );
}

function ListingForm({ location, shop, item, text, countryName, onPublish, onEdit, close }) {
  const [original] = useState(item);
  const cities = countries[location.country].cities;
  const [selection, setSelection] = useState(() => ({
    country: original?.country ?? location.country,
    city: original?.city ?? (cities.includes(location.city) ? location.city : cities[0]),
  }));
  const [photoName, setPhotoName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = data.get('title').trim();
    const maker = shop?.name ?? data.get('maker')?.trim();
    setError('');
    if (!title || (!original && !maker)) {
      setError(original ? 'Confira os dados do anúncio e tente novamente.' : 'Preencha o título e o nome do ateliê.');
      return;
    }

    setSubmitting(true);
    const mode = original ? fulfillmentFor(original).mode : data.get('fulfillmentMode');
    const fulfillment = mode === 'made' ? {
      mode: 'made',
      productionDays: Number(data.get('productionDays')),
      personalizationFeeCents: amountInCents(Number(data.get('personalizationFee') ?? 0)),
    } : {mode: 'ready', stock: Number(data.get('stock'))};
    const pickup = data.has('pickupEnabled') ? {instructions: data.get('pickupInstructions').trim()} : null;
    const fields = {title, category: data.get('category'), price: Number(data.get('price')), description: data.get('description').trim()};
    try {
      if (original) {
        const previous = {...original, description: original.description ?? ''};
        const changes = Object.fromEntries(Object.entries(fields).filter(([key, value]) => value !== previous[key]));
        if (pickup?.instructions !== original.pickup?.instructions) changes.pickup = pickup;
        if (fulfillment.mode === 'ready' && fulfillment.stock !== remainingStock(original)) changes.availableStock = fulfillment.stock;
        if (fulfillment.mode === 'made') {
          const before = fulfillmentFor(original);
          if (fulfillment.productionDays !== before.productionDays) changes.productionDays = fulfillment.productionDays;
          if (fulfillment.personalizationFeeCents !== before.personalizationFeeCents) changes.personalizationFeeCents = fulfillment.personalizationFeeCents;
        }
        if (Object.keys(changes).length) await onEdit(original.id, changes);
      } else {
        let image;
        try {
          image = await preparePhoto(data.get('photo'));
        } catch {
          setError('Não foi possível abrir essa foto. Escolha outra imagem.');
          setSubmitting(false);
          return;
        }
        await onPublish({
          ...selection, ...fields, fulfillment, pickup, maker, image,
          story: shop?.story ?? data.get('story')?.trim(), handmade: data.has('handmade'),
        });
      }
      close();
    } catch (failure) {
      setError(serverMessage(failure));
      setSubmitting(false);
    }
  }

  return (
    <>
      <h2 id="panel-title">{text(original ? 'Editar anúncio' : 'Anunciar uma peça')}</h2>
      {shop && <p className="meta">{shop.name}</p>}
      <form className="form" onSubmit={submit}>
        {!original && <label className="photo-field">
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
        </label>}
        <label>{text('Título')}<input name="title" maxLength={75} defaultValue={original?.title} required placeholder={text('Ex.: Bolsa de crochê Areia')} /></label>
        <div className="row">
          <label>{text('Preço em') + ' ' + countries[selection.country].currency}
            <input name="price" type="number" min="0.01" max="999999" step="0.01" defaultValue={original?.price} required />
          </label>
          <label>{text('Categoria')}
            <select name="category" defaultValue={original?.category}>
              {categories.slice(1).map(choice => <option key={choice} value={choice}>{text(choice)}</option>)}
            </select>
          </label>
        </div>
        {!original && !shop && <label>{text('Nome do ateliê')}<input name="maker" maxLength={55} required /></label>}
        {!original && !shop && <LocationFields selection={selection} onChange={setSelection} text={text} countryName={countryName} selling />}
        <label>{text('Descrição da peça')}<textarea name="description" rows={2} maxLength={320} defaultValue={original?.description} /></label>
        <FulfillmentFields item={original} currency={countries[selection.country].currency} text={text} />
        {!original && shop ? <details className="listing-details">
          <summary>{text('Opções de envio')}</summary>
          <LocationFields selection={selection} onChange={setSelection} text={text} countryName={countryName} selling />
          {isPickupLocation(selection) && <PickupFields text={text} />}
        </details> : <>
          {isPickupLocation(selection) && <PickupFields pickup={original?.pickup} text={text} />}
          {!original && <label>{text('História do ateliê')}<textarea name="story" rows={3} maxLength={480} /></label>}
        </>}
        {!original && <label className="check"><input name="handmade" type="checkbox" required />{text('Eu fiz esta peça.')}</label>}
        <button className="primary" type="submit" disabled={submitting}>{text(original ? 'Salvar alterações' : 'Publicar no catálogo de demonstração')}</button>
        {error && <p role="alert">{text(error)}</p>}
      </form>
    </>
  );
}

function ShopSetup({location, shop, text, countryName, onSave}) {
  const [selection, setSelection] = useState(() => ({
    country: shop?.country ?? location.country,
    city: shop?.city || location.city || countries[location.country].cities[0],
  }));
  const [name, setName] = useState(shop?.name ?? '');
  const [story, setStory] = useState(shop?.story ?? '');
  // undefined keeps the saved photo, '' removes it and a data URL replaces it.
  const [photo, setPhoto] = useState();
  const [processing, setProcessing] = useState(false);
  const shownPhoto = photo === undefined ? shop?.photo : photo;
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef(null);

  useEffect(() => { heading.current?.focus(); }, []);

  async function submit(event) {
    event.preventDefault();
    if (processing) return;
    setError('');
    setSubmitting(true);
    try {
      await onSave({...selection, name, story, handmade: new FormData(event.currentTarget).has('handmade'),
        ...(photo !== undefined && {photo})});
    } catch (failure) {
      setError(serverMessage(failure));
      setSubmitting(false);
    }
  }

  return <>
    <h2 id="panel-title" ref={heading} tabIndex={-1}>{text(shop ? 'Editar loja' : 'Configurar loja')}</h2>
    <form className="form" onSubmit={submit}>
      <PhotoPicker photo={shownPhoto} name={name} disabled={submitting} text={text}
        onChange={value => { setPhoto(value); setError(''); }} onError={setError} onProcessing={setProcessing} />
      <label>{text('Nome da loja')}<input name="name" minLength={3} maxLength={55} value={name} onChange={event => setName(event.target.value)} required /></label>
      <LocationFields selection={selection} onChange={setSelection} text={text} countryName={countryName} selling shop />
      <label>{text('História da loja (opcional)')}<textarea name="story" rows={3} maxLength={480} value={story} onChange={event => setStory(event.target.value)} /></label>
      {!shop && <label className="check"><input name="handmade" type="checkbox" required />{text('Vou vender peças feitas por mim.')}</label>}
      {error && <p className="form-error" role="alert">{text(error)}</p>}
      <div className="shop-form-actions">
        <button className="primary" type="submit" disabled={submitting || processing}>{text(shop ? 'Salvar alterações' : 'Abrir loja')}</button>
      </div>
    </form>
  </>;
}

export default function Dialogs({ showStudioLink, onStudio, view, location, items, purchasable, owned, cartLines, locale, text, countryName, filters, currency, checkoutCurrency, onCurrency, favorites, onFavorite, onShare, onMessages, onView, onLocation, onPublish, onEdit, onAdd, onOrder, onOrders, onFilters, onAuthenticate, onGoogle, account, onSignOut, onSell, onSaveShop, onEditProfile, notifications, available, watchedItems, onWatchedItem }) {
  const dialogRef = useRef(null);
  const close = () => dialogRef.current.close();
  const isOpen = Boolean(view);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (isOpen && !dialog.open) dialog.showModal();
    if (!isOpen && dialog.open) dialog.close();
  }, [isOpen]);

  const item = items.find(piece => piece.id === view?.id);
  let content;

  if (view?.type === 'login') {
    content = <AccountLogin key={view.intent} text={text} onAuthenticate={onAuthenticate} onGoogle={onGoogle} intent={view.intent} />;
  } else if (view?.type === 'messages') {
    content = <>
      <h2 id="panel-title">{text('Mensagens')}</h2>
      <Messages key={account.user?.id} user={account.user} context={view.context} locale={locale} text={text} heading={false}
        onLogin={() => onMessages(view.context)} onItem={id => onView({type: 'product', id})} />
    </>;
  } else if (view?.type === 'share-item') {
    content = <>
      <h2 id="panel-title">{text('Compartilhar peça')}</h2>
      <label className="form">{text('Link da peça')}<input readOnly value={view.url} onFocus={event => event.target.select()} /></label>
    </>;
  } else if (view?.type === 'account') {
    content = <>
      <h2 id="panel-title">{text('Minha conta')}</h2>
      {account.user && <p>{account.user.email}</p>}
      <div className="account-actions">
        {!account.user && <button className="primary" onClick={() => onView({type: 'login', intent: 'account'})}>{text('Entrar ou criar conta')}</button>}
        {account.user && <button type="button" className="secondary" onClick={onEditProfile}>{text('Editar perfil')}</button>}
        {account.user && <button type="button" className="secondary" onClick={() => onMessages()}>{text('Mensagens')}</button>}
        <button className="secondary" onClick={() => { onOrders(); close(); }}>{text('Meus pedidos')}</button>
        <button type="button" className="secondary" onClick={onSell}>{text(account.seller ? 'Painel do vendedor' : 'Abrir minha loja')}</button>
        {account.user && <button type="button" className="secondary" onClick={onSignOut}>{text('Sair da conta')}</button>}
      </div>
    </>;
  } else if (view?.type === 'notifications') {
    content = <NotificationsPanel notifications={notifications} items={watchedItems} available={available} locale={locale} text={text}
      onProduct={onWatchedItem} />;
  } else if (view?.type === 'shop-setup') {
    content = <ShopSetup location={location} shop={account.seller?.shop} text={text} countryName={countryName} onSave={onSaveShop} />;
  } else if (view?.type === 'shop-opened') {
    content = <>
      <h2 id="panel-title">{text('Sua loja está aberta')}</h2>
      <p><strong>{account.seller?.shop?.name}</strong></p>
      <p>{text('Adicione uma foto e um preço para publicar sua primeira peça.')}</p>
      <div className="account-actions">
        <button className="primary" type="button" onClick={() => onView({type: 'sell', owner: account.user?.id})}>{text('Anunciar a primeira peça')}</button>
        <button className="secondary" type="button" onClick={close}>{text('Ir para meus anúncios')}</button>
      </div>
    </>;
  } else if (view?.type === 'checkout-entry') {
    content = <>
      <h2 id="panel-title">{text('Finalizar pedido')}</h2>
      <p>{text('Entre para acompanhar este pedido em qualquer dispositivo.')}</p>
      <div className="account-actions">
        <button className="primary" onClick={() => onView({type: 'login', intent: 'checkout'})}>{text('Entrar ou criar conta')}</button>
        <button className="secondary" onClick={() => onView({type: 'checkout', guest: true})}>{text('Continuar como visitante')}</button>
      </div>
    </>;
  } else if (view?.type === 'location') {
    content = <LocationForm location={location} items={items} text={text} countryName={countryName} onApply={onLocation} close={close} />;
  } else if (view?.type === 'filters') {
    content = <FilterForm filters={filters} currency={currency} text={text} onApply={onFilters} close={close} />;
  } else if (view?.type === 'sell') {
    content = <ListingForm location={location} shop={account.seller?.shop} text={text} countryName={countryName} onPublish={onPublish} close={close} />;
  } else if (view?.type === 'edit-listing' && owned.has(view.id)) {
    const original = account.items.find(piece => piece.id === view.id);
    content = <ListingForm key={original.id} item={original} location={location} shop={account.seller?.shop} text={text} onEdit={onEdit} close={close} />;
  } else if (view?.type === 'checkout') {
    content = <Checkout lines={cartLines} locale={locale} text={text} countryName={countryName} onOrder={onOrder}
      currency={checkoutCurrency} onCurrency={onCurrency} guest={view.guest} />;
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
      <div className="actions">
        <button type="button" className="secondary" aria-label={text('Salvar') + ' ' + item.title}
          aria-pressed={favorites.includes(item.id)} onClick={() => onFavorite(item.id)}>
          <span aria-hidden="true">{favorites.includes(item.id) ? '♥' : '♡'}</span> {text('Salvar')}
        </button>
        {!item.legacy && <button type="button" className="secondary" onClick={() => onShare(item)}>{text('Compartilhar peça')}</button>}
        {!item.legacy && !owned.has(item.id) && isMessageableStudio(studioKey(item)) &&
          <button type="button" className="secondary" onClick={() => onMessages({studioId: studioKey(item), maker: item.maker,
            listingId: item.id, title: item.title, currency: countries[item.country].currency})}>{text('Enviar mensagem')}</button>}
      </div>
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
      {showStudioLink && <div className="actions">
        {item.legacy ? <button type="button" className="secondary" onClick={event => onStudio(event, studioKey(item))}>
          {text('Ver ateliê')}
        </button> : <a className="secondary studio-link" href={'?view=studio&studio=' + encodeURIComponent(studioKey(item))}
          onClick={onStudio}>
          {text('Ver ateliê')}
        </a>}
      </div>}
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
  }

  return (
    <dialog ref={dialogRef} aria-labelledby="panel-title" onClose={() => onView(null)} onClick={event => closeOnBackdropClick(event, close)}>
      <button className="close" type="button" aria-label={text('Fechar')} onClick={close}>×</button>
      {content}
    </dialog>
  );
}
