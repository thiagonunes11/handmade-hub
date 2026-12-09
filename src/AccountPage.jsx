import { useEffect, useRef, useState } from 'react';
import AccountLogin from './AccountLogin.jsx';
import { serverMessage } from './api.js';
import Avatar, { PhotoPicker } from './Avatar.jsx';
import BackToAccount from './BackToAccount.jsx';

function ProfileForm({profile, text, onSave, onCancel}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // undefined keeps the saved photo, '' removes it and a data URL replaces it.
  const [photo, setPhoto] = useState();
  const [processing, setProcessing] = useState(false);
  const shown = photo === undefined ? profile?.photo : photo;
  async function submit(event) {
    event.preventDefault();
    if (processing) return;
    setBusy(true);
    setError('');
    try {
      const {firstName, lastName, phone, address} = Object.fromEntries(new FormData(event.currentTarget));
      await onSave({firstName, lastName, phone, address, ...(photo !== undefined && {photo})});
    } catch (failure) {
      setError(serverMessage(failure));
      setBusy(false);
    }
  }
  return (
    <form className="form" onSubmit={submit}>
      {/* While editing, this is the page title (the section is labelled by it). */}
      <h1 id="profile-title" className="profile-title" tabIndex={-1}>{text('Editar perfil')}</h1>
      <p className="meta">{text('Seu nome aparece nas avaliações que você publicar.')}</p>
      <PhotoPicker photo={shown} name={profile ? profile.firstName + ' ' + profile.lastName : ''} disabled={busy} text={text}
        onChange={value => { setPhoto(value); setError(''); }} onError={setError} onProcessing={setProcessing} />
      <div className="row">
        <label>{text('Nome')}<input name="firstName" defaultValue={profile?.firstName} autoComplete="given-name" maxLength={40} required /></label>
        <label>{text('Sobrenome')}<input name="lastName" defaultValue={profile?.lastName} autoComplete="family-name" maxLength={40} required /></label>
      </div>
      <label>{text('Telefone (opcional)')}<input name="phone" type="tel" defaultValue={profile?.phone} autoComplete="tel" maxLength={30} /></label>
      <label>{text('Endereço (opcional)')}<textarea name="address" defaultValue={profile?.address} autoComplete="street-address" maxLength={200} rows={2} /></label>
      {error && <p className="form-error" role="alert">{text(error)}</p>}
      <button className="primary" type="submit" disabled={busy || processing}>{text('Salvar perfil')}</button>
      <button className="secondary" type="button" disabled={busy} onClick={onCancel}>{text('Cancelar')}</button>
    </form>
  );
}

export default function AccountPage({account, ready, editing, text, onAuthenticate, onGoogle, onOrders, onSell, onSignOut, onEditProfile, onSaveProfile, onMessages, onFollowing}) {
  const section = useRef(null);

  useEffect(() => {
    // Focus the page title on load and whenever the profile form opens or closes.
    if (ready) section.current?.querySelector('h1')?.focus({preventScroll: true});
  }, [ready, account.user?.id, editing]);

  return (
    <section ref={section} className="account-page" aria-labelledby={editing && account.user ? 'profile-title' : 'account-title'} aria-busy={!ready}>
      {!ready ? (
        <>
          <h1 id="account-title">{text('Minha conta')}</h1>
          <p role="status">{text('Carregando sua conta…')}</p>
        </>
      ) : account.user ? (
        <>
          {/* While the profile is edited, the page shows only its form. */}
          {!editing && <>
            <h1 id="account-title" tabIndex={-1}>{text('Minha conta')}</h1>
            {account.user.profile && <p className="account-name"><Avatar photo={account.user.profile.photo}
              name={account.user.profile.firstName + ' ' + account.user.profile.lastName} /><strong>{account.user.profile.firstName} {account.user.profile.lastName}</strong></p>}
            <p className="account-email">{account.user.email}</p>
          </>}
          {editing && <BackToAccount text={text} onClick={() => onEditProfile(false)} />}
          {editing ? <ProfileForm key={account.user.id} profile={account.user.profile} text={text}
            onSave={onSaveProfile} onCancel={() => onEditProfile(false)} /> : <div className="account-page-links">
            <button type="button" className="secondary" onClick={() => onEditProfile(true)}>
              <strong>{text('Editar perfil')}</strong>
              <span>{text('Seu nome aparece nas avaliações que você publicar.')}</span>
            </button>
            <button type="button" className="secondary" onClick={onOrders}>
              <strong>{text('Meus pedidos')}</strong>
              <span>{text('Acompanhe suas compras.')}</span>
            </button>
            <button type="button" className="secondary" onClick={onMessages}><strong>{text('Mensagens')}</strong></button>
            <button type="button" className="secondary" onClick={onFollowing}><strong>{text('Ateliês que sigo')}</strong></button>
            <button type="button" className="secondary" onClick={onSell}>
              <strong>{text(account.seller ? 'Painel do vendedor' : 'Abrir minha loja')}</strong>
              <span>{text(account.seller ? 'Gerencie seus anúncios e vendas.' : 'Cadastre seu ateliê e publique suas peças.')}</span>
            </button>
          </div>}
          {!editing && <button type="button" className="secondary sign-out" onClick={onSignOut}>{text('Sair da conta')}</button>}
        </>
      ) : (
        <AccountLogin page text={text} intent="account-page" onAuthenticate={onAuthenticate} onGoogle={onGoogle} />
      )}
    </section>
  );
}
