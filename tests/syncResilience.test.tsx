/** @vitest-environment happy-dom */
// Sync resilience tests:
// - browser `online` and `visibilitychange` events trigger automatic retries
// - periodic backoff schedule (1 s, 2 s, 5 s, 10 s, then every 30 s) while changes are pending
// - hung requests (HTTP + send layer, including Safari 12 without AbortController or stalled body) time out and retry
// - no dropped or duplicated writes across retries, newer taps, and append ops
// - Lock class works even while changes are pending, keeps them queued to sync later, and says so in the toast
// - clear status text across SyncChip, StaleBanner, and PastEditBanner
// Synthetic test data only ("Example ..." names).
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { AttendancePatch, RosterRow } from '../src/api';
import { NetworkError } from '../src/api/contract';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';
import { backoffMs, SYNC_BACKOFF_STEPS_MS, syncRetryInfo, type QueueEntry } from '../src/sync/queue';
import { UNCONFIRMED_MESSAGE } from '../src/sync/ledger';

const ROW_1 = 'recDemoMDbJukSXeF';
const ROW_2 = 'recDemorSRSOSqrTs';
const PAST_DATE = '2026-11-19';
const TODAY_DATE = '2026-11-22';
const CLS_1 = { id: 'cls_thu_505', label: '5:05 Teen & Adult', rosterChangeCount: 0 };

function makeRow(overrides: Partial<RosterRow> & { id: string }): RosterRow {
  return {
    gymId: 'mima',
    isTest: true,
    date: PAST_DATE,
    classId: CLS_1.id,
    className: CLS_1.label,
    studentId: `stu_${overrides.id}`,
    studentName: 'Example Kai',
    firstName: 'Example',
    soundsLike: null,
    prefers: null,
    photos: [],
    rank: 'White',
    role: 'student',
    enrollmentId: null,
    presents60ThisEnrollment: null,
    presents60AnyClass: null,
    zapierName: 'Example Kai',
    present: false,
    absent: true,
    attendanceDetail: 'Regular',
    ...overrides,
  };
}

async function until(fn: () => boolean, ms = 4000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}

let activeStop: (() => void) | null = null;

async function freshSync() {
  activeStop?.();
  activeStop = null;
  vi.resetModules();
  localStorage.clear();
  const idb = await import('idb-keyval');
  await idb.clear();
  const { api, NetworkError: NetErr } = await import('../src/api');
  const sync = await import('../src/sync/syncEngine');
  const savedRows: RosterRow[] = [];
  await sync.startSync({
    onRowSaved: (r) => savedRows.push(r),
    onPhotoSaved: () => undefined,
    onDropped: () => undefined,
  });
  activeStop = sync.stopSyncForTests;
  return { api, sync, savedRows, NetErr };
}

