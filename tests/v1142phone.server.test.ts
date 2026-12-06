// v1.14.2 (Gabe t314u): server side of the phone sign-in. Made-up PINs; no outbound calls.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession, verifySession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';

const ADMIN = '739182';
const SECRET = 's'.repeat(48);
function setup() {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEphone.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID };
  const cfg = loadSecureConfig(e);
  let t = Date.parse('2026-11-19T01:00:00Z');
  const calls: string[] = [];
  const fetchImpl = async () => { throw new Error('must not call out'); };
  const client = createAirtableClient(cfg, { fetchImpl: ((...a: unknown[]) => (calls.push(String(a[0])), fetchImpl())) as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const store = memoryStore();
  const h = createSecureHandler(cfg, { client, store, now: () => t, fetchImpl: fetchImpl as never, log: () => {} });
  const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: t }, SECRET).token;
  const req = async (path: string, o: { method?: string; body?: unknown; coach?: string | null; personal?: string | null } = {}) => {
    const r = await h(new Request(`http://x.test${path}`, { method: o.method || 'GET', headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, ...(o.coach ? { 'X-Coach-Token': o.coach } : {}), ...(o.personal ? { 'X-Reviewer-Token': o.personal } : {}), ...(o.body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: o.body !== undefined ? JSON.stringify(o.body) : undefined }));
    const text = await r.text();
    return { status: r.status, json: text ? JSON.parse(text) : null };
  };
  return { cfg, req, tok, calls, store, advance: (ms: number) => (t += ms), now: () => t };
}
async function addCoach(s: ReturnType<typeof setup>, key: string, first: string, pin: string) {
  const r = await s.req('/api/admin/coaches', { method: 'POST', coach: s.tok('admin'), body: { action: 'save', key, first, title: 'Coach', newPin: pin, confirmPin: pin, currentAdminPin: ADMIN } });
  expect(r.status).toBe(200);
}

describe('v1.14.2 phone sign-in (server)', () => {
  it('{ phone: true } returns a coach session that carries the coach; without it, the reply is unchanged (iPad)', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    const ipad = await s.req('/api/review/auth', { method: 'POST', body: { reviewer: 'milo', pin: '2468' } });
    expect(ipad.status).toBe(200);
    expect(ipad.json.coach).toBeUndefined();
    const phone = await s.req('/api/review/auth', { method: 'POST', body: { reviewer: 'milo', pin: '2468', phone: true } });
    expect(phone.status).toBe(200);
    expect(phone.json.reviewer.key).toBe('milo');
    expect(phone.json.coach.role).toBe('coach');
    const c = verifySession(phone.json.coach.token, SECRET, { now: s.now(), gymId: s.cfg.gymId });
    expect(c).toMatchObject({ r: 'coach', s: 'milo' });
    // The coach session works where the shared coach PIN's session does (renewal), and the personal session works for clock-in reads.
    expect((await s.req('/api/payroll/me', { personal: phone.json.token })).status).toBe(200);
    expect(s.calls).toHaveLength(0);
  });
  it('a wrong PIN gets nothing; phone must be exactly true', async () => {
    const s = setup();
    await addCoach(s, 'milo', 'Milo', '2468');
    const bad = await s.req('/api/review/auth', { method: 'POST', body: { reviewer: 'milo', pin: '1111', phone: true } });
    expect(bad.status).toBe(401);
    expect(bad.json?.coach).toBeUndefined();
    expect((await s.req('/api/review/auth', { method: 'POST', body: { reviewer: 'milo', pin: '2468', phone: 'yes' } })).status).toBe(400);
  });
  it('renewing a phone coach session keeps the coach and renews the personal session; a shared-PIN session gets no person', async () => {
    const s2 = setup();
    await addCoach(s2, 'milo', 'Milo', '2468');
    const p2 = (await s2.req('/api/review/auth', { method: 'POST', body: { reviewer: 'milo', pin: '2468', phone: true } })).json;
    s2.advance(5 * 60_000);
    const r = await s2.req('/api/session/refresh', { method: 'POST', body: {}, coach: p2.coach.token });
    expect(r.status).toBe(200);
    expect(verifySession(r.json.token, SECRET, { now: s2.now(), gymId: s2.cfg.gymId })).toMatchObject({ r: 'coach', s: 'milo' });
    expect(r.json.reviewer.reviewer.key).toBe('milo');
    expect(r.json.reviewer.expiresAt).toBeGreaterThan(p2.expiresAt);
    expect((await s2.req('/api/payroll/me', { personal: r.json.reviewer.token })).status).toBe(200);
    const shared = await s2.req('/api/session/refresh', { method: 'POST', body: {}, coach: s2.tok('coach') });
    expect(shared.status).toBe(200);
    expect(shared.json.reviewer).toBeUndefined();
  });
});
