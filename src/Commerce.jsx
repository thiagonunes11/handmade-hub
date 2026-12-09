import { useEffect, useState } from 'react';
import BackToAccount from './BackToAccount.jsx';
import { countries, displayCurrencies, formatPrice } from './catalog.js';
import { formatAmount, fulfillmentFor, fulfillmentLabel, pickupInstructionsFor, remainingStock, shippingCents, unitCents } from './commerce.js';
import { getOrder, requestApi, serverMessage } from './api.js';

export function ProductionTime({ days, text }) {
  return <>{days} {text(days === 1 ? 'dia útil de produção' : 'dias úteis de produção')}</>;
}

export function FulfillmentFields({ item, currency, text }) {
  const fulfillment = item && fulfillmentFor(item);
  const [mode, setMode] = useState(fulfillment?.mode ?? 'ready');
  const [personalized, setPersonalized] = useState(Boolean(fulfillment?.personalizationFeeCents));
  return (
    <fieldset className="commerce-fields">
      <legend>{text('Disponibilidade da peça')}</legend>
      {item ? <p className="meta">{text(fulfillmentLabel(item))}</p> : <label>
        {text('Tipo de disponibilidade')}
        <select name="fulfillmentMode" value={mode} onChange={event => setMode(event.target.value)}>
          <option value="ready">{text('Pronta entrega')}</option>
          <option value="made">{text('Sob encomenda')}</option>
        </select>
      </label>}
      {mode === 'ready' ? (
        <label>{text('Quantidade em estoque')}<input name="stock" type="number" min={item ? 0 : 1} max={999} step={1} defaultValue={item ? remainingStock(item) : 1} required /></label>
      ) : (
        <>
          <label>{text('Prazo de produção em dias úteis')}<input name="productionDays" type="number" min={1} max={365} step={1} defaultValue={fulfillment?.productionDays} required /></label>
          <label className="check">
            <input type="checkbox" name="personalizationEnabled" checked={personalized} onChange={event => setPersonalized(event.target.checked)} />
            {text('Oferecer personalização')}
          </label>
          {personalized && <label>
            {text('Taxa por peça personalizada') + ' · ' + currency}
            <input name="personalizationFee" type="number" min="0.01" max="999999" step="0.01"
              defaultValue={fulfillment?.personalizationFeeCents ? fulfillment.personalizationFeeCents / 100 : undefined} required />
          </label>}
        </>
      )}
    </fieldset>
  );
}

export function ProductPurchase({ item, commerce, ownListing, locale, text, onAdd }) {
  const [personalized, setPersonalized] = useState(false);
  const delivery = fulfillmentFor(item);
  function add(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const personalization = personalized ? String(data.get('personalization')).trim() : '';
    if (personalized && !personalization) {
      const field = event.currentTarget.elements.personalization;
      field.setCustomValidity(text('Informe o texto da personalização.'));
      field.reportValidity();
      return;
    }
    onAdd(item, personalization);
  }

  if (!commerce) return <p className="meta">{text('Anúncio anterior disponível apenas para consulta.')}</p>;
  if (ownListing) return <p className="meta">{text('Este anúncio pertence à sua conta de vendedor.')}</p>;
  if (item.shopVacation) return <p className="item-availability">{text('Esta loja está em modo férias.')}</p>;

  if (remainingStock(item) === 0) return <p className="item-availability">{text('Esgotado')}</p>;

  return (
    <form className="form purchase-form" onSubmit={add}>
      <p className="item-availability">{text(fulfillmentLabel(item))}
        {delivery.mode === 'made' && <> · <ProductionTime days={delivery.productionDays} text={text} /></>}
      </p>
      {delivery.mode === 'made' && delivery.personalizationFeeCents > 0 && (
        <>
          <label className="check">
            <input type="checkbox" checked={personalized} onChange={event => setPersonalized(event.target.checked)} />
            {text('Personalizar')} + {formatAmount(delivery.personalizationFeeCents, countries[item.country].currency, locale)}
          </label>
          {personalized && <label>{text('Como você quer personalizar?')}<textarea name="personalization" maxLength={160} required rows={2} onChange={event => event.target.setCustomValidity('')} /></label>}
        </>
      )}
      <button className="primary" type="submit">{text('Adicionar ao carrinho')}</button>
    </form>
  );
}

