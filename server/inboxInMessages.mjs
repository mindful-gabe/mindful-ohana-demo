// v1.14.113:
// the Admin sidebar's Inbox opens Messages filtered to the Admin Inbox group instead of the standalone Inbox screen, which stays
// one tap away (it is not retired). MIMA_INBOX_IN_MESSAGES: explicit value wins (1/on/true, 0/off/false); unset = ON for the TEST
// profile only (unless MIMA_FLAG_DEFAULTS=0), OFF on LIVE.
import { flagDefaultsOn } from './flagDefaults.mjs';

export function inboxInMessagesEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_INBOX_IN_MESSAGES ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}
