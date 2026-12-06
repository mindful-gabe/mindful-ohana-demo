// v1.14.40 (P0-2): the Office status tells the app whether purchasing is on (MIMA_PURCHASES). TEST on unless =0; LIVE only =1.
import { describe, expect, it } from 'vitest';
import { fixtureConfig, NOW } from './jobH.fixture';
// @ts-expect-error plain .mjs server module
import { createSecureHandler, signSession } from '../server/secure.mjs';

async function status(extra: Record<string, string>) {
  const s = fixtureConfig(extra); // runtime-random PINs only
  const h = createSecureHandler(s.cfg, { store: s.store, now: () => NOW, fetchImpl: async () => { throw new Error('no upstream'); }, log: () => {} });
  const tok = signSession({ role: 'device', gymId: s.cfg.gymId, now: NOW }, s.env.SESSION_SECRET).token;
  const r = await h(new Request('http://x.test/api/office/status', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok}` } }));
  return (await r.json()) as { purchases?: boolean };
}
describe('v1.14.40 /api/office/status purchases', () => {
  it('TEST: on by default, off with MIMA_PURCHASES=0', async () => {
    expect((await status({ AIRTABLE_PROFILE: 'test' })).purchases).toBe(true);
    expect((await status({ AIRTABLE_PROFILE: 'test', MIMA_PURCHASES: '0' })).purchases).toBe(false);
  });
  it('LIVE: off unless MIMA_PURCHASES=1', async () => {
    expect((await status({ AIRTABLE_PROFILE: 'production' })).purchases).toBe(false);
    expect((await status({ AIRTABLE_PROFILE: 'production', MIMA_PURCHASES: '1' })).purchases).toBe(true);
  });
});
