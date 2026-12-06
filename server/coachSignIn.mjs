// v1.14.25 (Gabe 22 Nov 2026, 10:01 + 10:04 AM): the login is the coach's own name + their OWN personal coach PIN, and that
// same PIN signs into the app AND opens Coach Mode, so each coach knows ONE PIN. It replaces the shared Studio Passcode screen.
// The Admin PIN stays separate. Every coach (Gabe included) can change their own PIN, at the login and in Coach Mode: any
// 4 letters or digits, never a trivial one, and only after typing the current passcode. A "suggest changing your PIN" prompt exists
// behind MIMA_SUGGEST_PIN_CHANGE, OFF by default (Gabe: keep it off for a couple of weeks); changing is never forced.
//
// Routes (no session needed; the personal PIN is the proof; same lockout and per-IP limits as /api/auth):
//   GET  /api/auth/coaches   -> { coaches: [{ key, first, title }], pinLength, suggestChange }  (names only, never PINs)
//   POST /api/auth/coach     { coach, pin, remember? }  -> device session + Coach-mode session + personal session (+ trusts)
//   POST /api/auth/coach-pin { coach, currentPin, newPin, confirmPin } -> that coach's PIN changes (stored hashed, Blobs)
import crypto from 'node:crypto';
import { AUDIT_KEY, AUDIT_MAX } from './adminPins.mjs';
import { COACH_PIN_LENGTH, COACH_PIN_RE, COACH_PINS_KEY, effectiveCoaches, isDigitPin, isHeadCoachTitle, trivialPin } from './coachPins.mjs';
import { lockedBody } from './lockoutText.mjs';

export const COACHES_PATH = '/api/auth/coaches';
export const COACH_SIGNIN_PATH = '/api/auth/coach';
export const COACH_PIN_CHANGE_PATH = '/api/auth/coach-pin';

const KEY_RE = /^[a-z][a-z0-9_]{1,20}$/;
// v1.14.37 (Gabe 22 Nov 5:17 PM): personal PINs are numbers only. The letters login (first 4 letters of the name) is gone.
const PIN_RE = COACH_PIN_RE;

/** The coach's starting PIN (the first 4 letters of the first name), as the app already treats it (defaultPin). */
export const defaultPinFor = (first) => String(first || '').toLowerCase().replace(/[^a-z]/g, '').slice(0, 4);

// v1.14.38: trivialPin lives in coachPins.mjs now (the reset's temporary PIN uses it too); re-exported for older imports.
export { trivialPin };

export const SIGNIN_ERROR_TEXT = Object.freeze({
  bad_pin: "That passcode isn't right for this coach.",
  bad_format: 'A passcode is exactly 4 numbers.',
  mismatch: "The two new passcodes don't match.",
  too_simple: 'That passcode is too easy to guess (like 1234 or 1111). Pick another.',
  same_as_now: 'The new passcode is the same as your current one.',
  pick_another: 'Choose a different passcode.',
  wrong_current: "Your current passcode wasn't right.",
  must_change: 'Your PIN was reset by the head coach. Choose a new PIN to continue.',
});

const ipTag = (ip, secret) => crypto.createHmac('sha256', secret).update(`audit-ip:${ip || 'unknown'}`).digest('hex').slice(0, 8);
async function readCoachStore(store) {
  try {
    const v = await store.get(COACH_PINS_KEY);
    return v && typeof v === 'object' && v.coaches && typeof v.coaches === 'object' ? v : { coaches: {} };
  } catch {
    return { coaches: {} };
  }
}

/**
 * deps: { store, now, lockout, verifyPin, hashPin, parsePinHash, effectivePins, signSession, trust, log }.
 * Each handler returns [status, body]. The caller (secure.mjs) applies the per-IP limits first.
 */
/**
 * v1.14.84 (CALAHR 3:15 PM item 6, "PIN asked twice"): with MIMA_SIGNIN_COACH_MODE on, the "Who's coaching?" sign-in on an iPad
 * lands in Coach Mode (one PIN). Off = Gabe's 23 Nov rule (v1.14.57): a shared iPad opens in Student Mode after sign-in and Coach
 * Mode asks again. An explicit value wins (1/on/true, 0/off/false); unset = ON on the TEST profile, OFF on LIVE.
 */
