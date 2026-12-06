// Nov 28, 2026: MIMA_PAST_EDIT_SESSION flag & /api/office/status tests.
// TEST profile: ON unless 0/off/false (or MIMA_FLAG_DEFAULTS=0). LIVE: OFF unless explicitly 1/on/true.
import { describe, expect, it } from 'vitest';
import { PAST_EDIT_SESSION_FLAG, pastEditSessionEnabled } from '../server/pastEditSession.mjs';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';
import { buildFeatureFlagsView, codeMimaNames } from '../netlify/admin/featureFlagsView';

const NOW = Date.parse('2026-11-28T20:00:00Z');
const SECRET = 's'.repeat(48);

async function status(env: Record<string, string>, profile: 'test' | 'production') {
  const cfg = loadSecureConfig({
    AIRTABLE_PAT: 'patFAKEpastedit.' + 'a'.repeat(64),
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
  return (await r.json()) as { pastEditSession?: boolean };
}

describe('MIMA_PAST_EDIT_SESSION', () => {
  it('defaults ON on TEST and OFF on LIVE; explicit values win; MIMA_FLAG_DEFAULTS=0 disables TEST default', () => {
    expect(PAST_EDIT_SESSION_FLAG).toBe('MIMA_PAST_EDIT_SESSION');
    expect(pastEditSessionEnabled({}, 'test')).toBe(true);
    expect(pastEditSessionEnabled({}, 'production')).toBe(false);
    expect(pastEditSessionEnabled({}, 'unknown')).toBe(false);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: '0' }, 'test')).toBe(false);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: 'off' }, 'test')).toBe(false);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: 'false' }, 'test')).toBe(false);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: '1' }, 'production')).toBe(true);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: 'on' }, 'production')).toBe(true);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: 'true' }, 'production')).toBe(true);
    expect(pastEditSessionEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: '1', MIMA_FLAG_DEFAULTS: '0' }, 'production')).toBe(true);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: 'maybe' }, 'production')).toBe(false);
    expect(pastEditSessionEnabled({ MIMA_PAST_EDIT_SESSION: 'maybe' }, 'test')).toBe(true);
  });

  it('rides on /api/office/status: true on TEST, false on LIVE unless explicitly enabled', async () => {
    expect((await status({}, 'test')).pastEditSession).toBe(true);
    expect((await status({}, 'production')).pastEditSession).toBe(false);
    expect((await status({ MIMA_PAST_EDIT_SESSION: '0' }, 'test')).pastEditSession).toBe(false);
    expect((await status({ MIMA_PAST_EDIT_SESSION: '1' }, 'production')).pastEditSession).toBe(true);
  });

  it('is registered in featureFlagsView codeMimaNames and grouped under Attendance', () => {
    expect(codeMimaNames).toContain('MIMA_PAST_EDIT_SESSION');
    const testReport = buildFeatureFlagsView({}, 'test', 'appDemoQQnVtsJJwI');
    const liveReport = buildFeatureFlagsView({}, 'production', 'appDemohSDeqkOvhL');
    const testEntry = testReport.flags.find((f) => f.name === 'MIMA_PAST_EDIT_SESSION');
    const liveEntry = liveReport.flags.find((f) => f.name === 'MIMA_PAST_EDIT_SESSION');
    expect(testEntry?.group).toBe('Attendance');
    expect(testEntry?.TEST.enabled).toBe(true);
    expect(liveEntry?.LIVE.enabled).toBe(false);
  });
});
