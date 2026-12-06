// v1.14.134 (CALAHR on TEST 1.14.128, item 1: "show Add student on planned (future) dates too"): a coach can add an existing
// student to a planned class ahead of time (a make-up booked in advance). The row is created UNMARKED (Present is set only on the
// day); a brand-new student still needs today or a past date. MIMA_ADD_STUDENT_PLANNED: TEST on, LIVE off (a new kind of write).
import { flagDefaultsOn } from './flagDefaults.mjs';

export const ADD_STUDENT_PLANNED_MAX_DAYS = 60;

export function addStudentPlannedEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_ADD_STUDENT_PLANNED ?? '').trim();
  if (/^(0|off|false|no)$/i.test(v)) return false;
  if (/^(1|on|true|yes)$/i.test(v)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}
