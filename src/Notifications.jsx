export function BellIcon() {
  return (
    <svg className="bell-icon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false"
      fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 1.5h-15z" />
      <path d="M10 20.5a2.2 2.2 0 0 0 4 0" />
    </svg>
  );
}

export function NotificationsPanel({ notifications, items, available, locale, text, onProduct }) {
  return <>
    <h2 id="panel-title">{text('Notificações')}</h2>
    {notifications.length === 0 && <p className="meta">{text('Você não tem notificações.')}</p>}
    <ul className="notification-list">
      {notifications.map(notice => {
        const item = items.find(piece => piece.id === notice.itemId && !piece.legacy);
        return (
          <li key={notice.id} className="notification-item">
            <p><strong>{item?.title ?? notice.title}</strong> {text('voltou ao estoque.')}</p>
            <p className="meta">{new Date(notice.at).toLocaleString(locale, {dateStyle: 'short', timeStyle: 'short'})}</p>
            {item && available.has(item.id)
              ? <button type="button" className="secondary" onClick={() => onProduct(item.id)}>{text('Ver peça')}</button>
              : <p className="meta">{text('Esta peça não está disponível no momento.')}</p>}
          </li>
        );
      })}
    </ul>
  </>;
}
