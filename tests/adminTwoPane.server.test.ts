/** @vitest-environment node */
// Two-pane Work Items & Office Inbox feature flag (MIMA_ADMIN_TWO_PANE) server & registry tests.
// Synthetic fixture data only.
import { describe, expect, it } from 'vitest';
import { adminTwoPaneEnabled } from '../server/adminTwoPane.mjs';
import { buildFeatureFlagsView, codeMimaNames } from '../netlify/admin/featureFlagsView';
import { featureSettings } from '../netlify/admin/featureSettings';
// @ts-expect-error existing server module is plain JavaScript
import { createSecureHandler, hashPin, loadSecureConfig, memoryStore, signSession } from '../server/secure.mjs';

const now = Date.parse('2026-12-04T19:00:00Z');
const pinHash = hashPin('4921');

function baseEnv(profile: 'test' | 'production', extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return {
    AIRTABLE_PROFILE: profile,
    AIRTABLE_BASE_ID: profile === 'test' ? 'appDemoQQnVtsJJwI' : 'appDemohSDeqkOvhL',
    AIRTABLE_PAT: 'patFAKEtwopane.' + 'a'.repeat(64),
    SESSION_SECRET: 's'.repeat(48),
    MIMA_STUDIO_PIN_HASH: pinHash,
    MIMA_COACH_PIN_HASH: pinHash,
    MIMA_LOCAL_HARNESS: '1',
    ...extra,
  };
}

describe('MIMA_ADMIN_TWO_PANE flag', () => {
  const TEST_BASE = 'appDemoQQnVtsJJwI';
  const LIVE_BASE = 'appDemohSDeqkOvhL';

  it('is hard-locked to TEST profile + TEST base; LIVE is always OFF even when forced =1/on/true', () => {
    // TEST profile with TEST base: unset follows MIMA_FLAG_DEFAULTS, explicit overrides win.
    expect(adminTwoPaneEnabled({}, 'test', TEST_BASE)).toBe(true);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: '0' }, 'test', TEST_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: 'off' }, 'test', TEST_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: 'false' }, 'test', TEST_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test', TEST_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: '1', MIMA_FLAG_DEFAULTS: '0' }, 'test', TEST_BASE)).toBe(true);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: 'on', MIMA_FLAG_DEFAULTS: '0' }, 'test', TEST_BASE)).toBe(true);

    // Non-TEST base or non-TEST profile is always OFF, even with explicit =1/on/true.
    expect(adminTwoPaneEnabled({}, 'production', LIVE_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: '1' }, 'production', LIVE_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: 'on' }, 'production', LIVE_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: 'true' }, 'production', LIVE_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: '1' }, 'production', TEST_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: '1' }, 'test', LIVE_BASE)).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: '1' }, 'test', '')).toBe(false);
    expect(adminTwoPaneEnabled({ MIMA_ADMIN_TWO_PANE: '1' }, 'unknown', TEST_BASE)).toBe(false);
  });

  it('is registered in codeMimaNames, featureSettings, and buildFeatureFlagsView', () => {
    expect(codeMimaNames).toContain('MIMA_ADMIN_TWO_PANE');
    const settings = featureSettings({}, 'test', TEST_BASE);
    const row = settings.flags.find((f) => f.name === 'MIMA_ADMIN_TWO_PANE');
    expect(row).toBeDefined();
    expect(row?.TEST).toBe(true);
    expect(row?.LIVE).toBe(false);

    const liveForcedSettings = featureSettings({ MIMA_ADMIN_TWO_PANE: '1' }, 'production', LIVE_BASE);
    expect(liveForcedSettings.flags.find((f) => f.name === 'MIMA_ADMIN_TWO_PANE')?.LIVE).toBe(false);

    const testView = buildFeatureFlagsView({}, 'test', TEST_BASE);
    const liveView = buildFeatureFlagsView({ MIMA_ADMIN_TWO_PANE: '1' }, 'production', LIVE_BASE);
    expect(testView.flags.find((f) => f.name === 'MIMA_ADMIN_TWO_PANE')?.TEST.enabled).toBe(true);
    expect(liveView.flags.find((f) => f.name === 'MIMA_ADMIN_TWO_PANE')?.LIVE.enabled).toBe(false);
  });

  it('exposes adminTwoPane on /api/office/status on TEST and keeps LIVE strictly OFF even when forced', async () => {
    const callStatus = async (env: NodeJS.ProcessEnv) => {
      const cfg = loadSecureConfig(env);
      const handler = createSecureHandler(cfg, {
        store: memoryStore(),
        now: () => now,
        fetchImpl: (async () => new Response('{}', { status: 404 })) as never,
        log: () => {},
      });
      const device = signSession({ role: 'device', gymId: cfg.gymId, now }, cfg.secret).token;
      const res = await handler(new Request('http://127.0.0.1/api/office/status', {
        headers: { Origin: 'http://127.0.0.1', Authorization: `Bearer ${device}` },
      }));
      expect(res.status).toBe(200);
      return res.json() as Promise<{ adminTwoPane: boolean; adminTwoPaneWrites: boolean }>;
    };

    const testDefault = await callStatus(baseEnv('test'));
    expect(testDefault.adminTwoPane).toBe(true);
    expect(testDefault.adminTwoPaneWrites).toBe(false);

    const testOff = await callStatus(baseEnv('test', { MIMA_ADMIN_TWO_PANE: '0' }));
    expect(testOff.adminTwoPane).toBe(false);
    expect(testOff.adminTwoPaneWrites).toBe(false);

    const testWithWrites = await callStatus(baseEnv('test', { MIMA_ACTION_ITEMS_WRITES: '1' }));
    expect(testWithWrites.adminTwoPane).toBe(true);
    expect(testWithWrites.adminTwoPaneWrites).toBe(true);

    const liveDefault = await callStatus(baseEnv('production'));
    expect(liveDefault.adminTwoPane).toBe(false);
    expect(liveDefault.adminTwoPaneWrites).toBe(false);

    // LIVE profile with MIMA_ADMIN_TWO_PANE=1 stays strictly OFF (both read and write).
    const liveForced = await callStatus(baseEnv('production', {
      MIMA_ADMIN_TWO_PANE: '1',
      MIMA_ACTION_ITEMS: '1',
      MIMA_ACTION_ITEMS_WRITES: '1',
    }));
    expect(liveForced.adminTwoPane).toBe(false);
    expect(liveForced.adminTwoPaneWrites).toBe(false);
  });
});