afterEach(() => {
  activeStop?.();
  activeStop = null;
  HttpProxyAdapter.TIMEOUT_MS = 25_000;
  HttpProxyAdapter.WRITE_TIMEOUT_MS = 12_000;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('backoff schedule and retry info (pure)', () => {
  it('backs off progressively (1 s, 2 s, 5 s, 10 s) and repeats every 30 s while pending', () => {
    expect(SYNC_BACKOFF_STEPS_MS).toEqual([1_000, 2_000, 5_000, 10_000, 30_000]);
    expect(backoffMs(1)).toBe(1_000);
    expect(backoffMs(2)).toBe(2_000);
    expect(backoffMs(3)).toBe(5_000);
    expect(backoffMs(4)).toBe(10_000);
    expect(backoffMs(5)).toBe(30_000);
    expect(backoffMs(6)).toBe(30_000);
    expect(backoffMs(20)).toBe(30_000);
  });

  it('syncRetryInfo reports retrying entries, earliest nextRetryAt, and timeout state', () => {
    const entries: QueueEntry[] = [
      { key: 'present:r1', op: { kind: 'mark', rowId: 'r1', value: 'present' }, seq: 1, version: 1, attempts: 0, nextAttemptAt: 1000, state: 'pending', createdAt: 500 },
      { key: 'present:r2', op: { kind: 'mark', rowId: 'r2', value: 'absent' }, seq: 2, version: 1, attempts: 2, nextAttemptAt: 9000, state: 'pending', error: 'Timed out — retrying', createdAt: 600 },
      { key: 'present:r3', op: { kind: 'mark', rowId: 'r3', value: 'present' }, seq: 3, version: 1, attempts: 1, nextAttemptAt: 5000, state: 'pending', createdAt: 700 },
    ];
    expect(syncRetryInfo(entries)).toEqual({ retryingCount: 2, nextRetryAt: 5000, timedOut: true });
  });
});

describe('online & visibilitychange auto-recovery', () => {
  it('an online event wakes a backed-off pending change and syncs it immediately', async () => {
    const { api, sync, NetErr } = await freshSync();
    // Use a long backoff so ONLY the `online` event can trigger the retry quickly.
    sync.setBackoffFn(() => 60_000);

    let fail = true;
    const calls: { id: string; patch: AttendancePatch }[] = [];
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
      calls.push({ id, patch });
      if (fail) throw new NetErr();
      return makeRow({ id, present: !!patch.present, absent: !!patch.absent });
    });

    await sync.enqueue({ kind: 'mark', rowId: ROW_1, value: 'present' });
    await until(() => sync.queue.value[0]?.attempts === 1);
    expect(calls).toHaveLength(1);
    expect(sync.queue.value[0].nextAttemptAt).toBeGreaterThan(Date.now() + 30_000);

    // Network comes back and browser fires `online`
    fail = false;
    window.dispatchEvent(new Event('online'));
    await until(() => sync.queue.value.length === 0);
    expect(calls).toEqual([
      { id: ROW_1, patch: { present: true, absent: false } },
      { id: ROW_1, patch: { present: true, absent: false } },
    ]);
  });

  it('going offline then firing `online` sends queued changes automatically without manual Try now', async () => {
    const { api, sync } = await freshSync();
    const calls: { id: string; patch: AttendancePatch }[] = [];
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
      calls.push({ id, patch });
      return makeRow({ id, present: !!patch.present, absent: !!patch.absent });
    });

    window.dispatchEvent(new Event('offline'));
    expect(sync.isOnline.value).toBe(false);

    await sync.enqueue({ kind: 'mark', rowId: ROW_1, value: 'absent' });
    await new Promise((r) => setTimeout(r, 150));
    expect(calls).toHaveLength(0);
    expect(sync.status.value).toEqual({ kind: 'offline', count: 1 });

    window.dispatchEvent(new Event('online'));
    expect(sync.isOnline.value).toBe(true);
    await until(() => sync.queue.value.length === 0);
    expect(calls).toEqual([{ id: ROW_1, patch: { present: false, absent: true } }]);
  });

  it('visibilitychange to visible wakes a backed-off pending change and syncs it immediately', async () => {
    const { api, sync, NetErr } = await freshSync();
    sync.setBackoffFn(() => 60_000);

    let fail = true;
    const calls: string[] = [];
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
      calls.push(id);
      if (fail) throw new NetErr();
      return makeRow({ id, present: !!patch.present, absent: !!patch.absent });
    });

    await sync.enqueue({ kind: 'mark', rowId: ROW_1, value: 'present' });
    await until(() => sync.queue.value[0]?.attempts === 1);
    expect(calls).toHaveLength(1);

    fail = false;
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    await until(() => sync.queue.value.length === 0);
    expect(calls).toEqual([ROW_1, ROW_1]);
  });
});

describe('periodic retry with backoff', () => {
  it('retries periodically with increasing backoff until the server recovers, with no duplicates', async () => {
    const { api, sync, NetErr } = await freshSync();
    const recordedDelays: number[] = [];
    const testSteps = [40, 80, 140, 200];
    sync.setBackoffFn((attempt) => {
      const d = testSteps[Math.min(testSteps.length - 1, attempt - 1)];
      recordedDelays.push(d);
      return d;
    });

    let remainingFailures = 3;
    const calls: { id: string; patch: AttendancePatch }[] = [];
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
      calls.push({ id, patch });
      if (remainingFailures > 0) {
        remainingFailures--;
        throw new NetErr();
      }
      return makeRow({ id, present: !!patch.present, absent: !!patch.absent });
    });

    await sync.enqueue({ kind: 'mark', rowId: ROW_1, value: 'present' });
    await until(() => sync.queue.value.length === 0, 5000);

    // 3 failures -> 3 increasing backoff waits -> 4th attempt succeeds
    expect(recordedDelays).toEqual([40, 80, 140]);
    expect(calls).toHaveLength(4);
    expect(calls.every((c) => c.id === ROW_1 && c.patch.present === true && c.patch.absent === false)).toBe(true);

    // Queue stays empty; no extra duplicate writes fire after recovery
    await new Promise((r) => setTimeout(r, 200));
    expect(calls).toHaveLength(4);
  });
});

