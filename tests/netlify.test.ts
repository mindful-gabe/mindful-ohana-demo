// v1.5.3 Netlify launch: server core (PIN hashes, sessions, lockout, allowlist) and the
// production client adapter. No network: a fake Airtable fetch records every upstream call.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID, PROFILES } from '../server/config.mjs';
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, parsePinHash, verifyPin, signSession, verifySession, loadSecureConfig, createSecureHandler, memoryStore, createLockout, LOCKOUT, sessionExpiry } from '../server/secure.mjs';
import { hstEndOfDay } from '../src/lib/hstDay';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script module
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';
// @ts-expect-error plain .mjs server module
import { headersFile } from '../server/siteHeaders.mjs';
import { createProductionApi, SESSION_LOST_EVENT } from '../src/api/impl.production';
import { ApiError } from '../src/api/contract';
import type { HttpProxyAdapter } from '../src/api/http/httpAdapter';

const PIN = '4321';
const H = hashPin(PIN);
const env = {
  AIRTABLE_PAT: 'patFAKEunitTest001.' + 'a'.repeat(64),
  SESSION_SECRET: 's'.repeat(48),
  MIMA_STUDIO_PIN_HASH: H,
  MIMA_COACH_PIN_HASH: hashPin('5555'),
  MIMA_LOCAL_HARNESS: '1',
};
const noWait = (fn: () => unknown) => Promise.resolve().then(fn);

function setup(now = () => Date.now()) {
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg);
  const client = createAirtableClient(cfg, { fetchImpl: fake.fetch, limiter: noWait });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now });
  const req = (method: string, p: string, { body, token, origin = 'http://x.test' }: { body?: unknown; token?: string; origin?: string | null } = {}) => {
    const headers: Record<string, string> = {};
    if (origin) headers.Origin = origin;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    return h(new Request('http://x.test' + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { ip: '9.9.9.9' });
  };
  return { cfg, fake, req };
}

describe('PIN hashes', () => {
  it('salted scrypt, verified in constant time; malformed input never matches', () => {
    expect(H).toMatch(/^scrypt:32768:8:1:/);
    expect(hashPin(PIN)).not.toBe(H); // random salt
    const p = parsePinHash(H);
    expect(verifyPin(PIN, p)).toBe(true);
    expect(verifyPin('4322', p)).toBe(false);
    expect(verifyPin('', p)).toBe(false);
    expect(verifyPin(undefined, p)).toBe(false);
    expect(verifyPin(PIN, null)).toBe(false);
    expect(parsePinHash('sha256$abc')).toBeNull();
  });
});

describe('sessions', () => {
  it('signed, expiring, role-capped, tamper-proof', () => {
    const s = signSession({ role: 'device', gymId: 'g' }, env.SESSION_SECRET);
    expect(verifySession(s.token, env.SESSION_SECRET, { gymId: 'g' })).toMatchObject({ r: 'device' });
    expect(verifySession(s.token, env.SESSION_SECRET, { gymId: 'other' })).toBeNull();
    expect(verifySession(s.token, 'x'.repeat(48))).toBeNull();
    expect(verifySession(s.token, env.SESSION_SECRET, { now: s.expiresAt + 1 })).toBeNull();
    const c = signSession({ role: 'coach', gymId: 'g' }, env.SESSION_SECRET);
    expect(c.expiresAt - Date.now()).toBeLessThanOrEqual(10 * 60_000 + 50);
    expect(verifySession(signSession({ role: 'coach', gymId: 'g', ttlMs: 3600_000 }, env.SESSION_SECRET).token, env.SESSION_SECRET)).toBeNull();
  });
});

