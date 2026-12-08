// Every page opened from Minha conta (profile, orders, seller dashboard) leads back to it.
export default function BackToAccount({text, onClick}) {
  return <button type="button" className="plain back-to-account" onClick={onClick}>
    <span aria-hidden="true">←</span> {text('Voltar para Minha conta')}
  </button>;
}
