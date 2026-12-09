import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { requestApi, serverMessage } from './api.js';
import { formatPrice, itemCopy } from './catalog.js';
import { ProductPhoto } from './Catalog.jsx';
import { formatAmount, fulfillmentLabel, remainingStock } from './commerce.js';

const labels = {
  follow: ['Seguir ateliê', 'Follow studio', 'Seguir taller'],
  unfollow: ['Deixar de seguir', 'Unfollow studio', 'Dejar de seguir'],
  following: ['Ateliês que você segue', 'Studios you follow', 'Talleres que sigues'],
  followLogin: ['Entre para acompanhar seus ateliês favoritos.', 'Sign in to keep up with your favorite studios.', 'Inicia sesión para seguir a tus talleres favoritos.'],
  noFollowing: ['Siga um ateliê para ver suas novas peças aqui.', 'Follow a studio to see its new pieces here.', 'Sigue un taller para ver aquí sus nuevas piezas.'],
  newListings: ['Publicações recentes', 'Recent listings', 'Publicaciones recientes'],
  noListings: ['Os ateliês que você segue ainda não têm peças na vitrine.', 'The studios you follow have no items in their shops yet.', 'Los talleres que sigues aún no tienen piezas en sus tiendas.'],
  loading: ['Carregando…', 'Loading…', 'Cargando…'],
  retry: ['Tentar novamente', 'Try again', 'Volver a intentar'],
  login: ['Entrar', 'Sign in', 'Iniciar sesión'],
  messages: ['Mensagens', 'Messages', 'Mensajes'],
  noConversations: ['Você ainda não tem conversas.', 'You have no conversations yet.', 'Aún no tienes conversaciones.'],
  noMessages: ['Envie a primeira mensagem para iniciar a conversa.', 'Send the first message to start the conversation.', 'Envía el primer mensaje para iniciar la conversación.'],
  messageLogin: ['Entre para trocar mensagens com o ateliê.', 'Sign in to message the studio.', 'Inicia sesión para enviar mensajes al taller.'],
  message: ['Mensagem', 'Message', 'Mensaje'],
  offer: ['Oferta', 'Offer', 'Oferta'],
  customization: ['Pedido de personalização', 'Customization request', 'Solicitud de personalización'],
  kind: ['Tipo de mensagem', 'Message type', 'Tipo de mensaje'],
  amount: ['Valor da oferta', 'Offer amount', 'Importe de la oferta'],
  send: ['Enviar', 'Send', 'Enviar'],
  sending: ['Enviando…', 'Sending…', 'Enviando…'],
  optional: ['Detalhes da oferta (opcional)', 'Offer details (optional)', 'Detalles de la oferta (opcional)'],
  details: ['Detalhes da personalização', 'Customization details', 'Detalles de la personalización'],
  accept: ['Aceitar oferta', 'Accept offer', 'Aceptar oferta'],
  decline: ['Recusar oferta', 'Decline offer', 'Rechazar oferta'],
  pending: ['Oferta pendente', 'Offer pending', 'Oferta pendiente'],
  accepted: ['Oferta aceita', 'Offer accepted', 'Oferta aceptada'],
  declined: ['Oferta recusada', 'Offer declined', 'Oferta rechazada'],
  buyer: ['Comprador', 'Buyer', 'Comprador'],
  studio: ['Ateliê', 'Studio', 'Taller'],
  you: ['Você', 'You', 'Tú'],
  back: ['Voltar às conversas', 'Back to conversations', 'Volver a las conversaciones'],
  messaging_unavailable: ['Este ateliê não recebe mensagens pelo Handmade Hub.', 'This studio cannot receive messages through Handmade Hub.', 'Este taller no recibe mensajes a través de Handmade Hub.'],
  own_studio: ['Este ateliê pertence à sua conta.', 'This studio belongs to your account.', 'Este taller pertenece a tu cuenta.'],
  studio_unavailable: ['Este ateliê está indisponível.', 'This studio is unavailable.', 'Este taller no está disponible.'],
  conversation_unavailable: ['Esta conversa está indisponível.', 'This conversation is unavailable.', 'Esta conversación no está disponible.'],
  invalid_message: ['Confira a mensagem e o valor antes de enviar.', 'Check the message and amount before sending.', 'Revisa el mensaje y el importe antes de enviarlo.'],
  message_conflict: ['Esta mensagem já foi enviada. Confira a conversa atual.', 'This message has already been sent. Check the conversation.', 'Este mensaje ya se envió. Revisa la conversación.'],
  offer_unavailable: ['Esta oferta está indisponível.', 'This offer is unavailable.', 'Esta oferta no está disponible.'],
  offer_conflict: ['Esta oferta já foi respondida.', 'This offer already has a response.', 'Esta oferta ya fue respondida.'],
};

