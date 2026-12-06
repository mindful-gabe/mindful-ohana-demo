// v1.14.35 (Gabe 22 Nov 3:10 PM, item 9): "Only Gabe's and Renee's PINs may open Admin and Office (server-enforced, not just
// hidden in the UI). Milo, Thea and any other coach get attendance only."
// The people allowed: MIMA_ADMIN_PEOPLE (comma-separated coach keys) when set, else Gabe (key "gabe") and Renee (a key starting
// with "ren", e.g. "renee" or "renee_v"). Keys, not first names: a first name is free text and could be copied. Used by the Admin-session check (server/secure.mjs) and the Admin
// app's access check (netlify/functions/admin-app.ts).
export const ADMIN_LIMITED_TEXT = 'Admin is limited to Gabe and Renee.';

export function adminPeopleList(env = {}) {
  const raw = String(env.MIMA_ADMIN_PEOPLE ?? '').trim();
  if (!raw) return null;
  return raw.split(',').map((s) => s.trim().toLowerCase()).filter((s) => /^[a-z][a-z0-9_]{1,20}$/.test(s));
}

/** true when this coach ({ key, first }) may open Admin and Office. */
export function canOpenAdmin(coach, env = {}) {
  if (!coach || typeof coach.key !== 'string') return false;
  const list = adminPeopleList(env);
  if (list) return list.includes(coach.key);
  const key = coach.key.toLowerCase();
  return key === 'gabe' || /^ren/.test(key);
}

/**
 * v1.14.36 (Gabe 22 Nov 2:23 PM approved, item 8): Office inside Admin (one place for settings: PINs, coach PINs, messages setup,
 * pay & hours, Renee's Office), reached from the coach menu. MIMA_ADMIN_OFFICE: TEST on, LIVE off unless =1 (same rule as the
 * other new Admin screens). Off = the old full-screen Office sheet, unchanged.
 */
export function adminOfficeEnabled(env = {}, profile = 'test') {
  const value = String(env.MIMA_ADMIN_OFFICE ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

/**
 * v1.14.64: Office is merged into Admin and called "Admin" everywhere. MIMA_ADMIN_HUB puts ONE
 * "Admin" tile in Coach tools for every coach: Check-ins, Promotions and Messages for all (Milo and Thea keep them), plus
 * "Admin settings" (the full Admin app) for Gabe and Renee only (still enforced by the server). TEST on, LIVE off unless =1.
 */
export function adminHubEnabled(env = {}, profile = 'test') {
  const value = String(env.MIMA_ADMIN_HUB ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}
