// v1.14.43 (CALAHR 23 Nov C): one sign-in. Gabe / Renee's personal session opens Office with no second PIN; nobody else does,
// and these calls never count toward the lockout. PINs here are random per run (never real values).
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { trivialPin } from '../server/coachPins.mjs';

const SECRET = 's'.repeat(48);
function pins(n: number): string[] {
  const out = new Set<string>();
  while (out.size < n) {
    const p = String(1000 + Math.floor(Math.random() * 9000));
    if (!trivialPin(p)) out.add(p);
  }
  return [...out];
}
function setup() {
  const [studio, coach, gabe, renee, milo] = pins(5);
  const env: Record<string, string> = {
    AIRTABLE_PAT: 'patFAKEunitTestC.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin(studio), MIMA_COACH_PIN_HASH: hashPin(coach),
    MIMA_ADMIN_PIN_HASH: hashPin(String(100000 + Math.floor(Math.random() * 900000))), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'production', MIMA_ADMIN_PINS: '1',
    MIMA_ADMIN_PEOPLE: 'gabe,renee', MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,renee:Office:Renee,milo:Coach:Milo',
    MIMA_REVIEWER_GABE_PIN_HASH: hashPin(gabe), MIMA_REVIEWER_RENEE_PIN_HASH: hashPin(renee), MIMA_REVIEWER_MILO_PIN_HASH: hashPin(milo),
  };
  const cfg = loadSecureConfig(env);
  const h = createSecureHandler(cfg, { store: memoryStore(), now: () => Date.parse('2026-11-23T20:00:00Z'), log: () => {} });
  const tok = (role: string, sub?: string) => signSession({ role, gymId: cfg.gymId, now: Date.parse('2026-11-23T20:00:00Z'), ...(sub ? { sub } : {}) }, SECRET).token;
  const call = async (body: unknown, headers: Record<string, string> = {}) => {
    const res = await h(new Request('http://x.test/api/auth', { method: 'POST', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', 'X-Mima-Device': 'cdevicecdevice0001', ...headers }, body: JSON.stringify(body) }), { ip: '5.6.7.8' });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { call, tok, p: { gabe } };
}

describe('C: Office from the sign-in session', () => {
  it('Gabe and Renee signed in: an Admin session for them, no PIN', async () => {
    const s = setup();
    for (const who of ['gabe', 'renee']) {
      const r = await s.call({ role: 'admin', fromSession: true }, { Authorization: `Bearer ${s.tok('device')}`, 'X-Reviewer-Token': s.tok('reviewer', who) });
      expect(r.status).toBe(200);
      expect(r.body.role).toBe('admin');
      expect(r.body.who.key).toBe(who);
    }
  });
  it('Milo, nobody signed in, a forged token, or no device session: refused', async () => {
    const s = setup();
    const dev = { Authorization: `Bearer ${s.tok('device')}` };
    expect((await s.call({ role: 'admin', fromSession: true }, { ...dev, 'X-Reviewer-Token': s.tok('reviewer', 'milo') })).status).toBe(401);
    expect((await s.call({ role: 'admin', fromSession: true }, dev)).status).toBe(401);
    expect((await s.call({ role: 'admin', fromSession: true }, { ...dev, 'X-Reviewer-Token': s.tok('reviewer', 'gabe').slice(0, -3) + 'abc' })).status).toBe(401);
    expect((await s.call({ role: 'admin', fromSession: true }, { 'X-Reviewer-Token': s.tok('reviewer', 'gabe') })).status).toBe(401);
    // a coach session is not a personal session
    expect((await s.call({ role: 'admin', fromSession: true }, { ...dev, 'X-Reviewer-Token': s.tok('coach', 'gabe') })).status).toBe(401);
    // with a PIN attached it is a bad request, never a PIN check
    expect((await s.call({ role: 'admin', fromSession: true, pin: s.p.gabe }, { ...dev, 'X-Reviewer-Token': s.tok('reviewer', 'gabe') })).status).toBe(400);
  });
  it('refusals never lock the device: Gabe still signs in with his PIN afterwards', async () => {
    const s = setup();
    const dev = { Authorization: `Bearer ${s.tok('device')}` };
    for (let i = 0; i < 8; i++) await s.call({ role: 'admin', fromSession: true }, dev);
    const r = await s.call({ role: 'admin', pin: s.p.gabe }, dev);
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('admin');
  });
});