const language = locale => locale?.startsWith('en') ? 1 : locale?.startsWith('es') ? 2 : 0;
const words = (key, locale) => labels[key][language(locale)];
const errorCopy = (error, locale, text) => labels[error.message] ? words(error.message, locale) : text(serverMessage(error));

// Keep submitted attempts while a thread is closed. The key identifies the same
// buyer conversation whether it was opened from a listing or from the inbox.
const messageAttempts = new Map();
const attemptListeners = new Set();
function subscribeAttempts(listener) {
  attemptListeners.add(listener);
  return () => attemptListeners.delete(listener);
}
function updateAttempt(key, attempt) {
  if (attempt) messageAttempts.set(key, attempt);
  else messageAttempts.delete(key);
  for (const listener of attemptListeners) listener();
}

export function isMessageableStudio(studioId) {
  return typeof studioId === 'string' && /^shop-(?:[a-z0-9]{12}|[a-f0-9-]{36})$/i.test(studioId);
}

// Account-specific reads also verify the account shown in the tab against the active cookie.
export async function getSocial(path, accountId, signal) {
  const response = await fetch('/api' + path, {signal, headers: {'X-Account-Id': String(accountId)}});
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) throw Object.assign(new Error(data?.error || response.statusText), {status: response.status});
  return data;
}

function useSocialRead(path, accountId, interval = 0) {
  const key = path && accountId ? accountId + ':' + path : null;
  const [state, setState] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const revision = useRef(0);
  useEffect(() => {
    if (!key) return;
    let controller;
    async function refresh() {
      if (document.hidden) return;
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const reading = revision.current;
      try {
        const data = await getSocial(path, accountId, request.signal);
        if (!request.signal.aborted && reading === revision.current) setState({key, data});
      } catch (error) {
        if (!request.signal.aborted && reading === revision.current) {
          setState(previous => ({key, error, data: previous?.key === key ? previous.data : null}));
        }
      }
    }
    refresh();
    document.addEventListener('visibilitychange', refresh);
    const timer = interval ? window.setInterval(refresh, interval) : null;
    return () => {
      controller?.abort();
      document.removeEventListener('visibilitychange', refresh);
      if (timer) window.clearInterval(timer);
    };
  }, [key, path, accountId, interval, attempt]);
  return {
    ...(state?.key === key && state),
    replace(data) {
      revision.current += 1;
      setState({key, data});
    },
    retry() { setAttempt(current => current + 1); },
  };
}

function ReadStatus({read, locale, text}) {
  if (read.error) return <div role="status" className="social-actions">
    <span>{errorCopy(read.error, locale, text)}</span>
    <button type="button" className="secondary" onClick={read.retry}>{words('retry', locale)}</button>
  </div>;
  return !read.data && <p role="status">{words('loading', locale)}</p>;
}

export function FollowStudio(props) {
  return <FollowControl key={props.studioId + ':' + (props.user?.id ?? '')} {...props} />;
}

