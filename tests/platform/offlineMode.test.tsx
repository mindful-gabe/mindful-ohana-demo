/** @vitest-environment happy-dom */
// Platform reliability: graceful offline / degraded mode in the roster store (src/state/store.ts + src/platform/*).
// Replays the 17 Nov 2026 failure (server error AND no saved copy of today on the older iPad) and the paths around it.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import type { RosterResponse, RosterRow } from '../../src/api';
import { zonedTimeToMs } from '../../src/domain/dates';
import { setClock } from '../../src/lib/clock';

const D = '2026-11-17';
const NEXT = '2026-11-18';
const C = [{ id: 'recC05aaaaaaaaaaaa', label: 'Tue 4pm Samurai Squad', code: 'ID_05' }];
function roster(date: string, n = 6): RosterResponse {
  const rows = Array.from({ length: n }, (_, i) => ({
    age: 8, className: null, id: `recRow${date.slice(-2)}${String(i).padStart(9, '0')}`, gymId: 'mima', isTest: false, date, classId: C[0].id,
    studentId: `recStu${String(i).padStart(11, '0')}`, studentName: `Kid ${i}`, firstName: 'Kid', soundsLike: null, prefers: null, photos: [],
    rank: 'White Belt', role: 'student', enrollmentId: null, presents60ThisEnrollment: 3, presents60AnyClass: 3, attendanceDetail: 'Regular',
    zapierName: null, present: false, absent: false,
  })) as unknown as RosterRow[];
  return { gymId: 'mima', date, classes: C.map((c) => ({ ...c, dayOfWeek: 'Tuesday', ageGroup: null, rosterChangeCount: 0 })), rows } as RosterResponse;
}

/** The previous test's store module (stopped in afterEach so its retry/prefetch timers can't write into this test). */
let lastHealth: { clearRosterRetry: () => void; resetPrefetch: () => void } | null = null;
/**
 * Timing-robust isolation: clear localStorage + IndexedDB, then keep clearing until storage has stayed empty for
 * several consecutive checks. A busy CI box can deliver an earlier test's unawaited saveRoster() late; a fixed sleep
 * raced with that, this waits for it (bounded, 5 s).
 */
async function quiesceStorage() {
  const idb = await import('idb-keyval');
  const deadline = performance.now() + 5000; // Date is mocked by vi.setSystemTime
  let quiet = 0;
  while (quiet < 4) {
    localStorage.clear();
    await idb.clear();
    await new Promise((r) => setTimeout(r, 15));
    const empty = localStorage.length === 0 && (await idb.keys()).length === 0;
    quiet = empty ? quiet + 1 : 0;
    if (performance.now() > deadline) throw new Error('storage never went quiet (a timer from an earlier test keeps writing)');
  }
}

