// v1.10.10 (Gabe t259u, 18 Nov 2026 2:39 PM HST): Office > Passwords & PINs. The head coach / admin rotates the
// studio passcode, the coach PIN and the Admin PIN from inside the app, instead of a bot editing Netlify env vars.
//
// Flag MIMA_ADMIN_PINS: TEST on unless =0; production only with =1 (and Office on).
// Storage: the same strong-consistency Netlify Blobs store the lockout uses (server only). Only salted scrypt hashes
// are stored (same format as MIMA_*_PIN_HASH). The env hashes stay as the fallback/"factory" values: a PIN changed
// in the app overrides its env hash; "Reset to setup value" removes the override.
// Every change needs an Admin session AND the current Admin PIN typed again (wrong -> counts toward the IP lockout).
// Audit: who (admin), what (which PIN), when, and a short HMAC tag of the IP. PINs and hashes are never logged or returned.
import crypto from 'node:crypto';

export const PIN_TARGETS = Object.freeze(['studio', 'coach', 'admin']);
export const PIN_LABEL = Object.freeze({ studio: 'Studio passcode (iPad unlock)', coach: 'Coach PIN', admin: 'Admin PIN (head coach)' });
export const PIN_RULES = Object.freeze({ studio: { min: 4, max: 8 }, coach: { min: 4, max: 8 }, admin: { min: 6, max: 8 } });
export const OVERRIDE_KEY = 'pin-overrides-v1';
export const AUDIT_KEY = 'pin-audit-v1';
export const AUDIT_MAX = 100;

/**
 * On unless MIMA_ADMIN_PINS=0, on TEST and (v1.11.0, Gabe t259u: he asked for this admin login himself) on LIVE too.
 * On LIVE with Office off it is "PINs only": the Office button opens just the Passwords & PINs screen behind the Admin PIN.
 */
export function adminPinsEnabled(env = {}, profile = 'test') {
  const v = String(env.MIMA_ADMIN_PINS ?? '').trim().toLowerCase();
  return !(v === '0' || v === 'off' || v === 'false');
}

/** Env pins with any in-app overrides on top. Never throws: if the store can't be read, the env pins are used. */
export async function effectivePins(cfg, store, parsePinHash) {
  const base = { ...cfg.pins };
  if (!cfg.adminPins) return base;
  let o = null;
  try {
    o = await store.get(OVERRIDE_KEY);
  } catch {
    o = null;
  }
  for (const t of PIN_TARGETS) {
    const p = o && o[t] && typeof o[t].hash === 'string' ? parsePinHash(o[t].hash) : null;
    if (p) base[t] = p;
  }
  return base;
}

/** Validation for a new PIN. Returns an error code or null. Never echoes the PIN. */
export function checkNewPin(target, pin, confirm) {
  if (!PIN_TARGETS.includes(target)) return 'bad_target';
  const s = String(pin ?? '');
  const r = PIN_RULES[target];
  if (!new RegExp(`^\\d{${r.min},${r.max}}$`).test(s)) return 'bad_format';
  if (String(confirm ?? '') !== s) return 'mismatch';
  if (/^(\d)\1+$/.test(s)) return 'too_simple'; // 0000, 111111
  if ('0123456789'.includes(s) || '9875550171'.includes(s)) return 'too_simple'; // 1234, 987654
  return null;
}

export const PIN_ERROR_TEXT = Object.freeze({
  bad_target: 'Pick which PIN to change.',
  bad_format: 'Use digits only: 4–8 for the studio passcode and coach PIN, 6–8 for the Admin PIN.',
  mismatch: "The two new PINs don't match.",
  too_simple: 'That PIN is too easy to guess (like 1111 or 1234). Pick another.',
  same_as_now: "That's already the PIN. Pick a different one.",
  admin_clash: "The studio passcode can't be the same as the Admin PIN (anyone at the iPad could open Admin).",
  wrong_admin: "Your current Admin PIN wasn't right.",
  no_admin_pin: 'There is no Admin PIN set up on this site yet.',
});

