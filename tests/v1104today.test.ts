/** @vitest-environment happy-dom */
// v1.10.4 (Gabe, 18 Nov 2026 12:26 PM HST, old iPad photos): only TODAY broke. LIVE v1.8.6 said "Could not load the
// roster (app error: SyntaxError)" on Wed Nov 18 while Tue Nov 17 (past) and future dates loaded; TEST v1.10.3 loaded
// today with "0 of 0 present". Root cause (fixed in v1.10.2 on test / v1.8.7 hotfix): classTimeMinutes is only called
// on today's path (open on the class happening now + the check-in windows), and its old lookbehind regex is built with
// new RegExp at run time, which Safari < 16.4 refuses the first time a label has no colon ("#07_Wed_3pm").
// TEST's "0 of 0" is TEST-base data: Wed Nov 18 there has only 3 rows, all "Recently Withdrawn" (hidden), so no cards.
// This replays today's path under an old-Safari RegExp (lookbehind / d / v flags throw) with Safari-15.0-missing APIs
// removed, and checks the bundle checker still rejects the construct.
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { RosterResponse, RosterRow } from '../src/api';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
// @ts-expect-error plain .mjs server module
import { environmentOf } from '../server/platform.mjs';
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID, PROFILES } from '../server/config.mjs';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, loadSecureConfig, memoryStore, hashPin } from '../server/secure.mjs';

const TODAY = '2026-11-18';
const WED = [
  { id: 'recC07aaaaaaaaaaaa', label: '#07_Wed_3pm', code: 'ID_07' },
  { id: 'recC08aaaaaaaaaaaa', label: '#08_Wed_4pm', code: 'ID_08' },
  { id: 'recC09aaaaaaaaaaaa', label: '#09_Wed_5pm', code: 'ID_09' },
];
function row(i: number, date: string, classId: string, over: Partial<RosterRow> = {}): RosterRow {
  return {
    age: 7, className: null, id: `recRow${String(i).padStart(11, '0')}`, gymId: 'mima', isTest: false, date, classId,
    studentId: `recStu${String(i).padStart(11, '0')}`, studentName: `Sample Kid ${i}`, firstName: 'Sample', soundsLike: null, prefers: null,
    photos: [], rank: 'White Belt', role: 'student', enrollmentId: `recEnr${String(i).padStart(11, '0')}`,
    presents60ThisEnrollment: 5, presents60AnyClass: 6, attendanceDetail: 'Regular', zapierName: null, present: false, absent: false,
    ...over,
  } as RosterRow;
}
function roster(date: string, perClass: number, detail = 'Regular'): RosterResponse {
  const rows: RosterRow[] = [];
  let i = 0;
  for (const c of WED) for (let k = 0; k < perClass; k++) rows.push(row(++i, date, c.id, { attendanceDetail: detail }));
  return { gymId: 'mima', date, classes: WED.map((c) => ({ ...c, dayOfWeek: 'Wednesday', ageGroup: null, rosterChangeCount: 0 })), rows } as RosterResponse;
}

