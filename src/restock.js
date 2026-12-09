import { fulfillmentFor, remainingStock } from './commerce.js';

const maxNotifications = 20;

// `seen` maps a saved listing id to the last stock the browser confirmed for it: 'out' or 'in'.
// A listing that is missing from a confirmed catalog keeps its last observation, so an absent or
// paused piece is never read as sold out.
export function observeRestock({seen, notifications}, favorites, listings, now = Date.now()) {
  const next = {};
  const added = [];
  for (const id of favorites) {
    const item = listings.find(listing => listing.id === id);
    if (!item) {
      if (seen[id]) next[id] = seen[id];
      continue;
    }
    if (fulfillmentFor(item).mode !== 'ready') continue;
    const state = remainingStock(item) > 0 ? 'in' : 'out';
    next[id] = state;
    if (state === 'in' && seen[id] === 'out') {
      added.push({id: id + ':' + now, type: 'restock', itemId: id, title: item.title, at: now, read: false});
    }
  }
  const sameSeen = Object.keys(next).length === Object.keys(seen).length && Object.keys(next).every(id => next[id] === seen[id]);
  if (sameSeen && !added.length) return null;
  return {seen: next, notifications: [...added, ...notifications].slice(0, maxNotifications)};
}

export const unreadCount = notifications => notifications.filter(notice => !notice.read).length;

export function sanitizeSeen(value) {
  const seen = {};
  if (value && typeof value === 'object') {
    for (const [id, state] of Object.entries(value)) if (state === 'in' || state === 'out') seen[id] = state;
  }
  return seen;
}

export function sanitizeNotifications(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(notice => notice && notice.type === 'restock' && typeof notice.id === 'string' &&
    typeof notice.itemId === 'string' && typeof notice.title === 'string' && Number.isFinite(notice.at))
    .map(notice => ({id: notice.id, type: 'restock', itemId: notice.itemId, title: notice.title, at: notice.at, read: notice.read === true}))
    .slice(0, maxNotifications);
}
