// v1.14.84 (CALAHR 3:15 PM item 6, "PIN asked twice"): MIMA_SIGNIN_COACH_MODE. On (TEST default) the coach sign-in answer says
// coachMode: true, so the iPad lands in Coach Mode with that one PIN; off (LIVE default) the answer is unchanged (Gabe's 23 Nov
// rule: the iPad opens in Student Mode). Made-up coaches and throwaway PINs; nothing calls out.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
import { signInCoachModeEnabled } from '../server/signInCoachMode.mjs';

const ADMIN = '739182';
const SECRET = 's'.repeat(48);
async function signIn(profile: 'test' | 'production', extra: Record<string, string> = {}) {
  const e: Record<string, string> = { AIRTABLE_PAT: 'patFAKEsignin84.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_ADMIN_PIN_HASH: hashPin(ADMIN), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL', ...extra };
  const cfg = loadSecureConfig(e);
  const t = Date.parse('2026-11-28T01:00:00Z');
  const fetchImpl = async () => { throw new Error('must not call out'); };
  const client = createAirtableClient(cfg, { fetchImpl: fetchImpl as never, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
  const h = createSecureHandler(cfg, { client, store: memoryStore(), now: () => t, fetchImpl: fetchImpl as never, log: () => {} });
  const req = async (path: string, o: { body?: unknown; auth?: string; coach?: string }) => {
    const r = await h(new Request(`http://x.test${path}`, { method: 'POST', headers: { Origin: 'http://x.test', ...(o.auth ? { Authorization: `Bearer ${o.auth}` } : {}), ...(o.coach ? { 'X-Coach-Token': o.coach } : {}), 'Content-Type': 'application/json' }, body: JSON.stringify(o.body) }));
    return { status: r.status, json: JSON.parse(await r.text()) };
  };
  const admin = signSession({ role: 'admin', gymId: cfg.gymId, now: t }, SECRET).token;
  const device = signSession({ role: 'device', gymId: cfg.gymId, now: t }, SECRET).token;
  expect((await req('/api/admin/coaches', { auth: device, coach: admin, body: { action: 'save', key: 'milo', first: 'Milo', title: 'Coach', newPin: '5917', confirmPin: '5917', currentAdminPin: ADMIN } })).status).toBe(200);
  return req('/api/auth/coach', { body: { coach: 'milo', pin: '5917' } });
}

describe('MIMA_SIGNIN_COACH_MODE', () => {
  it('TEST on by default, LIVE off by default; an explicit value wins', () => {
    expect(signInCoachModeEnabled({}, 'test')).toBe(true);
    expect(signInCoachModeEnabled({}, 'production')).toBe(false);
    expect(signInCoachModeEnabled({ MIMA_SIGNIN_COACH_MODE: '0' }, 'test')).toBe(false);
    expect(signInCoachModeEnabled({ MIMA_SIGNIN_COACH_MODE: '1' }, 'production')).toBe(true);
  });
  it('the sign-in answer carries coachMode: true only with the flag on', async () => {
    const onTest = await signIn('test');
    expect(onTest.status).toBe(200);
    expect(onTest.json.coachMode).toBe(true);
    const live = await signIn('production');
    expect(live.status).toBe(200);
    expect(live.json.coachMode).toBeUndefined();
  });
});
