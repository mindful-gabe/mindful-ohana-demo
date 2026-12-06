// v1.12.x (Gabe t267u, 18 Nov 2026 5:16 PM HST): "every coach should have their own pin". Each coach or assistant gets a
// PERSONAL PIN, managed by the head coach in Office > PINs (Admin session + current Admin PIN typed again, same as
// v1.10.10). Anything that SENDS (parent texts), charges, or gives app feedback needs the personal PIN, so the app records
// which coach it was and a parent text is signed by that coach. The shared coach PIN still opens Coach mode.
//
// Storage: the same strong-consistency Netlify Blobs store as the PIN overrides (server only). Only salted scrypt hashes.
// The older env reviewers (MIMA_REVIEWERS + MIMA_REVIEWER_<KEY>_PIN_HASH, v1.9.0) still work; an entry made in the app
// overrides the env one with the same key. PINs and hashes are never logged or returned.
import crypto from 'node:crypto';
import { AUDIT_KEY, AUDIT_MAX } from './adminPins.mjs';
import { canOpenAdmin } from './adminAccess.mjs';

export const COACH_PINS_KEY = 'coach-pins-v1';
export const COACH_TITLES = Object.freeze(['Head Coach', 'Coach', 'Assistant Coach', 'Assistant', 'Office']);
/** Personal PINs are 4 digits: the iPad PIN pad is 4 digits (gymConfig.pinPolicy.length). */
export const COACH_PIN_LENGTH = 4;
/** v1.14.37 (Gabe 22 Nov 5:17 PM): personal PINs are NUMBERS ONLY (no more letters / first-4-letters-of-the-name PINs). */
export const COACH_PIN_RE = new RegExp(`^[0-9]{${COACH_PIN_LENGTH}}$`);
export const isDigitPin = (v) => typeof v === 'string' && COACH_PIN_RE.test(v);

export const COACH_PIN_ERROR_TEXT = Object.freeze({
  bad_key: 'Pick a short id for this coach (lowercase letters, e.g. "milo").',
  bad_name: 'Type the coach\'s first name (letters only, up to 30).',
  bad_title: 'Pick a role: Head Coach, Coach, Assistant Coach, Assistant or Admin.', // v1.14.65: the saved value stays "Office"; the screen says Admin
  bad_staff: 'The Airtable record ID must look like rec followed by 14 letters/numbers (or leave it blank).',
  bad_format: 'A personal PIN is exactly 4 numbers.',
  mismatch: "The two new PINs don't match.",
  reset_pin_needed: 'Type a temporary 4-number PIN (twice) to reset to. They choose a new one at their next sign-in.',
  too_simple: 'That PIN is too easy to guess (like 1111 or 1234). Pick another.',
  pin_needed: 'A new coach needs a PIN.',
  shared_clash: "A personal PIN can't be the same as the studio passcode, the shared coach PIN or the Admin PIN.",
  coach_clash: 'Another coach already uses that PIN. Pick a different one.',
  wrong_admin: "Your current Admin PIN (or your own PIN) wasn't right.",
  no_admin_pin: 'There is no Admin PIN set up on this site yet.',
  not_found: 'No coach with that id.',
  bad_action: 'Unknown action.',
});

