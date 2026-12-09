import { fulfillmentFor, remainingStock } from './commerce.js';

const maxNotifications = 20;

// `seen` maps a saved listing id to the last stock the browser confirmed for it: 'out' or 'in'.
// A listing that is missing from a confirmed catalog keeps its last observation, so an absent or
// paused piece is never read as sold out.
// `at` is when the request behind the last accepted observation started. A response whose request started before
// it is older than what the record already reflects, so it is ignored: a late "sold out" answer must not undo a
// newer "back in stock" that another tab already stored. `startedAt` is that start time for `listings`.
export function observeRestock({seen, notifications, at = 0}, favorites, listings, now = Date.now(), startedAt = now) {
  if (startedAt < at) return null;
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
  if (sameSeen && !added.length && startedAt === at) return null;
  return {seen: next, notifications: [...added, ...notifications].slice(0, maxNotifications), at: startedAt};
}

export const unreadCount = notifications => notifications.filter(notice => !notice.read).length;

export const sanitizeAt = value => Number.isFinite(value) && value > 0 ? value : 0;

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

// Guests keep their record in `stockSeen` and `notifications`; each account keeps its own under `accountWatch`,
// so one account's saved pieces and notices are never shown to another account in the same browser.
export function watchOf(demo, owner) {
  if (!owner) return {seen: demo.stockSeen, notifications: demo.notifications, at: demo.stockSeenAt};
  return demo.accountWatch[owner] ?? {seen: {}, notifications: [], at: 0};
}

export function withWatch(demo, owner, watch) {
  if (!owner) return {stockSeen: watch.seen, notifications: watch.notifications, stockSeenAt: watch.at};
  return {accountWatch: {...demo.accountWatch, [owner]: watch}};
}

export function sanitizeAccountWatch(value) {
  const watches = {};
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const [owner, watch] of Object.entries(value)) {
      if (owner === '__proto__') continue;
      watches[owner] = {seen: sanitizeSeen(watch?.seen), notifications: sanitizeNotifications(watch?.notifications), at: sanitizeAt(watch?.at)};
    }
  }
  return watches;
}
