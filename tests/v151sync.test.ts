/** @vitest-environment happy-dom */
// v1.5.1-dev: the attendance write/sync path end to end against the MOCK proxy
// (fake IndexedDB, no network): offline queue, retry with backoff, coalescing (no
// duplicate writes), and the exact Present / Absent / blank payloads.
import 'fake-indexeddb/auto';
import { get } from 'idb-keyval';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type AttendancePatch, type RosterRow } from '../src/api';
import { todayInStudioTz } from '../src/domain/dates';
import { clearQueue, enqueue, queue, retryErrors, startSync, wakeAll } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';

const today = todayInStudioTz();
const calls: { id: string; patch: AttendancePatch }[] = [];
const saved: RosterRow[] = [];
let realPatch: typeof api.patchAttendance;

async function until(fn: () => boolean, ms = 8000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 10));
  }
}
const idle = () => until(() => queue.value.length === 0);

async function testRows(): Promise<RosterRow[]> {
  const r = await api.getRoster(today);
  return r.rows.filter((x) => x.isTest && x.role === 'student');
}
async function serverRow(id: string): Promise<RosterRow> {
  return (await api.getRoster(today)).rows.find((x) => x.id === id)!;
}

beforeAll(async () => {
  setTestTool('latencyMs', 0);
  setTestTool('offline', false);
  setTestTool('failWrites', false);
  await (api as unknown as { reset(): Promise<void> }).reset();
  realPatch = api.patchAttendance.bind(api);
  vi.spyOn(api, 'patchAttendance').mockImplementation(async (id, patch) => {
    calls.push({ id, patch });
    return realPatch(id, patch);
  });
  await startSync({
    onRowSaved: (r) => saved.push(r),
    onPhotoSaved: () => undefined,
    onDropped: () => undefined,
  });
});
afterAll(() => vi.restoreAllMocks());

beforeEach(async () => {
  setTestTool('latencyMs', 0);
  setTestTool('offline', false);
  setTestTool('failWrites', false);
  await idle();
  await clearQueue();
  calls.length = 0;
  saved.length = 0;
});

describe('attendance writes: payloads', () => {
  it('Present, Absent and blank each send their own payload and the server ends in that state', async () => {
    const [a] = await testRows();
    for (const [value, patch] of [
      ['present', { present: true, absent: false }],
      ['absent', { present: false, absent: true }],
      ['blank', { present: false, absent: false }],
    ] as const) {
      calls.length = 0;
      await enqueue({ kind: 'mark', rowId: a.id, value });
      await idle();
      expect(calls).toEqual([{ id: a.id, patch }]);
      const s = await serverRow(a.id);
      expect({ present: s.present, absent: !!s.absent }).toEqual(patch);
    }
  });

  it('the server never keeps Present and Absent both true', async () => {
    const [a] = await testRows();
    await realPatch(a.id, { present: false, absent: true });
    await realPatch(a.id, { present: true });
    const s = await serverRow(a.id);
    expect(s.present).toBe(true);
    expect(s.absent).toBe(false);
  });
});

