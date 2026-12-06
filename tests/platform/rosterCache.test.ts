/** @vitest-environment happy-dom */
// Platform reliability: the versioned last-good roster cache (src/platform/rosterCache.ts) and durable small values.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clear, get, set } from 'idb-keyval';
import type { RosterResponse } from '../../src/api/contract';
import {
  describeSavedAt,
  envelopeKey,
  isSuspiciousEmpty,
  legacyKey,
  loadCachedRoster,
  pruneRosterCache,
  ROSTER_CACHE_SCHEMA,
  saveRoster,
} from '../../src/platform/rosterCache';
import { durableDel, durableGet, durableSet } from '../../src/platform/durable';
import { backoffDelayMs, isRetryableLoadError, ROSTER_BACKOFF } from '../../src/platform/backoff';

const roster = (date: string, n = 3): RosterResponse =>
  ({
    gymId: 'mima',
    date,
    classes: [{ id: 'recC1aaaaaaaaaaaaa', label: 'Tue 4pm Samurai Squad', code: 'ID_05', dayOfWeek: 'Tuesday', ageGroup: null, rosterChangeCount: 0 }],
    rows: Array.from({ length: n }, (_, i) => ({ id: `recRow${String(i).padStart(11, '0')}`, date, classId: 'recC1aaaaaaaaaaaaa' })),
  }) as unknown as RosterResponse;

