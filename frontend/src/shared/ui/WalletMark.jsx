/**
 * A wallet's initial on a tile. Provider logos are trademarks that need the provider's approval,
 * so none are bundled; the full name always stands next to this mark.
 */
const TONES = {
  bkash: '#c2185b',
  nagad: '#b93a14',
  rocket: '#7b2d8e',
  upay: '#0b5cad',
  mcash: '#0f6b3c',
  okwallet: '#8a5a00',
  tap: '#5b2fa8',
  mycash: '#a02135',
  rupalicash: '#0f5f73',
};

export function WalletMark({ code, name, className = 'size-9' }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-[9px] text-sm font-bold text-white ${className}`}
      style={{ background: TONES[code] ?? '#46505a' }}
    >
      {(name.trim()[0] ?? '?').toUpperCase()}
    </span>
  );
}
