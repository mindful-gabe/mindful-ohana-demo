// v1.14.9 (Gabe, 20 Nov 2026): on an ABSENT card the name strip under the photo (the card background) is at least 50% darker,
// with dimmed text; present and unmarked cards are unchanged. The strip is the card's own background at every size (checked in
// the browser at iPad 1180x820 and phone 390x844).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const css = readFileSync('src/styles/v1149.css', 'utf8');
const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => {
  const [r, g, b] = hex(h).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
};
const rule = (sel: string) => new RegExp(`${sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
const color = (decl: string, prop: string) => new RegExp(`(?:^|;|\\s)${prop}:\\s*(#[0-9a-f]{6})`, 'i').exec(decl)?.[1] ?? '';

describe('v1.14.9 absent name strip', () => {
  const was = '#e9f5ff'; // app.css .card--absent background before
  const bg = color(rule('.card.card--absent'), 'background');
  it('the strip background is at least 50% darker than before (each channel and in brightness)', () => {
    expect(bg).toMatch(/^#[0-9a-f]{6}$/);
    hex(bg).forEach((v, i) => expect(v).toBeLessThanOrEqual(Math.floor(hex(was)[i] * 0.5) + 1));
    expect(lum(bg)).toBeLessThanOrEqual(lum(was) * 0.5);
  });
  // v1.14.17 (design review item 5): the strip stays dark, but the name and the line under it are FULL contrast (WCAG AA 4.5:1).
  it('the name and the tenure / sub line are readable on the dark strip (WCAG AA)', () => {
    expect(contrast(color(rule('.card.card--absent .card__name'), 'color'), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(rule('.card.card--absent .card__tenure'), 'color'), bg)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color(rule('.card.card--absent .card__sub'), 'color'), bg)).toBeGreaterThanOrEqual(4.5);
    expect(css).not.toMatch(/filter:\s*brightness/); // the role badge keeps its own colours
  });
  it('only absent cards are touched; loaded after the card styles (the layout files set no card background)', () => {
    for (const sel of css.match(/^[^/\n*][^{]*\{/gm) ?? []) expect(sel).toMatch(/\.card\.card--absent/);
    const main = readFileSync('src/main.tsx', 'utf8');
    // after every file that styles the card background (app.css, phone.css, v114.css); the phone/iPad layout files stay last
    // (they set no card background: checked)
    for (const f of ['app.css', 'phone.css', 'v114.css', 'v1147.css']) expect(main.indexOf('./styles/v1149.css')).toBeGreaterThan(main.indexOf(`./styles/${f}`));
    for (const f of ['v1128.css', 'v1130-ipad.css']) expect(readFileSync(`src/styles/${f}`, 'utf8')).not.toMatch(/\.card(?:--absent)?\s*\{[^}]*background/);
  });
});
