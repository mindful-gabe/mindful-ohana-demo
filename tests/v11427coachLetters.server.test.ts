// v1.14.27 (Gabe 22 Nov 2026, item 2): the Coach PIN dialog also takes the coach's own passcode (first 4 letters of the name,
// any case); the old numeric shared coach PIN and the Admin PIN keep working. Throwaway PINs; fake Airtable.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession, verifySession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-23T01:00:00Z');
const SECRET = 's'.repeat(48);
const DEVICE = signSession({ role: 'device', gymId: 'mima-honolulu', now: Date.parse('2026-11-23T01:00:00Z') }, 's'.repeat(48)).token; // v1.14.38 (R1): the dialog needs an unlocked device
function setup(profile: 'production' | 'test' = 'production') {
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTestLTR.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'),
    MIMA_ADMIN_PIN_HASH: hashPin('9876'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile,
    MIMA_REVIEWERS: 'gabe:Head Coach:Gabe,milo:Coach:Milo,thea:Assistant Coach:Thea', MIMA_REVIEWER_GABE_PIN_HASH: hashPin('6281'), MIMA_REVIEWER_MILO_PIN_HASH: hashPin('5917'),
    // v1.14.37: an OLD letters hash left in the env must never sign in any more
    MIMA_REVIEWER_THEA_PIN_HASH: hashPin('kama'),
  };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, { records: [] });
  const h = createSecureHandler(cfg, { client: createAirtableClient(cfg, { fetchImpl: fake.fetch }), store: memoryStore(), now: () => NOW });
  const coach = async (pin: string, ip = '3.3.3.3') => {
    const res = await h(new Request('http://x.test/api/auth', { method: 'POST', headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', Authorization: `Bearer ${DEVICE}` }, body: JSON.stringify({ pin, role: 'coach' }) }), { ip });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { coach };
}

describe('v1.14.27 / v1.14.37 Coach PIN dialog: the coach\'s own number PIN (server, LIVE profile)', () => {
  it('v1.14.37 (Gabe 5:17 PM): the coach\'s own NUMBER PIN names the coach', async () => {
    const s = setup();
    const r = await s.coach('6281');
    expect(r.status).toBe(200);
    expect(r.body.role).toBe('coach');
    expect(r.body.who).toEqual({ key: 'gabe', first: 'Gabe', title: 'Head Coach' });
    expect(verifySession(r.body.token, SECRET, { now: NOW + 1000, gymId: 'mima-honolulu' })?.s).toBe('gabe');
    expect((await s.coach('5917')).body.who.first).toBe('Milo');
  });
  it('v1.14.37: letters never sign in, not even a coach whose old letters hash is still set', async () => {
    const s = setup();
    for (const pin of ['kama', 'KAMA', 'gabe']) expect((await s.coach(pin, `4.4.4.${pin.length}`)).status).toBe(401);
  });
  it('the old numeric coach PIN and the Admin PIN keep working (no name)', async () => {
    const s = setup();
    const shared = await s.coach('5555');
    expect(shared.status).toBe(200);
    expect(shared.body.role).toBe('coach');
    expect(shared.body.who).toBeUndefined();
    // v1.14.35 (Gabe item 9): with nobody signed in, the Admin PIN in the Coach dialog opens Coach Mode, never Admin
    expect((await s.coach('9876')).body.role).toBe('coach');
  });
  it('a wrong passcode is refused and counts toward the lockout', async () => {
    const s = setup();
    for (let i = 0; i < 5; i++) expect((await s.coach('zzzz')).status).toBe(401);
    expect((await s.coach('6281')).status).toBe(429);
  });
  it('works on the TEST profile too', async () => {
    expect((await setup('test').coach('6281')).status).toBe(200);
  });
});

