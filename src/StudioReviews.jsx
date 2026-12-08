import { useEffect, useRef, useState } from 'react';
import AccountLogin from './AccountLogin.jsx';
import Avatar from './Avatar.jsx';
import { requestApi, serverMessage } from './api.js';
import { closeOnBackdropClick } from './backdrop.js';

function ReviewForm({mine, busy, message, locale, text, onSave, onCancel, onInput}) {
  const [stars, setStars] = useState(mine?.stars ?? 0);
  function submit(event) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSave({stars, comment: fields.get('comment')});
  }
  return <form className="form review-form" onSubmit={submit} onInput={onInput}>
    <fieldset disabled={busy}><legend>{text('Sua nota')}</legend>
      <div className="rating-picker">
        <span aria-hidden="true" className="rating-fill" style={{'--fill': (stars * 20) + '%'}}>{Array.from({length: 5}, (_, index) => <span key={index}>★</span>)}</span>
        {Array.from({length: 10}, (_, i) => (i + 1) / 2).map(value =>
          <input key={value} type="radio" name="stars" aria-label={value.toLocaleString(locale) + ' / 5'}
            value={value} checked={stars === value} onChange={() => setStars(value)} required />)}
      </div>
      <output>{stars ? stars.toLocaleString(locale) + ' / 5' : '—'}</output>
    </fieldset>
    <label>{text('Comentário (opcional)')}<textarea disabled={busy} name="comment" defaultValue={mine?.comment} maxLength={500} rows={2} /></label>
    <button type="submit" className="primary" disabled={busy}>{text('Salvar avaliação')}</button>
    {onCancel && <button type="button" className="secondary" disabled={busy} onClick={onCancel}>{text('Cancelar')}</button>}
    {message && <p role="status">{text(message)}</p>}
  </form>;
}

