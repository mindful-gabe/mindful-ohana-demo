// v1.14.19 (Gabe 21 Nov 2026, item 6): "Renee (admin) gets all the same rights as the coaches." Server side: every coach route
// takes the Admin session too, and the Admin PIN opens Coach mode at the coach PIN pad.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs
import { createFakeAirtable } from '../scripts/fake-airtable.mjs';

describe('6: Renee (admin) has every coach right (server)', () => {
  it('server: every coach route that took a coach session takes the admin session too', async () => {
    const e = { AIRTABLE_PAT: 'patFAKEgabe11419.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test' };
    const cfg = loadSecureConfig(e);
    const fake = createFakeAirtable(cfg, { records: [], tables: {} });
    const logs: string[] = [];
    const h = createSecureHandler(cfg, { client: createAirtableClient(cfg, { fetchImpl: fake.fetch }), store: memoryStore(), now: () => Date.now(), log: (m: string) => logs.push(m) });
    const tok = (role: string) => signSession({ role, gymId: cfg.gymId, now: Date.now() }, e.SESSION_SECRET).token;
    const get = (path: string, coach: string) =>
      h(new Request(`http://x.test${path}`, { headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok('device')}`, 'X-Coach-Token': coach } }), { ip: '4.4.4.4' });
    for (const path of ['/api/closures?from=2026-11-21&to=2026-11-30', '/api/ratings?date=2026-11-21', '/api/evaluations?date=2026-11-21']) {
      const asCoach = (await get(path, tok('coach'))).status;
      const asAdmin = (await get(path, tok('admin'))).status;
      expect(asCoach, path).not.toBe(403);
      expect({ path, asAdmin }).toEqual({ path, asAdmin: asCoach });
    }
    // and the Admin PIN opens Coach mode at the coach PIN pad
    const auth = await h(new Request('http://x.test/api/auth', { method: 'POST', headers: { Origin: 'http://x.test', 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json', Authorization: `Bearer ${tok('device')}` }, body: JSON.stringify({ role: 'coach', pin: '7777' }) }), { ip: '4.4.4.5' });
    expect(auth.status === 200 ? 'ok' : logs.slice(-2).join(' / ')).toBe('ok');
    expect((await auth.json()).role).toBe('admin');
  });
});
