/** @vitest-environment happy-dom */
// Platform reliability: the attendance write queue survives a reload and never writes the same change twice
// (src/sync/ledger.ts, src/sync/sendLock.ts, src/sync/syncEngine.ts).
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueEntry, QueueOp } from '../../src/sync/queue';
import { enqueueOp } from '../../src/sync/queue';
import { alreadySent, beginSend, emptyLedger, finishSend, isAppendOp, prune, recoverQueue, UNCONFIRMED_MESSAGE, LEDGER_KEEP_MS } from '../../src/sync/ledger';
import { tryLease, withSendLock, LEASE_MS } from '../../src/sync/sendLock';

const ROW = 'recDemoeVrrCSWFkm';
const mark = (value: 'present' | 'absent' | 'blank'): QueueOp => ({ kind: 'mark', rowId: ROW, value });
const note: QueueOp = { kind: 'coachNote', rowId: ROW, value: 'Great focus', requestId: 'n1' };

describe('ledger (pure)', () => {
  it('only notes, photos and suggestions count as appends', () => {
    expect(isAppendOp(note)).toBe(true);
    expect(isAppendOp({ kind: 'photo', studentId: 's', filename: 'f', requestId: 'p' })).toBe(true);
    expect(isAppendOp(mark('present'))).toBe(false);
    expect(isAppendOp({ kind: 'field', rowId: ROW, field: 'attendanceDetail', value: 'x' })).toBe(false);
  });

  it('a change already sent (or an older one for the same key) is recognised; a newer tap is not', () => {
    let q = enqueueOp([], mark('present'), 1000, 0);
    const first = q[0];
    const l = finishSend(emptyLedger(), first, 1000);
    expect(alreadySent(l, first)).toBe(true);
    q = enqueueOp(q, mark('absent'), 2000, 0);
    expect(alreadySent(l, q[0])).toBe(false);
    // A replacement inside the same millisecond still counts as newer.
    const same = enqueueOp([first], mark('blank'), 1000, 0)[0];
    expect(same.updatedAt).toBeGreaterThan(first.updatedAt!);
  });

  it('after a reload: sent entries are dropped, an append that was mid-send is parked for the coach, marks resend', () => {
    const qMark = enqueueOp([], mark('absent'), 1000, 0);
    const qNote = enqueueOp(qMark, note, 1100, 0);
    const qOld = enqueueOp(qNote, { kind: 'mark', rowId: 'recDemogSMDGOyTjD', value: 'present' }, 900, 0);
    const [m, n, old] = qOld;
    let l = beginSend(emptyLedger(), n); // note was in flight when Safari closed
    l = finishSend(l, { ...old }, 950); // the other row's mark was already sent by another copy of the app
    delete (l.inflight as Record<string, number>)[old.key];
    l = beginSend(l, n);
    const r = recoverQueue(qOld, l);
    expect(r.dropped).toBe(1);
    expect(r.parked).toBe(1);
    expect(r.entries.find((e) => e.key === m.key)?.state).toBe('pending');
    expect(r.entries.find((e) => e.key === n.key)).toMatchObject({ state: 'error', error: UNCONFIRMED_MESSAGE });
    expect(r.entries.find((e) => e.key === old.key)).toBeUndefined();
  });

  it('prunes entries older than 72 h', () => {
    const e = enqueueOp([], mark('present'), 1, 0)[0];
    const l = finishSend(emptyLedger(), e, 1);
    expect(Object.keys(prune(l, 1 + LEDGER_KEEP_MS + 1).sent)).toHaveLength(0);
  });
});

describe('one sender per iPad', () => {
  it('Web Locks: a second copy does not run while the first holds the lock', async () => {
    let held = false;
    const locks = {
      async request(_n: string, _o: { ifAvailable: boolean }, cb: (l: unknown) => Promise<void> | void) {
        if (held) return cb(null);
        held = true;
        try {
          return await cb({});
        } finally {
          held = false;
        }
      },
    };
    let inner: boolean | null = null;
    const outer = await withSendLock('q', async () => {
      inner = await withSendLock('q', async () => undefined, locks);
    }, locks);
    expect(outer).toBe(true);
    expect(inner).toBe(false);
  });

  it('older Safari: a localStorage lease blocks other pages until it is released or expires', () => {
    localStorage.clear();
    const a = tryLease('q', 1000, 'A', localStorage);
    expect(a).toBeTruthy();
    expect(tryLease('q', 1000 + 100, 'B', localStorage)).toBeNull();
    expect(tryLease('q', 1000 + LEASE_MS + 1, 'B', localStorage)).toBeTruthy(); // A died: lease expired
    localStorage.clear();
    const c = tryLease('q', 5000, 'C', localStorage)!;
    c();
    expect(tryLease('q', 5001, 'D', localStorage)).toBeTruthy();
  });
});

