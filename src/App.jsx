import { useCallback, useEffect, useRef, useState } from 'react';
import StudioReviews from './StudioReviews.jsx';
import AccountPage from './AccountPage.jsx';
import Catalog from './Catalog.jsx';
import Dialogs from './Dialogs.jsx';
import SellerDashboard from './SellerDashboard.jsx';
import { readWithRetry, requestApi, serverMessage } from './api.js';
import { BuyerOrders, Cart } from './Commerce.jsx';
import { remainingStock } from './commerce.js';
import { BellIcon } from './Notifications.jsx';
import { observeRestock, unreadCount, watchOf, withWatch } from './restock.js';
import { countries, demoStudioPhotos, displayCurrencies, displayPrice, itemCopy, locales, seed, studioKey } from './catalog.js';
import Avatar from './Avatar.jsx';
import { PasswordResetPage } from './AccountLogin.jsx';
import { FollowStudio, FollowingFeed, Messages, getSocial, isMessageableStudio } from './Social.jsx';
import { translate } from './i18n.js';
import { detectDeviceLanguage, loadDemo, loadFreshDemo, saveDemo, storageKey } from './storage.js';

const buyerTabs = [
  {id: 'explore', label: 'Explorar', icon: '⌕'},
  {id: 'saved', label: 'Salvos', icon: '♡'},
  {id: 'cart', label: 'Carrinho', icon: '▱'},
];

const buyerPages = new Set(['saved', 'cart', 'orders', 'account', 'studio', 'following', 'messages']);

const isPlainClick = event => event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

const emptyAccount = {user: null, seller: null, items: [], orders: []};

function AccountIcon() {
  return <span aria-hidden="true" className="account-icon" />;
}

const defaultFilters = {min: '', max: '', order: 'default'};
const normalize = value => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
const favoriteChangeKey = id => storageKey + ':favorites:' + id;

function lastFavoriteChange(id) {
  try {
    return localStorage.getItem(favoriteChangeKey(id));
  } catch {
    return null;
  }
}

function MobilePreview({ text }) {
  return (
    <main className="phone-preview">
      <div className="phone-content">
        <div className="phone-heading">
          <h1>{text('Prévia mobile')}</h1>
          <a href="./">{text('Voltar ao app')}</a>
        </div>
        <iframe title="Handmade Hub" src="./" />
      </div>
    </main>
  );
}

