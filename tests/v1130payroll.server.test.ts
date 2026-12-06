// Coach clock-in and My hours with demo data.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { DEFAULT_RATES, roundMinutes, payCents, zonedToMs, monthOf } from '../server/payrollClock.mjs';
// @ts-expect-error plain .mjs
import { COACH_PINS_KEY } from '../server/coachPins.mjs';

const T0 = Date.parse('2026-11-19T01:00:00Z'); // 3:00 PM HST Nov 18
const ADMIN = '739182';
const SECRET = 's'.repeat(48);

function setup(env: Record<string, string> = {}) {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEpay.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID, ...env };
  const cfg = loadSecureConfig(e);
  let t = T0;
  const fetchImpl = async () => { throw new Error('payroll must not call out'); };
  const calls: string[] = [];
  const client = createAirtableClient(cfg, { fetchImpl: ((...a: unknown[]) => (calls.push(String(a[0])), fetchImpl())) as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => t, fetchImpl: fetchImpl as never, log: () => {} });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: t, ...(sub ? { sub } : {}) }, SECRET).token;
  const req = async (path: string, o: { method?: string; body?: unknown; coach?: string | null; personal?: string | null } = {}) => {
    const r = await h(new Request(`http://x.test${path}`, { method: o.method || 'GET', headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(o.coach === null ? {} : { 'X-Coach-Token': o.coach ?? tok('coach') }), ...(o.personal ? { 'X-Reviewer-Token': o.personal } : {}), ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }));
    const text = await r.text();
    return { status: r.status, text, json: text ? JSON.parse(text) : null };
  };
  return { cfg, store, req, tok, calls, advance: (ms: number) => (t += ms), setNow: (ms: number) => (t = ms) };
}
async function addCoach(s: ReturnType<typeof setup>, key: string, first: string, pin: string) {
  const r = await s.req('/api/admin/coaches', { method: 'POST', coach: s.tok('admin'), body: { action: 'save', key, first, title: 'Coach', newPin: pin, confirmPin: pin, currentAdminPin: ADMIN } });
  expect(r.status).toBe(200);
}
async function signIn(s: ReturnType<typeof setup>, key: string, pin: string) {
  const r = await s.req('/api/review/auth', { method: 'POST', body: { reviewer: key, pin } });
  expect(r.status).toBe(200);
  return r.json.token as string;
}
const clockIn = (s: ReturnType<typeof setup>, p: string, id: string, payType?: string) => s.req('/api/payroll/clock', { method: 'POST', personal: p, body: { action: 'in', requestId: id, ...(payType ? { payType } : {}) } });
const clockOut = (s: ReturnType<typeof setup>, p: string, id: string) => s.req('/api/payroll/clock', { method: 'POST', personal: p, body: { action: 'out', requestId: id } });

