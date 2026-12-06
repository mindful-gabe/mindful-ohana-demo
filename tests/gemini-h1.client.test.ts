/** @vitest-environment happy-dom */
// Gemini review of v1.14.41, H1: planned-date marks carry the coach session (X-Coach-Token) and the app refuses dates
// past +31 days before queuing anything. Made-up row ids; no network.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ROW = 'recDemoBcvJCOujHU';
const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

describe('sync queue: planned-date marks and the coach session', () => {
  afterEach(() => vi.restoreAllMocks());
  async function fresh() {
    vi.resetModules();
    localStorage.clear();
    const idb = await import('idb-keyval');
    await idb.clear();
    const { api, ApiError } = await import('../src/api');
    const sync = await import('../src/sync/syncEngine');
    return { api, ApiError, sync };
  }

  it('sends the current coach session token with a mark', async () => {
    const { api, sync } = await fresh();
    const spy = vi.spyOn(api, 'patchAttendance').mockImplementation(async (id: string) => ({ id }) as never);
    sync.setCoachTokenProvider(() => 'coach-session-fixture');
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    await sync.enqueue({ kind: 'mark', rowId: ROW, value: 'absent' });
    await vi.waitFor(() => expect(spy).toHaveBeenCalled(), { timeout: 3000 });
    expect(spy.mock.calls[0][2]).toBe('coach-session-fixture');
  });

  it('no coach session: the mark waits (no red error) and is not dropped', async () => {
    const { api, ApiError, sync } = await fresh();
    const spy = vi.spyOn(api, 'patchAttendance').mockImplementation(async () => {
      throw new ApiError(403, 'no_coach_session', 'A planned-date change needs the coach PIN.');
    });
    sync.setCoachTokenProvider(() => null);
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    await sync.enqueue({ kind: 'mark', rowId: ROW, value: 'present' });
    // v1.14.52: wait for the refused send itself (a slow CI runner had not tried it yet after a fixed 800 ms).
    await vi.waitFor(() => expect(spy).toHaveBeenCalled(), { timeout: 5000 });
    await settle(100);
    const entry = sync.queue.value.find((e) => e.op.kind === 'mark');
    expect(entry).toBeTruthy();
    expect(entry!.state).not.toBe('error');
    expect(entry!.nextAttemptAt).toBeGreaterThan(Date.now());
  });
});

describe('ensureCanEdit: planned dates up to +31 days only', () => {
  it('+32 days says so and asks for nothing; +31 goes on to the coach PIN', async () => {
    vi.resetModules();
    const store = await import('../src/state/store');
    const { addDays, todayInStudioTz } = await import('../src/domain/dates');
    const today = todayInStudioTz();
    const toastText = (): string => store.toast.peek()?.text ?? '';
    expect(await store.ensureCanEdit(addDays(today, 32))).toBe(false);
    expect(toastText()).toMatch(/up to 31 days ahead/);
    // +31: reaches the coach PIN prompt (left unanswered here), so no "too far" toast.
    store.toast.value = null;
    void store.ensureCanEdit(addDays(today, 31));
    await settle(50);
    expect(toastText()).not.toMatch(/up to 31 days ahead/);
  });
});
