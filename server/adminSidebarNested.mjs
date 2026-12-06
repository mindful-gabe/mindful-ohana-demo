// A3 & A6.4 row P1 (Gabe's 7-option rule + Renee's daily order, Nov 22 2026):
// Admin sidebar shows at most 6-7 top-level items in Renee's daily order
// (Enrollments, Members/Prospects do today, Memberships & billing, Group texts & messages),
// with everything else nested under an in-sidebar "More" group (persisted expand/collapse,
// bubbled badge sum, keyboard + ARIA).
// MIMA_ADMIN_SIDEBAR_NESTED: an explicit value wins (0/off/false = off, 1/on/true = on);
// unset = ON on the TEST profile (unless MIMA_FLAG_DEFAULTS=0), OFF on LIVE.
export function adminSidebarNestedEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_ADMIN_SIDEBAR_NESTED ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}
