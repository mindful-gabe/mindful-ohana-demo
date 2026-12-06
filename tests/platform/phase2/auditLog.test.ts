/** @vitest-environment happy-dom */
// Platform phase 2: this iPad's local write log (src/platform/auditLog.ts + hooks in src/sync/syncEngine.ts).
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AUDIT_KEEP_MS, AUDIT_MAX, auditByDay, auditCounts, pruneAudit, type AuditLine } from '../../../src/platform/auditLog';
import { describeOp } from '../../../src/sync/auditDescribe';

const ROW = 'recSampleRow00001';
const line = (at: number, over: Partial<AuditLine> = {}): AuditLine => ({ key: `k${at}`, version: 1, at, name: 'Sample Student', action: 'Marked Present', state: 'synced', ...over });

describe('audit log (pure)', () => {
  it('keeps 14 days and at most 400 lines', () => {
    const now = 1_763_400_000_000;
    const lines = [line(now - AUDIT_KEEP_MS - 1), line(now - AUDIT_KEEP_MS + 1000), line(now)];
    expect(pruneAudit(lines, now).map((l) => l.at)).toEqual([now - AUDIT_KEEP_MS + 1000, now]);
    const many = Array.from({ length: AUDIT_MAX + 50 }, (_, i) => line(now - i));
    expect(pruneAudit(many, now)).toHaveLength(AUDIT_MAX);
  });

  it('groups by day, newest first, and counts states', () => {
    const d = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const a = Date.UTC(2026, 10, 17, 20);
    const b = Date.UTC(2026, 10, 18, 20);
    const g = auditByDay([line(a), line(b, { state: 'failed' }), line(b + 60_000, { state: 'waiting' })], d);
    expect(g.map((x) => x.day)).toEqual(['2026-11-18', '2026-11-17']);
    expect(g[0].lines[0].at).toBe(b + 60_000);
    expect(auditCounts(g.flatMap((x) => x.lines))).toEqual({ synced: 1, failed: 1, waiting: 1, dropped: 0 });
  });

  it('describes each kind of change in plain words', () => {
    expect(describeOp({ kind: 'mark', rowId: ROW, value: 'absent' })).toBe('Marked Absent');
    expect(describeOp({ kind: 'mark', rowId: ROW, value: 'blank' })).toBe('Cleared mark');
    expect(describeOp({ kind: 'field', rowId: ROW, field: 'inClassCoachNotes', value: 'x' })).toBe('Edited in-class note');
    expect(describeOp({ kind: 'coachNote', rowId: ROW, value: 'Great focus', requestId: 'n' })).toBe('Coach note: Great focus');
  });
});

describe('audit log wired to the sync queue', () => {
  afterEach(() => vi.restoreAllMocks());

  // CI flake (run 45226346908): the previous test's audit module still had its 250 ms debounced save pending, which
  // wrote that test's "Marked Present / synced" line back into storage after the clear below, and the next test read
  // it as auditLines[0]. Cancel the old module's pending save and let any in-flight write land before clearing.
  let prevAudit: { resetAuditForTests: () => void } | null = null;
  async function fresh() {
    if (prevAudit) {
      prevAudit.resetAuditForTests();
      await new Promise((r) => setTimeout(r, 30));
    }
    vi.resetModules();
    localStorage.clear();
    const idb = await import('idb-keyval');
    await idb.clear();
    const { api, ApiError, NetworkError } = await import('../../../src/api');
    const sync = await import('../../../src/sync/syncEngine');
    const audit = await import('../../../src/platform/auditLog');
    sync.setAuditNamer((op) => ('rowId' in op ? 'Sample Student' : null));
    prevAudit = audit;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    return { api, ApiError, NetworkError, sync, audit, fetchSpy };
  }
  const settle = (ms = 400) => new Promise((r) => setTimeout(r, ms));

  it('rapid taps on one card become one line ("3 taps, sent once") that turns Synced', async () => {
    const { api, sync, audit } = await fresh();
    vi.spyOn(api, 'patchAttendance').mockImplementation(async (id: string) => ({ id }) as never);
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    await sync.enqueue({ kind: 'mark', rowId: ROW, value: 'present' });
    await sync.enqueue({ kind: 'mark', rowId: ROW, value: 'absent' });
    expect(audit.auditLines.value).toHaveLength(1);
    expect(audit.auditLines.value[0]).toMatchObject({ name: 'Sample Student', action: 'Marked Absent', state: 'waiting', taps: 2 });
    await sync.enqueue({ kind: 'mark', rowId: ROW, value: 'present' });
    await settle(1200);
    expect(audit.auditLines.value).toHaveLength(1);
    expect(audit.auditLines.value[0]).toMatchObject({ action: 'Marked Present', state: 'synced', taps: 3 });
  });

  it('a refused write shows Failed with the reason; Retry puts it back to Waiting; a gone row shows Dropped', async () => {
    const { api, ApiError, sync, audit } = await fresh();
    vi.spyOn(api, 'patchAttendance')
      .mockImplementationOnce(async () => {
        throw new ApiError(400, 'bad', 'Airtable refused the value.');
      })
      .mockImplementationOnce(async () => {
        throw new ApiError(404, 'gone', 'That row no longer exists.');
      });
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    await sync.enqueue({ kind: 'field', rowId: ROW, field: 'inClassCoachNotes', value: 'Sample note' });
    const mine = () => audit.auditLines.value.find((l) => l.action === 'Edited in-class note');
    await vi.waitFor(() => expect(mine()).toMatchObject({ state: 'failed', detail: 'Airtable refused the value.' }), { timeout: 3000 });
    sync.retryErrors();
    expect(mine()?.state).toBe('waiting');
    await vi.waitFor(() => expect(mine()).toMatchObject({ state: 'dropped', detail: 'That row no longer exists.' }), { timeout: 3000 });
    expect(audit.auditLines.value.filter((l) => l.action === 'Edited in-class note')).toHaveLength(1);
  });

  it('no wifi: the line stays Waiting; it is kept on the iPad across a reload; nothing is ever sent anywhere', async () => {
    const { api, NetworkError, sync, audit, fetchSpy } = await fresh();
    vi.spyOn(api, 'patchAttendance').mockImplementation(async () => {
      throw new NetworkError();
    });
    await sync.startSync({ onRowSaved: () => undefined, onPhotoSaved: () => undefined, onDropped: () => undefined });
    await sync.enqueue({ kind: 'mark', rowId: ROW, value: 'present' });
    await settle(1000);
    expect(audit.auditLines.value[0].state).toBe('waiting');
    await audit.flushAudit();
    // The only network the log could use would be fetch/beacon: it uses neither.
    expect(fetchSpy.mock.calls.filter(([u]) => String(u).includes('audit'))).toHaveLength(0);

    vi.resetModules();
    const audit2 = await import('../../../src/platform/auditLog');
    audit2.configureAudit({ gymId: api.gymId });
    await audit2.loadAudit();
    expect(audit2.auditLines.value).toHaveLength(1);
    expect(audit2.auditLines.value[0]).toMatchObject({ name: 'Sample Student', state: 'waiting' });
  });

  it('direct writes (hide, photo) get a line with their result', async () => {
    const { audit } = await fresh();
    audit.auditDirect('Sample Student', 'Hid from roster', 'synced');
    audit.auditDirect('Sample Student', 'Profile photo', 'failed', 'No wifi');
    expect(audit.auditLines.value.map((l) => `${l.action}:${l.state}`)).toEqual(['Hid from roster:synced', 'Profile photo:failed']);
  });
});
