// A3 (Gabe's 7-option rule): MIMA_COACH_MENU_NESTED flag tests.
// TEST profile: on unless 0/off/false (or MIMA_FLAG_DEFAULTS=0). LIVE: off unless explicitly 1/on/true.
import { describe, expect, it } from 'vitest';
import { coachMenuNestedEnabled } from '../server/coachMenuNested.mjs';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
import { buildFeatureFlagsView, codeMimaNames } from '../netlify/admin/featureFlagsView';

const NOW = Date.parse('2026-11-27T20:00:00Z');
const SECRET = 's'.repeat(48);

async function status(env: Record<string, string>, profile: 'test' | 'production') {
  const cfg = loadSecureConfig({
    AIRTABLE_PAT: 'patFAKEcoachmenu.' + 'a'.repeat(64),
    SESSION_SECRET: SECRET,
    MIMA_STUDIO_PIN_HASH: hashPin('4719'),
    MIMA_COACH_PIN_HASH: hashPin('5826'),
    MIMA_LOCAL_HARNESS: '1',
    AIRTABLE_PROFILE: profile,
    AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL',
    ...env,
  });
  const h = createSecureHandler(cfg, {
    store: memoryStore(),
    now: () => NOW,
    fetchImpl: (async () => new Response('{}', { status: 404 })) as never,
    log: () => {},
  });
  const r = await h(
    new Request('http://x.test/api/office/status', {
      headers: {
        Origin: 'http://x.test',
        Authorization: `Bearer ${signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, SECRET).token}`,
      },
    }),
  );
  expect(r.status).toBe(200);
  return (await r.json()) as { coachMenuNested?: boolean };
}

describe('MIMA_COACH_MENU_NESTED', () => {
  it('defaults ON on TEST and OFF on LIVE; explicit values win; MIMA_FLAG_DEFAULTS=0 disables TEST default', () => {
    expect(coachMenuNestedEnabled({}, 'test')).toBe(true);
    expect(coachMenuNestedEnabled({}, 'production')).toBe(false);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: '0' }, 'test')).toBe(false);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: 'off' }, 'test')).toBe(false);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: 'false' }, 'test')).toBe(false);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: '1' }, 'production')).toBe(true);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: 'on' }, 'production')).toBe(true);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: 'true' }, 'production')).toBe(true);
    expect(coachMenuNestedEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: '1', MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: 'maybe' }, 'production')).toBe(false);
    expect(coachMenuNestedEnabled({ MIMA_COACH_MENU_NESTED: 'maybe' }, 'test')).toBe(true);
  });

  it('rides on /api/office/status: true on TEST, false on LIVE unless explicitly enabled', async () => {
    expect((await status({}, 'test')).coachMenuNested).toBe(true);
    expect((await status({}, 'production')).coachMenuNested).toBe(false);
    expect((await status({ MIMA_COACH_MENU_NESTED: '0' }, 'test')).coachMenuNested).toBe(false);
    expect((await status({ MIMA_COACH_MENU_NESTED: '1' }, 'production')).coachMenuNested).toBe(true);
  });

  it('is registered in featureFlagsView codeMimaNames and the feature flags report', () => {
    expect(codeMimaNames).toContain('MIMA_COACH_MENU_NESTED');
    const testReport = buildFeatureFlagsView({}, 'test', 'appDemoQQnVtsJJwI');
    const liveReport = buildFeatureFlagsView({}, 'production', 'appDemohSDeqkOvhL');
    expect(testReport.flags.find((f) => f.name === 'MIMA_COACH_MENU_NESTED')?.TEST.enabled).toBe(true);
    expect(liveReport.flags.find((f) => f.name === 'MIMA_COACH_MENU_NESTED')?.LIVE.enabled).toBe(false);
  });
});
