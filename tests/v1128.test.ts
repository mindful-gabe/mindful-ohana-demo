// v1.12.8 (Gabe t289u, 19 Nov 2026): iPhone home screen — 3 columns of compact cards, compact header that scrolls,
// sharper logo/bell, trials right after staff, phone-only short date. iPad rules untouched.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { formatHeaderDate, formatHeaderDateShort } from '../src/domain/dates';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const css = read('src/styles/v1128.css');
const block = (q: string) => {
  const i = css.indexOf(q);
  expect(i).toBeGreaterThan(-1);
  return css.slice(i, css.indexOf('\n}\n', i));
};

describe('v1.12.8 phone layout', () => {
  it('is loaded last', () => {
    const main = read('src/main.tsx');
    const imports = [...main.matchAll(/import '\.\/styles\/([^']+)'/g)].map((m) => m[1]);
    // v1.13.0 (t291u): v1130-ipad.css (iPad-scoped + card icons) now comes after it; v1128 stays right before it.
    // v1.14.19: the design round 2 file (v11419.css) comes last of all.
    expect(imports.slice(-7)).toEqual(['v1128.css', 'v1130-ipad.css', 'v11419.css', 'v11460.css', 'v11463.css', 'v11470.css', 'v114128.css']); // v1.14.128: taste file last // v1.14.63: photo states; v1.14.70: star menu last
  });
  it('phone portrait: 3 card columns, header not fixed (page scrolls), roster not its own scroller', () => {
    const p = block('@media (max-width: 600px)');
    expect(p).toMatch(/grid-template-columns: repeat\(3, minmax\(0, 1fr\)\) !important/);
    expect(p).toMatch(/html, body \{ height: auto; min-height: 100%; \}/);
    expect(p).toMatch(/\.app > \.roster \{ flex: none; overflow: visible; \}/);
    expect(p).not.toMatch(/position: (sticky|fixed)/);
  });
  it('sharpness: no blue glow on the phone logo pill; will-change only while the date label moves', () => {
    expect(block('@media (max-width: 600px)')).toMatch(/\.brand--mima \{[^}]*box-shadow: none/);
    expect(css).toMatch(/\.dateheader \{ will-change: auto; \}/);
    expect(css).toMatch(/\.dateheader--dragging, \.dateheader--settle \{ will-change: transform; \}/);
  });
  it('layout rules sit inside the phone media queries only (iPad unchanged)', () => {
    const outside = css.replace(/@media[^{]+\{[\s\S]*?\n\}\n/g, '');
    expect(outside).not.toMatch(/grid-template|\.card|\.topbar|height:/);
  });
  it('short phone date', () => {
    expect(formatHeaderDate('2026-11-19')).toBe('Thursday, November 19');
    expect(formatHeaderDateShort('2026-11-19')).toBe('Thu, Nov 19');
    expect(formatHeaderDateShort('2026-09-01')).toBe('Tue, Sep 1');
    const header = read('src/ui/Header.tsx');
    expect(header).toMatch(/dateheader__long/);
    expect(header).toMatch(/dateheader__short/);
  });
});