const NAME_RE = /^[A-Za-zÀ-ÿ'’. -]{1,30}$/;
const KEY_RE = /^[a-z][a-z0-9_]{1,20}$/;
const isRec = (v) => typeof v === 'string' && /^rec[A-Za-z0-9]{14}$/.test(v);
export const isHeadCoachTitle = (t) => /head\s*coach/i.test(String(t || ''));

async function readStore(store, strict = false) {
  try {
    const v = await store.get(COACH_PINS_KEY, { strict });
    return v && typeof v === 'object' && v.coaches && typeof v.coaches === 'object' ? v : { coaches: {} };
  } catch (error) {
    if (strict) throw error;
    return { coaches: {} };
  }
}

/**
 * Everyone who can sign in with a personal PIN: env reviewers, then app entries on top (same key -> app wins;
 * a disabled app entry removes that person). Returns { list: [{key,title,first,staffId,source}], pins: {key: parsed} }.
 * With strict enabled, a store failure propagates to the caller.
 */
export async function effectiveCoaches(cfg, store, parsePinHash, { strict = false } = {}) {
  const list = [];
  const pins = {};
  for (const r of cfg.reviewers || []) {
    list.push({ key: r.key, title: r.title, first: r.first, staffId: null, source: 'setup' });
    pins[r.key] = cfg.reviewerPins?.[r.key] || null;
  }
  const s = await readStore(store, strict);
  for (const [key, c] of Object.entries(s.coaches)) {
    if (!KEY_RE.test(key) || !c) continue;
    const i = list.findIndex((x) => x.key === key);
    if (c.disabled) {
      if (i >= 0) list.splice(i, 1);
      delete pins[key];
      continue;
    }
    const parsed = typeof c.hash === 'string' ? parsePinHash(c.hash) : null;
    if (!parsed) {
      // Name/role/record edit of an env reviewer without a new PIN: the env hash keeps working.
      if (c.meta && i >= 0) list[i] = { ...list[i], title: c.title, first: c.first, staffId: isRec(c.staffId) ? c.staffId : null };
      continue;
    }
    // v1.14.34 (Gabe item 7): mustChange = the head coach reset this PIN to the starting one; the coach must pick a new one.
    const entry = { key, title: c.title, first: c.first, staffId: isRec(c.staffId) ? c.staffId : null, source: 'app', ...(c.mustChange ? { mustChange: true } : {}) };
    if (i >= 0) list[i] = entry;
    else list.push(entry);
    pins[key] = parsed;
  }
  return { list, pins };
}

// Office > PINs "Save" keeps its original rule (all one digit, a straight run); a reset's temporary PIN uses trivialPin (v1.14.38).
const tooSimple = (s) => /^([a-z0-9])\1+$/.test(s) || '0123456789'.includes(s) || '9875550171'.includes(s);
const COMMON_PINS = new Set(['1004', '2580', '1379', '1397', '0852', '2468', '1357', '6969', '4200']);
/**
 * Trivial PINs are refused (v1.14.25; numbers only since v1.14.37; v1.14.38 review R8: also a reset's temporary PIN): all one
 * digit (0000, 1111), runs up or down (1234, 4321, 0123, 7890), a repeated pair (1212), a mirrored pair (1221) and a few common
 * patterns (2580, 1357 ...). A PIN that is not 4 digits is not "trivial": it is refused as bad_format first.
 */
export function trivialPin(pin) {
  const p = String(pin || '');
  if (!COACH_PIN_RE.test(p)) return false;
  if (/^(.)\1+$/.test(p)) return true;
  if ('01234567890'.includes(p) || '09876543210'.includes(p)) return true;
  if (p[0] === p[2] && p[1] === p[3]) return true;
  if (p[0] === p[3] && p[1] === p[2]) return true;
  return COMMON_PINS.has(p);
}

/** v1.14.38 (review R8): when a coach's PIN was reset or turned off: trusted devices and personal sessions from before it end. */
export const coachSignOutKey = (key) => `coach-signout:${key}`;
export async function coachSignedOutAt(store, key, { strict = false } = {}) {
  if (typeof key !== 'string' || !key) return 0;
  try {
    const v = await store.get(coachSignOutKey(key));
    return typeof v === 'number' ? v : typeof v?.at === 'number' ? v.at : 0;
  } catch (error) {
    if (strict) throw error;
    return 0;
  }
}

/** Per-request snapshot and promise cache: at most one settings read and one signout read per named coach. */
export function coachSessionGuard(cfg, store, parsePinHash) {
  let coaches;
  const cuts = new Map();
  const effective = () => coaches ||= (async () => {
    // Read before effectiveCoaches' legacy fallback, so a failed read cannot revive disabled env credentials.
    const settings = await store.get(COACH_PINS_KEY);
    return effectiveCoaches(cfg, { get: async () => settings }, parsePinHash);
  })();
  const cutFor = (key) => {
    if (!cuts.has(key)) cuts.set(key, coachSignedOutAt(store, key, { strict: true }));
    return cuts.get(key);
  };
  return {
    effective,
    async revocation(token) {
      // Shared studio/coach sessions have no personal identity to revoke.
      if (!token || typeof token.s !== 'string') return null;
      const [{ list }, cut] = await Promise.all([effective(), cutFor(token.s)]);
      const who = list.find((c) => c.key === token.s);
      if (cut && token.iat < cut) return 'signed_out';
      return !who || who.mustChange ? 'pin_unavailable' : null;
    },
  };
}

/**
 * v1.14.38 (review R5): the PIN that confirms an Admin change (Coach PINs, Passwords & PINs, Pay & hours): the shared Admin PIN,
 * or the OWN PIN of the Admin person signed in (the Admin session's `sub`: Gabe or Renee; item 9). -> 'ok' | error code.
 */
export async function confirmAdmin(cfg, { store, verifyPin, parsePinHash, effectivePins, canOpenAdmin }, pin, actor) {
  const shared = await effectivePins(cfg, store, parsePinHash);
  const { pins } = await effectiveCoaches(cfg, store, parsePinHash);
  const actorPin = actor && actor !== 'admin' && pins[actor] && canOpenAdmin({ key: actor }, cfg.adminPeopleEnv) ? pins[actor] : null;
  if (!shared.admin && !actorPin) return 'no_admin_pin';
  const okShared = shared.admin ? verifyPin(pin, shared.admin) : false;
  const okOwn = actorPin ? verifyPin(pin, actorPin) : false;
  return okShared || okOwn ? 'ok' : 'wrong_admin';
}
const ipTag = (ip, secret) => crypto.createHmac('sha256', secret).update(`audit-ip:${ip || 'unknown'}`).digest('hex').slice(0, 8);

/**
 * Routes: GET /api/admin/coaches (list, no PINs/hashes) and POST /api/admin/coaches
 *   { action: 'save', key, first, title, staffId?, newPin?, confirmPin?, currentAdminPin }  (add or edit; PIN needed to add)
 *   { action: 'disable', key, currentAdminPin }                                             (that personal PIN stops working)
 * The caller (secure.mjs) has already checked: flag on, iPad session, Admin coach session.
 */
export function createCoachPinRoutes(cfg, { store, now, lockout, hashPin, verifyPin, parsePinHash, effectivePins }) {
  async function status() {
    const { list } = await effectiveCoaches(cfg, store, parsePinHash);
    const s = await readStore(store);
    const disabled = Object.entries(s.coaches)
      .filter(([, c]) => c && c.disabled)
      .map(([key, c]) => ({ key, title: c.title || '', first: c.first || key, staffId: isRec(c.staffId) ? c.staffId : null, source: 'disabled' }));
    return {
      enabled: true,
      pinLength: COACH_PIN_LENGTH,
      titles: COACH_TITLES,
      coaches: list.map((c) => ({ ...c, head: isHeadCoachTitle(c.title), changedAt: s.coaches[c.key]?.at ?? null })),
      disabled,
    };
  }

  async function change(body, { ip, actor }) {
    const action = body?.action;
    if (action !== 'save' && action !== 'disable' && action !== 'reset') return { status: 400, error: 'bad_action' };
    const key = typeof body?.key === 'string' ? body.key.trim().toLowerCase() : '';
    if (!KEY_RE.test(key)) return { status: 400, error: 'bad_key' };
    const shared = await effectivePins(cfg, store, parsePinHash);
    const s = await readStore(store);
    const { list, pins } = await effectiveCoaches(cfg, store, parsePinHash);
    // v1.14.36 (Gabe 5:17 PM: Gabe/Renee can reset others): the shared Admin PIN, or the signed-in Admin person's OWN PIN.
    const ok = await confirmAdmin(cfg, { store, verifyPin, parsePinHash, effectivePins, canOpenAdmin }, body?.currentAdminPin, actor);
    if (ok === 'no_admin_pin') return { status: 409, error: 'no_admin_pin' };
    if (ok !== 'ok') {
      await lockout.fail(ip);
      return { status: 422, error: 'wrong_admin' };
    }
    const existing = list.find((c) => c.key === key) || null;
    if (action === 'reset') {
      // v1.14.34 (Gabe 22 Nov 2:22 PM, item 7): the head coach resets a coach's PIN; the coach must choose a new PIN at their next
      // sign-in. v1.14.37 (Gabe 5:17 PM, numbers only): no more letter starting PIN; Gabe/Renee type a temporary 4-number PIN
      // (twice). The PIN itself is never shown or logged.
      if (!existing) return { status: 404, error: 'not_found' };
      const start = String(body?.newPin ?? '');
      if (!start) return { status: 400, error: 'reset_pin_needed' };
      if (!isDigitPin(start)) return { status: 400, error: 'bad_format' };
      if (String(body?.confirmPin ?? '') !== start) return { status: 400, error: 'mismatch' };
      if (trivialPin(start)) return { status: 400, error: 'too_simple' }; // v1.14.38 (review R8): no 0000 / 1234 temporary PINs
      for (const t of ['studio', 'coach', 'admin']) if (shared[t] && verifyPin(start, shared[t])) return { status: 400, error: 'shared_clash' };
      for (const [k, p] of Object.entries(pins)) if (k !== key && p && verifyPin(start, p)) return { status: 400, error: 'coach_clash' };
      s.coaches[key] = { title: existing.title, first: existing.first, staffId: existing.staffId ?? null, hash: hashPin(start), mustChange: true, at: now(), by: actor };
      await store.set(coachSignOutKey(key), now()); // v1.14.38 (review R8): signed out of trusted devices and personal sessions
    } else if (action === 'disable') {
      if (!existing && !s.coaches[key]) return { status: 404, error: 'not_found' };
      const prev = s.coaches[key] || {};
      s.coaches[key] = { title: existing?.title || prev.title || '', first: existing?.first || prev.first || key, staffId: existing?.staffId || prev.staffId || null, disabled: true, at: now(), by: actor };
      await store.set(coachSignOutKey(key), now()); // v1.14.38: a turned-off PIN signs the coach out everywhere too
    } else {
      const first = typeof body.first === 'string' ? body.first.trim() : '';
      const title = typeof body.title === 'string' ? body.title.trim() : '';
      const staffId = body.staffId == null || body.staffId === '' ? null : body.staffId;
      if (!NAME_RE.test(first)) return { status: 400, error: 'bad_name' };
      if (!COACH_TITLES.includes(title)) return { status: 400, error: 'bad_title' };
      if (staffId !== null && !isRec(staffId)) return { status: 400, error: 'bad_staff' };
      const hasPin = body.newPin != null && body.newPin !== '';
      let hash = s.coaches[key]?.disabled ? null : s.coaches[key]?.hash || null;
      if (!hasPin && !existing) return { status: 400, error: 'pin_needed' };
      if (hasPin) {
        const pin = String(body.newPin);
        if (!isDigitPin(pin)) return { status: 400, error: 'bad_format' };
        if (String(body.confirmPin ?? '') !== pin) return { status: 400, error: 'mismatch' };
        if (tooSimple(pin)) return { status: 400, error: 'too_simple' };
        for (const t of ['studio', 'coach', 'admin']) if (shared[t] && verifyPin(pin, shared[t])) return { status: 400, error: 'shared_clash' };
        for (const [k, p] of Object.entries(pins)) if (k !== key && p && verifyPin(pin, p)) return { status: 400, error: 'coach_clash' };
        hash = hashPin(pin);
      }
      // No hash here = an env reviewer whose name/role/record changed: "meta" only, their env PIN keeps working.
      // v1.14.38 (review R4): a reset stays a reset until the coach chooses their own PIN ("Change my PIN"): an Admin Save keeps it
      const keepReset = s.coaches[key]?.mustChange && !s.coaches[key]?.disabled ? { mustChange: true } : {};
      s.coaches[key] = hash ? { title, first, staffId, hash, ...keepReset, at: now(), by: actor } : { title, first, staffId, hash: null, meta: true, at: now(), by: actor };
    }
    await lockout.success(ip);
    await store.set(COACH_PINS_KEY, s);
    const audit = (await store.get(AUDIT_KEY).catch(() => null)) || [];
    audit.push({ at: now(), action: action === 'disable' ? 'disable' : action === 'reset' ? 'reset' : 'set', target: `coach:${key}`, by: actor || 'admin', ip: ipTag(ip, cfg.secret), warnings: [] });
    await store.set(AUDIT_KEY, audit.slice(-AUDIT_MAX));
    return { status: 200, body: { ok: true, action, key, ...(await status()) } };
  }

  return { status, change };
}