beforeEach(async () => {
  await clear();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe('last-good roster cache', () => {
  it('saves a versioned envelope (schema, app version, savedAt) and the old key, and reads it back', async () => {
    await saveRoster('mima', roster('2026-11-18'), { appVersion: '1.9.0', now: 1000 });
    const env = await get<{ schema: number; appVersion: string; savedAt: number }>(envelopeKey('mima', '2026-11-18'));
    expect(env).toMatchObject({ schema: ROSTER_CACHE_SCHEMA, appVersion: '1.9.0', savedAt: 1000, gymId: 'mima', date: '2026-11-18' });
    expect(await get(legacyKey('mima', '2026-11-18'))).toMatchObject({ date: '2026-11-18' }); // rollback-safe
    const c = await loadCachedRoster('mima', '2026-11-18');
    expect(c).toMatchObject({ savedAt: 1000, origin: 'network', from: 'idb' });
    expect(c!.data.rows).toHaveLength(3);
  });

  it('still reads a copy saved by an older build (bare roster under the old key, no timestamp)', async () => {
    await set(legacyKey('mima', '2026-11-17'), roster('2026-11-17', 5));
    const c = await loadCachedRoster('mima', '2026-11-17');
    expect(c).toMatchObject({ origin: 'legacy', from: 'legacy', savedAt: null });
    expect(c!.data.rows).toHaveLength(5);
  });

  it('refuses a copy with another schema, another gym, another date or a broken shape', async () => {
    await set(envelopeKey('mima', '2026-11-18'), { schema: 99, gymId: 'mima', date: '2026-11-18', savedAt: 1, origin: 'network', data: roster('2026-11-18') });
    expect(await loadCachedRoster('mima', '2026-11-18')).toBeNull();
    await set(envelopeKey('mima', '2026-11-18'), { schema: ROSTER_CACHE_SCHEMA, gymId: 'other', date: '2026-11-18', savedAt: 1, origin: 'network', data: roster('2026-11-18') });
    expect(await loadCachedRoster('mima', '2026-11-18')).toBeNull();
    await set(legacyKey('mima', '2026-11-18'), { date: '2026-11-18', classes: null, rows: [] });
    expect(await loadCachedRoster('mima', '2026-11-18')).toBeNull();
    await set(legacyKey('mima', '2026-11-18'), roster('2026-11-19'));
    expect(await loadCachedRoster('mima', '2026-11-18')).toBeNull();
  });

  it('falls back to the localStorage mirror when IndexedDB fails (older Safari)', async () => {
    await saveRoster('mima', roster('2026-11-18', 4), { appVersion: '1.9.0', now: 2000 });
    await clear(); // IndexedDB lost (storage purge / broken IDB)
    const c = await loadCachedRoster('mima', '2026-11-18');
    expect(c).toMatchObject({ from: 'localStorage', savedAt: 2000 });
    expect(c!.data.rows).toHaveLength(4);
  });

  it('keeps the mirror to the newest 3 dates and prunes IndexedDB copies older than 21 days', async () => {
    for (const d of ['2026-11-14', '2026-11-15', '2026-11-16', '2026-11-17', '2026-11-18']) await saveRoster('mima', roster(d), { appVersion: 'x', now: 1 });
    const mirrored = Object.keys(localStorage).filter((k) => /rosterMirror\.mima\.\d/.test(k));
    expect(mirrored.sort()).toEqual(['mima.rosterMirror.mima.2026-11-16', 'mima.rosterMirror.mima.2026-11-17', 'mima.rosterMirror.mima.2026-11-18']);
    await saveRoster('mima', roster('2026-10-01'), { appVersion: 'x', now: 1 });
    const removed = await pruneRosterCache('mima', '2026-11-18');
    expect(removed).toBe(2); // envelope + legacy key of 1 Oct
    expect(await loadCachedRoster('mima', '2026-11-14')).not.toBeNull();
  });

  it('an empty answer for a day whose saved copy had students is suspicious; a real empty day is not', () => {
    const empty = { gymId: 'mima', date: '2026-11-18', classes: [], rows: [] } as unknown as RosterResponse;
    expect(isSuspiciousEmpty(empty, { data: roster('2026-11-18'), savedAt: 1, origin: 'network', from: 'idb' })).toBe(true);
    expect(isSuspiciousEmpty(empty, null)).toBe(false);
    expect(isSuspiciousEmpty(empty, { data: { ...roster('2026-11-18'), rows: [] }, savedAt: 1, origin: 'network', from: 'idb' })).toBe(false);
  });

  it('describes the age of a saved copy in studio time', () => {
    const now = Date.parse('2026-11-18T03:00:00Z'); // 5:00 PM HST Tue 17 Nov
    expect(describeSavedAt(now - 20_000, now, 'Pacific/Honolulu')).toBe('just now');
    expect(describeSavedAt(now - 23 * 60_000, now, 'Pacific/Honolulu')).toBe('23 min ago (4:37 PM)');
    expect(describeSavedAt(now - 3 * 3600_000, now, 'Pacific/Honolulu')).toBe('2:00 PM');
    expect(describeSavedAt(now - 26 * 3600_000, now, 'Pacific/Honolulu')).toBe('Mon, Nov 16, 3:00 PM');
    expect(describeSavedAt(null, now, 'Pacific/Honolulu')).toBe('an earlier visit');
  });
});

describe('durable small values (queue / ledger storage)', () => {
  it('the newer of the IndexedDB copy and the localStorage mirror wins; the IndexedDB value keeps its old shape', async () => {
    await durableSet('k', [1, 2]);
    expect(await get('k')).toEqual([1, 2]); // an older build after a rollback still reads an array
    expect((await durableGet('k')).value).toEqual([1, 2]);
    // The IndexedDB write of the next save failed, so only the mirror got it (higher revision): the mirror wins.
    const rev = (await get<number>('k:rev'))!;
    localStorage.setItem('durable:k', JSON.stringify({ rev: rev + 1, v: [] }));
    expect(await durableGet('k')).toEqual({ value: [], from: 'localStorage' });
  });

  it('a stale mirror never resurrects a value removed later in IndexedDB', async () => {
    await durableSet('q', ['sent-entry']);
    const mirror = localStorage.getItem('durable:q')!;
    await durableSet('q', []);
    localStorage.setItem('durable:q', mirror); // an old mirror copy
    expect((await durableGet('q')).value).toEqual([]);
  });

  it('reads values written before the platform layer (no revision) and deletes both copies', async () => {
    await set('old', [{ a: 1 }]);
    expect((await durableGet('old')).value).toEqual([{ a: 1 }]);
    await durableSet('x', 1);
    await durableDel('x');
    expect(await durableGet('x')).toEqual({ value: undefined, from: 'none' });
  });
});

describe('retry with backoff', () => {
  it('5 s, 10 s, 20 s, 40 s, 80 s, then every 2 minutes, with jitter within ±20%', () => {
    const mid = () => 0.5; // no jitter
    expect([1, 2, 3, 4, 5, 6, 9].map((n) => backoffDelayMs(n, ROSTER_BACKOFF, mid))).toEqual([5000, 10000, 20000, 40000, 80000, 120000, 120000]);
    expect(backoffDelayMs(3, ROSTER_BACKOFF, () => 0)).toBe(16000);
    expect(backoffDelayMs(3, ROSTER_BACKOFF, () => 1)).toBe(24000);
  });
  it('retries no wifi, 408, 429 and 5xx; not 4xx or app errors', () => {
    expect(isRetryableLoadError({ name: 'NetworkError' })).toBe(true);
    expect(isRetryableLoadError({ name: 'ApiError', status: 503 })).toBe(true);
    expect(isRetryableLoadError({ name: 'ApiError', status: 429 })).toBe(true);
    expect(isRetryableLoadError({ name: 'ApiError', status: 400 })).toBe(false);
    expect(isRetryableLoadError({ name: 'ApiError', status: 401 })).toBe(false);
    expect(isRetryableLoadError(new TypeError('x'))).toBe(false);
  });
});
