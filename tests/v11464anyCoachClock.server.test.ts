// v1.14.64: server side of the any-coach clock: with MIMA_ANY_COACH_CLOCK a clock-only identify returns only
// the personal proof (no Coach-mode session, no remembered coach), so the device keeps whoever is in Coach Mode. Throwaway PINs.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID, PROFILES } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, hashPin, loadSecureConfig, memoryStore, signSession, verifySession } from '../server/secure.mjs';

describe('server: a clock-only identify opens no Coach-mode session', () => {
  const setup = (env: Record<string, string>) => {
    const SECRET = 's'.repeat(48);
    const e = { AIRTABLE_PAT: 'patFAKEclock11464.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1', MIMA_REVIEWERS: 'milo:Coach:Milo', MIMA_REVIEWER_MILO_PIN_HASH: hashPin('6193'), ...env };
    const cfg = loadSecureConfig(e);
    const t = Date.parse('2026-11-26T20:00:00Z');
    const no = async () => { throw new Error('must not call out'); };
    const h = createSecureHandler(cfg, { client: { fields: {} } as never, store: memoryStore(), now: () => t, fetchImpl: no as never, log: () => {} });
    const device = signSession({ role: 'device', gymId: cfg.gymId, now: t }, SECRET).token;
    const auth = async (body: unknown) => {
      const r = await h(new Request('http://x.test/api/review/auth', { method: 'POST', headers: { Origin: 'http://x.test', Authorization: `Bearer ${device}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));
      return { status: r.status, json: await r.json() };
    };
    return { auth, cfg, SECRET, t };
  };
  it('flag on (TEST): phone + clockAction -> only the personal proof (no coach session, no trust)', async () => {
    const s = setup({ AIRTABLE_PROFILE: 'test', AIRTABLE_BASE_ID: PROFILES.test.baseId });
    const r = await s.auth({ reviewer: 'milo', pin: '6193', phone: true, remember: true, clockAction: 'in' });
    expect(r.status).toBe(200);
    expect(verifySession(r.json.token, s.SECRET, { now: s.t, gymId: s.cfg.gymId })).toMatchObject({ r: 'reviewer', s: 'milo' });
    expect(r.json.coach).toBeUndefined();
    expect(r.json.coachTrust).toBeFalsy();
  });
  it('v1.14.65: LIVE profile with the any-coach flag off and clock v2 on: still no Coach-mode session for a clock identify; a plain phone sign-in still opens Coach mode', async () => {
    const s = setup({ AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID, MIMA_ANY_COACH_CLOCK: '0', MIMA_CLOCK_V2: '1' });
    for (const clockAction of ['in', 'out', 'identify']) {
      const r = await s.auth({ reviewer: 'milo', pin: '6193', phone: true, remember: true, clockAction });
      expect(r.status).toBe(200);
      expect(r.json.coach).toBeUndefined();
      expect(r.json.coachTrust).toBeFalsy();
    }
    const plain = await s.auth({ reviewer: 'milo', pin: '6193', phone: true });
    expect(plain.json.coach?.token).toBeTruthy();
  });
  it('a wrong PIN clocks nobody', async () => {
    const s = setup({ AIRTABLE_PROFILE: 'test', AIRTABLE_BASE_ID: PROFILES.test.baseId });
    expect((await s.auth({ reviewer: 'milo', pin: '0000', clockAction: 'in' })).status).toBe(401);
  });
});

