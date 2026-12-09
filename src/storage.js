import { displayCurrencies, locales } from './catalog.js';
import { sanitizeAccountWatch, sanitizeAt, sanitizeNotifications, sanitizeSeen } from './restock.js';

const key = 'handmade-hub-demo-v1';
export const storageKey = key;

export function detectDeviceLanguage() {
  const preferences = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const preference of preferences) {
    const primary = preference.toLowerCase().split('-')[0];
    const match = locales.find(locale => locale.split('-')[0] === primary);
    if (match) return match;
  }
  return 'en';
}

export function loadDemo() {
  try {
    const saved = JSON.parse(localStorage.getItem(key));
    if (saved) {
      return {
        language: locales.includes(saved.language) ? saved.language : null,
        currency: displayCurrencies.includes(saved.currency) ? saved.currency : 'local',
        role: saved.role === 'seller' ? 'seller' : 'buyer',
        items: (saved.items ?? []).map(item => ({country: 'BR', ...item, city: item.city || 'João Pessoa'})),
        favorites: saved.favorites ?? [],
        stockSeen: sanitizeSeen(saved.stockSeen),
        stockSeenAt: sanitizeAt(saved.stockSeenAt),
        notifications: sanitizeNotifications(saved.notifications),
        accountWatch: sanitizeAccountWatch(saved.accountWatch),
        cart: saved.cart ?? [],
        orders: saved.orders ?? [],
      };
    }
  } catch {
    // The demo can still run when browser storage is unavailable.
  }
  return {language: null, currency: 'local', role: 'buyer', items: [], favorites: [], stockSeen: {}, stockSeenAt: 0, notifications: [], accountWatch: {}, cart: [], orders: []};
}

// The saved state is shared by every tab of the browser, so a decision that depends on it starts from a fresh read.
// Without readable saved data the in-memory state is the only copy.
export function loadFreshDemo(fallback) {
  try {
    if (localStorage.getItem(key) === null) return fallback;
  } catch {
    return fallback;
  }
  return loadDemo();
}

export function saveDemo(demo) {
  try {
    localStorage.setItem(key, JSON.stringify(demo));
    return true;
  } catch {
    return false;
  }
}

export async function preparePhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    const scale = Math.min(1, 800 / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.8);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Crops the center square and shrinks it to a small avatar.
export async function prepareAvatar(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const side = Math.min(image.width, image.height);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = Math.min(160, side);
    canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side,
      0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.85);
  } finally {
    URL.revokeObjectURL(url);
  }
}
