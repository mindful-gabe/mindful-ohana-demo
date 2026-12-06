// v1.8.6 iPhone layout (Gabe, 17 Nov 2026 9:30 PM HST: click-through review at iPhone sizes, then fix).
// Every phone rule must live inside a phone-only media query so the iPad layouts stay exactly as approved.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const css = read('src/styles/phone.css').replace(/\/\*[\s\S]*?\*\//g, '');

/** Top-level blocks of the stylesheet: [prelude, body]. */
function topLevelBlocks(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < src.length; i++) {
    if (src[i] === '{') {
      if (depth === 0) out.push(src.slice(start, i).trim());
      depth++;
    } else if (src[i] === '}') {
      depth--;
      if (depth === 0) start = i + 1;
    }
  }
  expect(depth).toBe(0);
  expect(src.slice(start).trim()).toBe('');
  return out;
}

describe('v1.8.6 iPhone layout', () => {
  it('is loaded last, after app.css and v175.css', () => {
    const main = read('src/main.tsx');
    const a = main.indexOf("'./styles/app.css'");
    const b = main.indexOf("'./styles/v175.css'");
    const c = main.indexOf("'./styles/phone.css'");
    expect(a).toBeGreaterThan(-1);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });

  it('only has phone-only media queries at the top level (no rule can reach an iPad)', () => {
    const preludes = topLevelBlocks(css);
    expect(preludes.length).toBeGreaterThan(0);
    for (const p of preludes) {
      expect(['@media (max-width: 600px)', '@media (orientation: landscape) and (max-height: 500px)']).toContain(p);
    }
  });

  it('iPad sizes never match those queries (smallest iPad: 744 x 1133)', () => {
    const portrait = (w: number) => w <= 600;
    const landscape = (w: number, h: number) => w > h && h <= 500;
    for (const [w, h] of [[744, 1133], [820, 1180], [834, 1194], [1024, 1366], [1133, 744], [1180, 820], [1194, 834], [1366, 1024]]) {
      expect(portrait(w)).toBe(false);
      expect(landscape(w, h)).toBe(false);
    }
    for (const w of [390, 430, 375]) expect(portrait(w)).toBe(true);
    for (const [w, h] of [[844, 390], [932, 430], [667, 375]]) expect(landscape(w, h)).toBe(true);
  });

  it('phone portrait: 2-column roster, 3-row header grid, full-width date picker', () => {
    expect(css).toMatch(/\.grid, \.roster--locked \.grid \{ grid-template-columns: repeat\(2, minmax\(0, 1fr\)\) !important;/);
    expect(css).toMatch(/grid-template-areas: "brand bell sync" "date present present" "coach add add";/);
    expect(css).toMatch(/\.datepicker \{ position: fixed; top: 64px; left: 8px; right: 8px; width: auto; transform: none;/);
  });

  it('roster icons keep a 44px tap area on phones (36px icon + 4px each side)', () => {
    expect(css).toMatch(/\.card__icons \.gear \{ width: 36px; height: 36px; \}/);
    expect(css).toMatch(/\.card__icons \.gear::before \{ inset: -4px; \}/);
  });
});
