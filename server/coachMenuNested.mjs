// A3 (Gabe's 7-option rule, Nov 22 2026): Coach tools menu shows at most 7 top-level options,
// with secondary tools nested under an in-menu "More" sub-list.
// MIMA_COACH_MENU_NESTED: an explicit value wins (0/off/false = off, 1/on/true = on);
// unset = ON on the TEST profile (unless MIMA_FLAG_DEFAULTS=0), OFF on LIVE.
export function coachMenuNestedEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_COACH_MENU_NESTED ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}