describe('hung requests time out and retry (HTTP + syncEngine)', () => {
  it('HttpProxyAdapter times out a hung attendance write even when AbortController is absent (Safari 12)', async () => {
    vi.stubGlobal('AbortController', undefined);
    vi.stubGlobal('fetch', () => new Promise(() => undefined)); // never settles
    HttpProxyAdapter.WRITE_TIMEOUT_MS = 35;

    const http = new HttpProxyAdapter('', 'mima');
    const err = await http.patchAttendance(ROW_1, { present: true, absent: false }).catch((e) => e);
    expect(err).toBeInstanceOf(NetworkError);
    expect((err as NetworkError).timedOut).toBe(true);
    expect(HttpProxyAdapter.WRITE_TIMEOUT_MS).toBeLessThan(HttpProxyAdapter.TIMEOUT_MS);
  });

  it('HttpProxyAdapter times out if response headers arrive but body stream hangs', async () => {
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      text: () => new Promise(() => undefined), // body stalls mid-switch
    }));
    HttpProxyAdapter.WRITE_TIMEOUT_MS = 35;

    const http = new HttpProxyAdapter('', 'mima');
    const err = await http.patchAttendance(ROW_1, { present: true, absent: false }).catch((e) => e);
    expect(err).toBeInstanceOf(NetworkError);
    expect((err as NetworkError).timedOut).toBe(true);
  });

  it('syncEngine times out a hung request, retries automatically, and ignores any late resolution from the hung call', async () => {
    const { api, sync, savedRows } = await freshSync();
    sync.setSendTimeoutMs(60);
    sync.setBackoffFn(() => 40);

    let resolveHung: ((r: RosterRow) => void) | null = null;
    let attempt = 0;
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
      attempt++;
      if (attempt === 1) {
        // First request hangs past SEND_TIMEOUT_MS
        return new Promise<RosterRow>((res) => {
          resolveHung = res;
        });
      }
      return makeRow({ id, present: !!patch.present, absent: !!patch.absent });
    });

    await sync.enqueue({ kind: 'mark', rowId: ROW_1, value: 'present' });
    await until(() => sync.queue.value.length === 0, 5000);

    expect(attempt).toBe(2);
    expect(savedRows).toHaveLength(1);
    expect(savedRows[0].present).toBe(true);

    // Even if the old hung promise resolves later with stale data, onRowSaved ignores it
    const lateResolve = resolveHung as ((r: RosterRow) => void) | null;
    lateResolve?.(makeRow({ id: ROW_1, present: false, absent: true }));
    await new Promise((r) => setTimeout(r, 50));
    expect(savedRows).toHaveLength(1);
  });

  it('a newer tap during a hung request is never clobbered or duplicated when the old request times out', async () => {
    const { api, sync, savedRows } = await freshSync();
    sync.setSendTimeoutMs(80);
    sync.setBackoffFn(() => 40);

    const calls: AttendancePatch[] = [];
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
      calls.push(patch);
      if (calls.length === 1) {
        return new Promise<RosterRow>(() => undefined); // hangs until SEND_TIMEOUT_MS
      }
      return makeRow({ id, present: !!patch.present, absent: !!patch.absent });
    });

    // First tap: Present (starts sending after settle, then hangs)
    await sync.enqueue({ kind: 'mark', rowId: ROW_1, value: 'present' });
    await until(() => calls.length === 1, 3000);

    // While first request is hung, coach taps Absent on the SAME student
    await sync.enqueue({ kind: 'mark', rowId: ROW_1, value: 'absent' });
    await until(() => sync.queue.value.length === 0, 5000);

    // Only the latest mark (Absent) is sent once on retry; no duplicate of Present
    expect(calls).toEqual([
      { present: true, absent: false },
      { present: false, absent: true },
    ]);
    expect(savedRows).toHaveLength(1);
    expect(savedRows[0].absent).toBe(true);
  });

  it('a hung append op (coachNote) is parked as unconfirmed on timeout rather than duplicated', async () => {
    const { api, sync } = await freshSync();
    sync.setSendTimeoutMs(50);
    sync.setBackoffFn(() => 30);

    const calls: unknown[] = [];
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
      calls.push({ id, patch });
      return new Promise<RosterRow>(() => undefined);
    });

    await sync.enqueue({ kind: 'coachNote', rowId: ROW_2, value: 'Good effort', requestId: 'cn_hang_1' });
    await until(() => sync.queue.value[0]?.state === 'error', 3000);

    expect(calls).toHaveLength(1);
    expect(sync.queue.value[0].error).toBe(UNCONFIRMED_MESSAGE);
  });
});