describe('sync engine end to end (mock proxy, fake IndexedDB)', () => {
  afterEach(() => vi.restoreAllMocks());

  async function fresh(seed?: { queue?: QueueEntry[]; ledger?: unknown }) {
    vi.resetModules();
    localStorage.clear();
    const idb = await import('idb-keyval');
    await idb.clear();
    const { api, NetworkError } = await import('../../src/api');
    const durable = await import('../../src/platform/durable');
    if (seed?.queue) await durable.durableSet(`sync:${api.gymId}:queue:v1`, seed.queue);
    if (seed?.ledger) await durable.durableSet(`sync:${api.gymId}:ledger:v1`, seed.ledger);
    const sync = await import('../../src/sync/syncEngine');
    const calls: unknown[] = [];
    const patch = vi.spyOn(api, 'patchAttendance').mockImplementation(async (id: string, p: unknown) => {
      calls.push({ id, p });
      return { id } as never;
    });
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    return { api, sync, calls, patch, durable, NetworkError };
  }
  const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

  it('a queued mark survives a reload (even with only the localStorage copy) and is written exactly once', async () => {
    const q = enqueueOp([], mark('absent'), Date.now(), 0);
    vi.resetModules();
    localStorage.clear();
    await (await import('idb-keyval')).clear();
    const { api } = await import('../../src/api');
    // Only the mirror survived (IndexedDB purged).
    localStorage.setItem(`durable:sync:${api.gymId}:queue:v1`, JSON.stringify({ rev: 5, v: q }));
    const sync = await import('../../src/sync/syncEngine');
    const calls: unknown[] = [];
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id: string, p: unknown) => {
      calls.push({ id, p });
      return { id } as never;
    });
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    await settle();
    expect(calls).toEqual([{ id: ROW, p: { present: false, absent: true } }]);
    expect(sync.queue.value).toHaveLength(0);
  });

  it('a coach note that was mid-send when Safari closed is NOT re-sent by itself; Retry sends it once', async () => {
    const q = enqueueOp([], note, Date.now() - 5000, 0);
    const ledger = beginSend(emptyLedger(), q[0]);
    const { sync, calls } = await fresh({ queue: q, ledger });
    await settle();
    expect(calls).toHaveLength(0);
    expect(sync.queue.value[0]).toMatchObject({ state: 'error', error: UNCONFIRMED_MESSAGE });
    sync.retryErrors();
    await settle();
    expect(calls).toEqual([{ id: ROW, p: { recordCoachNote: 'Great focus' } }]);
  });

  it('an entry another copy of the app already sent is dropped, not written again (and an older mark never overwrites a newer one)', async () => {
    const q = enqueueOp([], mark('present'), Date.now() - 10_000, 0);
    const ledger = finishSend(emptyLedger(), { ...q[0], updatedAt: Date.now() - 1000 }, Date.now());
    const { sync, calls } = await fresh({ queue: q, ledger });
    await settle();
    expect(calls).toHaveLength(0);
    expect(sync.queue.value).toHaveLength(0);
  });

  it('while running: if another copy sends a newer change for the same row first, this copy drops its older one', async () => {
    const { api, sync, calls, durable } = await fresh();
    await sync.enqueue(mark('present')); // waits the 700 ms settle window
    const e = sync.queue.value[0];
    await durable.durableSet(`sync:${api.gymId}:ledger:v1`, finishSend(emptyLedger(), { ...e, updatedAt: e.updatedAt! + 50 }, Date.now()));
    await settle(1200);
    expect(calls).toHaveLength(0);
    expect(sync.queue.value).toHaveLength(0);
  });

  it('a slow failure while sending a note parks it (it may have arrived); a fast "no wifi" failure retries it once', async () => {
    const { api, sync, calls, NetworkError } = await fresh();
    sync.setFastFailMs(30);
    vi.spyOn(api, 'patchAttendance').mockImplementationOnce(async () => {
      await new Promise((r) => setTimeout(r, 60));
      throw new NetworkError();
    });
    await sync.enqueue(note);
    await settle(300);
    expect(sync.queue.value[0]).toMatchObject({ state: 'error', error: UNCONFIRMED_MESSAGE });
    await sync.clearQueue();

    const note2: QueueOp = { ...note, requestId: 'n2' };
    vi.spyOn(api, 'patchAttendance')
      .mockImplementationOnce(async () => {
        throw new NetworkError();
      })
      .mockImplementation(async (id: string, p: unknown) => {
        calls.push({ id, p });
        return { id } as never;
      });
    await sync.enqueue(note2);
    await settle(1800); // backoff 1 s
    expect(calls).toEqual([{ id: ROW, p: { recordCoachNote: 'Great focus' } }]);
    expect(sync.queue.value).toHaveLength(0);
  });
});
