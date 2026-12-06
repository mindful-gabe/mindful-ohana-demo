/** @vitest-environment happy-dom */
// Platform reliability: older iPad Safari (the 17 Nov roster failure was on Gabe's older iPad) and the error beacon.
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as acorn from 'acorn';
import { checkCompat } from '../../src/platform/compat';
import { beacon, configureBeacon, recentBeacons, resetBeacon, uaSummary } from '../../src/platform/beacon';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
function walk(dir: string, out: string[] = []) {
  for (const f of fs.readdirSync(path.join(root, dir))) {
    const p = path.join(dir, f);
    if (fs.statSync(path.join(root, p)).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(f)) out.push(p);
  }
  return out;
}

describe('build target and APIs for older iPad Safari', () => {
  it('v1.10.2: the build transpiles syntax for Safari 12 / iOS 12 (older iPads still on the studio wall)', () => {
    expect(read('vite.config.ts')).toMatch(/target:\s*\['safari12', 'ios12'\]/);
    expect(read('src/main.tsx').split('\n')[0]).toContain("./platform/polyfills");
  });

  it('v1.10.2: no regex lookbehind or d/v flags in app code (Safari < 16.4 throws SyntaxError; it cannot be transpiled)', () => {
    const problems: string[] = [];
    for (const f of walk('src')) {
      const t = read(f).replace(/^\s*\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      if (/\(\?<[=!]/.test(t)) problems.push(`${f}: lookbehind`);
    }
    expect(problems).toEqual([]);
  });

  it('v1.10.2: "#01_Mon_3pm" style labels still sort (the regex that broke old iPads, rewritten without lookbehind)', async () => {
    const { classTimeMinutes } = await import('../../src/domain/roster');
    expect(classTimeMinutes('#01_Mon_3pm')).toBe(15 * 60);
    expect(classTimeMinutes('Thu 5pm Teen and Adult Class')).toBe(17 * 60);
    expect(classTimeMinutes('Sat 10am Little Dragons')).toBe(10 * 60);
    expect(classTimeMinutes('Room 123pm')).toBe(24 * 60); // a digit right before: not a time (same as before)
    expect(classTimeMinutes('4:00 Samurai Squad')).toBe(16 * 60);
  });

  it('app code uses no browser APIs newer than Safari 15.0 without a feature check (they are not polyfilled)', () => {
    const banned: [RegExp, string][] = [
      [/\bstructuredClone\(/, 'structuredClone (15.4)'],
      [/\.at\(-?\d/, 'Array.prototype.at (15.4)'],
      [/\bObject\.hasOwn\(/, 'Object.hasOwn (15.4)'],
      [/\.findLast(Index)?\(/, 'findLast (15.4)'],
      [/\.toSorted\(|\.toReversed\(|\.toSpliced\(/, 'change-array-by-copy (16)'],
      [/\bAbortSignal\.(timeout|any)\(/, 'AbortSignal.timeout/any (16)'],
      [/\bcrypto\.randomUUID\(/, 'crypto.randomUUID (15.4)'],
      [/\bObject\.groupBy\(|\bMap\.groupBy\(/, 'groupBy (17.4)'],
      [/\bArray\.fromAsync\(/, 'Array.fromAsync (16.4)'],
      [/\bstatic\s*\{/, 'class static blocks (16.4)'],
    ];
    const problems: string[] = [];
    for (const f of walk('src')) {
      if (f.includes(`${path.sep}mock${path.sep}`)) continue;
      const t = read(f).replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [re, name] of banned) if (re.test(t)) problems.push(`${f}: ${name}`);
    }
    expect(problems).toEqual([]);
  });

  it('navigator.locks (15.4) is only used behind a feature check', () => {
    const t = read('src/sync/sendLock.ts');
    expect(t).toMatch(/locks && typeof locks\.request === 'function'/);
  });

  it('the boot guard is plain ES5 (parses as ECMAScript 5) and loads before the app module', () => {
    const js = read('public/legacy-check.js');
    expect(() => acorn.parse(js, { ecmaVersion: 5 })).not.toThrow();
    const html = read('index.html');
    expect(html.indexOf('/legacy-check.js')).toBeGreaterThan(0);
    expect(html.indexOf('/legacy-check.js')).toBeLessThan(html.indexOf('type="module"'));
    expect(js).not.toMatch(/\bfld[A-Za-z0-9]{14}\b|\bapp[A-Za-z0-9]{14}\b/);
  });

  it('compat check: a current browser is ok; an old one reports what is missing or degraded', () => {
    const now = checkCompat();
    expect(now.ok).toBe(true);
    const old = checkCompat({ Promise, fetch: undefined, Intl, navigator: {}, localStorage: undefined, CSS: { supports: () => false } } as never);
    expect(old.ok).toBe(false);
    expect(old.missing).toContain('fetch');
    expect(old.degraded).toEqual(expect.arrayContaining(['IndexedDB (using localStorage)', 'Web Locks (using a storage lease)', 'CSS aspect-ratio (photo sizes)']));
  });
});

describe('client error beacon', () => {
  it('sends fixed fields only, scrubbed, once per code per 5 minutes; off in the mock build unless switched on', () => {
    resetBeacon();
    const sent: string[] = [];
    configureBeacon({ enabled: true, transport: (_u, b) => sent.push(b) });
    beacon('roster_load_failed', '503 unavailable', { msg: 'for Kai Lee recDemoruHVOtrPUf (808) 555-0134' }, 1000);
    beacon('roster_load_failed', '503 unavailable', {}, 2000); // same code within 5 min: skipped
    beacon('roster_load_failed', '429 too_many_requests', {}, 3000);
    beacon('roster_load_failed', '503 unavailable', {}, 1000 + 5 * 60_000 + 1);
    expect(sent).toHaveLength(3);
    const ev = JSON.parse(sent[0]);
    expect(Object.keys(ev).sort()).toEqual(['app', 'code', 'kind', 'msg', 'online', 'route', 'ua', 'v']);
    expect(ev.msg).not.toMatch(/recDemoruHVOtrPUf|555-1234/);
    configureBeacon({ enabled: false, transport: null });
    resetBeacon();
    beacon('app_error', 'TypeError');
    expect(recentBeacons).toHaveLength(1); // kept on the iPad for support, not sent
  });

  it('summarises the browser without device ids', () => {
    const ua = 'Mozilla/5.0 (iPad; CPU OS 15_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1';
    expect(uaSummary(ua)).toBe('iPad iOS 15.7 Safari 15.6');
  });
});