export function signInCoachModeEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_SIGNIN_COACH_MODE ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

export function createCoachSignIn(cfg, deps) {
  const { store, now, lockout, verifyPin, hashPin, parsePinHash, effectivePins, signSession, trust, log = () => {}, notifications, onSignIn } = deps;
  const suggestChange = !!cfg.suggestPinChange;

  async function coaches() {
    const { list } = await effectiveCoaches(cfg, store, parsePinHash);
    return [200, { coaches: list.map((c) => ({ key: c.key, first: c.first, title: c.title })), pinLength: COACH_PIN_LENGTH, suggestChange, ...(cfg.offlineCoachPasscodes ? { offlineCoachPasscodes: true } : {}) }];
  }

  /** Checks one coach's PIN with the lockout. -> { who } or { error: [status, body] }. */
  async function check(ip, key, pin) {
    // v1.14.43 (CALAHR 23 Nov C: PIN check under ~2 s): the lockout state and the coach list are read together, not one after another
    // v1.14.72 (CALAHR perf 6, "Checking..." ~10 s on TEST): the coach's own pause is read in the same round trip too (it only
    // needs the key the device sent; it is used only when that key is a real coach).
    const keyOk = typeof key === 'string' && /^[a-z0-9_-]{1,40}$/i.test(key);
    const [w, eff, awRaw] = await Promise.all([lockout.why(ip), effectiveCoaches(cfg, store, parsePinHash, { strict: cfg.offlineCoachPasscodes }),
      keyOk && lockout.accountWait ? lockout.accountWait(key) : 0]);
    if (w.ms > 0) return { error: [429, lockedBody(w.ms, w.scope)] };
    const who = typeof key === 'string' ? eff.list.find((c) => c.key === key) : null;
    // v1.14.38 (review R3): 10 wrong PINs for this coach from anywhere (any device, any wifi) pause their PIN checks for 2 minutes
    const aw = who ? awRaw : 0;
    if (aw > 0) return { error: [429, lockedBody(aw, 'coach')] };
    // numbers only (v1.14.37): a letter PIN never matches, even an old letters hash; scrypt still runs so timing says nothing
    const ok = verifyPin(isDigitPin(pin) ? pin : 'x', who && isDigitPin(pin) ? eff.pins[who.key] : null);
    if (!who || !ok) {
      await lockout.fail(ip);
      if (who) await lockout.accountFail?.(who.key);
      return { error: [401, { error: 'bad_pin', message: SIGNIN_ERROR_TEXT.bad_pin }] };
    }
    return { who, eff };
  }

  async function signIn(body, { ip }) {
    if (!body || typeof body !== 'object' || Object.keys(body).some((k) => !['coach', 'pin', 'remember'].includes(k))) return [400, { error: 'bad_request' }];
    if (body.remember !== undefined && typeof body.remember !== 'boolean') return [400, { error: 'bad_request' }];
    const t0 = Date.now();
    const r = await check(ip, body.coach, body.pin);
    if (r.error) return r.error;
    const who = r.who;
    const tCheck = Date.now() - t0;
    // v1.14.34 (Gabe item 7): after a reset the starting PIN only lets the coach choose a new one (POST /api/auth/coach-pin).
    if (who.mustChange) {
      log(`409 POST ${COACH_SIGNIN_PATH} coach=${who.key} must_change`);
      return [409, { error: 'must_change', message: SIGNIN_ERROR_TEXT.must_change, coach: who.key }];
    }
    const t = now();
    const device = signSession({ role: 'device', gymId: cfg.gymId, now: t, tz: cfg.timezone, unlock: 'coach' }, cfg.secret);
    const coach = signSession({ role: 'coach', gymId: cfg.gymId, now: t, sub: who.key, tz: cfg.timezone }, cfg.secret);
    const personal = signSession({ role: 'reviewer', gymId: cfg.gymId, now: t, sub: who.key, tz: cfg.timezone }, cfg.secret);
    const remember = body.remember === true;
    const defaultPin = String(body.pin).toLowerCase() === defaultPinFor(who.first);
    // v1.14.43: the independent writes after a right PIN run together (each Blobs call is a round trip)
    const [, , deviceTrust, coachTrust, , clockNotice] = await Promise.all([
      lockout.success(ip),
      lockout.accountSuccess?.(who.key),
      remember ? trust.issue('device') : null,
      remember ? trust.issue('coach', who.key) : null,
      cfg.clockV2 ? notifications?.reminder(who, defaultPin, suggestChange) : null,
      onSignIn?.(who),
    ]);
    // v1.14.72: timings in the log (no PIN, no token): total, the PIN check, and the writes after it
    log(`200 POST ${COACH_SIGNIN_PATH} coach=${who.key}${remember ? ' remembered' : ''} ms=${Date.now() - t0} check=${tCheck}`);
    return [200, {
      token: device.token, role: 'device', gymId: cfg.gymId, expiresAt: device.expiresAt, ...(deviceTrust ? { trust: deviceTrust } : {}),
      coach: { token: coach.token, role: 'coach', gymId: cfg.gymId, expiresAt: coach.expiresAt },
      personal: { token: personal.token, expiresAt: personal.expiresAt, defaultPin, reviewer: { key: who.key, label: who.first, title: who.title, first: who.first, head: isHeadCoachTitle(who.title) } },
      ...(coachTrust ? { coachTrust } : {}),
      defaultPin, clockNotice,
      ...(cfg.signInCoachMode ? { coachMode: true } : {}), // v1.14.84: one PIN lands in Coach Mode (MIMA_SIGNIN_COACH_MODE)
      // the prompt is shown only with the flag on AND a coach still on their starting PIN; never forced
      suggestChange: suggestChange && defaultPin && !cfg.clockV2,
    }];
  }

  async function changePin(body, { ip }) {
    // Check the coach and both lockouts before validating the proposal. A valid current PIN must never clear a refused change.
    const r = await check(ip, body?.coach, body?.currentPin);
    if (r.error) return r.error[0] === 401 ? [422, { error: 'wrong_current', message: SIGNIN_ERROR_TEXT.wrong_current }] : r.error;
    const { who, eff } = r;
    const refuse = async (code) => {
      await lockout.fail(ip);
      await lockout.accountFail?.(who.key);
      return [400, { error: code, message: SIGNIN_ERROR_TEXT[code] }];
    };
    const keys = ['coach', 'currentPin', 'newPin', 'confirmPin'];
    if (!body || typeof body !== 'object' || Object.keys(body).some((k) => !keys.includes(k))) return refuse('bad_request');
    const newPin = String(body.newPin ?? '');
    if (!PIN_RE.test(newPin)) return refuse('bad_format');
    if (String(body.confirmPin ?? '') !== newPin) return refuse('mismatch');
    if (newPin === String(body.currentPin)) return refuse('same_as_now');
    if (trivialPin(newPin)) return refuse('too_simple');
    const shared = await effectivePins(cfg, store, parsePinHash);
    // Keep cross-coach uniqueness: /api/auth's legacy Coach/Admin dialogs identify unnamed callers by PIN alone.
    // Both shared and personal collisions give the same counted refusal, without naming the matching kind or coach.
    for (const kind of ['studio', 'coach', 'admin']) if (shared[kind] && verifyPin(newPin, shared[kind])) return refuse('pick_another');
    for (const [k, p] of Object.entries(eff.pins)) if (k !== who.key && p && verifyPin(newPin, p)) return refuse('pick_another');
    const s = await readCoachStore(store);
    s.coaches[who.key] = { title: who.title, first: who.first, staffId: who.staffId ?? null, hash: hashPin(newPin), at: now(), by: who.key, self: true };
    await store.set(COACH_PINS_KEY, s);
    const audit = (await store.get(AUDIT_KEY).catch(() => null)) || [];
    audit.push({ at: now(), action: 'self-change', target: `coach:${who.key}`, by: who.key, ip: ipTag(ip, cfg.secret), warnings: [] });
    await store.set(AUDIT_KEY, audit.slice(-AUDIT_MAX));
    await lockout.success(ip);
    await lockout.accountSuccess?.(who.key);
    if (cfg.clockV2) await notifications?.reminder(who, false, true);
    log(`200 POST ${COACH_PIN_CHANGE_PATH} coach=${who.key}`);
    return [200, { ok: true, coach: who.key }];
  }

  return { coaches, signIn, changePin, KEY_RE };
}
