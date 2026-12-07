export default function Avatar({photo, name, size}) {
  const initials = name.split(' ').filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase();
  return <span className={'avatar' + (size ? ' avatar--' + size : '')} aria-hidden="true">
    {photo ? <img src={photo} alt="" /> : initials}
  </span>;
}
