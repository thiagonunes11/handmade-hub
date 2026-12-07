import { useRef } from 'react';
import { prepareAvatar } from './storage.js';

export default function Avatar({photo, name, size}) {
  const initials = name.split(' ').filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <span className={'avatar' + (size ? ' avatar--' + size : '')} aria-hidden="true">
    {photo ? <img src={photo} alt="" /> : initials}
  </span>;
}

// `photo` is the picture shown now; onChange receives a data URL, or '' to remove it.
// onProcessing tells the form to wait while the latest choice is being prepared.
export function PhotoPicker({photo, name, disabled, text, onChange, onError, onProcessing}) {
  // Each choice gets a number; only the latest one may change the photo.
  const latest = useRef(0);
  async function choose(event) {
    const [file] = event.currentTarget.files;
    event.currentTarget.value = '';
    if (!file) return;
    const choice = ++latest.current;
    onProcessing(true);
    try {
      const prepared = await prepareAvatar(file);
      if (choice === latest.current) onChange(prepared);
    } catch {
      if (choice === latest.current) onError('Não foi possível ler esta imagem. Escolha outra.');
    } finally {
      if (choice === latest.current) onProcessing(false);
    }
  }
  function remove() {
    latest.current += 1;
    onProcessing(false);
    onChange('');
  }
  return <div className="profile-photo">
    <Avatar photo={photo} name={name} size="large" />
    <label className="secondary">{text(photo ? 'Trocar foto' : 'Adicionar foto')}
      <input type="file" accept="image/png,image/jpeg,image/webp" onChange={choose} disabled={disabled} />
    </label>
    {photo && <button type="button" className="secondary" disabled={disabled} onClick={remove}>{text('Remover foto')}</button>}
  </div>;
}