export default function StudioReviews({studioId, maker, user, locale, text, onAuthenticate, onGoogle, onEditProfile}) {
  const dialog = useRef(null);
  const reviewRevision = useRef(0);
  const activeSave = useRef(null);
  // Version of this account's review that the open form started from; undefined until the form loads.
  const baseVersion = useRef();
  const [submission, setSubmission] = useState(null);
  const [open, setOpen] = useState(false);
  const [login, setLogin] = useState(false);
  // An account has one review per studio: once it exists, the form only opens from the pencil.
  const [editing, setEditing] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const path = '/studios/' + encodeURIComponent(studioId) + '/reviews';
  const userId = user?.id;
  useEffect(() => {
    setSubmission(null);
    setEditing(false);
    baseVersion.current = undefined;
    return () => { activeSave.current = null; };
  }, [userId]);
  useEffect(() => {
    let controller;
    async function refresh() {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const revision = reviewRevision.current;
      try {
        const data = await requestApi(path, undefined, request.signal);
        if (!request.signal.aborted && revision === reviewRevision.current) {
          setResult({data, userId});
          setError('');
        }
      } catch (failure) {
        if (!request.signal.aborted && revision === reviewRevision.current) setError(serverMessage(failure));
      }
    }
    function refreshVisible() {
      if (!document.hidden) refresh();
    }
    refresh();
    const timer = window.setInterval(refreshVisible, 30000);
    document.addEventListener('visibilitychange', refreshVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refreshVisible);
    };
  }, [path, userId, open]);
  const data = result?.userId === userId ? result?.data : null;
  // The sign-in form replaces the review list until the account is ready.
  const signingIn = login && !user;
  const score = data?.average?.toLocaleString(locale, {maximumFractionDigits: 1});
  const rating = (score ?? '—') + (data ? ' (' + data.reviews.length.toLocaleString(locale) + ')' : '');
  const mine = data?.reviews.find(review => review.mine);
  const currentSubmission = submission?.userId === userId ? submission : null;
  const formOpen = !mine || editing || Boolean(currentSubmission?.draft || currentSubmission?.busy);
  useEffect(() => {
    if (open && data && baseVersion.current === undefined) baseVersion.current = mine?.version ?? null;
  }, [open, data, mine]);

  async function save(draft) {
    if (activeSave.current) return;
    const pending = {userId, draft, busy: true};
    activeSave.current = pending;
    setSubmission(pending);
    reviewRevision.current += 1;
    try {
      const updated = await requestApi(path, {...draft, expected: baseVersion.current}, undefined, 'PUT', userId);
      if (activeSave.current !== pending) return;
      baseVersion.current = updated.reviews.find(review => review.mine)?.version ?? null;
      setResult({data: updated, userId});
      setError('');
      setSubmission({userId, message: 'Avaliação salva.'});
      setEditing(false);
    } catch (failure) {
      if (activeSave.current !== pending) return;
      if (failure.status === 409 && failure.data?.reviews) {
        // Show the current review and keep the draft; saving again replaces that version on purpose.
        const {error: code, ...current} = failure.data;
        baseVersion.current = current.reviews.find(review => review.mine)?.version ?? null;
        setResult({data: current, userId});
        setError('');
      }
      setSubmission({userId, draft, message: serverMessage(failure)});
    } finally {
      if (activeSave.current === pending) {
        activeSave.current = null;
        reviewRevision.current += 1;
      }
    }
  }

  return <>
    <button className="studio-rating secondary" type="button" aria-haspopup="dialog"
      aria-label={text('Avaliações do ateliê') + ', ' + rating}
      onClick={() => {
        if (!currentSubmission?.draft) {
          setResult(null);
          setSubmission(null);
          setEditing(false);
          baseVersion.current = undefined;
        }
        setOpen(true);
        dialog.current.showModal();
      }}>
      <span aria-hidden="true">★</span> {rating}
    </button>
    <dialog ref={dialog} aria-labelledby={signingIn ? 'panel-title' : 'reviews-title'} onClose={() => {
      setOpen(false);
      setLogin(false);
    }} onClick={event => closeOnBackdropClick(event, () => dialog.current.close())}>
      <button className="close" type="button" aria-label={text('Fechar')} onClick={() => dialog.current.close()}>×</button>
      {open && signingIn && <AccountLogin intent="review" text={text} onAuthenticate={onAuthenticate} onGoogle={onGoogle} />}
      {open && !signingIn && <>
        <h2 id="reviews-title">{text('Avaliações do ateliê')}</h2>
        <p>{maker}{score && <> · ★ {rating}</>}</p>
        {error && <p role="alert">{text(error)}</p>}
        {!data && !error && <p role="status">{text('Carregando avaliações…')}</p>}
        {data && <>
          {!data.reviews.length && <p>{text('Este ateliê ainda não recebeu avaliações.')}</p>}
          <ul className="studio-reviews">{data.reviews.map(review => <li key={review.id}>
            <Avatar photo={review.photo} name={review.author} />
            <div>
              <strong>{review.author}</strong> <span>★ {review.stars.toLocaleString(locale)} / 5</span>
              {review.comment && <p>{review.comment}</p>}
            </div>
            {review.mine && !formOpen && <button type="button" className="review-edit plain" aria-label={text('Editar avaliação')}
              title={text('Editar avaliação')} onClick={() => {
                // The form opens with the review listed now, so the save must expect that version.
                baseVersion.current = review.version;
                setEditing(true);
                setSubmission(null);
              }}>
              <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2"
                strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></svg>
            </button>}
          </li>)}</ul>
          {user && !user.profile ? <>
              <p>{text('Adicione seu nome e sobrenome no perfil para avaliar.')}</p>
              <button className="primary" type="button" onClick={() => { dialog.current.close(); onEditProfile(); }}>{text('Editar perfil')}</button>
            </>
            : user && !formOpen ? <>
              {currentSubmission?.message && <p role="status">{text(currentSubmission.message)}</p>}
              <p className="review-limit" role="note">{text('Você já avaliou este ateliê. Cada conta pode ter só uma avaliação por ateliê, então não é possível criar outra. Para mudar a sua, use o lápis ao lado dela.')}</p>
            </>
            : user ? <ReviewForm key={user.id} mine={currentSubmission?.draft ?? mine} busy={currentSubmission?.busy} message={currentSubmission?.message}
              locale={locale} text={text} onSave={save}
              // Once the person starts typing, a list refresh must not close the form; saving reports any conflict.
              onInput={() => { if (!editing) setEditing(true); }}
              onCancel={mine && !currentSubmission?.busy ? () => { setEditing(false); setSubmission(null); } : undefined} />
            : <button className="primary" type="button" onClick={() => setLogin(true)}>{text('Entrar para avaliar')}</button>}
        </>}
      </>}
    </dialog>
  </>;
}