const ipTag = (ip, secret) => crypto.createHmac('sha256', secret).update(`audit-ip:${ip || 'unknown'}`).digest('hex').slice(0, 8);

/**
 * Routes: GET /api/admin/pins (status + audit), POST /api/admin/pins {action:'set'|'reset', target, currentAdminPin, newPin, confirmPin}.
 * The caller (secure.mjs) has already checked: flag on, iPad session, Admin coach session.
 */
export function createAdminPinRoutes(cfg, { store, now, lockout, hashPin, verifyPin, parsePinHash, confirmAdminPin }) {
  async function status() {
    const o = (await store.get(OVERRIDE_KEY).catch(() => null)) || {};
    const audit = ((await store.get(AUDIT_KEY).catch(() => null)) || []).slice(-20).reverse();
    return {
      enabled: true,
      pins: PIN_TARGETS.map((t) => ({
        target: t,
        label: PIN_LABEL[t],
        set: !!(o[t] || cfg.pins[t]),
        source: o[t] ? 'app' : cfg.pins[t] ? 'setup' : 'none',
        changedAt: o[t]?.at ?? null,
        rules: PIN_RULES[t],
      })),
      audit,
    };
  }

  async function change(body, { ip, actor }) {
    const action = body?.action === 'reset' ? 'reset' : 'set';
    const target = body?.target;
    if (!PIN_TARGETS.includes(target)) return { status: 400, error: 'bad_target' };
    const pins = await effectivePins(cfg, store, parsePinHash);
    if (!pins.admin) return { status: 409, error: 'no_admin_pin' };
    // Re-type the CURRENT Admin PIN for every change (a stolen 10-minute session alone can't rotate anything).
    // v1.14.38 (review R5): or the signed-in Admin person's OWN PIN (Gabe / Renee), as Coach PINs already allowed.
    const okPin = confirmAdminPin ? (await confirmAdminPin(body?.currentAdminPin, actor)) === 'ok' : verifyPin(body?.currentAdminPin, pins.admin);
    if (!okPin) {
      await lockout.fail(ip);
      return { status: 422, error: 'wrong_admin' }; // not 401: the app treats 401 as "iPad signed out"
    }
    const o = (await store.get(OVERRIDE_KEY).catch(() => null)) || {};
    let warnings = [];
    if (action === 'reset') {
      delete o[target];
    } else {
      const err = checkNewPin(target, body?.newPin, body?.confirmPin);
      if (err) return { status: 400, error: err };
      if (pins[target] && verifyPin(body.newPin, pins[target])) return { status: 400, error: 'same_as_now' };
      if (target === 'studio' && verifyPin(body.newPin, pins.admin)) return { status: 400, error: 'admin_clash' };
      if (target === 'admin' && pins.studio && verifyPin(body.newPin, pins.studio)) return { status: 400, error: 'admin_clash' };
      // Allowed but flagged: studio passcode == coach PIN means anyone who can unlock the iPad can open Coach mode.
      const other = target === 'studio' ? 'coach' : target === 'coach' ? 'studio' : null;
      if (other && pins[other] && verifyPin(body.newPin, pins[other])) warnings.push('same_as_' + other);
      if (target === 'admin' && pins.coach && verifyPin(body.newPin, pins.coach)) warnings.push('same_as_coach');
      o[target] = { hash: hashPin(String(body.newPin)), at: now() };
    }
    await lockout.success(ip);
    await store.set(OVERRIDE_KEY, o);
    const audit = (await store.get(AUDIT_KEY).catch(() => null)) || [];
    audit.push({ at: now(), action, target, by: actor || 'admin', ip: ipTag(ip, cfg.secret), warnings });
    await store.set(AUDIT_KEY, audit.slice(-AUDIT_MAX));
    return { status: 200, body: { ok: true, action, target, warnings, ...(await status()) } };
  }

  return { status, change };
}
