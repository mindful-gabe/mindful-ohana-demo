// Nov 28, 2026: Past-date editing session UI .
// MIMA_PAST_EDIT_SESSION: an explicit value wins (0/off/false = off, 1/on/true = on);
// unset = ON for TEST (unless MIMA_FLAG_DEFAULTS=0), OFF for LIVE (production).
import { flagDefaultsOn } from './flagDefaults.mjs';

export const PAST_EDIT_SESSION_FLAG = 'MIMA_PAST_EDIT_SESSION';

export function pastEditSessionEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env?.[PAST_EDIT_SESSION_FLAG] ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}
