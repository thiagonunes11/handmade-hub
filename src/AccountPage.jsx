import { useEffect, useRef } from 'react';
import AccountLogin from './AccountLogin.jsx';

export default function AccountPage({account, ready, text, onAuthenticate, onGoogle, onOrders, onSell, onSignOut}) {
  const section = useRef(null);

  useEffect(() => {
    if (ready) section.current?.querySelector('h1')?.focus({preventScroll: true});
  }, [ready, account.user?.id]);

  return (
    <section ref={section} className="account-page" aria-labelledby="account-title" aria-busy={!ready}>
      {!ready ? (
        <>
          <h1 id="account-title">{text('Minha conta')}</h1>
          <p role="status">{text('Carregando sua conta…')}</p>
        </>
      ) : account.user ? (
        <>
          <h1 id="account-title" tabIndex={-1}>{text('Minha conta')}</h1>
          <p className="account-email">{account.user.email}</p>
          <div className="account-page-links">
            <button type="button" className="secondary" onClick={onOrders}>
              <strong>{text('Meus pedidos')}</strong>
              <span>{text('Acompanhe suas compras.')}</span>
            </button>
            <button type="button" className="secondary" onClick={onSell}>
              <strong>{text(account.seller ? 'Painel do vendedor' : 'Abrir minha loja')}</strong>
              <span>{text(account.seller ? 'Gerencie seus anúncios e vendas.' : 'Cadastre seu ateliê e publique suas peças.')}</span>
            </button>
          </div>
          <button type="button" className="plain" onClick={onSignOut}>{text('Sair da conta')}</button>
        </>
      ) : (
        <AccountLogin page text={text} intent="account-page" onAuthenticate={onAuthenticate} onGoogle={onGoogle} />
      )}
    </section>
  );
}
