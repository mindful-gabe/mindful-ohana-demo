// v1.14.18 (Gabe t387u, 21-22 Nov 2026: "everything finished ON; only really risky things stay off").
// One rule for every feature flag that defaults ON now:
//   - an explicit value wins: 0 / off / false = off, 1 / on / true = on (on TEST and LIVE alike);
//   - otherwise the flag is ON;
//   - MIMA_FLAG_DEFAULTS=0 on a site puts every such flag back to its OLD default in one step (undo switch).
// Kept OFF (not routed through here, Gabe's exceptions): MIMA_AUTOCHARGE_ON_YES, MIMA_ROLLING_GENERATE, MIMA_PROMOTION_UNDO (LIVE also requires MIMA_PROMOTION_UNDO_LIVE_CONFIRMED and award privileges),
// MIMA_SOTM_WRITES on LIVE (TEST base only by design), the TEST SMS allowlist on LIVE. There is no delete flag.
const OFF = /^(0|off|false)$/i;
const ON = /^(1|on|true)$/i;

/** false only when MIMA_FLAG_DEFAULTS is 0 / off / false. */
export function flagDefaultsOn(env = {}) {
  return !OFF.test(String(env?.MIMA_FLAG_DEFAULTS ?? '').trim());
}

/** Explicit value wins; unset (or unknown) = ON, or `oldDefault` while MIMA_FLAG_DEFAULTS=0. */
export function flagOn(env = {}, name, oldDefault = false) {
  const v = String(env?.[name] ?? '').trim();
  if (OFF.test(v)) return false;
  if (ON.test(v)) return true;
  return flagDefaultsOn(env) ? true : !!oldDefault;
}

/** Office Inbox v1  is OFF unless explicitly enabled (=1/true), on either profile. Never use flagOn here. */
export function officeInboxFlagOn(env = {}) {
  return /^(1|true)$/i.test(String(env.MIMA_OFFICE_INBOX ?? '').trim());
}
