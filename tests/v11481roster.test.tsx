/** @vitest-environment happy-dom */
// v1.14.81 (CALAHR 3:15 PM item 3: "Loading the roster…" over 20 s, then a blank blue screen on reload). The roster read times out
// sooner and is retried once; this iPad's saved copy is read with a cap (a blocked IndexedDB can't hang it); after 8 s the screen
// says it is slow and offers Try again; before the first read the screen still shows the spinner; a drawing error shows Reload
// instead of an empty page; the boot guard no longer calls a modern Safari "too old". Made-up rows; no network.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterResponse } from '../src/api';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';

const D = '2026-11-17';
const roster = (): RosterResponse => ({ gymId: 'mima', date: D, classes: [{ id: 'recC04aaaaaaaaaaaa', label: 'Tue 3:10pm', dayOfWeek: 'Tuesday', ageGroup: null, rosterChangeCount: 0 }],
  rows: [{ id: 'recDemoeVrrCSWFkm', gymId: 'mima', isTest: true, date: D, classId: 'recC04aaaaaaaaaaaa', studentId: 'recDemoRkfXGtnnCB', studentName: 'Kid One', firstName: 'Kid',
    soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: null, presents60ThisEnrollment: 1, presents60AnyClass: 1, attendanceDetail: 'Regular', present: false, absent: false, age: 7, className: null }],
} as unknown as RosterResponse);

async function boot() {
  vi.resetModules();
  setClock(() => zonedTimeToMs(D, '15:00'));
  localStorage.clear();
  const { api, NetworkError } = await import('../src/api');
  const store = await import('../src/state/store');
  (await import('../src/state/rosterMode')).startRosterModes();
  store.setRosterRetryMs(1);
  store.today.value = D;
  store.selectedDate.value = D;
  return { api, store, NetworkError };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); setClock(); });

describe('item 3: the roster never hangs and never leaves a blank screen', () => {
  it('a read that timed out is tried once more at once, then the roster shows', async () => {
    const { api, store, NetworkError } = await boot();
    const spy = vi.spyOn(api, 'getRoster').mockRejectedValueOnce(new NetworkError('Request timed out', true)).mockResolvedValueOnce(roster());
    await store.loadRoster();
    expect(spy).toHaveBeenCalledTimes(2);
    expect(store.loadState.value).toBe('ready');
    expect(store.serverRows.value).toHaveLength(1);
  });
  it('a saved-copy read that never answers (blocked IndexedDB) is capped; it can never hold the screen', async () => {
    const { store } = await boot();
    const never = new Promise<null>(() => {});
    const t0 = Date.now();
    expect(await store.withCap(never, 50, null)).toBeNull();
    expect(Date.now() - t0).toBeLessThan(1000);
    expect(store.CACHE_READ_CAP_MS).toBeLessThanOrEqual(2000);
    expect(readFileSync('src/state/store.ts', 'utf8').match(/await loadCachedRoster\(/g) ?? []).toHaveLength(0); // every read goes through the cap
  });
  it('after 8 s still loading: the screen says so and offers Try again (no endless spinner)', async () => {
    const { api, store } = await boot();
    vi.useFakeTimers();
    vi.spyOn(api, 'getRoster').mockImplementation(() => new Promise(() => {}));
    void store.loadRoster();
    await vi.advanceTimersByTimeAsync(store.CACHE_READ_CAP_MS + 10);
    expect(store.loadState.value).toBe('loading');
    expect(store.rosterSlow.value).toBe(false);
    await vi.advanceTimersByTimeAsync(store.ROSTER_SLOW_MS);
    expect(store.rosterSlow.value).toBe(true);
    vi.useRealTimers();
    const { RosterScreen } = await import('../src/ui/RosterScreen');
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(RosterScreen, {}), host));
    expect(host.querySelector('[data-testid=roster-loading]')!.textContent).toContain('Still loading the roster');
    expect(host.querySelector('[data-testid=roster-retry]')).toBeTruthy();
    await act(async () => render(null, host)); host.remove();
  });
  it('before the first read starts (idle) the spinner shows, not an empty area', async () => {
    const { store } = await boot();
    store.loadState.value = 'idle';
    const { RosterScreen } = await import('../src/ui/RosterScreen');
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(RosterScreen, {}), host));
    expect(host.querySelector('[data-testid=roster-loading]')!.textContent).toContain('Loading the roster');
    await act(async () => render(null, host)); host.remove();
  });
  it('the roster read has its own shorter timeout', async () => {
    const { HttpProxyAdapter } = await import('../src/api/http/httpAdapter');
    expect(HttpProxyAdapter.ROSTER_TIMEOUT_MS).toBeLessThan(HttpProxyAdapter.TIMEOUT_MS);
    expect(readFileSync('src/api/http/httpAdapter.ts', 'utf8')).toMatch(/path\.startsWith\('\/api\/roster\?'\) \? HttpProxyAdapter\.ROSTER_TIMEOUT_MS/);
  });
  it('a drawing error shows Reload instead of a blank page', async () => {
    const { AppErrorBoundary } = await import('../src/ui/ErrorBoundary');
    const Boom = () => { throw new Error('boom'); };
    const host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(AppErrorBoundary, {}, h(Boom, {})), host));
    expect(host.querySelector('[data-testid=app-error]')!.textContent).toContain('Reload');
    expect(readFileSync('src/main.tsx', 'utf8')).toMatch(/<AppErrorBoundary><App \/><\/AppErrorBoundary>/);
    await act(async () => render(null, host)); host.remove();
  });
  it('the boot guard says "taking longer than usual" (Reload) for a modern Safari, not "too old"', () => {
    const js = readFileSync('public/legacy-check.js', 'utf8');
    expect(js).toMatch(/show\('app_slow'\)/);
    expect(js).toMatch(/taking longer than usual to start/);
    expect(js).not.toMatch(/show\('app_not_drawn'\)/);
  });
});
