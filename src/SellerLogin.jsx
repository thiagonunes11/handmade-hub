import { useState } from 'react';
import { serverMessage } from './api.js';

export default function SellerLogin({ text, onAuthenticate, close }) {
  const [registering, setRegistering] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const title = registering ? 'Criar conta de vendedor' : 'Entrar como vendedor';

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSubmitting(true);
    setError('');
    try {
      await onAuthenticate({
        email: data.get('email'),
        password: data.get('password'),
      }, registering);
      close();
    } catch (failure) {
      setError(serverMessage(failure));
      setSubmitting(false);
    }
  }

  return (
    <>
      <h2 id="panel-title">{text(title)}</h2>
      <p className="seller-login-intro">{text(registering
        ? 'Crie sua conta para publicar sua primeira peça.'
        : 'Entre para publicar peças e acompanhar seus pedidos.')}</p>
      <form className="form" onSubmit={submit}>
        <label>{text('E-mail')}<input name="email" type="email" autoComplete="username" maxLength={254} required /></label>
        <label>{text('Senha')}
          <input name="password" type="password" autoComplete={registering ? 'new-password' : 'current-password'} minLength={registering ? 8 : undefined} maxLength={128} required />
        </label>
        {registering && <p className="meta">{text('Use pelo menos 8 caracteres.')}</p>}
        {error && <p role="alert">{text(error)}</p>}
        <button className="primary" type="submit" disabled={submitting}>{text(registering ? 'Criar conta' : 'Entrar')}</button>
        <button
          className="secondary"
          type="button"
          disabled={submitting}
          onClick={() => {
            setRegistering(!registering);
            setError('');
          }}
        >
          {text(registering ? 'Já tenho conta' : 'Criar conta de vendedor')}
        </button>
      </form>
    </>
  );
}
