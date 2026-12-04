import { formatPrice } from './catalog.js';
import { ProductPhoto } from './Catalog.jsx';
import { ProductionTime } from './Commerce.jsx';
import { formatAmount, fulfillmentFor, fulfillmentLabel, remainingStock } from './commerce.js';

export default function SellerDashboard({ items, orders, seller, locale, text, onList, onItem, onShop, onSignOut, onComplete, onEdit, onPause, countryName, onSetup }) {
  return (
    <section className="seller-dashboard" aria-labelledby="seller-title">
      <button type="button" className="plain seller-back" onClick={onShop}>
        <span aria-hidden="true">←</span> {text('Voltar às compras')}
      </button>
      <div className="seller-heading">
        <div>
          {seller.shop && <p className="seller-shop-name"><strong>{seller.shop.name}</strong> · {seller.shop.city}, {countryName(seller.shop.country)}</p>}
          <h1 id="seller-title">{text('Meus anúncios')}</h1>
          <p>{text('Acompanhe suas peças publicadas e os pedidos recebidos.')}</p>
          <div className="seller-account">
            <span>{seller.email}</span>
            <button type="button" className="secondary" onClick={onSetup}>{text(seller.shop ? 'Editar loja' : 'Configurar loja')}</button>
            <button type="button" className="secondary" onClick={onSignOut}>{text('Sair da conta')}</button>
          </div>
        </div>
        <button type="button" className="primary" onClick={onList}>
          <span aria-hidden="true">+</span>{text('Anunciar uma peça')}
        </button>
      </div>

      {!items.length && <p className="seller-empty">{text('Seus anúncios publicados aparecem aqui.')}</p>}
      <div className="grid">
        {items.map(item => (
          <article className="item" key={item.id}>
            <button type="button" className="item-open" onClick={() => onItem(item.id)}>
              <ProductPhoto item={item} />
              <span className="item-title">{item.title}</span>
              <span className="meta">{item.city}</span>
              <span className="price">{formatPrice(item, locale, 'local')}</span>
              <span className="seller-status">{text(item.paused ? 'Pausado' : fulfillmentLabel(item))}</span>
              <span className="meta">{fulfillmentFor(item).mode === 'made'
                ? <ProductionTime days={fulfillmentFor(item).productionDays} text={text} />
                : remainingStock(item) + ' ' + text('em estoque')}</span>
            </button>
            <div className="listing-actions">
              <button type="button" className="secondary" onClick={() => onEdit(item.id)}>{text('Editar anúncio')}</button>
              <button type="button" className="secondary" onClick={() => onPause(item)}>{text(item.paused ? 'Reativar anúncio' : 'Pausar anúncio')}</button>
            </div>
          </article>
        ))}
      </div>
      <section className="seller-orders" aria-labelledby="seller-orders-title">
        <h2 id="seller-orders-title">{text('Pedidos recebidos')}</h2>
        {!orders.length && <p className="seller-empty">{text('Seus pedidos recebidos aparecem aqui.')}</p>}
        <div className="order-list">
          {orders.map(line => (
            <article className="commerce-card" key={line.id}>
              <p className="meta">{text('Pedido')} #{line.orderId.slice(0, 8).toUpperCase()}</p>
              <h3>{line.quantity} × {line.title}</h3>
              <p className="price">{formatAmount(line.unitCents * line.quantity, line.delivery.currency, locale)}</p>
              {line.mode === 'made' && <p className="meta"><ProductionTime days={line.productionDays} text={text} /></p>}
              {line.personalization && <p className="meta">{text('Personalização')} · {line.personalization}</p>}
              {line.delivery.method === 'pickup' ? <>
                <p><strong>{text('Retirada local combinada')}</strong></p>
                <address>{text('Contato para retirada')} · {line.delivery.pickupContact.name} · {line.delivery.pickupContact.phone}</address>
                <p className="meta">{text('Instruções de retirada')} · {line.pickupInstructions}</p>
                {line.pickupCompleted
                  ? <span className="seller-status">{text('Retirada concluída')}</span>
                  : <button type="button" className="secondary" onClick={() => onComplete(line.id, 'pickup')}>{text('Marcar retirada como concluída')}</button>}
              </> : <>
                <address>{line.delivery.address.name}<br />{line.delivery.address.street}<br />
                  {line.delivery.address.city}, {line.delivery.address.postalCode}
                </address>
                {line.shipped
                  ? <span className="seller-status">{text('Enviado')}</span>
                  : <button type="button" className="secondary" onClick={() => onComplete(line.id, 'delivery')}>{text('Marcar como enviado')}</button>}
              </>}
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}
