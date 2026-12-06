// v1.14.70: MIMA_STAR_MENU (the star in Student details / Student view and the Purchase options in the star menu).
// TEST profile: on unless 0/off/false (or MIMA_FLAG_DEFAULTS=0). LIVE: off unless explicitly 1/on/true. Reported in Office status.
import { describe, expect, it } from 'vitest';
import { starMenuEnabled } from '../server/starMenu.mjs';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';

const NOW = Date.parse('2026-11-27T20:00:00Z');
const SECRET = 's'.repeat(48);
async function status(env: Record<string, string>, profile: 'test' | 'production') {
  const cfg = loadSecureConfig({ AIRTABLE_PAT: 'patFAKEstar11470.' + 'a'.repeat(64), SESSION_SECRET: SECRET, MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: profile, AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL', ...env });
  const h = createSecureHandler(cfg, { store: memoryStore(), now: () => NOW, fetchImpl: (async () => new Response('{}', { status: 404 })) as never, log: () => {} });
  const r = await h(new Request('http://x.test/api/office/status', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, SECRET).token}` } }));
  expect(r.status).toBe(200);
  return (await r.json()) as { starMenu?: boolean; purchases?: boolean };
}

describe('MIMA_STAR_MENU', () => {
  it('TEST on by default, LIVE off by default; an explicit value wins; MIMA_FLAG_DEFAULTS=0 puts TEST back to off', () => {
    expect(starMenuEnabled({}, 'test')).toBe(true);
    expect(starMenuEnabled({}, 'production')).toBe(false);
    expect(starMenuEnabled({ MIMA_STAR_MENU: '0' }, 'test')).toBe(false);
    expect(starMenuEnabled({ MIMA_STAR_MENU: 'off' }, 'test')).toBe(false);
    expect(starMenuEnabled({ MIMA_STAR_MENU: '1' }, 'production')).toBe(true);
    expect(starMenuEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(starMenuEnabled({ MIMA_STAR_MENU: 'maybe' }, 'production')).toBe(false);
  });
  it('Office status reports it (the app reads it there); LIVE without the flag says false', async () => {
    expect((await status({}, 'test')).starMenu).toBe(true);
    expect((await status({}, 'production')).starMenu).toBe(false);
    expect((await status({ MIMA_STAR_MENU: '0' }, 'test')).starMenu).toBe(false);
  });
});
