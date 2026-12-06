// Illustrated placeholder "photos" for TEST fixtures. These are drawn shapes,
// not pictures of real people, so the roster can show photo cards (and the
// Present desaturation + check) without shipping any student photos.

export interface AvatarSeed {
  skin: string;
  hair: string;
  hairStyle: 'short' | 'long' | 'bun' | 'curly' | 'buzz';
  gi: 'white' | 'blue' | 'black';
  bg: 'finn' | 'mat' | 'warm';
  /** Most student photos are square; a few are a little wider, to show the uncropped letterbox. */
  shape?: 'square' | 'wide';
}

const GI = { white: '#EDEBE4', blue: '#2F4E8C', black: '#22262C' };

function background(bg: AvatarSeed['bg']): string {
  if (bg === 'mat') {
    return `<rect y="-60" width="300" height="280" fill="#C9C1AE"/><rect y="120" width="300" height="100" fill="#9FB2A3"/>`;
  }
  const base = bg === 'warm' ? ['#E9D9A8', '#C7A55A'] : ['#E6E0C8', '#B9A36A'];
  const trunks = [18, 64, 232, 270]
    .map((x, i) => `<rect x="${x}" y="-60" width="${10 + (i % 2) * 6}" height="280" fill="#F4F1E6" opacity="0.75"/>` +
      `<rect x="${x + 2}" y="${30 + i * 25}" width="6" height="3" fill="#5A5446" opacity="0.6"/>` +
      `<rect x="${x + 3}" y="${90 + i * 13}" width="5" height="2" fill="#5A5446" opacity="0.6"/>`)
    .join('');
  return `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${base[0]}"/><stop offset="1" stop-color="${base[1]}"/></linearGradient></defs>` +
    `<rect y="-60" width="300" height="280" fill="url(#g)"/>${trunks}`;
}

function hairBack(s: AvatarSeed): string {
  if (s.hairStyle === 'long') return `<path d="M104 92 Q100 170 120 196 L180 196 Q200 170 196 92 Z" fill="${s.hair}"/>`;
  if (s.hairStyle === 'curly')
    return `<g fill="${s.hair}">${[100, 118, 140, 162, 184, 200]
      .map((x, i) => `<circle cx="${x}" cy="${78 + (i % 2) * 8}" r="22"/>`)
      .join('')}<circle cx="104" cy="112" r="18"/><circle cx="196" cy="112" r="18"/></g>`;
  return '';
}

function hairFront(s: AvatarSeed): string {
  switch (s.hairStyle) {
    case 'buzz':
      return `<path d="M112 86 Q150 52 188 86 Q186 74 150 66 Q114 74 112 86 Z" fill="${s.hair}" opacity="0.85"/>`;
    case 'bun':
      return `<circle cx="150" cy="52" r="16" fill="${s.hair}"/><path d="M110 92 Q112 58 150 58 Q188 58 190 92 Q170 74 150 74 Q130 74 110 92 Z" fill="${s.hair}"/>`;
    case 'long':
      return `<path d="M108 96 Q110 56 150 56 Q190 56 192 96 Q176 72 140 74 Q120 78 108 96 Z" fill="${s.hair}"/>`;
    case 'curly':
      return `<path d="M112 88 Q130 66 150 70 Q170 66 188 88 Q176 64 150 60 Q124 64 112 88 Z" fill="${s.hair}"/>`;
    default:
      return `<path d="M110 92 Q112 56 152 58 Q190 60 190 90 Q180 74 156 76 Q128 72 110 92 Z" fill="${s.hair}"/>`;
  }
}

export function avatarSvg(s: AvatarSeed): string {
  const gi = GI[s.gi];
  const lapel = s.gi === 'white' ? '#D6D2C7' : '#11151B';
  const box = s.shape === 'wide' ? '22 -18 256 218' : '30 -40 240 240';
  const [, , bw, bh] = box.split(' ').map(Number);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="${bw * 2}" height="${bh * 2}">` +
    background(s.bg) +
    hairBack(s) +
    // shoulders + gi
    `<path d="M62 200 Q70 150 120 140 L180 140 Q230 150 238 200 Z" fill="${gi}"/>` +
    `<path d="M128 140 L150 186 L172 140" fill="none" stroke="${lapel}" stroke-width="7"/>` +
    // neck + head
    `<rect x="136" y="118" width="28" height="28" rx="10" fill="${s.skin}"/>` +
    `<ellipse cx="150" cy="98" rx="40" ry="46" fill="${s.skin}"/>` +
    hairFront(s) +
    // face
    `<circle cx="135" cy="100" r="4.2" fill="#2B2420"/><circle cx="165" cy="100" r="4.2" fill="#2B2420"/>` +
    `<path d="M136 120 Q150 132 164 120" fill="none" stroke="#7A3E33" stroke-width="3.2" stroke-linecap="round"/>` +
    `<ellipse cx="126" cy="114" rx="7" ry="4" fill="#E79A8A" opacity="0.35"/><ellipse cx="174" cy="114" rx="7" ry="4" fill="#E79A8A" opacity="0.35"/>` +
    `</svg>`;
}

export function avatarDataUrl(s: AvatarSeed): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(avatarSvg(s))}`;
}

const SKINS = ['#F2D3B8', '#E7BE98', '#D9A57C', '#C68A5E', '#A9714A', '#8B5A3C', '#F5DCC6'];
const HAIRS = ['#2A1E17', '#3B2A1E', '#5B3A22', '#8A5A2B', '#C99A55', '#1C1A1A', '#6E4B2F'];
const STYLES: AvatarSeed['hairStyle'][] = ['short', 'long', 'bun', 'curly', 'buzz'];
const GIS: AvatarSeed['gi'][] = ['white', 'blue', 'white', 'black', 'blue'];
const BGS: AvatarSeed['bg'][] = ['finn', 'finn', 'warm', 'mat'];

/** Deterministic avatar from an integer seed. */
export function avatarFromIndex(i: number, style?: AvatarSeed['hairStyle'], shape?: AvatarSeed['shape']): string {
  return avatarDataUrl({
    shape,
    skin: SKINS[(i * 3) % SKINS.length],
    hair: HAIRS[(i * 5 + 1) % HAIRS.length],
    hairStyle: style ?? STYLES[(i * 7) % STYLES.length],
    gi: GIS[i % GIS.length],
    bg: BGS[(i * 2) % BGS.length],
  });
}