describe('session expiry: end of the HST day (Gabe, 15 Nov 2026)', () => {
  const hst = (iso: string) => Date.parse(`${iso}-10:00`);
  it('issued at 6:00 AM HST expires at 11:59:59 PM HST the same day', () => {
    const now = hst('2026-11-16T06:00:00');
    const s = signSession({ role: 'device', gymId: 'g', now }, env.SESSION_SECRET);
    expect(s.expiresAt).toBe(hst('2026-11-16T23:59:59'));
    expect(verifySession(s.token, env.SESSION_SECRET, { now: hst('2026-11-16T23:59:58') })).not.toBeNull();
    expect(verifySession(s.token, env.SESSION_SECRET, { now: hst('2026-11-16T23:59:59') })).toBeNull();
  });
  it('issued at 11:58 PM HST expires within 2 minutes, never past midnight', () => {
    const now = hst('2026-11-16T23:58:00');
    const s = signSession({ role: 'device', gymId: 'g', now }, env.SESSION_SECRET);
    expect(s.expiresAt - now).toBeGreaterThan(0);
    expect(s.expiresAt - now).toBeLessThanOrEqual(2 * 60_000);
    expect(sessionExpiry('device', hst('2026-11-16T23:59:59.500'))).toBe(hst('2026-11-17T00:00:00'));
    expect(sessionExpiry('coach', hst('2026-11-16T23:55:00'))).toBe(hst('2026-11-16T23:59:59'));
    expect(sessionExpiry('coach', hst('2026-11-16T09:00:00'))).toBe(hst('2026-11-16T09:10:00'));
  });
  it('a token presented at 00:00:01 HST the next day gets 401', async () => {
    let t = hst('2026-11-16T06:00:00');
    const { req } = setup(() => t);
    const { token } = await (await req('POST', '/api/auth', { body: { pin: PIN, role: 'studio' } })).json();
    expect((await req('GET', '/api/roster?date=2026-11-16', { token })).status).toBe(200);
    t = hst('2026-11-16T23:59:58');
    expect((await req('GET', '/api/roster?date=2026-11-16', { token })).status).toBe(200);
    t = hst('2026-11-17T00:00:01');
    const r = await req('GET', '/api/roster?date=2026-11-17', { token });
    expect(r.status).toBe(401);
    expect(await r.text()).toBe('{"error":"unauthorized"}');
    t = hst('2026-11-17T00:00:01');
    expect((await req('PATCH', '/api/attendance/recDemoRWluMXfUsr', { token, body: { present: true } })).status).toBe(401);
  });
  it('a forged exp still gets 401 (re-signed past midnight, or edited without the secret)', async () => {
    let t = hst('2026-11-16T06:00:00');
    const { req } = setup(() => t);
    const { token } = await (await req('POST', '/api/auth', { body: { pin: PIN, role: 'studio' } })).json();
    const [v, body, sig] = token.split('.');
    const p = JSON.parse(Buffer.from(body, 'base64url').toString());
    const edited = `${v}.${Buffer.from(JSON.stringify({ ...p, exp: p.exp + 86400_000 })).toString('base64url')}.${sig}`;
    t = hst('2026-11-17T08:00:00');
    expect((await req('GET', '/api/roster?date=2026-11-17', { token: edited })).status).toBe(401);
    // Even signed with the real secret, an exp past midnight HST of the issue day is refused.
    const longOne = signSession({ role: 'device', gymId: 'mima-honolulu', now: hst('2026-11-16T06:00:00'), ttlMs: 30 * 3600_000 }, env.SESSION_SECRET).token;
    expect((await req('GET', '/api/roster?date=2026-11-17', { token: longOne })).status).toBe(401);
    t = hst('2026-11-16T07:00:00');
    expect((await req('GET', '/api/roster?date=2026-11-16', { token: longOne })).status).toBe(401);
  });
  it('the iPad mirrors the same end of day for its auto-lock', () => {
    expect(hstEndOfDay(hst('2026-11-16T06:00:00'))).toBe(hst('2026-11-16T23:59:59'));
    expect(hstEndOfDay(hst('2026-11-17T00:00:01'))).toBe(hst('2026-11-17T23:59:59'));
  });
});

describe('lockout', () => {
  it('v1.14.27: 5 wrong PINs lock the IP for 2 min (no doubling); other IPs unaffected', async () => {
    let t = 1_000_000;
    const lo = createLockout(memoryStore(), 's'.repeat(40), { now: () => t });
    for (let i = 0; i < LOCKOUT.maxFails; i++) await lo.fail('1.1.1.1');
    expect(await lo.locked('1.1.1.1')).toBe(true);
    expect(await lo.locked('2.2.2.2')).toBe(false);
    expect(LOCKOUT.baseLockMs).toBe(2 * 60_000);
    t += LOCKOUT.baseLockMs + 1;
    expect(await lo.locked('1.1.1.1')).toBe(false);
    for (let i = 0; i < LOCKOUT.maxFails; i++) await lo.fail('1.1.1.1');
    t += LOCKOUT.baseLockMs + 1;
    expect(await lo.locked('1.1.1.1')).toBe(false); // the second lock is 2 minutes too
  });
});

