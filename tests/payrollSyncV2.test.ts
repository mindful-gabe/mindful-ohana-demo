import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error server module
import { createPayrollSync, payrollRow, payrollSyncEnabled, appsScriptTransport, sheetsTransport, EXPORT_MAP_KEY, PAYROLL_SHEET } from '../server/payrollSync.mjs';
// @ts-expect-error server module
import { memoryStore } from '../server/secure.mjs';
const shift = { id: 'sh_mock001', inAt: '2026-11-24T01:05:00Z', outAt: '2026-11-24T04:30:00Z', payName: 'Milo Hartwell', payType: 'Standard' };
const mapping = { name: 'Milo Hartwell - exact suffix', email: 'coach@example.invalid' };
async function setup(enabled = true, transport = { submit: vi.fn(async () => ({ id: shift.id })) }) {
  const store = memoryStore();
  await store.set(EXPORT_MAP_KEY, { map: { milo: 'Milo Hartwell' }, exports: { milo: mapping } });
  return { store, transport, sync: createPayrollSync({ store, enabled, transport }) };
}
describe('payroll row and idempotency', () => {
  it('flag defaults off everywhere including TEST and ignores general finished-feature defaults', () => {
    expect(payrollSyncEnabled({})).toBe(false);
    expect(payrollSyncEnabled({ AIRTABLE_PROFILE: 'test', MIMA_FLAG_DEFAULTS: '1' })).toBe(false);
    expect(payrollSyncEnabled({ MIMA_PAYROLL_SYNC: '1' })).toBe(true);
  });
  it('maps eight columns in HST, exact server name, zero breaks and shift-id note', () => {
    expect(payrollRow(shift, mapping)).toEqual(['2026-11-24T04:30:00Z', mapping.email, mapping.name, '2026-11-23', '15:05', '18:30', 0, 'iPad clock sh_mock001']);
    expect(() => payrollRow(shift, null)).toThrow('payroll_mapping_required');
  });
  it('never calls a transport when disabled and never exports open or voided shifts', async () => {
    const s = await setup(false);
    await s.sync(shift, 'milo'); expect(s.transport.submit).not.toHaveBeenCalled();
    const on = await setup();
    await on.sync({ ...shift, outAt: null }, 'milo'); await on.sync({ ...shift, voided: true }, 'milo');
    expect(on.transport.submit).not.toHaveBeenCalled();
  });
  it('one submission per closed shift; edits after sending are never re-submitted', async () => {
    const s = await setup();
    expect((await s.sync(shift, 'milo')).status).toBe('sent');
    await s.sync(shift, 'milo'); await s.sync({ ...shift, outAt: '2026-11-24T05:00:00Z' }, 'milo');
    expect(s.transport.submit).toHaveBeenCalledTimes(1);
  });
  it('coalesces simultaneous submissions in the same runtime', async () => {
    const s = await setup();
    await Promise.all([s.sync(shift, 'milo'), s.sync(shift, 'milo')]);
    expect(s.transport.submit).toHaveBeenCalledTimes(1);
  });
  it('persists pending before sending and never retries an ambiguous outcome or lost acknowledgement', async () => {
    const store = memoryStore();
    await store.set(EXPORT_MAP_KEY, { exports: { milo: mapping } });
    const submit = vi.fn(async () => {
      expect((await store.get(`payroll-sync:${shift.id}`)).status).toBe('pending');
      throw new Error('Acknowledgement lost');
    });
    const sync = createPayrollSync({ store, enabled: true, transport: { submit } });
    expect((await sync(shift, 'milo')).status).toBe('uncertain');
    await sync(shift, 'milo');
    const afterRestart = createPayrollSync({ store, enabled: true, transport: { submit } });
    await afterRestart(shift, 'milo'); expect(submit).toHaveBeenCalledTimes(1);
  });
  it('missing exact mapping fails before claiming or sending', async () => {
    const s = await setup();
    await expect(s.sync(shift, 'other')).rejects.toThrow('payroll_mapping_required');
    expect(s.transport.submit).not.toHaveBeenCalled();
    expect(await s.store.get(`payroll-sync:${shift.id}`)).toBeNull();
  });
});
describe('transport contract with mocked fetch only', () => {
  it('Apps Script sends a server-side secret and requires a matching acknowledgement', async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ ok: true, shiftId: shift.id }), { status: 200 }));
    const t = appsScriptTransport({ url: new URL('/macros/s/demo-fixture/exec', ['https://script', 'google', 'com'].join('.')).href, secret: 'mock-only-secret', fetchImpl });
    await t.submit({ shiftId: shift.id, row: payrollRow(shift, mapping) });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const args = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(args[1].body as string)).toMatchObject({ shiftId: shift.id, secret: 'mock-only-secret' });
  });
  it('Sheets fallback dedupes by Notes and appends only to App_Clock_Sessions', async () => {
    const fetchImpl = vi.fn(async (_url: string, options?: RequestInit) => new Response(JSON.stringify(options?.method === 'POST' ? { updates: { updatedRows: 1 } } : { values: [['Notes']] }), { status: 200 }));
    const t = sheetsTransport({ accessToken: async () => 'mock-access', fetchImpl });
    await t.submit({ shiftId: shift.id, row: payrollRow(shift, mapping) });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[1][0]).toContain(`${PAYROLL_SHEET}/values/App_Clock_Sessions!A:H:append`);
    expect(fetchImpl.mock.calls.some(([url]) => url.includes('Responses_NEVER_SORT'))).toBe(false);
    fetchImpl.mockClear();
    fetchImpl.mockImplementation(async () => new Response(JSON.stringify({ values: [['Notes'], [`iPad clock ${shift.id}`]] }), { status: 200 }));
    await t.submit({ shiftId: shift.id, row: payrollRow(shift, mapping) });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
