// v1.14.120 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): the contractor app, a coach's or assistant's own space in the coach app
// (they are independent contractors). Phase 1 = a weekly pay statement in My hours, read from the existing payroll ledger.
// READ ONLY: it never pays, exports, sends or edits anything. Each person sees only their own shifts (personal passcode).
import { flagDefaultsOn } from './flagDefaults.mjs';

export function contractorAppEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_CONTRACTOR_APP ?? '').trim();
  if (/^(0|off|false|no)$/i.test(v)) return false;
  if (/^(1|on|true|yes)$/i.test(v)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}
