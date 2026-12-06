// v1.14.13 (Gabe: "tired of entering codes"): trusted devices. A code once per device, ever; the trust token is traded for
// the SAME short sessions as before, so every write route keeps its checks. Throwaway PINs; no Airtable write.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-21T20:00:00Z');
function setup(extra: Record<string, string> = {}) {
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTestTRUST.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'),
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), MIMA_REVIEWER_MILO_PIN_HASH: hashPin('3746'), ...extra,
  };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: [] });
  const store = memoryStore();
  const logs: string[] = [];
  let t = NOW;
  const h = createSecureHandler(cfg, { client: createAirtableClient(cfg, { fetchImpl: fake.fetch }), store, now: () => t, log: (s: string) => logs.push(String(s)) });
  const call = async (path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await h(new Request(`http://x.test${path}`, { method: 'POST', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body ?? {}) }), { ip: '5.5.5.5' });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { call, store, logs, setNow: (ms: number) => (t = ms), cfg, env };
}

describe('v1.14.13 trusted device (studio passcode once, ever)', () => {
  it('remember -> a trust token; trading it gives today\'s device session, on later days too, with no passcode', async () => {
    const s = setup();
    const a = await s.call('/api/auth', { pin: '4321', role: 'studio', remember: true });
    expect(a.status).toBe(200);
    expect(a.body.trust).toMatch(/^t1\./);
    const nextWeek = NOW + 7 * 86_400_000;
    s.setNow(nextWeek);
    const d = await s.call('/api/auth/trusted', { trust: a.body.trust });
    expect(d.status).toBe(200);
    expect(d.body.role).toBe('device');
    expect(d.body.expiresAt).toBeGreaterThan(nextWeek);
    expect(d.body.expiresAt - nextWeek).toBeLessThanOrEqual(24 * 3600_000); // still the normal end-of-day session
  });
  it('no remember -> no token (the old behaviour); a wrong passcode never gives one', async () => {
    const s = setup();
    expect((await s.call('/api/auth', { pin: '4321', role: 'studio' })).body.trust).toBeUndefined();
    const bad = await s.call('/api/auth', { pin: '0000', role: 'studio', remember: true });
    expect(bad.status).toBe(401);
    expect(bad.body.trust).toBeUndefined();
  });
  it('refuses forged, edited, foreign-secret and coach-kind tokens; sign-out revokes', async () => {
    const s = setup();
    const tok = (await s.call('/api/auth', { pin: '4321', role: 'studio', remember: true })).body.trust as string;
    const [p, body, sig] = tok.split('.');
    expect((await s.call('/api/auth/trusted', { trust: `${p}.${body}.${'A'.repeat(43)}` })).status).toBe(401);
    expect((await s.call('/api/auth/trusted', { trust: `${p}.${Buffer.from(JSON.stringify({ i: 'x'.repeat(24), k: 'device', s: null, g: s.cfg.gymId })).toString('base64url')}.${sig}` })).status).toBe(401);
    expect((await s.call('/api/auth/trusted', { trust: 'nope' })).status).toBe(401);
    const other = setup({ SESSION_SECRET: 'z'.repeat(48) });
    expect((await other.call('/api/auth/trusted', { trust: tok })).status).toBe(401); // another site's secret
    expect((await s.call('/api/auth/trusted', { trust: tok, pin: '1' })).status).toBe(400);
    await s.call('/api/auth/signout', { device: tok });
    expect((await s.call('/api/auth/trusted', { trust: tok })).status).toBe(401);
  });
});

