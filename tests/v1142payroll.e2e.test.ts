// End-to-end checks of clock-in, clock-out and My hours with demo rates and mocked external services.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { DEFAULT_RATES, roundMinutes, payCents, paidMinutes, MIN_SHIFT_MINUTES, zonedToMs, monthOf } from '../server/payrollClock.mjs';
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


const hst = (d: string, t: string) => zonedToMs(d, t, 'Pacific/Honolulu');
type Setup = ReturnType<typeof setup>;
async function pair(s: Setup, key: string, pin: string, inMs: number, durMs: number, tag: string, payType?: string) {
  s.setNow(inMs);
  let p = await signIn(s, key, pin);
  expect((await clockIn(s, p, `req-in-${tag}`, payType)).status).toBe(200);
  s.advance(durMs);
  p = await signIn(s, key, pin);
  const out = await clockOut(s, p, `req-out-${tag}`);
  expect(out.status).toBe(200);
  return { p, out: out.json };
}
async function shift(inMs: number, durMs: number) {
  const s = setup();
  await addCoach(s, 'milo', 'Milo', '2468');
  const r = await pair(s, 'milo', '2468', inMs, durMs, 'a0001');
  return { s, ...r };
}
const MIN = 60_000;

describe('pay calculation rules', () => {
  it('nearest 5 minutes (halves up), then at least 15 for a counted shift; no rate = $0', () => {
    expect(MIN_SHIFT_MINUTES).toBe(15);
    expect([0, 2, 7, 12.4, 17.4, 17.5, 62.5, 63].map(paidMinutes)).toEqual([15, 15, 15, 15, 15, 20, 65, 65]);
    expect(roundMinutes(7)).toBe(5);
    expect(payCents(15, 3000)).toBe(750);
    expect(payCents(60, null)).toBe(0);
  });
  it('default demo rates and event fallback', () => {
    expect(DEFAULT_RATES['Milo Hartwell']).toEqual({ standard: 3000, events: null });
    expect(DEFAULT_RATES['Thea Brook']).toEqual({ standard: 1500, events: null });
    expect(DEFAULT_RATES['Renee Vale']).toEqual({ standard: 2500, events: null });
    expect(DEFAULT_RATES['Gabe']).toEqual({ standard: null, events: null });
  });
});

