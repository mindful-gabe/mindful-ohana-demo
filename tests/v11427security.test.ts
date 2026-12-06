// v1.14.27 SECURITY (Gabe 22 Nov 2026, 2:19 PM): a fresh Chrome Guest window on LIVE skipped the Studio Passcode screen.
// Cause: v1.14.14 "open access" (POST /api/auth/open handed any visitor a device session; ON unless MIMA_OPEN_ACCESS=0).
// Now: no open access on any site, every data route refuses a request without a valid session (and reads nothing from
// Airtable first), and device sessions issued before this fix (no unlock named) are refused. Throwaway PINs; fake Airtable.
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession, verifySession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs script
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

const NOW = Date.parse('2026-11-16T22:00:00Z'); // Mon 16 Nov, 12:00 PM HST (the fake base has rows that day)
const SECRET = 's'.repeat(48);
function setup(profile: 'test' | 'production', extra: Record<string, string> = {}) {
  const env = {
    AIRTABLE_PAT: 'patFAKEunitTestSEC.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'),
    MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: profile, MIMA_REVIEWER_GABE_PIN_HASH: hashPin('1928'), ...extra,
  };
  const cfg = loadSecureConfig(env);
  const fake = createFakeAirtable(cfg, {});
  const h = createSecureHandler(cfg, { client: createAirtableClient(cfg, { fetchImpl: fake.fetch }), store: memoryStore(), now: () => NOW });
  let n = 0;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const res = await h(new Request(`http://x.test${path}`, { method, headers: { Origin: 'http://x.test', 'Content-Type': 'application/json', ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }), { ip: `7.7.${(n = (n + 1) % 250)}.1` });
    return { status: res.status, body: await res.json().catch(() => null) };
  };
  return { call, fake, cfg };
}
/** A device token signed the way every build before v1.14.27 did (no `u`): what an open-access visitor holds. */
function legacyDeviceToken(now = NOW) {
  const payload = { v: 1, aud: 'mima-attendance', r: 'device', g: 'mima-honolulu', iat: now, exp: now + 3600_000, n: 'AAAAAAAAAAAA' };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(`v1.${body}`).digest().toString('base64url');
  return `v1.${body}.${sig}`;
}

// Every route behind "Everything below needs a valid session" in server/secure.mjs (plain paths; :id routes added by hand).
const src = readFileSync(new URL('../server/secure.mjs', import.meta.url), 'utf8');
const knownBlock = src.slice(src.indexOf('const known ='), src.indexOf("if (!known) return note('route', 404);"));
const plain = [...knownBlock.matchAll(/path === '(\/api\/[^']+)'/g)].map((m) => m[1]);
const ROW = 'recDemoRWluMXfUsr';
const STU = 'recDemoNYFEnFQkia';
const ROUTES = [
  ...plain.map((p) => (p === '/api/roster' ? '/api/roster?date=2026-11-16' : p)),
  '/api/schedule', '/api/closures', '/api/move-of-day', '/api/ratings',
  `/api/attendance/${ROW}`, `/api/attendance/${ROW}/student`, `/api/attendance/${ROW}/coach`, `/api/attendance/${ROW}/guardians`,
  `/api/attendance/${ROW}/hide`, `/api/attendance/${ROW}/history`, `/api/attendance/${ROW}/recent`, `/api/attendance/${ROW}/notes`,
  `/api/students/${STU}/photo`, `/api/students/${STU}/photo/current`, `/api/office/students/${STU}/guardians`, `/api/retention/students/${STU}/guardians`,
];

describe('v1.14.27 SECURITY: no student data without a valid session', () => {
  it('the route list is the real one (guards the test itself)', () => {
    expect(plain.length).toBeGreaterThan(40);
    expect(plain).toContain('/api/roster');
  });
  for (const profile of ['production', 'test'] as const) {
    it(`${profile}: every data route refuses no session, a forged token and a pre-fix (open-access) token, and reads nothing`, async () => {
      const s = setup(profile);
      const forged = signSession({ role: 'device', gymId: 'mima-honolulu', now: NOW }, 'x'.repeat(48)).token;
      for (const headers of [{}, { Authorization: 'Bearer nope' }, { Authorization: `Bearer ${forged}` }, { Authorization: `Bearer ${legacyDeviceToken()}` }] as Record<string, string>[]) {
        for (const path of ROUTES) {
          for (const method of ['GET', 'POST', 'PATCH']) {
            const r = await s.call(method, path, method === 'PATCH' ? { present: true } : {}, headers);
            expect([401, 404], `${method} ${path} ${JSON.stringify(Object.keys(headers))}`).toContain(r.status);
            expect(JSON.stringify(r.body)).not.toMatch(/Kai|Lani|Finn|studentName/);
          }
        }
      }
      expect(s.fake.calls).toHaveLength(0); // not one Airtable read or write
    });
  }
  it('/api/auth/open is gone on LIVE and TEST, whatever MIMA_OPEN_ACCESS says', async () => {
    for (const profile of ['production', 'test'] as const) {
      for (const flag of [undefined, '1', '0']) {
        const s = setup(profile, flag === undefined ? {} : { MIMA_OPEN_ACCESS: flag });
        expect(s.cfg.openAccess).toBe(false);
        const r = await s.call('POST', '/api/auth/open', {});
        expect(r.status).toBe(404);
        expect(r.body?.token).toBeUndefined();
      }
    }
  });
  it('a device session without an unlock named (every token issued before the fix) is refused by verifySession', () => {
    expect(verifySession(legacyDeviceToken(), SECRET, { now: NOW + 1000, gymId: 'mima-honolulu' })).toBeNull();
    for (const unlock of ['pin', 'trust', 'coach']) {
      const t = signSession({ role: 'device', gymId: 'mima-honolulu', now: NOW, unlock }, SECRET).token;
      expect(verifySession(t, SECRET, { now: NOW + 1000, gymId: 'mima-honolulu' })?.u).toBe(unlock);
    }
    const open = signSession({ role: 'device', gymId: 'mima-honolulu', now: NOW, unlock: 'open' }, SECRET).token;
    expect(verifySession(open, SECRET, { now: NOW + 1000, gymId: 'mima-honolulu' })).toBeNull();
  });
  it('the real unlocks still work: studio passcode, trusted device, coach login', async () => {
    const s = setup('production');
    const a = await s.call('POST', '/api/auth', { pin: '4321', role: 'studio', remember: true });
    expect(a.status).toBe(200);
    expect((await s.call('GET', '/api/roster?date=2026-11-16', null, { Authorization: `Bearer ${a.body.token}` })).status).toBe(200);
    const t = await s.call('POST', '/api/auth/trusted', { trust: a.body.trust });
    expect(t.status).toBe(200);
    expect((await s.call('GET', '/api/roster?date=2026-11-16', null, { Authorization: `Bearer ${t.body.token}` })).status).toBe(200);
    const c = await s.call('POST', '/api/auth/coach', { coach: 'gabe', pin: '1928' });
    expect(c.status).toBe(200);
    expect((await s.call('GET', '/api/roster?date=2026-11-16', null, { Authorization: `Bearer ${c.body.token}` })).status).toBe(200);
    const wrong = await s.call('POST', '/api/auth', { pin: '0000', role: 'studio' });
    expect(wrong.status).toBe(401);
    expect(wrong.body?.token).toBeUndefined();
  });
});
