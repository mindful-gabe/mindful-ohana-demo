// @vitest-environment node
// Authentication and scheduled-job integration against fake Blobs and fake schedule only.
// @ts-expect-error plain .mjs server module
import { PROFILES } from '../server/config.mjs';
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-expect-error server module
import { createSecureHandler, loadSecureConfig, memoryStore, hashPin, signSession } from '../server/secure.mjs';
// @ts-expect-error server module
import { COACH_PINS_KEY } from '../server/coachPins.mjs';
// @ts-expect-error Netlify server module
import { runClockNightly, config as nightlyConfig } from '../netlify/functions/coach-clock-nightly.mjs';
const nowAt = Date.parse('2026-11-24T01:03:00Z');
const env = { AIRTABLE_PROFILE: 'test', AIRTABLE_BASE_ID: PROFILES.test.baseId, AIRTABLE_PAT: 'patFAKEclock.' + 'a'.repeat(64), SESSION_SECRET: 'mock-clock-secret-'.repeat(3), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_ADMIN_PIN_HASH: hashPin('739182'), MIMA_LOCAL_HARNESS: '1', MIMA_CLOCK_V2: '1' };
async function setup(suggest = false) {
  const e = { ...env, MIMA_SUGGEST_PIN_CHANGE: suggest ? '1' : '0' };
  const cfg = loadSecureConfig(e);
  const store = memoryStore();
  await store.set(COACH_PINS_KEY, { coaches: { milo: { first: 'Milo', title: 'Coach', hash: hashPin('5917') }, gabe: { first: 'Gabe', title: 'Head Coach', hash: hashPin('6281') } } });
  const client = { fields: cfg.fields, generatorEnrollments: async () => ({ complete: true, records: [{ fields: { fldDemoeFWHxbNLBq: ['recDemoHqSuoEPqOM'] } }] }), classInfo: async () => new Map([['recDemoHqSuoEPqOM', { name: 'Mon 4pm Samurai Squad', day: 'Monday', active: 'Active' }]]) };
  let time = nowAt;
  const fetchImpl = vi.fn(async () => { throw new Error('Live services forbidden'); });
  const handler = createSecureHandler(cfg, { store, client, now: () => time, fetchImpl });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: time, sub }, e.SESSION_SECRET).token;
  const req = async (path: string, body?: unknown, personal?: string, coach = true) => {
    const response = await handler(new Request(`https://local.invalid${path}`, { method: body ? 'POST' : 'GET', headers: { Origin: 'https://local.invalid', Authorization: `Bearer ${tok('device')}`, ...(coach ? { 'X-Coach-Token': tok('coach') } : {}), ...(personal ? { 'X-Reviewer-Token': personal } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }), { ip: 'local' });
    return { status: response.status, json: await response.json() };
  };
  return { e, cfg, store, client, fetchImpl, req, tok, set: (t: number) => { time = t; } };
}
describe('clock v2 route boundaries', () => {
  it('v1.14.57: coach login asks (Clock in window) and clocks nobody in; after clocking in, a later sign-in shows it', async () => {
    const s = await setup();
    const first = await s.req('/api/auth/coach', { coach: 'milo', pin: '5917' });
    expect(first.status).toBe(200); expect(first.json.clockNotice).toEqual({ kind: 'ask', name: 'Milo' });
    expect(await s.store.get('payroll-open:milo')).toBeNull();
    const inAt = new Date(Date.parse('2026-11-24T01:00:00Z')).toISOString();
    const clocked = await s.req('/api/payroll/clock', { action: 'in', requestId: 'chosen_in', inAt }, first.json.personal.token);
    expect(clocked.status).toBe(200); expect(clocked.json.open.inAt).toBe(inAt);
    const later = await s.req('/api/review/auth', { reviewer: 'milo', pin: '5917', phone: true });
    expect(later.status).toBe(200);
    expect(later.json.clockNotice).toMatchObject({ kind: 'in', already: true, shift: { inAt } });
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });
  it('menu identify does not auto-clock before the requested action (especially Clock out)', async () => {
    const s = await setup();
    const r = await s.req('/api/review/auth', { reviewer: 'milo', pin: '5917', phone: true, clockAction: 'out' });
    expect(r.status).toBe(200); expect(r.json.clockNotice).toBeNull();
    expect(await s.store.get('payroll-open:milo')).toBeNull();
    const out = await s.req('/api/payroll/clock', { action: 'out', requestId: 'out_empty' }, r.json.token);
    expect(out.status).toBe(409); expect(out.json.error).toBe('not_in');
  });
  it('summary contains name/type only; mine requires identity and never returns another coach’s details', async () => {
    const s = await setup(true);
    await s.req('/api/auth/coach', { coach: 'milo', pin: '5917' });
    // v1.14.37 (Gabe 5:17 PM, numbers only): there is no letters "starting PIN" any more, so a number-PIN sign-in never
    // raises the "choose your own passcode" reminder
    const summary = await s.req('/api/notifications');
    expect(summary.status).toBe(200); expect(summary.json.items).toEqual([]);
    expect((await s.req('/api/notifications?mine=1')).status).toBe(403);
    expect((await s.req('/api/notifications', undefined, undefined, false)).status).toBe(403);
    expect((await s.req('/api/notifications?mine=1', undefined, s.tok('reviewer', 'gabe'))).json.items).toEqual([]);
    expect((await s.req('/api/notifications?mine=1', undefined, s.tok('reviewer', 'milo'))).json.items).toEqual([]);
  });
  it('flag OFF or ON: no reminder for a number PIN; changing the PIN still works', async () => {
    const off = await setup(); await off.req('/api/auth/coach', { coach: 'milo', pin: '5917' });
    expect((await off.req('/api/notifications')).json.items).toEqual([]);
    const on = await setup(true); await on.req('/api/auth/coach', { coach: 'milo', pin: '5917' });
    expect((await on.req('/api/notifications')).json.items).toEqual([]);
    const changed = await on.req('/api/auth/coach-pin', { coach: 'milo', currentPin: '5917', newPin: '2946', confirmPin: '2946' });
    expect(changed.status).toBe(200);
    expect((await on.req('/api/notifications')).json.items).toEqual([]);
  });
  it('scheduled function shares the ledger, closes without a client request, and is flag gated', async () => {
    const s = await setup(); const login = await s.req('/api/auth/coach', { coach: 'milo', pin: '5917' });
    // v1.14.57: sign-in no longer clocks in; the coach clocks in from the Clock in window
    expect((await s.req('/api/payroll/clock', { action: 'in', requestId: 'night_in' }, login.json.personal.token)).status).toBe(200);
    const deps = { store: s.store, client: s.client, now: () => Date.parse('2026-11-24T09:55:00Z'), fetchImpl: s.fetchImpl };
    await runClockNightly({ ...s.e, MIMA_CLOCK_V2: '0' }, deps);
    expect(await s.store.get('payroll-open:milo')).not.toBeNull();
    await runClockNightly(s.e, deps);
    expect(await s.store.get('payroll-open:milo')).toBeNull();
    expect((await s.store.get('payroll-shifts:milo:2026-11')).shifts[0]).toMatchObject({ outAt: '2026-11-24T03:10:00.000Z', clock_out_method: 'auto_end_of_night', needs_review: true });
    expect(nightlyConfig.schedule).toBe('55 9 * * *');
    expect(s.fetchImpl).not.toHaveBeenCalled();
  });
  it('new routes and payroll transports add no attendance writes or raw form submission', () => {
    const sources = ['server/clockV2.mjs', 'server/payrollSync.mjs', 'server/notifications.mjs', 'netlify/functions/coach-clock-nightly.mjs'].map((p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8')).join('\n');
    expect(sources).not.toMatch(/patchAttendance|attendance_code|formResponse/);
  });
});
