import { prepareAvatar } from './storage.js';

export default function Avatar({photo, name, size}) {
  const initials = name.split(' ').filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <span className={'avatar' + (size ? ' avatar--' + size : '')} aria-hidden="true">
    {photo ? <img src={photo} alt="" /> : initials}
  </span>;
}

// `photo` is the picture shown now; onChange receives a data URL, or '' to remove it.
export function PhotoPicker({photo, name, disabled, text, onChange, onError}) {
  async function choose(event) {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = '';
    if (!file) return;
    try {
      onChange(await prepareAvatar(file));
    } catch {
      onError('Não foi possível ler esta imagem. Escolha outra.');
    }
  }
  return <div className="profile-photo">
    <Avatar photo={photo} name={name} size="large" />
    <label className="secondary">{text(photo ? 'Trocar foto' : 'Adicionar foto')}
      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={choose} disabled={disabled} />
    </label>
    {photo && <button type="button" className="secondary" disabled={disabled} onClick={() => onChange('')}>{text('Remover foto')}</button>}
  </div>;
}
