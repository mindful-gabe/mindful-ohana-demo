// v1.14.18 (Gabe t387u): one rule for every finished feature flag. Explicit value wins; unset = ON; MIMA_FLAG_DEFAULTS=0 = old default.
// @ts-expect-error plain .mjs server module
import { LIVE_BASE_ID } from '../server/config.mjs';
import { describe, expect, it } from 'vitest';
import { flagDefaultsOn, flagOn } from '../server/flagDefaults.mjs';
// @ts-expect-error plain .mjs
import { autochargeOnYesEnabled } from '../server/ownerApproval.mjs';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig } from '../server/secure.mjs';

describe('v1.14.18 flag defaults', () => {
  it('explicit off / on win, unset is ON, MIMA_FLAG_DEFAULTS=0 gives the old default', () => {
    for (const v of ['0', 'off', 'FALSE', ' 0 ']) expect(flagOn({ X: v }, 'X', true)).toBe(false);
    for (const v of ['1', 'on', 'True']) expect(flagOn({ X: v, MIMA_FLAG_DEFAULTS: '0' }, 'X', false)).toBe(true);
    expect(flagOn({}, 'X', false)).toBe(true);
    expect(flagOn({ X: 'maybe' }, 'X', false)).toBe(true);
    expect(flagOn({ MIMA_FLAG_DEFAULTS: '0' }, 'X', false)).toBe(false);
    expect(flagOn({ MIMA_FLAG_DEFAULTS: 'off' }, 'X', true)).toBe(true);
    expect(flagDefaultsOn({})).toBe(true);
    expect(flagDefaultsOn({ MIMA_FLAG_DEFAULTS: '0' })).toBe(false);
  });
  it("Gabe's exceptions do not use the new default: autocharge and rolling generate stay off with no env", () => {
    expect(autochargeOnYesEnabled({})).toBe(false);
    const cfg = loadSecureConfig({ AIRTABLE_PAT: 'patFAKEflagdef.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE_ID });
    expect(cfg.rollingGenerate).toBe(false);
    expect(cfg.promotionUndo).toBe(false);
    expect(cfg.sotmWrites).toBe(false);
  });
});
