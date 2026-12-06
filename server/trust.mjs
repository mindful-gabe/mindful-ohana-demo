// v1.14.13 (Gabe, 21 Nov 2026: "tired of entering codes"). Trusted devices, so a device is asked for a code ONCE, ever:
//   - device trust: issued with a correct studio passcode ({ remember: true } on /api/auth role studio). On every open the iPad /
//     phone trades it for the normal (end-of-day) device session: no daily passcode, straight into the app.
//   - coach trust: issued on the PHONE with the coach's own PIN ({ phone: true, remember: true } on /api/review/auth). On every
//     open / after Coach mode times out the phone trades it for a coach session + personal session as that coach: the coach PIN
//     is asked once on that phone, never again.
// Tokens never expire on their own (Gabe: "no expiry unless he signs out"), but every token has a server-side record (Blobs
// `trust:<id>`): signing out deletes it, and a token whose record is gone is refused. A coach whose PIN was removed or disabled
// gets nothing from a coach trust. The short sessions they are traded for are exactly the existing ones, so every write route
// still checks the same device / coach / personal sessions as before. No PIN, token or secret is ever logged.
import crypto from 'node:crypto';

export const TRUST_DEVICE_PATH = '/api/auth/trusted';
export const TRUST_COACH_PATH = '/api/auth/coach-trusted';
export const TRUST_SIGNOUT_PATH = '/api/auth/signout';
const KEY = (id) => `trust:${id}`;
const ID_RE = /^[A-Za-z0-9_-]{16,40}$/;

const b64 = (s) => Buffer.from(s).toString('base64url');
const keyOf = (secret) => crypto.createHmac('sha256', String(secret)).update('mima-trust-v1').digest();
const sign = (secret, body) => crypto.createHmac('sha256', keyOf(secret)).update(body).digest('base64url');

export function createTrust(cfg, { store, now = () => Date.now() }) {
  /** Issue a trust token (kind 'device' or 'coach'; coach carries the coach key in `sub`). */
  async function issue(kind, sub = null, { studioUnlocked = false } = {}) {
    const id = crypto.randomBytes(18).toString('base64url');
    await store.set(KEY(id), { kind, sub, gymId: cfg.gymId, at: new Date(now()).toISOString(), ...(studioUnlocked ? { studioUnlocked } : {}) }, { strict: studioUnlocked });
    const body = b64(JSON.stringify({ i: id, k: kind, s: sub, g: cfg.gymId }));
    return `t1.${body}.${sign(cfg.secret, body)}`;
  }
  /** The record behind a valid, not-revoked token of `kind`; null otherwise. */
  async function check(token, kind, { strict = false } = {}) {
    const m = /^t1\.([A-Za-z0-9_-]{10,400})\.([A-Za-z0-9_-]{43})$/.exec(String(token || ''));
    if (!m) return null;
    const want = sign(cfg.secret, m[1]);
    if (!crypto.timingSafeEqual(Buffer.from(want), Buffer.from(m[2]))) return null;
    let p;
    try {
      p = JSON.parse(Buffer.from(m[1], 'base64url').toString());
    } catch {
      return null;
    }
    if (!p || p.k !== kind || p.g !== cfg.gymId || !ID_RE.test(String(p.i))) return null;
    const rec = await store.get(KEY(p.i), { strict });
    if (!rec || rec.kind !== kind || rec.gymId !== cfg.gymId || (rec.sub ?? null) !== (p.s ?? null)) return null;
    return { id: p.i, ...rec };
  }
  /** Sign out: forget the token(s) on the server (unknown / invalid tokens are ignored). */
  async function revoke(token, kind) {
    const r = await check(token, kind);
    if (r) await store.del(KEY(r.id));
    return !!r;
  }
  return { issue, check, revoke };
}
