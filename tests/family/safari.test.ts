// Phase 5 old-iPad pass: the family/kids/staff client must run on iPadOS 15.0 Safari, the oldest iPad the
// studio still uses. Static scan of the source; scripts/check-family-safari.mjs checks the built bundle too.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const dir = path.resolve('src/family');
const files = fs.readdirSync(dir).filter((f) => /\.(tsx?|css)$/.test(f));
const read = (f: string) => fs.readFileSync(path.join(dir, f), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

// Each is unsupported (or silently drops the whole rule) on Safari 15.0.
const JS_BANNED: [RegExp, string][] = [
  [/\.at\(-?\d/, 'Array/String .at() (Safari 15.4)'],
  [/\.(toSorted|toReversed|toSpliced|with)\(/, 'change-array-by-copy (Safari 16)'],
  [/\b(Object|Map)\.groupBy\(/, 'groupBy (Safari 17.4)'],
  [/crypto\.randomUUID\(/, 'crypto.randomUUID (Safari 15.4)'],
  [/\bstructuredClone\(/, 'structuredClone (Safari 15.4)'],
  [/\.findLast(Index)?\(/, 'findLast (Safari 15.4)'],
  [/\bObject\.hasOwn\(/, 'Object.hasOwn (Safari 15.4)'],
  [/\.showModal\(|<dialog\b/, '<dialog> (Safari 15.4)'],
  [/\binert[=\s]/, 'inert (Safari 15.5)'],
  [/AbortSignal\.(timeout|any)\(/, 'AbortSignal.timeout (Safari 16)'],
  [/\bstatic\s*\{/, 'class static block (Safari 16.4)'],
];
const CSS_BANNED: [RegExp, string][] = [
  [/:has\(/, ':has() (Safari 15.4)'],
  [/\b\d*\.?\d+(dvh|svh|lvh|dvw|svw|lvw)\b/, 'dynamic viewport units (Safari 15.4)'],
  [/color-mix\(/, 'color-mix (Safari 16.2)'],
  [/@container\b|container-type/, 'container queries (Safari 16)'],
  [/@layer\b/, 'cascade layers (Safari 15.4)'],
  [/text-wrap\s*:/, 'text-wrap (Safari 17.4)'],
  [/^\s*&/m, 'CSS nesting (Safari 16.5)'],
  [/\boklch\(|\boklab\(|\blch\(/, 'new color spaces (Safari 15.4)'],
  [/\b(margin|padding|inset)-(block|inline)\b/, 'logical margin/padding shorthands (Safari 15 partial; use physical)'],
];

describe('family client stays iPadOS 15 Safari safe', () => {
  it('no post-15.0 JS APIs in client code', () => {
    const bad: string[] = [];
    for (const f of files.filter((f) => !f.endsWith('.css'))) for (const [re, name] of JS_BANNED) if (re.test(read(f))) bad.push(`${f}: ${name}`);
    expect(bad).toEqual([]);
  });

  it('no post-15.0 CSS; :focus-visible never sits in a selector list (it would drop the whole rule) and has a :focus fallback', () => {
    const css = files.filter((f) => f.endsWith('.css')).map(read).join('\n');
    const bad = CSS_BANNED.filter(([re]) => re.test(css)).map(([, n]) => n);
    expect(bad).toEqual([]);
    for (const rule of css.match(/[^{}]+\{/g) || []) {
      if (!rule.includes(':focus-visible')) continue;
      const parts = rule.slice(0, -1).split(/,(?![^()]*\))/);
      expect(parts.length, `selector list with :focus-visible: ${rule.trim()}`).toBe(1);
    }
    expect(css).toMatch(/\):focus \{ outline:/);
  });

  it('inputs are at least 16px (iOS zooms the page on focus otherwise) and tap targets keep 44px', () => {
    const css = read('family.css');
    for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!/(^|[\s,>])(input|select|textarea)\b(?![-\w])/.test(sel) || sel.includes('@')) continue;
      const fs = /font-size:\s*(\d+(?:\.\d+)?)px/.exec(body);
      if (fs) expect(Number(fs[1]), sel.trim()).toBeGreaterThanOrEqual(16);
    }
    expect(css).toMatch(/\.f-btn--small[^{]*\{[^}]*min-height: 44px/);
  });

  it('matchMedia listeners have the addListener fallback (MediaQueryList.addEventListener is Safari 14+)', () => {
    const staff = read('Staff.tsx');
    if (staff.includes('matchMedia')) expect(staff).toContain('addListener');
  });
});