describe('pure rules', () => {
  it('rounds each shift to the nearest 5 minutes, halves up; pay from rounded minutes', () => {
    expect(roundMinutes(62)).toBe(60);
    expect(roundMinutes(63)).toBe(65);
    expect(roundMinutes(62.5)).toBe(65);
    expect(roundMinutes(2)).toBe(0);
    expect(payCents(65, 3000)).toBe(3250);
  });
  it('studio-zone times convert exactly (HST = UTC-10) and month follows the studio zone', () => {
    expect(zonedToMs('2026-11-18', '16:30', 'Pacific/Honolulu')).toBe(Date.parse('2026-11-19T02:30:00Z'));
    expect(zonedToMs('2026-02-30', '16:30', 'Pacific/Honolulu')).toBeNull();
    expect(monthOf(Date.parse('2026-12-01T05:00:00Z'), 'Pacific/Honolulu')).toBe('2026-11');
  });
  it('default demo rates use plain pay names', () => {
    expect(DEFAULT_RATES['Milo Hartwell']).toEqual({ standard: 3000, events: null });
    expect(DEFAULT_RATES['Levi Krey'].standard).toBe(2000);
    expect(DEFAULT_RATES.Other.standard).toBe(2000);
    expect(JSON.stringify(DEFAULT_RATES)).not.toMatch(/\d{4,6}"/);
  });
});

describe('clock in / out with a personal PIN', () => {
  it('needs the personal PIN (the shared coach PIN is not enough) and maps by first name', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    expect((await s.req('/api/payroll/me')).status).toBe(403);
    expect((await s.req('/api/payroll/clock', { method: 'POST', body: { action: 'in', requestId: 'req-aaaaaa' } })).status).toBe(403);
    const p = await signIn(s, 'milo', '2468');
    const me = await s.req('/api/payroll/me', { personal: p });
    expect(me.status).toBe(200);
    expect(me.json.me.mapped).toBe(true);
    expect(me.json.rate).toEqual({ standardCents: 3000, eventsCents: null });
  });
  it('records a shift, rounds it, and a repeated tap does not double-clock', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    let p = await signIn(s, 'milo', '2468');
    expect((await clockIn(s, p, 'req-in-0001')).status).toBe(200);
    expect((await clockIn(s, p, 'req-in-0001')).json.repeat).toBe(true);
    expect((await clockIn(s, p, 'req-in-0002')).status).toBe(409);
    s.advance(63 * 60_000); // 1h03 -> 1h05 (the 30-minute personal session ran out, so sign in again)
    p = await signIn(s, 'milo', '2468');
    const out = await clockOut(s, p, 'req-out-001');
    expect(out.status).toBe(200);
    expect(out.json.totals).toMatchObject({ roundedMinutes: 65, payCents: 3250 });
    expect(out.json.shifts[0]).toMatchObject({ payType: 'Standard', minutes: 63, roundedMinutes: 65 });
    expect((await clockOut(s, p, 'req-out-001')).json.repeat).toBe(true);
    expect((await clockOut(s, p, 'req-out-002')).status).toBe(409);
  });
  it('Event shifts use the events rate only for Event; Friday Night Fun stays Standard; no events rate = Standard rate', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    await addCoach(s, 'thea', 'Thea', '1357');
    let pe = await signIn(s, 'milo', '2468');
    await clockIn(s, pe, 'req-ev-0001', 'Event');
    s.advance(120 * 60_000);
    pe = await signIn(s, 'milo', '2468');
    expect((await clockOut(s, pe, 'req-ev-0002')).json.totals.payCents).toBe(6000); // Two hours at the standard demo rate.
    let pk = await signIn(s, 'thea', '1357');
    await clockIn(s, pk, 'req-ka-0001', 'Event');
    s.advance(60 * 60_000);
    pk = await signIn(s, 'thea', '1357');
    expect((await clockOut(s, pk, 'req-ka-0002')).json.totals.payCents).toBe(1500);
    expect((await clockIn(s, pk, 'req-ka-0003', 'Bogus')).json.error).toBe('bad_pay_type');
  });
  it('an unmapped coach cannot clock in (no fallback to the "Other" rate)', async () => {
    const s = setup();
    await addCoach(s, 'zed', 'Zed', '2468');
    const p = await signIn(s, 'zed', '2468');
    const r = await clockIn(s, p, 'req-zed-0001');
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('not_mapped');
  });
  it('a coach sees only their own shifts and rate', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    await addCoach(s, 'thea', 'Thea', '1357');
    const pe = await signIn(s, 'milo', '2468');
    await clockIn(s, pe, 'req-ev-0001');
    const pk = await signIn(s, 'thea', '1357');
    const me = await s.req('/api/payroll/me', { personal: pk });
    expect(me.json.shifts).toEqual([]);
    expect(me.json.rate.standardCents).toBe(1500);
    expect(me.text).not.toMatch(/3000|Milo Hartwell|Levi/);
    expect((await s.req('/api/payroll/admin', { personal: pk })).status).toBe(403); // coach session is not admin
  });
});

describe('forgotten clock-out', () => {
  it('is flagged, left out of totals, blocks a new clock-in, and is fixed only by an Admin with a reason', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    const p = await signIn(s, 'milo', '2468');
    await clockIn(s, p, 'req-in-0001');
    s.advance(20 * 3600_000); // next day 11 AM
    const p2 = await signIn(s, 'milo', '2468');
    const me = await s.req('/api/payroll/me?month=2026-11', { personal: p2 });
    expect(me.json.shifts[0].status).toBe('needs_fix');
    expect(me.json.totals.payCents).toBe(0);
    expect((await clockIn(s, p2, 'req-in-0002')).json.error).toBe('needs_fix');
    expect((await clockOut(s, p2, 'req-out-001')).json.error).toBe('needs_fix');
    const admin = s.tok('admin');
    const view = await s.req('/api/payroll/admin?month=2026-11', { coach: admin });
    const sh = view.json.coaches.find((c: any) => c.key === 'milo').shifts[0];
    const fix = { action: 'fixShift', coachKey: 'milo', shiftId: sh.id, fromMonth: '2026-11', inDate: '2026-11-18', inTime: '15:00', outDate: '2026-11-18', outTime: '17:30', payType: 'Standard' };
    expect((await s.req('/api/payroll/admin', { method: 'POST', coach: admin, body: fix })).json.error).toBe('reason_needed');
    expect((await s.req('/api/payroll/admin', { method: 'POST', coach: s.tok('coach'), body: { ...fix, reason: 'x' } })).status).toBe(403);
    const ok = await s.req('/api/payroll/admin', { method: 'POST', coach: admin, body: { ...fix, reason: 'forgot to clock out; left at 5:30' } });
    expect(ok.status).toBe(200);
    const milo = ok.json.coaches.find((c: any) => c.key === 'milo');
    expect(milo.totals).toMatchObject({ roundedMinutes: 150, payCents: 7500 });
    expect(milo.shifts[0].edited).toBe(true);
    expect((await clockIn(s, p2, 'req-in-0003')).status).toBe(200); // can clock in again
  });
  it('bad times are refused (out before in, over 16 hours)', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    const admin = s.tok('admin');
    const add = (o: object) => s.req('/api/payroll/admin', { method: 'POST', coach: admin, body: { action: 'addShift', coachKey: 'milo', reason: 'missed', ...o } });
    expect((await add({ inDate: '2026-11-17', inTime: '17:00', outDate: '2026-11-17', outTime: '16:00' })).json.error).toBe('bad_order');
    expect((await add({ inDate: '2026-11-16', inTime: '01:00', outDate: '2026-11-17', outTime: '23:00' })).json.error).toBe('bad_order');
    expect((await add({ inDate: '2026-11-17', inTime: '25:00', outDate: '2026-11-17', outTime: '16:00' })).json.error).toBe('bad_time');
    const ok = await add({ inDate: '2026-11-17', inTime: '15:00', outDate: '2026-11-17', outTime: '16:02' });
    expect(ok.json.coaches.find((c: any) => c.key === 'milo').totals.roundedMinutes).toBe(60);
  });
});

