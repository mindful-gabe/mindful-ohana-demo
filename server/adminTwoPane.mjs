// Dec 4, 2026: Two-pane Work Items and Office Inbox screens in Admin (TEST only).
// Hard-locked to profile === 'test' and the TEST Airtable base (never ON on LIVE/production).
// On TEST: explicit 0/off/false = off, explicit 1/on/true = on, unset = MIMA_FLAG_DEFAULTS behaviour.
import { PROFILES } from './config.mjs';
import { flagOn } from './flagDefaults.mjs';

export const ADMIN_TWO_PANE_FLAG = 'MIMA_ADMIN_TWO_PANE';

export function adminTwoPaneEnabled(env = {}, profile = env.AIRTABLE_PROFILE, baseId = env.AIRTABLE_BASE_ID) {
  return profile === 'test' && baseId === PROFILES.test.baseId && flagOn(env, ADMIN_TWO_PANE_FLAG);
}