describe('handler allowlist', () => {
  it('auth -> roster -> Present/Absent only; everything else refused with a generic body', async () => {
    const { fake, req } = setup();
    expect((await req('GET', '/api/roster?date=2026-11-16')).status).toBe(401);
    const bad = await req('POST', '/api/auth', { body: { pin: '0000', role: 'studio' } });
    expect(bad.status).toBe(401);
    expect(await bad.text()).toBe('{"error":"unauthorized"}');
    const ok = await req('POST', '/api/auth', { body: { pin: PIN, role: 'studio' } });
    const { token } = await ok.json();
    expect((await req('GET', '/api/roster?date=2026-11-16', { token })).status).toBe(200);
    expect((await req('PATCH', '/api/attendance/recDemoRWluMXfUsr', { token, body: { absent: true } })).status).toBe(200);
    const before = fake.calls.length;
    for (const body of [{ fldDemoDlyHcBZZkA: 'P' }, { attendance_code: 'P' }, { notes: 'x' }, { present: 1 }]) {
      const r = await req('PATCH', '/api/attendance/recDemoRWluMXfUsr', { token, body });
      expect(r.status).toBe(403);
      expect(await r.text()).toBe('{"error":"forbidden"}');
    }
    expect((await req('DELETE', '/api/attendance/recDemoRWluMXfUsr', { token })).status).toBe(405);
    // v1.7.0: POST /api/attendance exists (coach walk-in) but needs a coach session; no Airtable call without it.
    expect((await req('POST', '/api/attendance', { token, body: {} })).status).toBe(403);
    expect((await req('GET', '/api/roster?date=2026-11-16', { token, origin: 'https://evil.example' })).status).toBe(403);
    expect(fake.calls.length).toBe(before);
    const w = fake.calls.find((c: { method: string }) => c.method === 'PATCH');
    expect(Object.keys(w.body.fields).sort()).toEqual(['fldDemoRJZCnyniBR', 'fldDemokyOGSvrdpy']);
  });
  it('config: production pinned to the live base + table; test pinned to TEST', () => {
    expect(loadSecureConfig(env)).toMatchObject({ profile: 'production', baseId: 'appDemohSDeqkOvhL', table: 'tblDemoBtlcYXsjdg', fields: { absent: 'fldDemokyOGSvrdpy' } });
    expect(() => loadSecureConfig({ ...env, AIRTABLE_BASE_ID: PROFILES.test.baseId })).toThrow();
    expect(() => loadSecureConfig({ ...env, AIRTABLE_PROFILE: 'test', AIRTABLE_BASE_ID: LIVE_BASE_ID })).toThrow();
    expect(loadSecureConfig({ ...env, AIRTABLE_PROFILE: 'test' }).baseId).toBe('appDemoQQnVtsJJwI');
    expect(JSON.stringify(loadSecureConfig(env))).not.toContain(env.AIRTABLE_PAT);
    expect(JSON.stringify(loadSecureConfig(env))).not.toContain(env.SESSION_SECRET);
  });
  it('_headers carries the security headers', () => {
    const f = headersFile();
    for (const k of ["frame-ancestors 'none'", 'Strict-Transport-Security', 'X-Frame-Options: DENY', 'X-Content-Type-Options: nosniff', 'Referrer-Policy: no-referrer', "connect-src 'self' https://*.airtableusercontent.com"]) expect(f).toContain(k);
  });
});

describe('production client adapter', () => {
  const http = (over: Partial<Record<'auth' | 'getRoster' | 'patchAttendance', unknown>>) => ({ gymId: 'g', ...over }) as unknown as HttpProxyAdapter;
  it('only auth / roster / Present-Absent reach the server; the rest is off', async () => {
    const patch = vi.fn().mockResolvedValue({});
    const api = createProductionApi(http({ patchAttendance: patch }));
    // v1.7.4: Coach view data is now a read-only call, but never without the coach session.
    await expect(api.getCoachDetail('x')).rejects.toMatchObject({ status: 403 });
    await expect(api.getMembership('x')).rejects.toMatchObject({ status: 501 });
    await expect(api.addToRoster({} as never)).rejects.toMatchObject({ status: 501 });
    await expect(api.patchAttendance('rec1', { recordCoachNote: 'x' } as never)).rejects.toMatchObject({ status: 403 });
    await api.patchAttendance('rec1', { present: true, absent: false });
    expect(patch).toHaveBeenCalledTimes(1);
  });
  it('a 401 on a read/write locks the iPad and keeps the write retryable; auth errors are friendly', async () => {
    const api = createProductionApi(http({ getRoster: () => Promise.reject(new ApiError(401, 'unauthorized', 'x')), auth: () => Promise.reject(new ApiError(429, 'too_many_requests', 'x')) }));
    const g = globalThis as unknown as { window?: EventTarget };
    if (!g.window) g.window = new EventTarget();
    const lost = vi.fn();
    g.window.addEventListener(SESSION_LOST_EVENT, lost);
    const e = await api.getRoster('2026-11-16').catch((x) => x);
    expect(lost).toHaveBeenCalled();
    expect(e.retryable).toBe(true);
    await expect(api.auth('1', 'studio')).rejects.toMatchObject({ status: 429, message: expect.stringMatching(/Too many tries/) });
  });
});