describe('v1.14.13 phone remembers its coach (coach PIN once, ever)', () => {
  async function trustedPhone(s: ReturnType<typeof setup>) {
    const dev = await s.call('/api/auth', { pin: '4321', role: 'studio', remember: true });
    const device = dev.body.token as string;
    const r = await s.call('/api/review/auth', { reviewer: 'gabe', pin: '1928', phone: true, remember: true }, { Authorization: `Bearer ${device}` });
    expect(r.status).toBe(200);
    expect(r.body.coachTrust).toMatch(/^t1\./);
    return { device, deviceTrust: dev.body.trust as string, coachTrust: r.body.coachTrust as string };
  }
  it('the coach trust (with a device session) gives a Coach-mode session + personal session as Gabe, any day, no PIN', async () => {
    const s = setup();
    const p = await trustedPhone(s);
    s.setNow(NOW + 30 * 86_400_000);
    const dev = await s.call('/api/auth/trusted', { trust: p.deviceTrust });
    const r = await s.call('/api/auth/coach-trusted', { trust: p.coachTrust }, { Authorization: `Bearer ${dev.body.token}` });
    expect(r.status).toBe(200);
    expect(r.body.reviewer.key).toBe('gabe');
    expect(r.body.coach.role).toBe('coach');
    expect(r.body.coach.token).toBeTruthy();
    expect(r.body.token).toBeTruthy();
  });
  it('needs the device session; a device token is not a coach token; remember only with phone: true', async () => {
    const s = setup();
    const p = await trustedPhone(s);
    expect((await s.call('/api/auth/coach-trusted', { trust: p.coachTrust })).status).toBe(401); // no device session
    expect((await s.call('/api/auth/coach-trusted', { trust: p.deviceTrust }, { Authorization: `Bearer ${p.device}` })).status).toBe(401);
    expect((await s.call('/api/auth/trusted', { trust: p.coachTrust })).status).toBe(401);
    expect((await s.call('/api/review/auth', { reviewer: 'gabe', pin: '1928', remember: true }, { Authorization: `Bearer ${p.device}` })).status).toBe(400);
  });
  it('a coach whose PIN was removed gets nothing; sign-out forgets the coach', async () => {
    const s = setup();
    const p = await trustedPhone(s);
    const gone = setup({ MIMA_REVIEWER_GABE_PIN_HASH: '' });
    // same secret + store contents: copy the trust record over
    for (const [k, v] of (s.store as unknown as { _map: Map<string, unknown> })._map) if (k.startsWith('trust:')) await gone.store.set(k, v);
    const dev = await gone.call('/api/auth', { pin: '4321', role: 'studio' });
    expect((await gone.call('/api/auth/coach-trusted', { trust: p.coachTrust }, { Authorization: `Bearer ${dev.body.token}` })).status).toBe(401);
    await s.call('/api/auth/signout', { device: p.deviceTrust, coach: p.coachTrust });
    expect((await s.call('/api/auth/coach-trusted', { trust: p.coachTrust }, { Authorization: `Bearer ${p.device}` })).status).toBe(401);
    expect((await s.call('/api/auth/trusted', { trust: p.deviceTrust })).status).toBe(401);
  });
  it('write routes still need the coach session: a device session alone is still refused', async () => {
    const s = setup();
    const p = await trustedPhone(s);
    const r = await s.call('/api/ratings', { rowId: 'recDemoayMFjPMAgh', date: '2026-11-21', rating: 'excellent' }, { Authorization: `Bearer ${p.device}` });
    expect(r.status).toBe(403);
  });
  it('no PIN, trust token or session token ever appears in the server log', async () => {
    const s = setup();
    const p = await trustedPhone(s);
    await s.call('/api/auth/coach-trusted', { trust: p.coachTrust }, { Authorization: `Bearer ${p.device}` });
    const all = s.logs.join('\n');
    for (const secret of ['4321', '1928', p.coachTrust, p.deviceTrust, p.device]) expect(all).not.toContain(secret);
  });
});

describe('v1.14.13 production API wiring', () => {
  it('the production build exposes the trust calls (not refused) and passes remember through', async () => {
    const fs = await import('node:fs');
    const src = fs.readFileSync('src/api/impl.production.ts', 'utf8');
    for (const k of ['authTrusted', 'coachTrusted', 'signOutDevice']) {
      expect(src).toMatch(new RegExp(`'${k}'`)); // allow-listed
      expect(src).toMatch(new RegExp(`\\n\\s+${k}: \\(`)); // and actually wired (missing overrides resolve to "off")
    }
    expect(src).toMatch(/auth: \(pin: string, role: PinRole, opts\?: \{ remember\?: boolean; personal\?: string \| null \}\) => http\.auth\(pin, role, opts\)/); // v1.14.35: + personal
  });
});

describe('v1.14.27 open access removed (SECURITY, Gabe 22 Nov 2:19 PM)', () => {
  it('/api/auth/open never gives a session, even with MIMA_OPEN_ACCESS=1', async () => {
    for (const extra of [{}, { MIMA_OPEN_ACCESS: '1' }] as Record<string, string>[]) {
      const r = await setup(extra).call('/api/auth/open', {});
      expect(r.status).toBe(404);
      expect(r.body?.token).toBeUndefined();
    }
  });
});