// Safari < 16.4: building a regex with a lookbehind (or the d / v flags) throws SyntaxError.
const RealRegExp = globalThis.RegExp;
const removed: [object, string, PropertyDescriptor | undefined][] = [];
beforeAll(() => {
  function OldSafariRegExp(this: unknown, p: string | RegExp, f?: string) {
    const src = p instanceof RealRegExp ? p.source : String(p);
    const flags = f ?? (p instanceof RealRegExp ? p.flags : '');
    if (/\(\?<[=!]/.test(src)) throw new SyntaxError('Invalid regular expression: invalid group specifier name');
    if (/[dv]/.test(flags)) throw new SyntaxError(`Invalid regular expression flags '${flags}'`);
    return new RealRegExp(p, f);
  }
  OldSafariRegExp.prototype = RealRegExp.prototype;
  Object.setPrototypeOf(OldSafariRegExp, RealRegExp);
  (globalThis as { RegExp: unknown }).RegExp = OldSafariRegExp;
  // APIs Safari 15.0 does not have that the app polyfills itself (.at / Object.hasOwn). findLast and structuredClone
  // stay only because the test's fake IndexedDB needs them; the source test and the bundle check ban them in app code.
  for (const [o, k] of [[Array.prototype, 'at'], [Object, 'hasOwn']] as [object, string][]) {
    removed.push([o, k, Object.getOwnPropertyDescriptor(o, k)]);
    delete (o as Record<string, unknown>)[k];
  }
});
afterAll(() => {
  (globalThis as { RegExp: unknown }).RegExp = RealRegExp;
  for (const [o, k, d] of removed) if (d) Object.defineProperty(o, k, d);
});

async function boot(date: string, hhmm: string) {
  vi.resetModules();
  const now = zonedTimeToMs(TODAY, hhmm);
  setClock(() => now);
  vi.setSystemTime(now);
  localStorage.clear();
  sessionStorage.clear();
  await import('../src/platform/polyfills'); // first, like main.tsx: puts back .at / Object.hasOwn on an old iPad
  await (await import('idb-keyval')).clear();
  const { api } = await import('../src/api');
  const store = await import('../src/state/store');
  const rm = await import('../src/state/rosterMode');
  rm.startRosterModes();
  store.setRosterRetryMs(1);
  store.today.value = TODAY;
  store.selectedDate.value = date;
  store.openOnUpcomingClass();
  return { api, store };
}

describe('v1.10.4: today’s roster on an old iPad (Safari < 16.4)', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    setClock();
  });

  it('the old-Safari stand-in really rejects the v1.8.6 regex (so this test would have caught it)', () => {
    expect(() => new RegExp('(?<!\\d)(\\d{1,2})()\\s*(am|pm)(?![a-z])', 'i')).toThrow(SyntaxError);
    expect(() => new RegExp('a', 'd')).toThrow(SyntaxError);
  });

  for (const hhmm of ['12:26', '15:20', '19:30'])
    it(`TODAY (Wed Nov 18 ${hhmm} HST) with colon-less labels loads every card, no app error, opens on the class for now`, async () => {
      const { api, store } = await boot(TODAY, hhmm);
      vi.spyOn(api, 'getRoster').mockImplementation((async (d: string) => roster(d, 4)) as never);
      await store.loadRoster();
      expect(store.loadMessage.value).toBeNull();
      expect(store.loadState.value).toBe('ready');
      expect(store.classes.value).toHaveLength(3);
      expect(WED.map((c) => store.tabCount(c.id))).toEqual([4, 4, 4]);
      expect(store.activeCount.value).toEqual({ present: 0, total: 4 });
      expect(store.activeClassId.value).toBe(hhmm === '19:30' ? WED[2].id : hhmm === '15:20' ? WED[0].id : WED[0].id);
    });

  for (const d of ['2026-11-17', '2026-11-19'])
    it(`past / future (${d}) still load the same way`, async () => {
      const { api, store } = await boot(d, '12:26');
      vi.spyOn(api, 'getRoster').mockImplementation((async (x: string) => roster(x, 4)) as never);
      await store.loadRoster();
      expect(store.loadMessage.value).toBeNull();
      expect(store.loadState.value).toBe('ready');
      expect(store.tabCount(WED[0].id)).toBe(4);
    });

  it('TEST-base shape for today (3 rows, all "Recently Withdrawn") is a real empty roster (0 of 0), not a swallowed error', async () => {
    const { api, store } = await boot(TODAY, '12:26');
    vi.spyOn(api, 'getRoster').mockImplementation((async (d: string) => roster(d, 1, 'Recently Withdrawn (Switched/Cancelled)')) as never);
    await store.loadRoster();
    expect(store.loadState.value).toBe('ready');
    expect(store.loadMessage.value).toBeNull();
    expect(store.classes.value).toHaveLength(3);
    expect(WED.map((c) => store.tabCount(c.id))).toEqual([0, 0, 0]);
    expect(store.activeCount.value).toEqual({ present: 0, total: 0 });
  });

  it('an error on the today path is still SHOWN (never turned into an empty list)', async () => {
    const { api, store } = await boot(TODAY, '12:26');
    const bad = roster(TODAY, 2);
    Object.defineProperty(bad, 'classes', { get() { throw new SyntaxError('Invalid regular expression: invalid group specifier name'); } });
    vi.spyOn(api, 'getRoster').mockResolvedValue(bad as never);
    await store.loadRoster();
    expect(store.loadState.value).toBe('error');
    expect(store.loadMessage.value).toMatch(/SyntaxError/);
  });
});