function FollowControl({studioId, user, locale, text, onLogin}) {
  const path = '/studios/' + encodeURIComponent(studioId) + '/follow';
  const read = useSocialRead(path, user?.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  async function toggle() {
    if (!user) return onLogin?.();
    setBusy(true);
    setError(null);
    try {
      read.replace(await requestApi(path, {following: !read.data?.following}, undefined, 'PUT', user.id));
    } catch (failure) {
      setError(failure);
    } finally {
      setBusy(false);
    }
  }
  if (read.data?.own) return null;
  if (user && read.error && !read.data) return <ReadStatus read={read} locale={locale} text={text} />;
  return <>
    <button type="button" className="secondary" disabled={busy || Boolean(user && !read.data)}
      aria-pressed={Boolean(read.data?.following)} onClick={toggle}>
      {words(read.data?.following ? 'unfollow' : 'follow', locale)}
    </button>
    {error && <p role="alert">{errorCopy(error, locale, text)}</p>}
  </>;
}

export function FollowingFeed({user, locale, text, onLogin, onStudio, onItem, currency = 'local', favorites, onFavorite}) {
  const read = useSocialRead('/following', user?.id, 30000);
  const titleId = useId();
  return <section id="catalogo" aria-labelledby={titleId}>
    <div className="catalog-head"><h2 id={titleId}>{words('following', locale)}</h2></div>
    {!user ? <div className="empty"><p>{words('followLogin', locale)}</p>
      <button type="button" className="primary" onClick={onLogin}>{words('login', locale)}</button>
    </div> : <>
      <ReadStatus read={read} locale={locale} text={text} />
      {read.data?.studios.length === 0 && <p className="empty">{words('noFollowing', locale)}</p>}
      {Boolean(read.data?.studios.length) && <>
        <div className="social-actions social-studios">
          {read.data.studios.map(studio => <button key={studio.id} type="button" className="secondary"
            onClick={() => onStudio(studio.id)}>{studio.maker}</button>)}
        </div>
        <h3>{words('newListings', locale)}</h3>
        <div className="grid">
          {!read.data.items.length && <p className="empty">{words('noListings', locale)}</p>}
          {read.data.items.map(source => {
            const item = itemCopy(source, locale);
            const saved = favorites?.includes(item.id);
            return <article className="item" key={item.id}>
              <button className="item-open" type="button" onClick={() => onItem(source)}>
                <ProductPhoto item={item} />
                <span className="item-title">{item.title}</span>
                <span className="meta">{item.maker} · {item.city}</span>
                <span className="price">{formatPrice(item, locale, currency)}</span>
                <span className="seller-status">{text(remainingStock(item) === 0 ? 'Esgotado' : fulfillmentLabel(item))}</span>
              </button>
              {onFavorite && <button type="button" className="heart" aria-label={text('Salvar') + ' ' + item.title}
                aria-pressed={Boolean(saved)} onClick={() => onFavorite(source)}>{saved ? '♥' : '♡'}</button>}
            </article>;
          })}
        </div>
      </>}
    </>}
  </section>;
}

function peer(conversation, locale) {
  return conversation.role === 'seller' ? conversation.buyerName || words('buyer', locale) : conversation.maker || words('studio', locale);
}

function Submission({thread, context, attempt, onSend, locale, busy}) {
  const [kind, setKind] = useState(attempt?.body.kind ?? context?.kind ?? 'message');
  const kinds = ['message'];
  if (thread.currency) kinds.push('offer');
  if (thread.role !== 'seller') kinds.push('customization');
  const currentKind = kinds.includes(kind) ? kind : 'message';
  const status = attempt?.error?.status;
  const uncertain = Boolean(attempt?.error && (!status || status >= 500 || status === 409));
  function submit(event) {
    event.preventDefault();
    if (busy) return;
    if (uncertain) {
      onSend(attempt.body);
      return;
    }
    const inputs = new FormData(event.currentTarget);
    const body = {kind: currentKind, text: inputs.get('message').trim()};
    if (currentKind === 'offer') body.amountCents = Math.round(Number(inputs.get('amount')) * 100);
    onSend(body);
  }
  return <form className="form" onSubmit={submit}>
    <label>{words('kind', locale)}<select value={currentKind} onChange={event => setKind(event.target.value)} disabled={busy || uncertain}>
      {kinds.map(option => <option key={option} value={option}>{words(option, locale)}</option>)}
    </select></label>
    {currentKind === 'offer' && <label>{words('amount', locale)} · {thread.currency}
      <input name="amount" type="number" inputMode="decimal" min="0.01" max="999999" step="0.01" required disabled={busy || uncertain}
        defaultValue={attempt?.body.amountCents == null ? undefined : attempt.body.amountCents / 100} />
    </label>}
    <label>{words(currentKind === 'offer' ? 'optional' : currentKind === 'customization' ? 'details' : 'message', locale)}
      <textarea name="message" rows={3} maxLength={2000} required={currentKind !== 'offer'} disabled={busy || uncertain}
        defaultValue={attempt?.body.text} />
    </label>
    <button type="submit" className="primary" disabled={busy}>{words(busy ? 'sending' : attempt ? 'retry' : 'send', locale)}</button>
  </form>;
}

function Thread({context, selected, user, locale, text, onItem, onBack}) {
  const query = context && new URLSearchParams({studioId: context.studioId, ...(context.listingId && {listingId: context.listingId})});
  const path = selected ? '/messages/' + selected : '/messages/context?' + query;
  const read = useSocialRead(path, user.id, 10000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const thread = read.data?.conversation ?? read.data;
  const messages = thread?.messages ?? [];
  const attemptKey = thread && (thread.role === 'seller'
    ? JSON.stringify([user.id, thread.id])
    : JSON.stringify([user.id, thread.studioId, thread.listingId ?? '']));
  const attempt = useSyncExternalStore(subscribeAttempts, () => messageAttempts.get(attemptKey));
  const delivered = attempt && messages.some(message => message.id === attempt.id && message.mine);
  const previousAttempt = useRef(null);
  useEffect(() => {
    if (delivered && messageAttempts.get(attemptKey) === attempt) updateAttempt(attemptKey, null);
    if (!attempt && previousAttempt.current) read.retry();
    previousAttempt.current = attempt;
  }, [attemptKey, attempt, delivered]);
  const latest = messages.at(-1)?.id;
  const log = useRef(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [latest]);

  async function save(path, body, method, message = false) {
    if (busy) return false;
    setBusy(true);
    setError(null);
    try {
      const updated = await requestApi(path, body, undefined, method, user.id);
      read.replace(selected ? updated : {conversation: updated});
      return null;
    } catch (failure) {
      if (!message) setError(failure);
      if (['offer_conflict', 'message_conflict'].includes(failure.message)) read.retry();
      return failure;
    } finally {
      setBusy(false);
    }
  }
  async function send(body) {
    const earlier = messageAttempts.get(attemptKey);
    if (busy || earlier?.busy) return;
    const id = earlier && JSON.stringify(earlier.body) === JSON.stringify(body) ? earlier.id : crypto.randomUUID();
    const sending = {id, body, busy: true};
    updateAttempt(attemptKey, sending);
    const payload = {...body, id};
    const failure = thread.id ? await save('/messages/' + thread.id, payload, 'POST', true) : await save('/messages', {
      ...payload, studioId: thread.studioId, ...(thread.listingId && {listingId: thread.listingId}),
    }, 'POST', true);
    if (messageAttempts.get(attemptKey) === sending) {
      updateAttempt(attemptKey, failure ? {...sending, busy: false, error: failure} : null);
    }
  }
  function respond(message, status) {
    return save('/messages/' + thread.id + '/offers/' + message.id, {status}, 'PUT');
  }
  const when = new Intl.DateTimeFormat(locale, {dateStyle: 'short', timeStyle: 'short'});
  return <>
    {onBack && <button type="button" className="secondary" onClick={onBack}>{words('back', locale)}</button>}
    <ReadStatus read={read} locale={locale} text={text} />
    {thread && <>
      <h3>{peer(thread, locale)}</h3>
      {thread.title && <p>{selected && onItem && thread.listingAvailable ? <button type="button" className="secondary" onClick={() => onItem(thread.listingId)}>
        {thread.title}</button> : context?.title || thread.title}</p>}
      {messages.length ? <ol className="social-message-list" ref={log} role="log" aria-label={words('messages', locale)} tabIndex={0}>
        {messages.map(message => <li key={message.id} className="social-message" data-mine={message.mine || undefined}>
          <div className="meta">{message.mine ? words('you', locale) : peer(thread, locale)} · <time dateTime={new Date(message.created).toISOString()}>{when.format(message.created)}</time></div>
          {message.kind === 'customization' && <strong>{words('customization', locale)}</strong>}
          {message.kind === 'offer' && <>
            <strong>{words('offer', locale)} · {formatAmount(message.amountCents, thread.currency, locale)}</strong>
            <div className="meta">{words(message.status, locale)}</div>
          </>}
          {message.text && <p>{message.text}</p>}
          {message.kind === 'offer' && message.status === 'pending' && !message.mine && <div className="social-actions">
            <button type="button" className="secondary" disabled={busy} onClick={() => respond(message, 'accepted')}>{words('accept', locale)}</button>
            <button type="button" className="secondary" disabled={busy} onClick={() => respond(message, 'declined')}>{words('decline', locale)}</button>
          </div>}
        </li>)}
      </ol> : <p className="meta">{words('noMessages', locale)}</p>}
      <Submission key={delivered ? '' : attempt?.id ?? ''} thread={thread} context={context}
        attempt={delivered ? null : attempt} onSend={send} locale={locale} busy={busy || Boolean(attempt?.busy && !delivered)} />
      {(error || (!delivered && attempt?.error)) && <p role="alert">{errorCopy(error || attempt.error, locale, text)}</p>}
    </>}
  </>;
}

export function Messages({user, locale, text, onLogin, onItem, context, heading = true}) {
  const key = [user?.id, context?.studioId, context?.listingId, context?.kind].join(':');
  return <Mailbox key={key} user={user} locale={locale} text={text} onLogin={onLogin} onItem={onItem}
    context={context} heading={heading} />;
}

function Mailbox({user, locale, text, onLogin, onItem, context, heading}) {
  const [selected, setSelected] = useState(null);
  const inbox = useSocialRead(context || selected ? null : '/messages', user?.id, 15000);
  const headingId = useId();
  const visibleHeading = heading && !context;
  return <section className="social-messages" aria-labelledby={visibleHeading ? headingId : undefined}
    aria-label={visibleHeading ? undefined : words('messages', locale)}>
    {visibleHeading && <h2 id={headingId}>{words('messages', locale)}</h2>}
    {context && !isMessageableStudio(context.studioId) ? <p>{words('messaging_unavailable', locale)}</p> :
      !user ? <><p>{words('messageLogin', locale)}</p><button type="button" className="primary" onClick={onLogin}>{words('login', locale)}</button></> :
      context || selected ? <Thread key={selected ?? 'context'} context={context} selected={selected} user={user} locale={locale} text={text}
        onItem={onItem} onBack={selected ? () => setSelected(null) : null} /> : <>
        <ReadStatus read={inbox} locale={locale} text={text} />
        {inbox.data?.conversations.length === 0 && <p className="empty">{words('noConversations', locale)}</p>}
        <div className="account-page-links">
          {inbox.data?.conversations.map(thread => <button key={thread.id} type="button" className="secondary" onClick={() => setSelected(thread.id)}>
            <strong>{peer(thread, locale)}</strong>{thread.title && <span>{thread.title}</span>}
            <span>{new Intl.DateTimeFormat(locale, {dateStyle: 'short', timeStyle: 'short'}).format(thread.updated)}</span>
          </button>)}
        </div>
      </>}
  </section>;
}