function displayedAmount(cents, country, locale, currency) {
  return formatPrice({country, price: cents / 100}, locale, currency);
}

function Totals({ subtotal, country, currency, locale, text, pickup = false }) {
  const original = countries[country].currency;
  const converted = currency !== 'local' && currency !== original;
  const shipping = pickup ? 0 : shippingCents[country];
  return (
    <>
      <dl className="order-totals">
        <div><dt>{text('Subtotal')}</dt><dd>{displayedAmount(subtotal, country, locale, currency)}</dd></div>
        <div><dt>{text(pickup ? 'Frete' : 'Frete simulado')}</dt><dd>{displayedAmount(shipping, country, locale, currency)}</dd></div>
        <div><dt>{text('Total')}</dt><dd>{displayedAmount(subtotal + shipping, country, locale, currency)}</dd></div>
        <div>
          <dt>{text('Total na moeda original do anúncio')}</dt>
          <dd>{new Intl.NumberFormat(locale, {style: 'currency', currency: original, currencyDisplay: 'code'}).format((subtotal + shipping) / 100)}</dd>
        </div>
      </dl>
      {converted && <p className="meta">{text('Conversão estimada com câmbio simulado.')}</p>}
    </>
  );
}

const subtotalFor = lines => lines.reduce((total, {item, quantity, personalization}) =>
  total + (item ? unitCents(item, personalization) * quantity : 0), 0);

function readyForCheckout(lines, country) {
  return Boolean(country) && lines.every(({item, quantity}) =>
    item?.country === country && !item.shopVacation && quantity <= remainingStock(item),
  );
}

export function Cart({ lines, currency = 'local', locale, text, onQuantity, onCheckout }) {
  const country = lines.find(line => line.item)?.item.country;
  const checkoutReady = readyForCheckout(lines, country);
  return (
    <section className="commerce-page" aria-labelledby="catalogo" id="buyer-commerce">
      <h1 id="catalogo">{text('Carrinho')}</h1>
      {!lines.length && <p className="seller-empty">{text('Seu carrinho está vazio.')}</p>}
      <div className="order-list">
        {lines.map(({id, item, quantity, personalization}) => (
          <article className="commerce-card" key={id}>
            <h2>{item?.title ?? text('Peça indisponível')}</h2>
            {item && (
              <>
                <p className="meta">{item.maker} · {text(fulfillmentLabel(item))}
                  {fulfillmentFor(item).mode === 'made' && <> · <ProductionTime days={fulfillmentFor(item).productionDays} text={text} /></>}
                </p>
                {personalization && <p className="meta">{text('Personalização')} · {personalization}</p>}
                {item.shopVacation && <p className="item-availability">{text('Esta loja está em modo férias.')}</p>}
                <p className="price">{displayedAmount(unitCents(item, personalization) * quantity, item.country, locale, currency)}</p>
              </>
            )}
            <div className="cart-controls">
              {item && (
                <div role="group" className="quantity" aria-label={text('Quantidade')}>
                  <button type="button" className="secondary" aria-label={text('Diminuir quantidade')} disabled={quantity <= 1} onClick={() => onQuantity(id, quantity - 1)}>−</button>
                  <span>{quantity}</span>
                  <button type="button" className="secondary" aria-label={text('Aumentar quantidade')} disabled={item.shopVacation || quantity >= Math.min(99, remainingStock(item))} onClick={() => onQuantity(id, quantity + 1)}>+</button>
                </div>
              )}
              <button type="button" className="plain" onClick={() => onQuantity(id, 0)}>{text('Remover')}</button>
            </div>
          </article>
        ))}
      </div>
      {country && <Totals subtotal={subtotalFor(lines)} country={country} currency={currency} locale={locale} text={text} />}
      {!!lines.length && !checkoutReady && <p className="form-error">{text('Revise a disponibilidade antes de continuar.')}</p>}
      {!!lines.length && <button type="button" className="primary" disabled={!checkoutReady} onClick={onCheckout}>{text('Ir para checkout')}</button>}
    </section>
  );
}

function newCheckout() {
  return {
    id: crypto.randomUUID(),
    token: Array.from(crypto.getRandomValues(new Uint8Array(32)), value => value.toString(16).padStart(2, '0')).join(''),
  };
}