describe('v1.10.4: scripts/check-safari-target.mjs rejects what old iPads cannot run', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const run = (files: Record<string, string>) => {
    fs.mkdirSync('test-results', { recursive: true });
    const dir = fs.mkdtempSync('test-results/safari-check-');
    for (const [f, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), text);
    try {
      const result = spawnSync(process.execPath, [path.join(root, 'scripts/check-safari-target.mjs'), dir], { stdio: 'ignore' });
      if (result.error) throw result.error;
      return result.status;
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  const bad: [string, string][] = [
    ['lookbehind literal', 'export const r = /(?<!\\d)(\\d{1,2})\\s*(am|pm)/i;'],
    ['lookbehind via new RegExp (what esbuild emitted in v1.8.6)', 'export const r = () => new RegExp("(?<!\\\\d)(\\\\d{1,2})()\\\\s*(am|pm)(?![a-z])", "i");'],
    ['lookahead + lookbehind with a named group', 'export const r = new RegExp("(?<=x)(?<h>\\\\d)");'],
    ['d flag literal', 'export const r = /a/d;'],
    ['d flag via new RegExp', 'export const r = new RegExp("a", "gd");'],
    ['v flag via RegExp()', 'export const r = RegExp("a", "v");'],
    ['hasIndices', 'export const f = (r) => r.hasIndices;'],
    ['optional chaining', 'export const f = (a) => a?.b;'],
    ['class static block', 'export class A { static { this.x = 1; } }'],
    ['findLastIndex', 'export const f = (a) => a.findLastIndex((x) => x);'],
    ['toSorted', 'export const f = (a) => a.toSorted();'],
    ['Object.groupBy', 'export const f = (a) => Object.groupBy(a, (x) => x);'],
    ['structuredClone', 'export const f = (a) => structuredClone(a);'],
  ];
  for (const [name, js] of bad)
    it(`fails on ${name}`, () => {
      const r = run({ 'app.js': js });
      expect(r).toBe(1);
    });
  it('passes plain Safari 12 code (the v1.10.2 classTimeMinutes regex)', () => {
    const r = run({ 'app.js': 'export const r = /(?:^|\\D)(\\d{1,2})()\\s*(am|pm)(?![a-z])/i; export const s = new RegExp("a", "gi"); export const t = "a".match(/(?<h>\\d)/);' });
    expect(r).toBe(0);
  });
});

describe('v1.10.4: TEST / LIVE badge comes from the server profile + base, not the hostname', () => {
  it('environmentOf: live only for production on the live base; test only for the test profile off the live base', async () => {
    expect(environmentOf({ profile: 'production', isTestBase: false, baseId: LIVE_BASE_ID, gymId: 'mima-honolulu' })).toBe('live');
    expect(environmentOf({ profile: 'test', isTestBase: true, baseId: PROFILES.test.baseId, gymId: 'mima-honolulu' })).toBe('test');
    expect(environmentOf({ profile: 'test', isTestBase: true, baseId: LIVE_BASE_ID, gymId: 'mima-honolulu' })).toBe('unknown');
    expect(environmentOf({ profile: 'production', isTestBase: false, baseId: PROFILES.test.baseId, gymId: 'mima-honolulu' })).toBe('unknown');
    expect(environmentOf({ profile: 'production', isTestBase: false, baseId: '', gymId: 'mima-honolulu' })).toBe('unknown');
  });
  it('GET /api/health says environment "test" on the TEST profile and "live" on production (no base ids in the answer)', async () => {
    for (const [profile, want] of [['test', 'test'], ['production', 'live']] as const) {
      // throwaway PINs, fake token: nothing leaves the test
      const cfg = loadSecureConfig({ AIRTABLE_PROFILE: profile, AIRTABLE_PAT: 'patFAKEunitTest1104.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1' });
      const handler = createSecureHandler(cfg, { client: {}, store: memoryStore(), now: () => Date.parse('2026-11-18T22:30:00Z'), log: () => {} } as never);
      const res = await handler(new Request('http://x.test/api/health'), { ip: '4.4.4.4' } as never);
      const body = await res.json();
      expect(body.environment).toBe(want);
      expect(JSON.stringify(body)).not.toMatch(/app[A-Za-z0-9]{14}/);
    }
  });
  it('the app reads it from /api/health and falls back to "?" (never the hostname)', async () => {
    const { parseEnvironment } = await import('../src/state/environment');
    expect(parseEnvironment({ environment: 'test' })).toBe('test');
    expect(parseEnvironment({ environment: 'live' })).toBe('live');
    expect(parseEnvironment({ ok: true })).toBe('unknown');
    expect(parseEnvironment(null)).toBe('unknown');
    const src = fs.readFileSync(path.resolve(path.dirname(new URL(import.meta.url).pathname), '../src/state/environment.ts'), 'utf8').replace(/\/\/.*$/gm, '');
    expect(src).not.toMatch(/location\.host|hostname/);
  });
});