async function boot(date = D, hhmm = '15:30', prefetchMs = 600_000) {
  lastHealth?.clearRosterRetry();
  lastHealth?.resetPrefetch();
  vi.resetModules();
  const now = zonedTimeToMs(date, hhmm);
  setClock(() => now);
  vi.setSystemTime(now);
  await quiesceStorage(); // the previous test's unawaited cache writes must land (and be cleared) before this one starts
  const { api, ApiError, NetworkError } = await import('../../src/api');
  const store = await import('../../src/state/store');
  const health = await import('../../src/platform/rosterHealth');
  const beacon = await import('../../src/platform/beacon');
  const cache = await import('../../src/platform/rosterCache');
  store.setRosterRetryMs(1);
  health.setRosterBackoff({ baseMs: 20, capMs: 80, jitter: 0 });
  health.setPrefetchDelay(prefetchMs); // other tests: never fires while this file runs
  beacon.resetBeacon();
  lastHealth = health;
  store.today.value = date;
  store.selectedDate.value = date;
  return { api, ApiError, NetworkError, store, health, beacon, cache };
}
const until = async (fn: () => boolean, ms = 3000) => {
  let left = ms / 5;
  while (!fn()) {
    if (--left < 0) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

afterEach(() => {
  lastHealth?.clearRosterRetry();
  lastHealth?.resetPrefetch();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('17 Nov 2026 replay: server error and no saved copy of today', () => {
  it('shows the reason, keeps retrying with backoff on its own, and loads as soon as the server answers', async () => {
    const { api, ApiError, store, health, beacon } = await boot();
    const spy = vi
      .spyOn(api, 'getRoster')
      .mockRejectedValueOnce(new ApiError(503, 'unavailable', 'busy'))
      .mockRejectedValueOnce(new ApiError(503, 'unavailable', 'busy')) // the built-in quick retry
      .mockRejectedValueOnce(new ApiError(503, 'unavailable', 'busy')) // background retry 1 (its quick retry then works)
      .mockResolvedValue(roster(D));
    await store.loadRoster();
    expect(store.loadState.value).toBe('error');
    expect(store.loadMessage.value).toContain('(503 unavailable)');
    expect(health.rosterFreshness.value).toMatchObject({ date: D, source: 'none', reason: 'server', code: '503 unavailable' });
    expect(health.rosterRetry.value?.attempt).toBe(1);
    expect(beacon.recentBeacons.map((b) => [b.kind, b.code])).toContainEqual(['roster_load_failed', '503 unavailable']);
    await until(() => store.loadState.value === 'ready');
    expect(store.classes.value).toHaveLength(1);
    expect(health.rosterFreshness.value).toMatchObject({ source: 'network' });
    expect(health.rosterRetry.value).toBeNull(); // backoff reset after success
    expect(spy.mock.calls.filter((c) => c[0] === D).length).toBe(4);
  });

  it('the day before, a successful load saved TOMORROW too, so the failing morning opens on that saved copy', async () => {
    const a = await boot(D, '17:00', 5);
    vi.spyOn(a.api, 'getRoster').mockImplementation(async (d: string) => roster(d, d === NEXT ? 7 : 6));
    await a.store.loadRoster();
    await until(() => localStorage.getItem(`mima.rosterMirror.mima.${NEXT}`) !== null);
    // Next morning, new page load, server failing.
    await new Promise((r) => setTimeout(r, 60)); // the prefetch's IndexedDB write
    vi.resetModules();
    setClock(() => zonedTimeToMs(NEXT, '07:30'));
    vi.setSystemTime(zonedTimeToMs(NEXT, '07:30'));
    const { api, ApiError } = await import('../../src/api');
    const store = await import('../../src/state/store');
    const health = await import('../../src/platform/rosterHealth');
    health.setRosterBackoff({ baseMs: 10_000, capMs: 10_000, jitter: 0 });
    store.setRosterRetryMs(1);
    expect((await (await import('../../src/platform/rosterCache')).loadCachedRoster('mima', NEXT))?.data.rows).toHaveLength(7);
    store.today.value = NEXT;
    store.selectedDate.value = NEXT;
    vi.spyOn(api, 'getRoster').mockRejectedValue(new ApiError(429, 'too_many_requests', 'slow'));
    await store.loadRoster();
    expect(store.loadState.value).toBe('ready');
    expect(store.showingCachedRoster.value).toBe(true);
    expect(store.serverRows.value).toHaveLength(7);
    expect(health.rosterFreshness.value).toMatchObject({ date: NEXT, source: 'cache', reason: 'rate_limited', code: '429 too_many_requests' });
    expect(health.rosterFreshness.value!.savedAt).toBeGreaterThan(0);
  });
});

describe('degraded mode', () => {
  it('no wifi: the saved copy stays on screen with its time, marks still queue', async () => {
    const { api, NetworkError, store, health } = await boot();
    vi.spyOn(api, 'getRoster').mockResolvedValueOnce(roster(D)).mockRejectedValue(new NetworkError());
    await store.loadRoster();
    const savedAt = health.rosterFreshness.value!.savedAt;
    await store.loadRoster();
    expect(store.loadState.value).toBe('ready');
    expect(store.serverRows.value).toHaveLength(6);
    expect(health.rosterFreshness.value).toMatchObject({ source: 'cache', reason: 'offline', savedAt });
  });

  it('never silently swaps a roster with students for an empty answer: keeps the saved copy, flags it, retries', async () => {
    const { api, store, health, beacon } = await boot();
    const empty = { gymId: 'mima', date: D, classes: [], rows: [] } as unknown as RosterResponse;
    vi.spyOn(api, 'getRoster').mockResolvedValueOnce(roster(D)).mockResolvedValueOnce(empty).mockResolvedValue(roster(D, 8));
    await store.loadRoster();
    await store.loadRoster();
    expect(store.serverRows.value).toHaveLength(6);
    expect(health.rosterFreshness.value).toMatchObject({ source: 'cache', reason: 'empty' });
    expect(beacon.recentBeacons.some((b) => b.kind === 'roster_empty_suspicious')).toBe(true);
    await until(() => store.serverRows.value.length === 8);
    expect(health.rosterFreshness.value).toMatchObject({ source: 'network' });
  });

  it('a genuinely empty day (no saved students) still shows "No classes", not an error', async () => {
    const { api, store, health } = await boot();
    vi.spyOn(api, 'getRoster').mockResolvedValue({ gymId: 'mima', date: D, classes: [], rows: [] } as unknown as RosterResponse);
    await store.loadRoster();
    expect(store.loadState.value).toBe('ready');
    expect(health.rosterFreshness.value).toMatchObject({ source: 'network' });
  });

  it('a 4xx is not retried in the background', async () => {
    const { api, ApiError, store, health } = await boot();
    const spy = vi.spyOn(api, 'getRoster').mockRejectedValue(new ApiError(400, 'bad_request', 'x'));
    await store.loadRoster();
    expect(health.rosterRetry.value).toBeNull();
    await new Promise((r) => setTimeout(r, 60));
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe('stale-data banner', () => {
  it('says how old the saved copy is, why, what is waiting, and offers Try now', async () => {
    const { api, ApiError, store } = await boot();
    vi.spyOn(api, 'getRoster').mockResolvedValueOnce(roster(D)).mockRejectedValue(new ApiError(503, 'upstream_502', 'x'));
    await store.loadRoster();
    await store.loadRoster();
    const { StaleBanner } = await import('../../src/ui/StaleBanner');
    const el = document.createElement('div');
    document.body.appendChild(el);
    render(<StaleBanner />, el);
    const text = el.textContent || '';
    expect(text).toContain('Saved copy from');
    expect(text).toContain('The server or Airtable is not answering (503 upstream_502)');
    expect(text).toContain('Marks still work');
    expect(text).toMatch(/Trying again/);
    expect(el.querySelector('button')?.textContent).toBe('Try now');
    render(null, el);
  });

  it('is hidden when the roster on screen is fresh and wifi is up', async () => {
    const { api, store } = await boot();
    vi.spyOn(api, 'getRoster').mockResolvedValue(roster(D));
    await store.loadRoster();
    const { StaleBanner } = await import('../../src/ui/StaleBanner');
    const el = document.createElement('div');
    render(<StaleBanner />, el);
    expect(el.textContent).toBe('');
  });
});
