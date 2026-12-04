export const shippingCents = {BR: 1290, PT: 490, MX: 6900, US: 690, CA: 890};

export function isPickupLocation({country, city}) {
  return country === 'BR' && city === 'João Pessoa';
}

export function pickupInstructionsFor(item) {
  if (!item || item.paused || !isPickupLocation(item)) return '';
  return item.pickup?.instructions ?? '';
}

export function amountInCents(price) {
  return Math.round(price * 100);
}

export function formatAmount(cents, currency, locale) {
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    currencyDisplay: currency === 'CAD' || currency === 'MXN' ? 'code' : 'symbol',
  }).format(cents / 100);
}

export function fulfillmentFor(item) {
  return item.fulfillment ?? {mode: 'ready', stock: 1};
}

export function remainingStock(item) {
  const fulfillment = fulfillmentFor(item);
  return fulfillment.mode === 'ready' ? (item.availableStock ?? fulfillment.stock) : 99;
}

export function unitCents(item, personalization) {
  const fee = personalization ? fulfillmentFor(item).personalizationFeeCents ?? 0 : 0;
  return amountInCents(item.price) + fee;
}

export function fulfillmentLabel(item) {
  return fulfillmentFor(item).mode === 'made' ? 'Sob encomenda' : 'Pronta entrega';
}