describe('Lock class with pending changes and clear status text', () => {
  it('lets the coach lock a past class while changes are pending, keeps them queued to sync later, and says so in the toast', async () => {
    const { api, sync, NetErr } = await freshSync();
    sync.setBackoffFn(() => 60_000);

    const store = await import('../src/state/store');
    const rosterMode = await import('../src/state/rosterMode');
    const pastEdit = await import('../src/state/pastEdit');
    const office = await import('../src/state/office');
    const env = await import('../src/state/environment');
    const { clock } = await import('../src/lib/clock');
    const { reviewerSession } = await import('../src/state/review');
    const { PastEditBanner } = await import('../src/ui/PastEditBanner');
    const { SyncChip } = await import('../src/ui/SyncChip');
    const { StaleBanner } = await import('../src/ui/StaleBanner');

    const now = Date.parse('2026-11-22T20:00:00Z');
    const origNow = clock.now;
    clock.now = () => now;

    const host = document.createElement('div');
    document.body.appendChild(host);

    let fail = true;
    const patchCalls: { id: string; patch: AttendancePatch }[] = [];
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
      patchCalls.push({ id, patch });
      if (fail) throw new NetErr('Request timed out', true);
      return makeRow({ id, present: !!patch.present, absent: !!patch.absent });
    });

    try {
      rosterMode.resetRosterModes();
      pastEdit.resetPastEditForTests();
      env.appEnvironment.value = 'test';
      office.officeStatus.value = { enabled: true, admin: false, adminPinSet: true, pastEditSession: true };
      reviewerSession.value = {
        token: 'tok',
        expiresAt: Math.max(now, Date.now()) + 600_000,
        reviewer: { key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true },
      };
      store.today.value = TODAY_DATE;
      store.selectedDate.value = PAST_DATE;
      store.classes.value = [CLS_1];
      store.activeClassId.value = CLS_1.id;
      store.serverRows.value = [makeRow({ id: ROW_1, studentName: 'Example Kai', present: false, absent: true })];
      store.loadState.value = 'ready';
      rosterMode.modeNow.value = now;
      rosterMode.startCoachSession();
      rosterMode.pastUnlocks.value = new Map([[`${PAST_DATE}|${CLS_1.id}`, now + rosterMode.PAST_EDIT_UNLOCK_MS]]);
      pastEdit.syncPastEditState();

      // Queue an attendance change that hits a timeout and enters backoff retry
      await sync.enqueue({ kind: 'mark', rowId: ROW_1, value: 'present' });
      await until(() => sync.queue.value[0]?.attempts === 1);

      act(() => {
        render(
          <div>
            <SyncChip />
            <StaleBanner />
            <PastEditBanner />
          </div>,
          host,
        );
      });

      // Clear status text across all three surfaces
      expect(host.querySelector('.sync-chip')?.textContent).toMatch(/Retrying \(1\)/);
      expect(host.querySelector('.stale-banner')?.textContent).toContain('Connection timed out.');
      expect(host.querySelector('.stale-banner')?.textContent).toContain('1 change saved on this iPad');
      expect(host.querySelector('[data-testid="past-edit-status"]')?.textContent).toMatch(/Saving 1 change · Retrying/);

      // "Done editing · Lock class" is NOT disabled
      const doneBtn = host.querySelector('[data-testid="past-edit-done"]') as HTMLButtonElement;
      expect(doneBtn).not.toBeNull();
      expect(doneBtn.disabled).toBe(false);

      // Open summary modal -> shows pending-sync reassurance note and enabled "Lock class"
      expect(pastEdit.openFinishPastEdit()).toBe(true);
      act(() => {
        render(<PastEditBanner />, host);
      });
      expect(host.querySelector('[data-testid="past-edit-pending-note"]')?.textContent).toContain('1 change is still waiting to sync');
      const lockBtn = host.querySelector('[data-testid="past-edit-confirm-lock"]') as HTMLButtonElement;
      expect(lockBtn.disabled).toBe(false);

      // Confirm Lock class -> class locks immediately, queue keeps the pending change, toast explains it
      expect(pastEdit.confirmFinishPastEdit()).toBe(true);
      expect(rosterMode.classLocked(PAST_DATE, CLS_1.id, now)).toBe(true);
      expect(pastEdit.pastEditSession.value).toBeNull();
      expect(sync.queue.value).toHaveLength(1);
      expect(store.toast.value?.text).toContain('Locked Thu, Nov 19 · 5:05 Teen & Adult.');
      expect(store.toast.value?.text).toContain('1 change is saved on this iPad and will sync automatically.');

      // Network recovers -> `online` event syncs the queued change after the class is locked
      fail = false;
      window.dispatchEvent(new Event('online'));
      await until(() => sync.queue.value.length === 0);
      expect(patchCalls).toEqual([
        { id: ROW_1, patch: { present: true, absent: false } },
        { id: ROW_1, patch: { present: true, absent: false } },
      ]);
    } finally {
      render(null, host);
      host.remove();
      clock.now = origNow;
      pastEdit.resetPastEditForTests();
      rosterMode.resetRosterModes();
    }
  });
});