export function Checkout({ lines, currency = 'local', onCurrency, locale, text, countryName, onOrder, guest }) {
  const [reference] = useState(newCheckout);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [method, setMethod] = useState('delivery');
  const country = lines.find(line => line.item)?.item.country;
  const pickupAvailable = Boolean(country) && lines.every(({item}) => pickupInstructionsFor(item));
  const pickup = pickupAvailable && method === 'pickup';
  const checkoutReady = readyForCheckout(lines, country);

  async function submit(event) {
    event.preventDefault();
    if (!checkoutReady || submitting) return;
    const data = new FormData(event.currentTarget);
    data.delete('methodChoice');
    const contact = Object.fromEntries(data);
    setSubmitting(true);
    setError('');
    try {
      await onOrder({
        ...reference, country, guest,
        ...(pickup ? {deliveryMethod: 'pickup', pickupContact: contact} : {deliveryMethod: 'delivery', address: contact}),
        items: lines.map(({id, quantity, personalization}) => ({id, quantity, personalization})),
      });
    } catch (failure) {
      setError(serverMessage(failure));
      setSubmitting(false);
    }
  }

  return (
    <>
      <h2 id="panel-title">{text('Finalizar pedido')}</h2>
      {guest && <p className="meta">{text('Você está comprando como visitante.')}</p>}
      {country && <form className="form" onSubmit={submit}>
        {pickupAvailable && <fieldset className="commerce-fields">
          <legend>{text('Forma de recebimento')}</legend>
          <label className="check"><input type="radio" name="methodChoice" value="delivery" checked={!pickup}
            onChange={() => setMethod('delivery')} />{text('Entrega (frete simulado)')}</label>
          <label className="check"><input type="radio" name="methodChoice" value="pickup" checked={pickup}
            onChange={() => setMethod('pickup')} />{text('Retirada local combinada')}</label>
        </fieldset>}
        {pickup ? <fieldset className="commerce-fields" key="pickup">
          <legend>{text('Contato para retirada')}</legend>
          <label>{text('Nome para retirada')}<input name="name" autoComplete="name" maxLength={90} required /></label>
          <label>{text('Telefone para contato')}<input name="phone" type="tel" autoComplete="tel" maxLength={30} required /></label>
          <ul className="order-items">
            {lines.map(({id, item}) => <li key={id}><strong>{item.title}</strong><span className="meta">{pickupInstructionsFor(item)}</span></li>)}
          </ul>
        </fieldset> : <fieldset className="commerce-fields" key="delivery">
          <legend>{text('Endereço de entrega')} · {countryName(country)}</legend>
          <label>{text('Nome do destinatário')}<input name="name" autoComplete="shipping name" maxLength={90} required /></label>
          <label>{text('Rua, número e complemento')}<input name="street" autoComplete="shipping street-address" maxLength={180} required /></label>
          <label>{text('Cidade de entrega')}<input name="city" autoComplete="shipping address-level2" maxLength={90} required /></label>
          <label>{text('Código postal')}<input name="postalCode" autoComplete="shipping postal-code" maxLength={20} required /></label>
        </fieldset>}
        {onCurrency && <label>
          {text('Moeda de exibição')}
          <select value={currency} onChange={event => onCurrency(event.target.value)}>
            {displayCurrencies.map(code => <option key={code} value={code}>{code === 'local' ? text('Moeda local') : code}</option>)}
          </select>
        </label>}
        <Totals subtotal={subtotalFor(lines)} country={country} currency={currency} locale={locale} text={text} pickup={pickup} />
        <p className="meta">{text('Pagamento simulado. Nenhum valor será cobrado.')}</p>
        <button className="primary" disabled={submitting || !checkoutReady} type="submit">{text('Confirmar pedido')}</button>
      </form>}
      {(error || !checkoutReady) && <p className="form-error" role="alert">{text(error || 'Revise a disponibilidade antes de continuar.')}</p>}
    </>
  );
}

