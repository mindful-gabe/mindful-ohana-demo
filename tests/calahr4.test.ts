/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
// v1.14.52: CALAHR round 4 (23 Nov 2026, 11:19 AM, TEST v1.14.50, graded C+) blockers.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { busyRetrying, dedupe, gated, gateStats, resetGateForTests } from '../src/api/http/requestGate';
import { createIdBatcher } from '../src/lib/idBatcher';
import { isJunkLeadName, STALE_OVERDUE_DAYS } from '../src/state/office';
import { buildAdminSidebarTree, DEVELOPER_PAGES } from '../src/admin/adminSidebarModel';
import { draftFor } from '../src/domain/pipeline';

const flush = () => new Promise((r) => setTimeout(r, 0));

describe('item 1: request gate', () => {
  beforeEach(() => resetGateForTests());
  it('runs at most maxActive requests at a time', async () => {
    resetGateForTests({ maxActive: 2, burst: 50, ratePerSec: 1000 });
    let running = 0;
    let peak = 0;
    const job = () => gated(async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return 1;
    });
    const out = await Promise.all(Array.from({ length: 10 }, job));
    expect(out).toHaveLength(10);
    expect(peak).toBe(2);
    expect(gateStats().active).toBe(0);
  });
  it('paces starts after the burst (token bucket)', async () => {
    resetGateForTests({ maxActive: 10, burst: 3, ratePerSec: 50 });
    const t0 = Date.now();
    await Promise.all(Array.from({ length: 8 }, () => gated(async () => 1)));
    // 5 starts past the burst at 50/s = at least ~100 ms
    expect(Date.now() - t0).toBeGreaterThanOrEqual(80);
  });
  it('a write never waits; the roster read goes ahead of queued reads', async () => {
    resetGateForTests({ maxActive: 1, burst: 50, ratePerSec: 1000 });
    const order: string[] = [];
    const slow = gated(async () => { await new Promise((r) => setTimeout(r, 10)); order.push('first'); });
    const r1 = gated(async () => { order.push('read'); });
    const roster = gated(async () => { order.push('roster'); }, 'high');
    const w = gated(async () => { order.push('write'); }, 'write');
    await Promise.all([slow, r1, roster, w]);
    // v1.14.72 (CALAHR perf 6): the roster read has one reserved extra slot, so it starts at once instead of after 'first'
    expect(order).toEqual(['roster', 'write', 'first', 'read']);
  });
  it('identical reads in flight share one request', async () => {
    const fn = vi.fn(async () => { await flush(); return 42; });
    const [a, b] = await Promise.all([dedupe('k', fn), dedupe('k', fn)]);
    expect(a).toBe(42);
    expect(b).toBe(42);
    expect(fn).toHaveBeenCalledTimes(1);
    await dedupe('k', fn);
    expect(fn).toHaveBeenCalledTimes(2);
  });
  it('the HTTP adapter retries a busy read and shows "Busy, retrying" while it waits', async () => {
    const { HttpProxyAdapter } = await import('../src/api/http/httpAdapter');
    HttpProxyAdapter.BUSY_RETRY_MS = [30, 30];
    let n = 0;
    const seen: number[] = [];
    vi.stubGlobal('fetch', vi.fn(async () => {
      n++;
      seen.push(busyRetrying.value);
      return n === 1 ? new Response('{}', { status: 429 }) : new Response(JSON.stringify({ weekdays: [1], closures: [], complete: true }), { status: 200 });
    }));
    const a = new HttpProxyAdapter('', 'mima');
    const out = await a.getSchedule();
    expect(out.weekdays).toEqual([1]);
    expect(n).toBe(2);
    expect(busyRetrying.value).toBe(0);
    vi.unstubAllGlobals();
    HttpProxyAdapter.BUSY_RETRY_MS = [1_200, 3_000];
  });
  it('the id batcher makes one call per 25 ids', async () => {
    const calls: string[][] = [];
    const ask = createIdBatcher(async (ids) => { calls.push(ids); }, { waitMs: 5, size: 25 });
    await Promise.all(Array.from({ length: 30 }, (_, i) => ask(`id${i}`)));
    expect(calls.map((c) => c.length)).toEqual([25, 5]);
  });
});

describe('item 3: Follow-ups and Pipeline', () => {
  it('test, sample and duplicate leads are hidden (display only)', () => {
    for (const n of ['Child of Zap TEST - delete me', 'Child of Gabe Sample', 'Child of Gabe Livecheck', 'This is a duplicate for Sample Lead']) expect(isJunkLeadName(n)).toBe(true);
    for (const n of ['Owen Field-Clover', 'Testa Kahale', 'Samples? no: Sam Ple', 'Wendell Marsh']) expect(isJunkLeadName(n)).toBe(false);
  });
  it('stale cut-off is 60 days', () => expect(STALE_OVERDUE_DAYS).toBe(60));
});

describe('item 4: developer pages only for Gabe', () => {
  const keysOf = (nodes: unknown): string[] => JSON.stringify(nodes).match(/"destination":"([a-z-]+)"/g)?.map((m) => m.slice(15, -1)) ?? [];
  it('hidden when developerPagesVisible is false, shown for Gabe', () => {
    const base = { canViewAdminDoToday: true, flagsViewEnabled: true };
    const off = keysOf(buildAdminSidebarTree({ ...base, developerPagesVisible: false }));
    const on = keysOf(buildAdminSidebarTree({ ...base, developerPagesVisible: true }));
    for (const k of DEVELOPER_PAGES) {
      expect(off).not.toContain(k);
      expect(on).toContain(k);
    }
  });
});

