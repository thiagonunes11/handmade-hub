import { useEffect, useState } from 'react';
import { requestApi, serverMessage } from './api.js';

export default function AccountLogin({ text, onAuthenticate, onGoogle, intent, page = false }) {
  const [registering, setRegistering] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [googleSignIn, setGoogleSignIn] = useState(null);

  useEffect(() => {
    const controller = new AbortController();
    async function prepare() {
      const {google} = await requestApi('/account/config', undefined, controller.signal);
      if (!google) return;
      const {prepareGoogleSignIn} = await import('./firebase.js');
      if (!controller.signal.aborted) {
        const signIn = prepareGoogleSignIn(google);
        setGoogleSignIn(() => signIn);
      }
    }
    prepare().catch(() => {});
    return () => controller.abort();
  }, []);

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSubmitting(true);
    setError('');
    try {
      await onAuthenticate({email: data.get('email'), password: data.get('password')}, registering, intent);
    } catch (failure) {
      setError(serverMessage(failure));
      setSubmitting(false);
    }
  }

  async function continueWithGoogle() {
    setSubmitting(true);
    setError('');
    try {
      const token = await googleSignIn();
      await onGoogle(token, intent);
    } catch (failure) {
      if (failure.code === 'auth/popup-blocked') {
        setError('Permita a janela do Google e tente de novo.');
      } else if (failure.code !== 'auth/popup-closed-by-user' && failure.code !== 'auth/cancelled-popup-request') {
        setError(failure.code ? 'Não foi possível entrar com Google. Tente novamente.' : serverMessage(failure));
      }
      setSubmitting(false);
    }
  }

  const Heading = page ? 'h1' : 'h2';
  return (
    <>
      <Heading id={page ? 'account-title' : 'panel-title'} tabIndex={page ? -1 : undefined}>{text(registering ? 'Criar conta' : 'Entrar na minha conta')}</Heading>
      {intent === 'seller' && <p>{text('Entre na sua conta para começar a vender.')}</p>}
      {intent === 'checkout' && <p>{text('Entre para acompanhar este pedido em qualquer dispositivo.')}</p>}
      <form className="form" onSubmit={submit}>
        <label>{text('E-mail')}<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
        <label>{text('Senha')}
          <input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 8 : undefined} maxLength={128} required />
        </label>
        {registering && <p className="meta">{text('Use pelo menos 8 caracteres.')}</p>}
        {error && <p className="form-error" role="alert">{text(error)}</p>}
        <button className="primary" type="submit" disabled={submitting}>{text(registering ? 'Criar conta' : 'Entrar')}</button>
        <button className="secondary" type="button" disabled={submitting} onClick={() => {
          setRegistering(!registering);
          setError('');
        }}>
          {text(registering ? 'Já tenho conta' : 'Criar conta')}
        </button>
      </form>
      {googleSignIn && <div className="google-login">
        <button className="google-sign-in" type="button" disabled={submitting} onClick={continueWithGoogle}>
          <img src="/google-g.png" alt="" width="20" height="20" />
          <span>{text('Continuar com Google')}</span>
        </button>
      </div>}
    </>
  );
}
