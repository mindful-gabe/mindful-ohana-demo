/** @vitest-environment happy-dom */
// Platform phase 2: "New version, tap to update" — when the app may reload by itself, and the tap path never loses
// queued changes (src/platform/updateGuard.ts).
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';
import { AUTO_UPDATE_IDLE_MS, domHasModal, domTyping, startUpdateRecheck, updateBlockers, updateNow, updateSafety, type UpdateSafetyInput } from '../../../src/platform/updateGuard';

const calm: UpdateSafetyInput = {
  locked: false,
  queued: 0,
  sending: false,
  routeName: 'roster',
  coachMode: false,
  elevated: false,
  pinPrompt: false,
  picker: false,
  domModal: false,
  typing: false,
  idleMs: AUTO_UPDATE_IDLE_MS + 1,
};

describe('updateSafety (auto-reload guard)', () => {
  it('reloads by itself only when nothing is queued, no coach screen, no modal and the iPad is idle', () => {
    expect(updateSafety(calm)).toBe(true);
    expect(updateBlockers({ ...calm, queued: 1 })).toEqual(['queued']);
    expect(updateBlockers({ ...calm, sending: true })).toEqual(['sending']);
    expect(updateBlockers({ ...calm, coachMode: true })).toEqual(['coach']);
    expect(updateBlockers({ ...calm, elevated: true })).toEqual(['coach']);
    expect(updateBlockers({ ...calm, routeName: 'coach' })).toEqual(['screen']);
    expect(updateBlockers({ ...calm, routeName: 'student' })).toEqual(['screen']);
    expect(updateBlockers({ ...calm, pinPrompt: true })).toEqual(['modal']);
    expect(updateBlockers({ ...calm, picker: true })).toEqual(['modal']);
    expect(updateBlockers({ ...calm, domModal: true })).toEqual(['modal']);
    expect(updateBlockers({ ...calm, typing: true })).toEqual(['typing']);
    expect(updateBlockers({ ...calm, idleMs: 5_000 })).toEqual(['busy']);
  });

  it('on the passcode lock screen it does not wait for idle, but still never with a queue or a modal', () => {
    expect(updateSafety({ ...calm, locked: true, idleMs: 0, routeName: 'coach' })).toBe(true);
    expect(updateSafety({ ...calm, locked: true, queued: 2 })).toBe(false);
    expect(updateSafety({ ...calm, locked: true, pinPrompt: true })).toBe(false);
  });

  it('sees sheets, dialogs and text boxes in the page', () => {
    document.body.innerHTML = '<main class="roster"><div class="card">Sample Student</div></main>';
    expect(domHasModal()).toBe(false);
    document.body.innerHTML += '<div class="modal-wrap scrim--dim"><div class="sheet" role="dialog"></div></div>';
    expect(domHasModal()).toBe(true);
    document.body.innerHTML = '<textarea id="t"></textarea><button id="b">x</button>';
    (document.getElementById('b') as HTMLElement).focus();
    expect(domTyping()).toBe(false);
    (document.getElementById('t') as HTMLElement).focus();
    expect(domTyping()).toBe(true);
    document.body.innerHTML = '';
  });

  it('re-checks every 30 s while an update waits, and applies once it is safe', () => {
    vi.useFakeTimers();
    let safe = false;
    const apply = vi.fn();
    const stop = startUpdateRecheck({ available: () => true, safe: () => safe, apply });
    vi.advanceTimersByTime(30_000);
    expect(apply).not.toHaveBeenCalled();
    safe = true;
    vi.advanceTimersByTime(30_000);
    expect(apply).toHaveBeenCalledTimes(1);
    stop();
    vi.useRealTimers();
  });
});

describe('tap to update', () => {
  it('sends the queue first, saves it, then updates', async () => {
    let queued = 2;
    const order: string[] = [];
    const r = await updateNow({
      queued: () => queued,
      online: () => true,
      wake: () => {
        order.push('wake');
        setTimeout(() => (queued = 0), 30);
      },
      persist: async () => void order.push('persist'),
      apply: async () => void order.push('apply'),
      stepMs: 10,
    });
    expect(order).toEqual(['wake', 'persist', 'apply']);
    expect(r.leftQueued).toBe(0);
  });

  it('offline: does not wait, keeps the queue saved on the iPad, and still updates (the queue sends after reload)', async () => {
    const persist = vi.fn(async () => undefined);
    const apply = vi.fn(async () => undefined);
    const wake = vi.fn();
    const t0 = Date.now();
    const r = await updateNow({ queued: () => 3, online: () => false, wake, persist, apply, waitMs: 5_000 });
    expect(Date.now() - t0).toBeLessThan(1_000);
    expect(wake).not.toHaveBeenCalled();
    expect(persist).toHaveBeenCalledTimes(1);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(r.leftQueued).toBe(3);
  });

  it('a slow server: waits at most the flush window, then updates with the rest still queued', async () => {
    const apply = vi.fn(async () => undefined);
    const t0 = Date.now();
    const r = await updateNow({ queued: () => 1, online: () => true, wake: () => undefined, persist: async () => undefined, apply, waitMs: 120, stepMs: 20 });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(100);
    expect(r.leftQueued).toBe(1);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});

describe('queued changes survive the update reload', () => {
  it('a mark queued before the reload is still queued after it and is sent once', async () => {
    vi.resetModules();
    localStorage.clear();
    const idb = await import('idb-keyval');
    await idb.clear();
    const { api } = await import('../../../src/api');
    let sync = await import('../../../src/sync/syncEngine');
    const { NetworkError } = await import('../../../src/api');
    vi.spyOn(api, 'patchAttendance').mockImplementation(async () => {
      throw new NetworkError();
    });
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    await sync.enqueue({ kind: 'mark', rowId: 'recSampleRow00001', value: 'present' });
    await sync.persistQueue();
    expect(sync.queue.value).toHaveLength(1);
    vi.restoreAllMocks();

    // "Reload": fresh modules, same storage.
    vi.resetModules();
    const api2 = (await import('../../../src/api')).api;
    const calls: unknown[] = [];
    vi.spyOn(api2, 'patchAttendance').mockImplementation(async (id: string, p: unknown) => {
      calls.push({ id, p });
      return { id } as never;
    });
    sync = await import('../../../src/sync/syncEngine');
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    await new Promise((r) => setTimeout(r, 1200));
    expect(calls).toEqual([{ id: 'recSampleRow00001', p: { present: true, absent: false } }]);
    expect(sync.queue.value).toHaveLength(0);
    vi.restoreAllMocks();
  });
});