export default function App() {
  const [demo, setDemo] = useState(loadDemo);
  const demoRef = useRef(demo);
  const [deviceLanguage] = useState(detectDeviceLanguage);
  const [account, setAccount] = useState(emptyAccount);
  const [editingProfile, setEditingProfile] = useState(false);
  const [accountReady, setAccountReady] = useState(false);
  const [published, setPublished] = useState(null);
  const [catalogStatus, setCatalogStatus] = useState('loading');
  // Changes when account data in this tab changes, so older session checks do not overwrite it.
  const accountRevision = useRef(0);
  // Changes when someone signs in or out, so answers meant for the previous session are dropped.
  const sessionRevision = useRef(0);
  // Numbers session checks, so an older check never overrides a newer one.
  const sessionQuery = useRef(0);
  const checkSession = useRef(null);
  const signedInUser = useRef(null);
  const catalogRequest = useRef(null);
  const [stockSnapshot, setStockSnapshot] = useState(null);
  const studioHeading = useRef(null);
  const pendingStudioFocus = useRef(false);
  const [location, setLocation] = useState({country: 'BR', city: ''});
  const [category, setCategory] = useState('Todas');
  const [query, setQuery] = useState('');
  const [buyerSearch, setBuyerSearch] = useState(() => window.location.search);
  const [reset, setReset] = useState(() => {
    const query = new URLSearchParams(window.location.search);
    const localToken = new URLSearchParams(window.location.hash.slice(1)).get('reset-password');
    if (localToken) return {token: localToken};
    const firebaseCode = query.get('mode') === 'resetPassword' && query.get('oobCode');
    return firebaseCode ? {token: firebaseCode, provider: 'firebase'} : null;
  });
  const [localStudio, setLocalStudio] = useState(() => window.history.state?.localStudio);
  const [profileAttempt, setProfileAttempt] = useState(0);
  const [studioInfo, setStudioInfo] = useState(null);
  const params = new URLSearchParams(buyerSearch);
  const page = params.get('view');
  const buyerView = localStudio ? 'studio' : buyerPages.has(page) ? page : 'explore';
  const studio = buyerView === 'studio';
  const key = studio ? localStudio ?? params.get('studio') : null;
  const sharedItem = params.get('item');
  const sellerStudio = !localStudio && key?.startsWith('shop-');
  const [filters, setFilters] = useState(defaultFilters);
  const [view, setView] = useState(null);
  const [notice, setNotice] = useState('');
  const [analytics, setAnalytics] = useState(null);
  const visitor = useRef(null);
  const openedSharedItem = useRef(null);
  const favoriteSync = useRef(new Set());
  const [accountFavorites, setAccountFavorites] = useState(null);
  const [favoriteReadAttempt, setFavoriteReadAttempt] = useState(0);
  const locale = demo.language ?? deviceLanguage;
  const text = message => translate(locale, message);

  useEffect(() => {
    if (!reset) return;
    const url = new URL(window.location.href);
    url.hash = '';
    for (const key of ['mode', 'oobCode', 'apiKey', 'continueUrl', 'lang']) url.searchParams.delete(key);
    window.history.replaceState(window.history.state, '', url);
    setBuyerSearch(url.search);
  }, [reset]);

  useEffect(() => {
    const id = account.user?.id;
    if (!id || !account.seller || demo.role !== 'seller' || buyerView !== 'explore') return;
    const controller = new AbortController();
    getSocial('/seller/analytics', id, controller.signal)
      .then(data => { if (!controller.signal.aborted) setAnalytics({id, data}); })
      .catch(() => {});
    return () => controller.abort();
  }, [account.user?.id, account.seller, demo.role, buyerView, published]);

  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = translate(locale, 'Handmade Hub · Artesanato local');
  }, [locale]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    function restorePage() {
      setView(null);
      setLocalStudio(window.history.state?.localStudio);
      setBuyerSearch(window.location.search);
    }
    window.addEventListener('popstate', restorePage);
    return () => window.removeEventListener('popstate', restorePage);
  }, []);

  useEffect(() => {
    // Another tab of this browser owns the latest saved state.
    function adopt(event) {
      if (event.storageArea !== localStorage) return;
      const owner = signedInUser.current;
      if (owner && event.key === favoriteChangeKey(owner)) {
        setFavoriteReadAttempt(attempt => attempt + 1);
      }
      if (event.key !== storageKey) return;
      const next = loadDemo();
      demoRef.current = next;
      setDemo(next);
    }
    window.addEventListener('storage', adopt);
    return () => window.removeEventListener('storage', adopt);
  }, []);

  const refreshStock = useCallback(async () => {
    catalogRequest.current?.abort();
    const controller = new AbortController();
    catalogRequest.current = controller;
    const {signal} = controller;
    const startedAt = Date.now();
    setCatalogStatus(current => current === 'ready' ? current : 'loading');
    try {
      const listings = await readWithRetry('/listings', signal);
      if (!signal.aborted) {
        setStockSnapshot({listings, startedAt, signal});
        setPublished(listings);
        setCatalogStatus('ready');
      }
    } catch {
      if (!signal.aborted) setCatalogStatus('error');
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    async function refresh() {
      const query = ++sessionQuery.current;
      const sessionAtStart = sessionRevision.current;
      const dataAtStart = accountRevision.current;
      refreshStock();
      try {
        const session = await requestApi('/account/session', undefined, controller.signal);
        // Only the latest check counts, and a sign-in or sign-out in this tab after it started is newer.
        if (controller.signal.aborted || query !== sessionQuery.current || sessionAtStart !== sessionRevision.current) return;
        // Another tab signed out or switched accounts: that wins over any newer local save.
        // For the same account, skip the answer if a local save landed after the check started.
        if ((session.user?.id ?? null) !== signedInUser.current || dataAtStart === accountRevision.current) acceptAccount(session);
      } catch {
        // Keep the current session if the server cannot refresh it.
      } finally {
        if (!controller.signal.aborted) setAccountReady(true);
      }
    }
    checkSession.current = refresh;
    refresh();
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      checkSession.current = null;
      controller.abort();
      catalogRequest.current?.abort();
      window.removeEventListener('online', refresh);
      window.removeEventListener('focus', refresh);
    };
  }, [refreshStock]);

  useEffect(() => {
    if (!sellerStudio) return;
    const controller = new AbortController();
    function refreshOnFocus() { setProfileAttempt(attempt => attempt + 1); }
    window.addEventListener('focus', refreshOnFocus);
    window.addEventListener('online', refreshOnFocus);
    setStudioInfo(previous => ({key, status: 'loading', profile: previous?.key === key ? previous.profile : null}));
    readWithRetry('/studios/' + encodeURIComponent(key), controller.signal).then(profile => {
      if (controller.signal.aborted) return;
      if (profile.key && profile.key !== key) {
        // Older links carry the account id; swap them for the public studio link.
        const url = new URL(window.location.href);
        url.searchParams.set('studio', profile.key);
        window.history.replaceState(window.history.state, '', url);
        setBuyerSearch(url.search);
      }
      setStudioInfo({key: profile.key ?? key, status: 'ready', profile});
    }).catch(error => {
      if (!controller.signal.aborted) setStudioInfo(previous => ({
        key, status: error.status === 404 ? 'missing' : 'failed',
        profile: previous?.key === key && error.status !== 404 ? previous.profile : null,
      }));
    });
    return () => {
      controller.abort();
      window.removeEventListener('focus', refreshOnFocus);
      window.removeEventListener('online', refreshOnFocus);
    };
  }, [key, sellerStudio, profileAttempt]);

  function updateDemo(changes) {
    const next = {...demoRef.current, ...changes};
    demoRef.current = next;
    setDemo(next);
    return saveDemo(next);
  }

  // Restock notices belong to whoever is signed in. Nothing is shown until the session check has answered.
  const watchOwner = account.user?.id ?? null;
  const watch = accountReady ? watchOf(demo, watchOwner) : {seen: {}, notifications: []};
  const pending = unreadCount(watch.notifications);
  const showingNotifications = view?.type === 'notifications';
  const unread = showingNotifications ? 0 : pending;
  useEffect(() => {
    // Notices on screen count as read, including ones that arrive while the panel is open.
    if (showingNotifications && pending > 0) {
      const current = watchOf(demoRef.current, watchOwner);
      updateDemo(withWatch(demoRef.current, watchOwner, {...current, notifications: current.notifications.map(notice => ({...notice, read: true}))}));
    }
  }, [showingNotifications, pending, watchOwner]);

  const exploring = buyerView === 'explore';
  const isSeller = exploring && !sharedItem && demo.role === 'seller' && Boolean(account.seller);
  const {country, city} = location;
  const localCurrency = countries[country].currency;
  const currency = exploring && demo.currency === 'local' ? localCurrency : demo.currency;
  const countryName = code => countries[code].names[locales.indexOf(locale)];
  const marketItems = published ?? seed;
  const purchasable = new Set(marketItems.map(item => item.id));
  const available = new Set(marketItems.filter(item => !item.shopVacation && remainingStock(item) > 0).map(item => item.id));
  const owned = new Set(account.items.map(item => item.id));
  const items = [...marketItems, ...demo.items.map(item => ({...item, legacy: true}))].map(item => itemCopy(item, locale));
  const favoriteIds = account.user ? [
    ...demo.favorites.filter(id => !items.some(item => item.id === id && item.shopId && !item.legacy)),
    ...(accountFavorites?.id === account.user.id ? accountFavorites.ids : []),
  ] : demo.favorites;
  const localFavoriteKey = demo.favorites.join('\n');
  useEffect(() => {
    if (!accountReady) return;
    const controller = new AbortController();
    const session = sessionRevision.current;
    const change = watchOwner && lastFavoriteChange(watchOwner);
    const isCurrent = () => !controller.signal.aborted && signedInUser.current === watchOwner &&
      sessionRevision.current === session && (!watchOwner || change === lastFavoriteChange(watchOwner));

    function observe(ids) {
      if (!stockSnapshot || stockSnapshot.signal.aborted || !isCurrent()) return;
      const {listings, startedAt} = stockSnapshot;
      // Read the shared state immediately before writing so notices already recorded in another tab survive.
      const current = loadFreshDemo(demoRef.current);
      const saved = watchOwner ? [
        ...current.favorites.filter(id => !listings.some(item => item.id === id && item.shopId)),
        ...ids,
      ] : current.favorites;
      const watched = observeRestock(watchOf(current, watchOwner), saved, listings, Date.now(), startedAt);
      if (!watched) return;
      demoRef.current = current;
      updateDemo(withWatch(current, watchOwner, watched));
    }

    if (!watchOwner) {
      observe([]);
      return;
    }
    // A stock refresh can only create notices from favorites confirmed for that account.
    getSocial('/favorites', watchOwner, controller.signal).then(({ids}) => {
      if (!isCurrent()) return;
      setAccountFavorites({id: watchOwner, ids});
      observe(ids);
    }).catch(() => {
      if (isCurrent()) setNotice('Não foi possível sincronizar os favoritos.');
    });
    return () => controller.abort();
  }, [accountReady, stockSnapshot, watchOwner, localFavoriteKey, favoriteReadAttempt]);

  // The bell also lives in the seller panel, whose dialogs list the shop's own pieces. A notice is about a piece
  // the person saved as a buyer, so "Ver peça" goes back to the buyer side and opens that piece there.
  function openWatchedItem(id) {
    if (demoRef.current.role === 'seller') updateDemo({role: 'buyer'});
    setView({type: 'product', id});
  }

  function restartWatch(id, owner) {
    const current = watchOf(demoRef.current, owner);
    const seen = {...current.seen};
    delete seen[id];
    return withWatch(demoRef.current, owner, {...current, seen});
  }

  const cartLines = demo.cart.map(line => ({...line, item: items.find(item => item.id === line.id && !item.legacy)}));
  const cartCount = demo.cart.reduce((total, line) => total + line.quantity, 0);
  const needle = normalize(query.trim());
  const visibleItems = items.filter(item => {
    if (studio) return Boolean(item.legacy) === Boolean(localStudio) && studioKey(item) === key;
    if (buyerView === 'saved') return favoriteIds.includes(item.id);
    if (!exploring || remainingStock(item) === 0) return false;
    return item.country === country &&
      (!city || item.city === city) &&
      (category === 'Todas' || item.category === category) &&
      (filters.min === '' || displayPrice(item, currency) >= Number(filters.min)) &&
      (filters.max === '' || displayPrice(item, currency) <= Number(filters.max)) &&
      normalize([item.title, item.maker, text(item.category), item.city].join(' ')).includes(needle);
  });
  const publicItem = studio && visibleItems.find(item => !item.legacy);
  const loadedStudio = !localStudio && studioInfo?.key === key ? studioInfo : null;
  const missingStudio = loadedStudio?.status === 'missing';
  const profile = studio && !missingStudio && (loadedStudio?.profile ?? publicItem ?? visibleItems[0]);
  const profileFailed = sellerStudio && !profile && loadedStudio?.status === 'failed';
  const itemsFailed = !localStudio && !missingStudio && !published && catalogStatus === 'error';
  const studioLoading = !localStudio && (sellerStudio ? !missingStudio && !profileFailed : catalogStatus === 'loading');
  const studioMessage = profileFailed && itemsFailed ? 'Não foi possível carregar o ateliê.'
    : profileFailed ? 'Não foi possível carregar o perfil.'
    : itemsFailed && !sellerStudio ? 'Não foi possível carregar as peças.'
    : studioLoading ? 'Carregando ateliê…' : 'Ateliê não encontrado.';
  function retryStudio() {
    if (profileFailed) setProfileAttempt(n => n + 1);
    if (itemsFailed) refreshStock();
  }
  const studioReady = Boolean(profile) || !studioLoading;

  useEffect(() => {
    if (!studio) {
      pendingStudioFocus.current = false;
      return;
    }
    if (!pendingStudioFocus.current || !studioReady) return;
    const frame = requestAnimationFrame(() => {
      pendingStudioFocus.current = false;
      studioHeading.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [key, studio, studioReady]);
  if (exploring && filters.order !== 'default') {
    visibleItems.sort((first, second) => filters.order === 'low'
      ? first.price - second.price
      : second.price - first.price);
  }
  const filterCount = Number(filters.min !== '' || filters.max !== '') + Number(filters.order !== 'default');
  const locationLabel = city ? city + ', ' + country : countryName(country);
  const marketExample = seed.find(item => item.country === country && item.city === city)
    ?? seed.find(item => item.country === country);
  const [heroImageX, heroImageY] = marketExample.position.split(' ');
  const heroImageClass = country !== 'BR' ? 'hero-photo market-photo' : city ? 'hero-photo city-photo' : 'hero-photo';
  const heroLocation = (country === 'BR' && city ? city + ' · ' + countryName(country) : countryName(country)).toLocaleUpperCase(locale);

  const sellerItems = account.items.map(item => itemCopy(item, locale));
  const sellerLocation = account.seller?.shop
    ?? {country: sellerItems[0]?.country ?? 'BR', city: sellerItems[0]?.city ?? ''};
  const converted = currency !== 'local' && visibleItems.some(item => countries[item.country].currency !== currency);

  useEffect(() => {
    if (!sharedItem) {
      openedSharedItem.current = null;
      return;
    }
    if (openedSharedItem.current === sharedItem) return;
    if ((published ?? seed).some(item => item.id === sharedItem)) {
      openedSharedItem.current = sharedItem;
      setView({type: 'product', id: sharedItem});
    } else if (catalogStatus === 'ready') {
      setNotice('Peça indisponível');
    }
  }, [sharedItem, published, catalogStatus]);

  useEffect(() => {
    if (!accountReady || view?.type !== 'product' || !published?.some(item => item.id === view.id && item.shopId)) return;
    if (!visitor.current) {
      try {
        visitor.current = localStorage.getItem('handmade-hub-visitor');
      } catch {}
      if (!visitor.current) {
        if (typeof globalThis.crypto?.randomUUID !== 'function') return;
        visitor.current = globalThis.crypto.randomUUID();
        try {
          localStorage.setItem('handmade-hub-visitor', visitor.current);
        } catch {}
      }
    }
    requestApi('/listings/' + encodeURIComponent(view.id) + '/view', {visitorId: visitor.current}).catch(() => {});
  }, [accountReady, view?.type, view?.id, published]);

  async function toggleFavorite(id, fromFeed) {
    if (fromFeed) includeFeedItem(fromFeed);
    const item = fromFeed ?? items.find(entry => entry.id === id);
    if (account.user && item?.shopId && !item.legacy) {
      const accountId = account.user.id;
      if (accountFavorites?.id !== accountId) {
        setFavoriteReadAttempt(attempt => attempt + 1);
        return;
      }
      const key = accountId + ':' + id;
      if (favoriteSync.current.has(key)) return;
      favoriteSync.current.add(key);
      const revision = sessionRevision.current;
      try {
        const {saved} = await requestApi('/listings/' + encodeURIComponent(id) + '/favorite',
          {saved: !accountFavorites.ids.includes(id)}, undefined, 'PUT', accountId);
        if (sessionRevision.current !== revision) return;
        setAccountFavorites(current => {
          if (current?.id !== accountId) return current;
          const remaining = current.ids.filter(favorite => favorite !== id);
          return {id: accountId, ids: saved ? [...remaining, id] : remaining};
        });
        demoRef.current = loadFreshDemo(demoRef.current);
        updateDemo(restartWatch(id, accountId));
        try {
          localStorage.setItem(favoriteChangeKey(accountId), Date.now() + ':' + Math.random());
        } catch {}
        setFavoriteReadAttempt(attempt => attempt + 1);
      } catch {
        if (sessionRevision.current === revision) {
          setNotice('Não foi possível sincronizar os favoritos.');
        }
      } finally {
        favoriteSync.current.delete(key);
      }
      return;
    }
    demoRef.current = loadFreshDemo(demoRef.current);
    const current = demoRef.current.favorites;
    const saved = !current.includes(id);
    const favorites = saved ? [...current, id] : current.filter(favorite => favorite !== id);
    updateDemo({favorites, ...restartWatch(id, account.user?.id ?? null)});
  }

  function includeFeedItem(item) {
    setPublished(current => {
      const catalog = current ?? seed;
      return catalog.some(entry => entry.id === item.id) ? current : [item, ...catalog];
    });
  }

  function setDialog(next) {
    if (!next && sharedItem) {
      const url = new URL(window.location.href);
      url.searchParams.delete('item');
      window.history.replaceState(window.history.state, '', url);
      setBuyerSearch(url.search);
    }
    setView(next);
  }

  async function shareItem(item) {
    const url = new URL(window.location.pathname, window.location.origin);
    url.searchParams.set('item', item.id);
    try {
      if (navigator.share) await navigator.share({title: item.title, url: url.href});
      else {
        await navigator.clipboard.writeText(url.href);
        setNotice('Link copiado.');
      }
    } catch (error) {
      if (error.name !== 'AbortError') setView({type: 'share-item', url: url.href});
    }
  }

  function openMessages(context) {
    if (!account.user) {
      setView({type: 'login', intent: 'messages', context});
      return;
    }
    setView({type: 'messages', context, owner: account.user.id});
  }

  function visitStudio(studioId) {
    const url = new URL(window.location.href);
    url.search = new URLSearchParams({view: 'studio', studio: studioId}).toString();
    window.history.pushState(null, '', url);
    setLocalStudio(null);
    setBuyerSearch(url.search);
    setView(null);
    window.scrollTo(0, 0);
  }

  function navigateBuyer(next) {
    const url = new URL(window.location.href);
    url.searchParams.delete('studio');
    url.searchParams.delete('item');
    if (sharedItem) setView(null);
    if (buyerPages.has(next)) url.searchParams.set('view', next);
    else url.searchParams.delete('view');
    if (localStudio || url.search !== window.location.search) {
      url.hash = '';
      window.history.pushState(null, '', url);
    }
    setLocalStudio(null);
    setBuyerSearch(url.search);
  }

  function showCatalog(next) {
    if (demoRef.current.role === 'seller') updateDemo({role: 'buyer'});
    navigateBuyer(next);
    requestAnimationFrame(() => document.getElementById('catalogo')?.scrollIntoView());
  }

  function openAccount(event) {
    if (!isPlainClick(event)) return;
    event.preventDefault();
    setEditingProfile(false);
    navigateBuyer('account');
    window.scrollTo(0, 0);
  }

  function openStudio(event, localKey) {
    if (!localKey && !isPlainClick(event)) return;
    event.preventDefault();
    setView(null);
    pendingStudioFocus.current = true;
    if (localKey) window.history.pushState({localStudio: localKey}, '');
    else window.history.pushState(null, '', event.currentTarget.href);
    setLocalStudio(localKey);
    setBuyerSearch(window.location.search);
    requestAnimationFrame(() => window.scrollTo(0, 0));
  }

  function backToAccount() {
    setView(null);
    if (demoRef.current.role === 'seller') updateDemo({role: 'buyer'});
    setEditingProfile(false);
    navigateBuyer('account');
    window.scrollTo(0, 0);
  }

  function changeRole(role) {
    setView(null);
    updateDemo({role});
    navigateBuyer('explore');
    setNotice('');
    window.scrollTo(0, 0);
  }

  function changeCurrency(next) {
    updateDemo({currency: next});
    setFilters({...filters, min: '', max: ''});
  }

  function changeLocation(next) {
    if (next.country !== country) setFilters(defaultFilters);
    setLocation(next);
  }

  function openShopSetup(owner) {
    setView({type: 'shop-setup', owner});
  }

  function openSelling() {
    if (!account.user) setView({type: 'login', intent: 'seller'});
    else if (!account.seller) openShopSetup(account.user.id);
    else changeRole('seller');
  }

  async function authenticate(credentials, registering, intent) {
    const session = await requestApi(registering ? '/account/register' : '/account/login', credentials);
    finishSignIn(session, intent);
  }

  async function authenticateGoogle(idToken, intent) {
    const session = await requestApi('/account/google', {idToken});
    finishSignIn(session, intent);
  }

  // Only a sign-in or sign-out in this tab and the latest session check decide who is signed in.
  // A new identity drops answers still pending for the previous session.
  function acceptAccount(session, sessionChanged = false) {
    const user = session.user?.id ?? null;
    if (sessionChanged || user !== signedInUser.current) sessionRevision.current += 1;
    if (user !== signedInUser.current) {
      setAccountFavorites(null);
      setView(current => current?.owner && current.owner !== user ? null : current);
    }
    signedInUser.current = user;
    accountRevision.current += 1;
    setAccount(session);
  }

  // A save answer proves who ran the save, not who is signed in now. If it names another
  // account, skip it and let a new session check settle the identity. The page notice outlives
  // the form, which is replaced when the account changes. An answer meant for an earlier session
  // is skipped too. Either way the form gets an error, so it can be used again.
  function acceptSaved(session, revision) {
    const sameSession = revision === sessionRevision.current;
    if ((session.user?.id ?? null) !== signedInUser.current) {
      checkSession.current?.();
      if (sameSession) setNotice('A conta mudou em outra aba. Confira os dados antes de salvar de novo.');
      throw new Error('account_changed');
    }
    if (!sameSession) throw new Error('account_changed');
    accountRevision.current += 1;
    setAccount(session);
  }

  function finishSignIn(session, intent) {
    acceptAccount(session, true);
    if (intent === 'review') return;
    if (intent === 'messages') {
      setView(view?.context ? {type: 'messages', context: view.context, owner: session.user.id} : null);
      return;
    }
    if (intent === 'seller') {
      if (session.seller) changeRole('seller');
      else openShopSetup(session.user.id);
    } else if (intent === 'checkout') {
      setView({type: 'checkout', guest: false});
    } else if (intent === 'orders' || intent === 'following') {
      setView(null);
    } else {
      changeRole('buyer');
    }
  }

  async function saveSellerForm(path, draft) {
    try {
      return await requestApi(path, draft, undefined, 'POST', view.owner);
    } catch (error) {
      if (error.message === 'account_changed') {
        setNotice(serverMessage(error));
        checkSession.current?.();
      }
      throw error;
    }
  }

  async function saveShop(draft) {
    const editing = Boolean(account.seller?.shop);
    const revision = sessionRevision.current;
    const saved = await saveSellerForm('/account/sell', draft);
    acceptSaved(saved, revision);
    changeRole('seller');
    if (!editing) setView({type: 'shop-opened'});
    else setNotice('Alterações da loja salvas.');
    refreshStock();
  }

  async function setVacation(vacation) {
    const revision = sessionRevision.current;
    const saved = await requestApi('/seller/vacation', {vacation}, undefined, 'PATCH', account.user.id);
    if (revision !== sessionRevision.current) return;
    accountRevision.current += 1;
    setAccount(current => ({...current, seller: {...current.seller, shop: {...current.seller.shop, vacation: saved.vacation}}}));
    refreshStock();
  }

  function beginCheckout() {
    setView(account.user ? {type: 'checkout', guest: false} : {type: 'checkout-entry'});
  }

  function editProfile() {
    setView(null);
    if (demoRef.current.role === 'seller') updateDemo({role: 'buyer'});
    navigateBuyer('account');
    setEditingProfile(true);
    window.scrollTo(0, 0);
  }

  async function saveProfile(profile) {
    const revision = sessionRevision.current;
    acceptSaved(await requestApi('/account/profile', profile, undefined, 'PUT', account.user?.id), revision);
    setEditingProfile(false);
    setNotice('Perfil salvo.');
  }

  async function signOut() {
    setEditingProfile(false);
    try {
      const sellerAccount = await requestApi('/account/logout', {});
      acceptAccount(sellerAccount, true);
      if (buyerView === 'account') updateDemo({role: 'buyer'});
      else changeRole('buyer');
    } catch (error) {
      setNotice(serverMessage(error));
    }
  }

  function addToCart(item, personalization) {
    const existingCountry = cartLines.find(line => line.item)?.item.country;
    if (existingCountry && existingCountry !== item.country) {
      setView({type: 'product', id: item.id, error: 'Finalize ou esvazie o carrinho antes de comprar em outro país.'});
      return false;
    }
    const existing = demo.cart.find(line => line.id === item.id);
    const next = {
      id: item.id, personalization,
      quantity: Math.min(99, remainingStock(item), (existing?.quantity ?? 0) + 1),
    };
    if (next.quantity < 1) return false;
    updateDemo({cart: existing ? demo.cart.map(line => line.id === item.id ? next : line) : [...demo.cart, next]});
    setNotice('Peça no carrinho.');
    return true;
  }

  function changeQuantity(id, quantity) {
    updateDemo({cart: quantity
      ? demo.cart.map(line => line.id === id ? {...line, quantity} : line)
      : demo.cart.filter(line => line.id !== id)});
  }

  async function placeOrder(draft) {
    let order;
    try {
      order = await requestApi('/orders', draft);
    } catch (error) {
      if (['stock_unavailable', 'checkout_unavailable', 'pickup_unavailable', 'shop_on_vacation'].includes(error.message)) refreshStock();
      throw error;
    }
    const submitted = new Set(draft.items.map(line => line.id));
    updateDemo({
      cart: demoRef.current.cart.filter(line => !submitted.has(line.id)),
      orders: order.accountOrder ? demoRef.current.orders : [{id: order.id, token: draft.token}, ...demoRef.current.orders.filter(previous => previous.id !== order.id)],
    });
    setView({type: 'order-placed', orderId: order.id});
    refreshStock();
  }

  async function completeOrderItem(id, method) {
    try {
      const action = method === 'pickup' ? 'pickup' : 'ship';
      const revision = sessionRevision.current;
      const {orders} = await requestApi('/seller/order-items/' + id + '/' + action, {}, undefined, 'POST', account.user?.id);
      if (revision !== sessionRevision.current) return;
      accountRevision.current += 1;
      setAccount(current => ({...current, orders}));
    } catch (error) {
      setNotice(serverMessage(error));
    }
  }

  async function editListing(id, changes) {
    const revision = sessionRevision.current;
    const item = await requestApi('/seller/listings/' + id, changes, undefined, 'PATCH', account.user?.id);
    if (revision !== sessionRevision.current) return;
    accountRevision.current += 1;
    setAccount(current => ({...current, items: current.items.map(previous => previous.id === item.id ? item : previous)}));
    refreshStock();
    setPublished(current => {
      const catalog = current ?? seed;
      if (item.paused) return catalog.filter(previous => previous.id !== item.id);
      return catalog.some(previous => previous.id === item.id)
        ? catalog.map(previous => previous.id === item.id ? item : previous)
        : [item, ...catalog];
    });
  }

  async function setListingPaused(item) {
    try {
      await editListing(item.id, {paused: !item.paused});
    } catch (error) {
      setNotice(serverMessage(error));
    }
  }

  async function publish(draft) {
    const revision = sessionRevision.current;
    const item = await saveSellerForm('/listings', draft);
    if (revision !== sessionRevision.current) throw new Error('account_changed');
    accountRevision.current += 1;
    refreshStock();
    setPublished(current => [item, ...(current ?? seed).filter(previous => previous.id !== item.id)]);
    setAccount(current => ({...current, items: [item, ...current.items.filter(previous => previous.id !== item.id)]}));
    setNotice('Peça publicada no catálogo de demonstração.');
  }

  if (reset) return <main className="shell collection-main">
    <PasswordResetPage {...reset} text={text} locale={locale} onDone={session => {
      if (session) acceptAccount(session, true);
      setReset(null);
      backToAccount();
    }} />
  </main>;

  if (new URLSearchParams(window.location.search).get('view') === 'mobile') {
    return <MobilePreview text={text} />;
  }

  return (
    <>
      <header className={isSeller ? 'top top--seller' : 'top'}>
        <div className="shell top-inner">
          <div className="top-identity">
            <a className="brand" href="./" onClick={event => {
              if (!isPlainClick(event)) return;
              event.preventDefault();
              setView(null);
              showCatalog('explore');
            }}><span className="brand-mark" aria-hidden="true">✳</span> handmade<span>hub</span></a>
            <nav className="top-tools" aria-label={text('Menu principal')}>
              {!isSeller && buyerTabs.map(tab => (
                <button key={tab.id} type="button" className="plain buyer-tab" aria-pressed={buyerView === tab.id} onClick={() => showCatalog(tab.id)}>
                  {text(tab.label)}{tab.id === 'cart' && cartCount > 0 && <span className="cart-count">{cartCount}</span>}
                </button>
              ))}
              {!isSeller && <a className="plain buyer-tab account-launch" href="?view=account"
                aria-current={buyerView === 'account' ? 'page' : undefined} onClick={openAccount}>
                <AccountIcon />{text('Minha conta')}
              </a>}
              {!isSeller && <button type="button" className="secondary" onClick={openSelling}>{text('Vender')}</button>}
              <button type="button" className="plain notification-launch" aria-haspopup="dialog"
                aria-label={text('Notificações')} aria-describedby={unread ? 'notification-unread' : undefined}
                onClick={() => setView({type: 'notifications'})}>
                <BellIcon />{unread > 0 && <span className="notification-count" aria-hidden="true">{unread > 99 ? '99+' : unread}</span>}
                {unread > 0 && <span id="notification-unread" className="sr-only">{unread} {text(unread === 1 ? 'não lida' : 'não lidas')}</span>}
              </button>
              <select
                id="language" className="language-select"
                aria-label={text('Idioma')}
                value={locale}
                onChange={event => updateDemo({language: event.target.value})}
              >
                <option value="pt-BR" lang="pt-BR">PT</option>
                <option value="en" lang="en">EN</option>
                <option value="es" lang="es">ES</option>
              </select>
            </nav>
          </div>
          {!isSeller && buyerView !== 'account' && <div className={exploring ? 'top-actions' : 'top-actions top-actions--collection'}>
            {exploring && <button type="button" className="location" onClick={() => setView({type: 'location'})}>
              <span className="location-icon" aria-hidden="true">⌖</span>
              <span className="location-label">{locationLabel}</span>
              <span className="location-arrow" aria-hidden="true"></span>
            </button>}
            <select
              className="currency-select"
              aria-label={text('Moeda de exibição')}
              value={demo.currency}
              onChange={event => changeCurrency(event.target.value)}
            >
              {displayCurrencies.map(code => (
                <option key={code} value={code}>{code === 'local' ? text('Moeda local') : code}</option>
              ))}
            </select>
          </div>}
        </div>
      </header>

      <main className={isSeller ? 'shell seller-main' : exploring ? 'shell' : 'shell collection-main'}>
        {isSeller && (
          <SellerDashboard
            items={sellerItems} orders={account.orders} seller={account.seller} locale={locale} text={text}
            wallet={account.wallet} onVacation={setVacation} onMessages={() => showCatalog('messages')}
            analytics={analytics?.id === account.user?.id ? analytics?.data : null}
            onList={() => setView({type: 'sell', owner: account.user.id})} onItem={id => setView({type: 'seller-product', id})}
            onAccount={backToAccount} onComplete={completeOrderItem}
            onEdit={id => setView({type: 'edit-listing', id})} onPause={setListingPaused}
            onSetup={() => openShopSetup(account.user.id)} countryName={countryName}
          />
        )}
        {!isSeller && exploring && <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="hero-place">{heroLocation}</p>
            <h1 id="hero-title">{text('Feito à mão.')}<br />{text('Feito por perto.')}</h1>
            <p>{text('Encontre peças autorais e conheça quem faz cada uma delas.')}</p>
            <a href="#catalogo" className="hero-link">{text('Explorar peças')} <span aria-hidden="true">↓</span></a>
          </div>
          <div
            className={heroImageClass}
            style={{
              '--position': marketExample.position,
              '--photo-color': marketExample.color,
              '--mobile-market-position': 'calc(' + heroImageX + ' * 0.86 + 7%) ' + heroImageY,
              '--mobile-city-position': 'calc(' + heroImageX + ' * 0.76 + 12%) ' + heroImageY,
            }}
            aria-hidden="true"
          />
        </section>}

        {!isSeller && buyerView === 'account' && (
          <AccountPage account={account} ready={accountReady} editing={editingProfile} text={text} onAuthenticate={authenticate}
            onGoogle={authenticateGoogle} onOrders={() => showCatalog('orders')} onSell={openSelling} onSignOut={signOut}
            onMessages={() => showCatalog('messages')} onFollowing={() => showCatalog('following')}
            onEditProfile={setEditingProfile} onSaveProfile={saveProfile} />
        )}
        {!isSeller && buyerView === 'cart' && (
          <Cart lines={cartLines} locale={locale} text={text} currency={demo.currency} onQuantity={changeQuantity} onCheckout={beginCheckout} />
        )}
        {buyerView === 'saved' && <button type="button" className="secondary" onClick={() => showCatalog('following')}>
          {text('Ateliês que sigo')}
        </button>}
        {buyerView === 'following' && <FollowingFeed key={account.user?.id ?? 'guest'} user={account.user} locale={locale} text={text}
          currency={demo.currency} favorites={favoriteIds} onFavorite={item => toggleFavorite(item.id, item)}
          onLogin={() => setView({type: 'login', intent: 'following'})} onStudio={visitStudio}
          onItem={item => {
            includeFeedItem(item);
            setView({type: 'product', id: item.id});
          }} />}
        {buyerView === 'messages' && <section className="commerce-page" aria-labelledby="messages-page-title">
          <button type="button" className="plain" onClick={backToAccount}>{text('Voltar para Minha conta')}</button>
          <h1 id="messages-page-title">{text('Mensagens')}</h1>
          <Messages key={account.user?.id ?? 'guest'} user={account.user} locale={locale} text={text} heading={false}
            onLogin={() => openMessages()} onItem={id => setView({type: 'product', id})} />
        </section>}
        {!isSeller && buyerView === 'orders' && <BuyerOrders
          key={account.user?.id ?? 'guest'} user={account.user} references={demo.orders} locale={locale} text={text}
          onSignIn={() => setView({type: 'login', intent: 'orders'})} onAccount={backToAccount}
        />}
        {studio && <section className="studio-profile">
          <a href="./" onClick={event => {
            if (!isPlainClick(event)) return;
            event.preventDefault();
            showCatalog('explore');
          }}>{text('Voltar ao catálogo')}</a>
          {profile ? <>
            <div className="studio-heading">
              <Avatar photo={profile.photo ?? demoStudioPhotos[key]} name={profile.maker} size="large" />
              <h1 ref={studioHeading} tabIndex={-1}>{profile.maker}</h1>
              {(loadedStudio?.profile || publicItem) && <StudioReviews key={key} studioId={key} maker={profile.maker}
                user={account.user} locale={locale} text={text} onAuthenticate={authenticate} onGoogle={authenticateGoogle} onEditProfile={editProfile} />}
            </div>
            <p className="meta">{profile.shopCity ?? profile.city} · {countryName(profile.shopCountry ?? profile.country)}</p>
            {profile.vacation && <p className="meta" role="status">{text('Esta loja está em modo férias.')}</p>}
            {!localStudio && profile && <div className="actions">
              <FollowStudio key={account.user?.id + ':' + key} studioId={key} user={account.user} locale={locale} text={text}
                onLogin={() => setView({type: 'login', intent: 'following'})} />
              {isMessageableStudio(key) && <button type="button" className="secondary"
                onClick={() => openMessages({studioId: key, maker: profile.maker})}>{text('Enviar mensagem')}</button>}
            </div>}
            {profile.story && <><h2>{text('Sobre o ateliê')}</h2><p className="studio-story">{profile.story}</p></>}
          </> : <h1 ref={studioHeading} tabIndex={-1}>{text(studioMessage)}</h1>}
          {(profileFailed || (!sellerStudio && !profile && itemsFailed)) &&
            <button type="button" className="secondary" onClick={retryStudio}>{text('Tentar novamente')}</button>}
        </section>}
        {studio && !localStudio && !published && !missingStudio && !profileFailed && (sellerStudio || profile) && (
          <section aria-label={text('Peças do ateliê')}>
            {itemsFailed ? <>
              <p role="alert">{text('Não foi possível carregar as peças.')}</p>
              <button type="button" className="secondary" onClick={retryStudio}>{text('Tentar novamente')}</button>
            </> : <p role="status">{text('Carregando peças…')}</p>}
          </section>
        )}
        {!isSeller && (exploring || buyerView === 'saved' ||
          (profile && (localStudio || published))) && <Catalog
          items={visibleItems} locale={locale} text={text} currency={currency} converted={converted}
          query={query} category={category} buyerView={buyerView} favorites={favoriteIds}
          onSearch={setQuery} onCategory={setCategory}
          onItem={id => setView({type: 'product', id})} onFavorite={toggleFavorite}
          filterCount={filterCount} onFilters={() => setView({type: 'filters'})}
        />}

        <footer><span className="brand-mark" aria-hidden="true">✳</span> Handmade Hub <span>{text('Protótipo com catálogo e pedidos de demonstração')}</span></footer>
      </main>

      {!isSeller && <nav className="mobile-nav" aria-label={text('Navegação do marketplace')}>
        {buyerTabs.map(tab => (
          <button key={tab.id} type="button" aria-pressed={buyerView === tab.id} onClick={() => showCatalog(tab.id)}>
            <span className="mobile-nav-icon" aria-hidden="true">{tab.icon}</span>
            <span>{text(tab.label)}{tab.id === 'cart' && cartCount > 0 && <span className="cart-count">{cartCount}</span>}</span>
          </button>
        ))}
        <button type="button" aria-haspopup="dialog" onClick={() => setView({type: 'account'})}>
          <AccountIcon />{text('Conta')}
        </button>
      </nav>}

      <Dialogs showStudioLink={!studio} onStudio={openStudio}
        view={view} location={isSeller ? sellerLocation : location} items={isSeller ? sellerItems : items}
        purchasable={purchasable} owned={owned} cartLines={cartLines}
        favorites={favoriteIds} onFavorite={toggleFavorite} onShare={shareItem} onMessages={openMessages}
        checkoutCurrency={demo.currency} onCurrency={changeCurrency}
        locale={locale} text={text} countryName={countryName} filters={filters} currency={currency}
        onView={setDialog} onLocation={changeLocation} onPublish={publish} onEdit={editListing} onAdd={addToCart}
        onOrder={placeOrder} onOrders={() => showCatalog('orders')}
        onFilters={setFilters} onAuthenticate={authenticate} onGoogle={authenticateGoogle} account={account}
        onSignOut={signOut} onSell={openSelling} onSaveShop={saveShop} onEditProfile={editProfile}
        notifications={watch.notifications} available={available} watchedItems={items} onWatchedItem={openWatchedItem}
      />
      <div className="toast" role="status" hidden={!notice}>{notice && text(notice)}</div>
    </>
  );
}
