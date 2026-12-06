// v1.14.112 (28 Nov, pending Gabe's OK in the morning: "No Square key yet. Keep a fixed price list in the app, editable in one file,
// and label it 'price list'"). The list itself is src/config/priceList.ts; this flag decides whether the app may use it.
// MIMA_PRICE_LIST: an explicit value wins (1/on/true, 0/off/false); unset = ON for the TEST profile only (unless
// MIMA_FLAG_DEFAULTS=0), OFF on LIVE. A live Square price (SQUARE_ACCESS_TOKEN) always wins over the list.
import { flagDefaultsOn } from './flagDefaults.mjs';

export function priceListEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_PRICE_LIST ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}