describe('attendance writes: offline queue, coalescing, retry', () => {
  it('offline: taps queue on the iPad (persisted), then ONE write of the last mark when back online', async () => {
    const [, b] = await testRows();
    setTestTool('offline', true);
    await enqueue({ kind: 'mark', rowId: b.id, value: 'present' });
    await enqueue({ kind: 'mark', rowId: b.id, value: 'absent' });
    await enqueue({ kind: 'mark', rowId: b.id, value: 'blank' });
    await enqueue({ kind: 'mark', rowId: b.id, value: 'absent' });
    await new Promise((r) => setTimeout(r, 300));
    expect(calls).toHaveLength(0);
    expect(queue.value).toHaveLength(1);
    const persisted = await get<{ op: unknown }[]>(`sync:${api.gymId}:queue:v1`);
    expect(persisted?.map((e) => e.op)).toEqual([{ kind: 'mark', rowId: b.id, value: 'absent' }]);

    setTestTool('offline', false);
    wakeAll();
    await idle();
    expect(calls).toEqual([{ id: b.id, patch: { present: false, absent: true } }]);
    expect((await serverRow(b.id)).absent).toBe(true);
  });

  it('several rows offline: one write per row, in tap order, none duplicated', async () => {
    const rows = (await testRows()).slice(0, 4);
    setTestTool('offline', true);
    for (const r of rows) await enqueue({ kind: 'mark', rowId: r.id, value: 'absent' });
    await enqueue({ kind: 'mark', rowId: rows[0].id, value: 'present' }); // re-tap the first one
    setTestTool('offline', false);
    wakeAll();
    await idle();
    expect(calls.map((c) => c.id)).toEqual(rows.map((r) => r.id));
    expect(calls[0].patch).toEqual({ present: true, absent: false });
    expect(new Set(calls.map((c) => c.id)).size).toBe(calls.length);
  });

  it('v1.5.2: 5 rapid taps ONLINE become ONE write of the final mark (settle window)', async () => {
    const rows = await testRows();
    const c = rows[2];
    await enqueue({ kind: 'mark', rowId: c.id, value: 'blank' });
    await idle();
    calls.length = 0;
    // Present -> Absent -> blank -> Present -> Absent, ~80 ms apart (a fast finger).
    for (const value of ['present', 'absent', 'blank', 'present', 'absent'] as const) {
      await enqueue({ kind: 'mark', rowId: c.id, value });
      await new Promise((r) => setTimeout(r, 80));
    }
    await idle();
    expect(calls).toEqual([{ id: c.id, patch: { present: false, absent: true } }]);
    const s = await serverRow(c.id);
    expect({ present: s.present, absent: !!s.absent }).toEqual({ present: false, absent: true });
  });

  it('a newer tap during an in-flight write is sent after it (latest wins), never lost or doubled', async () => {
    const [, , c] = await testRows();
    setTestTool('latencyMs', 150);
    await enqueue({ kind: 'mark', rowId: c.id, value: 'present' });
    await until(() => calls.length === 1); // first write is in flight (150 ms latency)
    await enqueue({ kind: 'mark', rowId: c.id, value: 'absent' });
    await idle();
    expect(calls.map((x) => x.patch)).toEqual([
      { present: true, absent: false },
      { present: false, absent: true },
    ]);
    const s = await serverRow(c.id);
    expect([s.present, s.absent]).toEqual([false, true]);
  });

  it('server errors retry with backoff and succeed once the server recovers (exactly one successful write)', async () => {
    const [, , , d] = await testRows();
    setTestTool('failWrites', true);
    await enqueue({ kind: 'mark', rowId: d.id, value: 'absent' });
    await until(() => calls.length >= 1);
    await until(() => queue.value[0]?.attempts === 1);
    expect(queue.value[0].state).toBe('pending'); // retryable 503: still pending, not lost
    setTestTool('failWrites', false);
    await idle();
    expect(calls.length).toBe(2); // one failed try + one success
    expect(calls.every((x) => x.id === d.id && x.patch.absent === true)).toBe(true);
    expect((await serverRow(d.id)).absent).toBe(true);
  }, 15000);

  it('after repeated failures the row shows an error; Retry sends it once', async () => {
    const [, , , , e] = await testRows();
    setTestTool('failWrites', true);
    await enqueue({ kind: 'mark', rowId: e.id, value: 'present' });
    await until(() => queue.value[0]?.state === 'error', 12000);
    const failed = calls.length;
    expect(failed).toBe(3); // MAX_SERVER_RETRIES
    setTestTool('failWrites', false);
    retryErrors(e.id);
    await idle();
    expect(calls.length).toBe(failed + 1);
    expect((await serverRow(e.id)).present).toBe(true);
  }, 20000);

  it('live (non-TEST) rows are refused by the proxy and never retried forever', async () => {
    const live = (await api.getRoster(today)).rows.find((x) => !x.isTest);
    expect(live).toBeTruthy();
    await enqueue({ kind: 'mark', rowId: live!.id, value: 'absent' });
    await until(() => queue.value.length === 0 || queue.value[0]?.state === 'error');
    expect(calls).toHaveLength(1);
    expect((await serverRow(live!.id)).absent).toBeFalsy();
    await clearQueue(); // leave no error entry behind for the next test
  });
});

describe('v1.5.3: session expired (e.g. just after midnight HST)', () => {
  it('a tap made after the session ended waits for sign-in instead of failing or being lost', async () => {
    const [row] = await testRows();
    let lost = true;
    (api.patchAttendance as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(async (id: string, patch: AttendancePatch) => {
      calls.push({ id, patch });
      if (lost) throw new ApiError(503, 'session_lost', 'Signed out. Enter the studio passcode to keep saving.');
      return realPatch(id, patch);
    });
    void enqueue({ kind: 'mark', rowId: row.id, value: 'present' });
    await until(() => calls.length >= 1, 4000);
    await new Promise((r) => setTimeout(r, 300));
    expect(queue.value).toHaveLength(1);
    expect(queue.value[0].state).toBe('pending');
    expect(queue.value[0].attempts).toBe(0);
    expect(calls).toHaveLength(1); // paused, not hammering the server
    lost = false; // signed in again
    wakeAll();
    await idle();
    expect((await serverRow(row.id)).present).toBe(true);
    (api.patchAttendance as unknown as { mockImplementation: (f: unknown) => void }).mockImplementation(async (id: string, patch: AttendancePatch) => {
      calls.push({ id, patch });
      return realPatch(id, patch);
    });
    void enqueue({ kind: 'mark', rowId: row.id, value: 'blank' });
    await idle();
  });
});