export function BuyerOrders({ user, references, locale, text, onSignIn, onAccount }) {
  const [history, setHistory] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [receiptError, setReceiptError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    const accountOrders = user ? requestApi('/orders', undefined, signal) : Promise.resolve([]);
    const guestOrders = Promise.allSettled(references.map(reference => getOrder(reference, signal)));

    Promise.allSettled([accountOrders, guestOrders]).then(([account, guest]) => {
      if (signal.aborted) return;
      const signedInOrders = account.status === 'fulfilled' ? account.value : [];
      const localOrders = guest.status === 'fulfilled'
        ? guest.value.flatMap(result => result.status === 'fulfilled' ? [result.value] : [])
        : [];
      const orders = [...new Map([...localOrders, ...signedInOrders].map(order => [order.id, order])).values()];
      orders.sort((first, second) => second.created - first.created);
      setHistory({orders, failed: account.status === 'rejected' || localOrders.length < references.length});
    });
    return () => controller.abort();
  }, [user, references]);

  async function confirmReceipt(order, line) {
    const token = references.find(reference => reference.id === order.id)?.token;
    if ((!user && !token) || confirming) return;
    setConfirming(true);
    setReceiptError('');
    try {
      const confirmed = await requestApi(
        '/orders/' + order.id + '/items/' + line.itemId + '/receive', {}, undefined, 'POST', token ? undefined : user.id, token,
      );
      setHistory(current => ({
        ...current,
        orders: current.orders.map(entry => entry.id === confirmed.id ? confirmed : entry),
      }));
    } catch (error) {
      setReceiptError(serverMessage(error));
    } finally {
      setConfirming(false);
    }
  }

  return (
    <section className="commerce-page" aria-labelledby="catalogo">
      <BackToAccount text={text} onClick={onAccount} />
      <h1 id="catalogo">{text('Meus pedidos')}</h1>
      {!user && <div className="account-actions">
        <p>{text('Entre para ver os pedidos salvos na sua conta.')}</p>
        <button type="button" className="secondary" onClick={onSignIn}>{text('Entrar ou criar conta')}</button>
      </div>}
      {history === null && <p role="status">{text('Carregando pedidos…')}</p>}
      {history?.failed && <p role="alert">{text('Alguns pedidos não puderam ser carregados.')}</p>}
      {receiptError && <p className="form-error" role="alert">{text(receiptError)}</p>}
      {history && !history.failed && !history.orders.length && <p className="seller-empty">{text('Você ainda não fez nenhum pedido.')}</p>}
      <div className="order-list">
        {history?.orders.map(order => (
          <article key={order.id} className="commerce-card">
            <h2>{text('Pedido')} #{order.id.slice(0, 8).toUpperCase()}</h2>
            <p className="meta">{new Intl.DateTimeFormat(locale, {dateStyle: 'medium'}).format(order.created)}</p>
            {order.deliveryMethod === 'pickup' && <>
              <p><strong>{text('Retirada local combinada')}</strong></p>
              <p className="meta">{text('Contato para retirada')} · {order.pickupContact.name} · {order.pickupContact.phone}</p>
            </>}
            <ul className="order-items">
              {order.items.map(line => (
                <li key={line.itemId}>
                  <strong>{line.quantity} × {line.title}</strong>
                  <span className="meta">{text(line.received ? 'Recebimento confirmado' : order.deliveryMethod === 'pickup'
                    ? (line.pickupCompleted ? 'Retirada concluída' : 'Retirada a combinar')
                    : (line.shipped ? 'Enviado' : 'Em preparação'))}
                    {!line.shipped && !line.pickupCompleted && line.mode === 'made' && <> · <ProductionTime days={line.productionDays} text={text} /></>}
                  </span>
                  {line.pickupInstructions && <span className="meta">{text('Instruções de retirada')} · {line.pickupInstructions}</span>}
                  {line.personalization && <span className="meta">{text('Personalização')} · {line.personalization}</span>}
                  {line.canConfirmReceipt && <button type="button" className="secondary" disabled={confirming}
                    onClick={() => confirmReceipt(order, line)}>{text('Confirmar recebimento')}</button>}
                </li>
              ))}
            </ul>
            {order.deliveryMethod === 'pickup' && <p className="meta">{text('Frete')} · {formatAmount(order.shippingCents, order.currency, locale)}</p>}
            <p className="price">{text('Total')} · {formatAmount(order.totalCents, order.currency, locale)}</p>
          </article>
        ))}
      </div>
    </section>
  );
}
