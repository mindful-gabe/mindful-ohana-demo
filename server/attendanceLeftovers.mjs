// Nov 27, 2026: Feature flags for the three Nov 23 attendance-app leftovers
// (Decisions for Gabe #2, #3, #5).
// Same precedence as starMenuEnabled / birthdaysEnabled:
//   - explicit 0/off/false -> false; explicit 1/on/true -> true;
//   - unset -> ON in TEST (unless MIMA_FLAG_DEFAULTS=0), OFF in LIVE (production).

const OFF = /^(0|off|false)$/i;
const ON = /^(1|on|true)$/i;

function testOnlyFlag(env = {}, name, profile = env.AIRTABLE_PROFILE) {
  const v = String(env?.[name] ?? '').trim();
  if (OFF.test(v)) return false;
  if (ON.test(v)) return true;
  return profile === 'test' && !OFF.test(String(env?.MIMA_FLAG_DEFAULTS ?? '').trim());
}

/** Item 1: "Paused until ..." chip on roster card and Student view / Student details. */
export function pausedChipEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  return testOnlyFlag(env, 'MIMA_PAUSED_CHIP', profile);
}

/** Item 2: Add student picker also finds anyone with a current "Parent Enrollment" enrollment. */
export function parentEnrollSearchEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  return testOnlyFlag(env, 'MIMA_PARENT_ENROLL_SEARCH', profile);
}

/** Item 3: Read-only "Shared with you" contact view in Student details (also requires MIMA_CONTACT_SHARE on). */
export function contactShareViewEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  return testOnlyFlag(env, 'MIMA_CONTACT_SHARE_VIEW', profile);
}