describe('rates and mapping (Admin only, Admin PIN typed again)', () => {
  it('only an Admin session sees rates; a change needs the Admin PIN; the audit line has no dollar amounts', async () => {
    const s = setup();
    const admin = s.tok('admin');
    expect((await s.req('/api/payroll/admin', { coach: s.tok('coach') })).status).toBe(403);
    const view = await s.req('/api/payroll/admin', { coach: admin });
    expect(view.json.rates.find((r: any) => r.name === 'Renee Vale').standardCents).toBe(2500);
    const save = (pin: string) => s.req('/api/payroll/admin', { method: 'POST', coach: admin, body: { action: 'saveRate', name: 'Renee Vale', standard: '31.50', events: '', currentAdminPin: pin } });
    expect((await save('000000')).json.error).toBe('wrong_admin');
    const ok = await save(ADMIN);
    expect(ok.status).toBe(200);
    expect(ok.json.rates.find((r: any) => r.name === 'Renee Vale')).toMatchObject({ standardCents: 3150, eventsCents: null, custom: true });
    expect(JSON.stringify(ok.json.audit)).not.toMatch(/31|3150/);
    expect((await s.req('/api/payroll/admin', { method: 'POST', coach: admin, body: { action: 'saveRate', name: 'Renee Vale', standard: '900', currentAdminPin: ADMIN } })).json.error).toBe('bad_rate');
  });
  it('an Admin can map a coach to a pay name; the rate change applies to the next shift only', async () => {
    const s = setup();
    await addCoach(s, 'zed', 'Zed', '2468');
    const admin = s.tok('admin');
    const map = await s.req('/api/payroll/admin', { method: 'POST', coach: admin, body: { action: 'setMap', coachKey: 'zed', payName: 'Jamie Elm', currentAdminPin: ADMIN } });
    expect(map.json.coaches.find((c: any) => c.key === 'zed').payName).toBe('Jamie Elm');
    let p = await signIn(s, 'zed', '2468');
    await clockIn(s, p, 'req-zed-0001');
    await s.req('/api/payroll/admin', { method: 'POST', coach: admin, body: { action: 'saveRate', name: 'Jamie Elm', standard: '30', currentAdminPin: ADMIN } });
    s.advance(60 * 60_000);
    p = await signIn(s, 'zed', '2468');
    expect((await clockOut(s, p, 'req-zed-0002')).json.totals.payCents).toBe(2500);
  });
  it('writes nowhere else: no Airtable or other outbound calls during any of it', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    let p = await signIn(s, 'milo', '2468');
    await clockIn(s, p, 'req-in-0001');
    s.advance(3600_000);
    p = await signIn(s, 'milo', '2468');
    await clockOut(s, p, 'req-out-001');
    await s.req('/api/payroll/admin', { coach: s.tok('admin') });
    expect(s.calls).toEqual([]);
    expect(Object.keys(s.cfg)).not.toContain('payrollSheet');
  });
  it('off with MIMA_PAYROLL_CLOCK=0', async () => {
    const s = setup({ MIMA_PAYROLL_CLOCK: '0' });
    expect((await s.req('/api/payroll/admin', { coach: s.tok('admin') })).status).toBe(404);
  });
});