describe('item 6: trial-done replies and names', () => {
  const it0 = { id: 'recDemolJtucWHTWz', name: 'OWEN FIELD-CLOVER', firstName: 'OWEN', gender: 'M' } as never;
  it('a Trial done prospect gets the after-trial (enroll) text, not "try a free class"', () => {
    const t = draftFor(it0, { stage: 'trial-attended', due: null, step: 1, suggestNotNow: false, why: '' } as never, 'CLARA FIELD-CLOVER');
    expect(t).not.toMatch(/try a free class/i);
    expect(t).toMatch(/Owen/);
    expect(t).toMatch(/Clara/);
    expect(t).not.toMatch(/OWEN|CLARA/);
  });
});

describe('item 7: Coach Mode survives the app reload', () => {
  afterEach(() => sessionStorage.clear());
  it('saved before a reload, restored after on the same studio, once', async () => {
    const store = await import('../src/state/store');
    const rm = await import('../src/state/rosterMode');
    const cr = await import('../src/state/coachResume');
    const now = Date.now();
    store.deviceSession.value = { token: 'dev1', role: 'device', gymId: 'mima', expiresAt: now + 3600_000 } as never;
    store.elevation.value = { token: 'coach1', role: 'coach', gymId: 'mima', expiresAt: now + 600_000 } as never;
    rm.startCoachSession();
    expect(cr.saveCoachResume(now)).toBe(true);
    // the reload: everything in memory is gone, a new device session is traded
    rm.clearCoachModeQuietly();
    store.elevation.value = null;
    store.deviceSession.value = { token: 'dev2', role: 'device', gymId: 'mima', expiresAt: now + 3600_000 } as never;
    expect(cr.restoreCoachResume(now + 5_000)).toBe(true);
    expect(store.elevation.peek()?.token).toBe('coach1');
    expect(rm.coachModeOn.value).toBe(true);
    // only once
    store.elevation.value = null;
    expect(cr.restoreCoachResume(now + 6_000)).toBe(false);
    rm.clearCoachModeQuietly();
  });
  it('not restored after the Coach Mode session has ended (v1.14.103: its own end time, was 2 minutes), or when Coach Mode was off', async () => {
    const store = await import('../src/state/store');
    const rm = await import('../src/state/rosterMode');
    const cr = await import('../src/state/coachResume');
    const now = Date.now();
    store.deviceSession.value = { token: 'dev1', role: 'device', gymId: 'mima', expiresAt: now + 3600_000 } as never;
    store.elevation.value = { token: 'coach1', role: 'coach', gymId: 'mima', expiresAt: now + 600_000 } as never;
    rm.clearCoachModeQuietly();
    expect(cr.saveCoachResume(now)).toBe(false);
    rm.startCoachSession();
    expect(cr.saveCoachResume(now)).toBe(true);
    store.elevation.value = null;
    expect(cr.restoreCoachResume(rm.coachSessionUntil.peek() + 1)).toBe(false);
    rm.clearCoachModeQuietly();
  });
});

describe('item 8: walk-in search', () => {
  it('no Create while searching; narrowed at once; exact match hides Create', async () => {
    const { pickerView } = await import('../src/state/studentPicker');
    const results = [{ id: 'recDemolJtucWHTWz', name: 'John Kahale' }, { id: 'recDemoLlKmVlHLfe', name: 'Johnny Lee' }] as never[];
    // typed one more letter than the last search: narrowed now, still "searching"
    let v = pickerView({ q: 'John K', results, resultsQ: 'John', loading: false });
    expect(v.searching).toBe(true);
    expect(v.shown.map((r: { name: string }) => r.name)).toEqual(['John Kahale']);
    // the search for exactly this text answered
    v = pickerView({ q: 'John Kahale', results, resultsQ: 'John Kahale', loading: false });
    expect(v.searching).toBe(false);
    expect(v.exact).toBe(true);
    v = pickerView({ q: 'Jon Smith', results: [], resultsQ: 'Jon Smith', loading: false });
    expect(v.searching).toBe(false);
    expect(v.exact).toBe(false);
  });
});

describe('item 9: Office Today counts = class tab counts', () => {
  it('hidden and duplicate rows are left out, the total is the tab number', async () => {
    const { classSummaries } = await import('../src/domain/officeHome');
    const { sortedRoster } = await import('../src/domain/roster');
    const base = { classId: 'c1', role: 'student', present: false, absent: false, date: '2026-11-23' };
    const rows = [
      { ...base, id: 'r1', studentId: 's1', studentName: 'A', attendanceDetail: 'Regular' },
      { ...base, id: 'r2', studentId: 's1', studentName: 'A', attendanceDetail: 'Regular' }, // duplicate row, same student
      { ...base, id: 'r3', studentId: 's2', studentName: 'B', attendanceDetail: 'Trial' },
    ];
    const [c] = classSummaries(sortedRoster(rows as never[]) as never, [{ id: 'c1', label: 'x' }]);
    expect(c.total).toBe(2);
  });
});
