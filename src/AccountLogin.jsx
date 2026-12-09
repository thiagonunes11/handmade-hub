import { useEffect, useRef, useState } from 'react';
import { requestApi, serverMessage } from './api.js';

function resetError(failure) {
  if (failure.message === 'invalid_reset_token') return 'Este link expirou ou já foi usado. Solicite um novo.';
  if (failure.message === 'try_later') return 'Muitas tentativas. Aguarde alguns minutos e tente novamente.';
  return serverMessage(failure);
}

function PasswordResetRequest({ text, page, email, google, onBack }) {
  const [submitting, setSubmitting] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const heading = useRef(null);
  const Heading = page ? 'h1' : 'h2';
  useEffect(() => heading.current?.focus(), []);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    setError('');
    try {
      await requestApi('/account/password-reset/request', {email: form.get('email'), locale: document.documentElement.lang});
      setSent(true);
    } catch (failure) {
      setError(resetError(failure));
    } finally {
      setSubmitting(false);
    }
  }

  return <>
    <Heading ref={heading} id={page ? 'account-title' : 'panel-title'} tabIndex={-1}>{text('Recuperar senha')}</Heading>
    <form className="form" onSubmit={submit}>
      {sent ? <p role="status">{text('Se houver uma conta com senha para este e-mail, você receberá um link para redefini-la.')}</p> : <>
        <label>{text('E-mail')}<input name="email" type="email" autoComplete="email" maxLength={254} defaultValue={email} required /></label>
        {error && <p className="form-error" role="alert">{text(error)}</p>}
        <button type="submit" className="primary" disabled={submitting}>{text('Enviar link')}</button>
      </>}
      {google && <p className="meta">{text('Se você usa o Google para entrar, volte e escolha Continuar com Google.')}</p>}
      <button type="button" className="secondary" onClick={onBack} disabled={submitting}>{text('Voltar para entrar')}</button>
    </form>
  </>;
}

export function PasswordResetPage({ text, token, provider = 'local', onDone }) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [completed, setCompleted] = useState(null);
  const heading = useRef(null);
  useEffect(() => heading.current?.focus(), []);

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = form.get('password');
    if (password !== form.get('confirmation')) {
      setError('As senhas precisam ser iguais.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      setCompleted(await requestApi('/account/password-reset/complete', {token, password, provider}));
    } catch (failure) {
      setError(resetError(failure));
    } finally {
      setSubmitting(false);
    }
  }

  return <section className="account-page" aria-labelledby="password-reset-title">
    <h1 ref={heading} id="password-reset-title" tabIndex={-1}>{text('Redefinir senha')}</h1>
    <form className="form" onSubmit={submit}>
      {completed ? <p role="status">{text('Senha redefinida. Entre com a nova senha.')}</p> : <>
        <label>{text('Nova senha')}<input name="password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required /></label>
        <label>{text('Confirmar nova senha')}<input name="confirmation" type="password" autoComplete="new-password" minLength={8} maxLength={128} required /></label>
        <p className="meta">{text('Use pelo menos 8 caracteres.')}</p>
        {error && <p className="form-error" role="alert">{text(error)}</p>}
        <button type="submit" className="primary" disabled={submitting}>{text('Salvar nova senha')}</button>
      </>}
      <button type="button" className="secondary" onClick={() => onDone(completed)} disabled={submitting}>{text('Voltar para entrar')}</button>
    </form>
  </section>;
}

export default function AccountLogin({ text, onAuthenticate, onGoogle, intent, page = false }) {
  const [registering, setRegistering] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [googleSignIn, setGoogleSignIn] = useState(null);
  const [recovering, setRecovering] = useState(false);
  const [email, setEmail] = useState('');
  const heading = useRef(null);
  const restoreFocus = useRef(false);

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

  useEffect(() => {
    if (!recovering && restoreFocus.current) {
      heading.current?.focus();
      restoreFocus.current = false;
    }
  }, [recovering]);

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

  if (recovering) return <PasswordResetRequest text={text} page={page} email={email} google={Boolean(googleSignIn)} onBack={() => {
    restoreFocus.current = true;
    setRecovering(false);
  }} />;

  const Heading = page ? 'h1' : 'h2';
  return (
    <>
      <Heading ref={heading} id={page ? 'account-title' : 'panel-title'} tabIndex={-1}>{text(registering ? 'Criar conta' : 'Entrar na minha conta')}</Heading>
      {intent === 'seller' && <p>{text('Entre na sua conta para começar a vender.')}</p>}
      {intent === 'checkout' && <p>{text('Entre para acompanhar este pedido em qualquer dispositivo.')}</p>}
      <form className="form" onSubmit={submit}>
        <label>{text('E-mail')}<input name="email" type="email" autoComplete="username" maxLength={254} defaultValue={email} required /></label>
        <label>{text('Senha')}
          <input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 8 : undefined} maxLength={128} required />
        </label>
        {registering && <p className="meta">{text('Use pelo menos 8 caracteres.')}</p>}
        {error && <p className="form-error" role="alert">{text(error)}</p>}
        <button className="primary" type="submit" disabled={submitting}>{text(registering ? 'Criar conta' : 'Entrar')}</button>
        {!registering && <button className="secondary" type="button" disabled={submitting} onClick={event => {
          setEmail(event.currentTarget.form.elements.email.value);
          setError('');
          setRecovering(true);
        }}>{text('Esqueci minha senha')}</button>}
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
