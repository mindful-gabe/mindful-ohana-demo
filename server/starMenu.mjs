// v1.14.70 (Gabe, 27 Nov 2026): the star at the photo's top left in Student details and Student view (the roster card already has
// one), and the Purchase options inside the star menu. MIMA_STAR_MENU: an explicit value wins (0/off/false = off, 1/on/true = on);
// unset = ON on the TEST profile, OFF on LIVE. The Purchase options also need MIMA_PURCHASES (purchases on) and Coach Mode on the
// device; they only open the existing store (record only + consent text, never a charge).
export function starMenuEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_STAR_MENU ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}