describe('v1.14.2 payroll end-to-end (mocks)', () => {
  it('a shift over midnight counts in the month it STARTED (HST); nothing goes out', async () => {
    const { s, p } = await shift(hst('2026-11-30', '23:50'), 30 * MIN);
    const nov = await s.req('/api/payroll/me?month=2026-11', { personal: p });
    const dec = await s.req('/api/payroll/me?month=2026-12', { personal: p });
    expect(nov.json.totals).toMatchObject({ roundedMinutes: 30, payCents: 1500, shifts: 1 });
    expect(dec.json.totals).toMatchObject({ roundedMinutes: 0, payCents: 0, shifts: 0 });
    expect(nov.json).toMatchObject({ roundMinutes: 5, minShiftMinutes: 15 });
    expect(s.calls).toHaveLength(0);
  });
  it('rounds 62.5 minutes to 65 and applies the 15-minute minimum to 7-minute and 2-minute shifts', async () => {
    expect((await shift(hst('2026-11-18', '15:00'), 62.5 * MIN)).out.shifts[0]).toMatchObject({ roundedMinutes: 65, payCents: 3250, minimumApplied: false });
    expect((await shift(hst('2026-11-18', '15:00'), 7 * MIN)).out.shifts[0]).toMatchObject({ minutes: 7, roundedMinutes: 15, payCents: 750, minimumApplied: true });
    const tiny = (await shift(hst('2026-11-18', '15:00'), 2 * MIN)).out;
    expect(tiny.shifts[0]).toMatchObject({ roundedMinutes: 15, payCents: 750, status: 'done', minimumApplied: true });
    expect((await shift(hst('2026-11-18', '15:00'), 17.5 * MIN)).out.shifts[0]).toMatchObject({ roundedMinutes: 20, payCents: 1000 });
  });
  it("rounds each of Thea's two shifts separately after a break", async () => {
    const s = setup();
    await addCoach(s, 'thea', 'Thea', '1357');
    // Thursday 19 Nov 2026: 2:28 PM -> 4:02 PM (94 min -> 95), break 4:02 -> 5:02, 5:02 PM -> 7:33 PM (151 min -> 150).
    await pair(s, 'thea', '1357', hst('2026-11-19', '14:28'), 94 * MIN, 'k0001');
    const { out } = await pair(s, 'thea', '1357', hst('2026-11-19', '17:02'), 151 * MIN, 'k0002');
    expect(out.shifts).toHaveLength(2);
    expect(out.shifts.map((x: { roundedMinutes: number }) => x.roundedMinutes)).toEqual([150, 95]); // newest first
    expect(out.totals).toMatchObject({ roundedMinutes: 245, payCents: 6125, shifts: 2 });
    expect(out.open).toBeNull();
    expect(s.calls).toHaveLength(0);
  });
  it('the 15-minute minimum is per in/out pair (a quick 10-minute pair after a break is paid as 15)', async () => {
    const s = setup();
    await addCoach(s, 'thea', 'Thea', '1357');
    await pair(s, 'thea', '1357', hst('2026-11-19', '15:00'), 60 * MIN, 'k1001');
    const { out } = await pair(s, 'thea', '1357', hst('2026-11-19', '17:00'), 10 * MIN, 'k1002');
    expect(out.totals).toMatchObject({ roundedMinutes: 75, payCents: 1875, shifts: 2 });
  });
  it('Milo uses the standard rate for Friday Night Fun and for an event without a separate rate', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    const me0 = await s.req('/api/payroll/me', { personal: await signIn(s, 'milo', '2468') });
    expect(me0.json.rate).toEqual({ standardCents: 3000, eventsCents: null }); // the iPad hides the Event chip
    // Friday 20 Nov 2026, 6:00 -> 9:00 PM.
    const fnf = await pair(s, 'milo', '2468', hst('2026-11-20', '18:00'), 180 * MIN, 'e0001');
    expect(fnf.out.shifts[0]).toMatchObject({ payType: 'Standard', rateCents: 3000, payCents: 9000 });
    const ev = await pair(s, 'milo', '2468', hst('2026-11-21', '18:00'), 60 * MIN, 'e0002', 'Event');
    expect(ev.out.shifts[0]).toMatchObject({ payType: 'Event', rateCents: 3000, payCents: 3000 });
  });
  it('Gabe clocks in with no rate: hours are recorded, pay is $0, and the rate reads "none"', async () => {
    const s = setup();
    await addCoach(s, 'gabe', 'Gabe', '8642');
    const { out } = await pair(s, 'gabe', '8642', hst('2026-11-18', '15:00'), 125 * MIN, 'g0001');
    expect(out.me.mapped).toBe(true);
    expect(out.rate).toEqual({ standardCents: null, eventsCents: null });
    expect(out.shifts[0]).toMatchObject({ roundedMinutes: 125, rateCents: null, payCents: 0, counted: true });
    expect(out.totals).toMatchObject({ roundedMinutes: 125, payCents: 0, shifts: 1 });
  });
  it('an Admin can read Renee’s demo rate without calling external services', async () => {
    const s = setup();
    const adm = await s.req('/api/payroll/admin?month=2026-11', { coach: s.tok('admin') });
    expect(adm.status).toBe(200);
    expect(adm.json.rates.find((r: { name: string }) => r.name === 'Renee Vale')).toMatchObject({ standardCents: 2500, eventsCents: null });
    expect(adm.json.rates.find((r: { name: string }) => r.name === 'Gabe')).toMatchObject({ standardCents: null });
    expect(adm.json.minShiftMinutes).toBe(15);
    expect(s.calls).toHaveLength(0);
  });
  it('14 hours exactly can still be clocked out; 14 h 1 min is "needs a fix" (Admin only); clock out with nothing open is refused', async () => {
    const ok = await shift(hst('2026-11-18', '06:00'), 14 * 3600_000);
    expect(ok.out.shifts[0]).toMatchObject({ minutes: 840, roundedMinutes: 840 });
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    s.setNow(hst('2026-11-18', '06:00'));
    let p = await signIn(s, 'milo', '2468');
    await clockIn(s, p, 'req-in-late1');
    s.advance(14 * 3600_000 + MIN);
    p = await signIn(s, 'milo', '2468');
    const late = await clockOut(s, p, 'req-out-late1');
    expect(late.status).toBe(409);
    expect(late.json.error).toBe('needs_fix');
    const s2 = setup();
    await addCoach(s2, 'milo', 'Milo', '2468');
    const r = await clockOut(s2, await signIn(s2, 'milo', '2468'), 'req-out-x01');
    expect(r.status).toBe(409);
    expect(r.json.error).toBe('not_in');
  });
});
