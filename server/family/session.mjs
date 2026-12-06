// Signed family sessions: v1.<base64url(json)>.<base64url(hmac-sha256)>. Audience "mima-family" only.
import crypto from 'node:crypto';

export const FAMILY_AUD = 'mima-family';
const b64u = (buf) => Buffer.from(buf).toString('base64url');

export function signFamilySession({ fam, gids = [], gym, via, sv, consent = false, now = Date.now(), days = 30 }, secret) {
  if (!secret || secret.length < 32) throw new Error('session secret missing');
  const payload = { aud: FAMILY_AUD, gym, fam, g: gids, via, ...(typeof sv === 'number' ? { sv } : {}), consent: !!consent, iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + days * 86400 };
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(crypto.createHmac('sha256', secret).update(`v1.${body}`).digest());
  return { token: `v1.${body}.${sig}`, payload };
}

export function verifyFamilySession(token, secret, { now = Date.now(), gym } = {}) {
  if (typeof token !== 'string' || token.length > 2048) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const expect = crypto.createHmac('sha256', secret).update(`v1.${parts[1]}`).digest();
  let got;
  try {
    got = Buffer.from(parts[2], 'base64url');
  } catch {
    return null;
  }
  if (got.length !== expect.length || !crypto.timingSafeEqual(got, expect)) return null;
  let p;
  try {
    p = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  if (!p || p.aud !== FAMILY_AUD || typeof p.fam !== 'string' || !Array.isArray(p.g)) return null;
  if (gym && p.gym !== gym) return null;
  if (typeof p.exp !== 'number' || p.exp * 1000 <= now) return null;
  return p;
}

/** Opaque, stable family id from the matched guardian record ids (HMAC so ids are not guessable). */
export function familyIdOf(guardianIds, secret) {
  const key = [...new Set(guardianIds)].sort().join(',');
  return 'fam_' + crypto.createHmac('sha256', secret).update(`fam:${key}`).digest('base64url').slice(0, 22);
}

/** HMAC for log lines (never log the real id, name, phone or email). */
export function logTag(value, secret) {
  return crypto.createHmac('sha256', secret).update(`log:${value}`).digest('hex').slice(0, 10);
}

export function readToken(req) {
  const auth = req.headers.get('authorization') || '';
  const m = /^Bearer\s+(v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/.exec(auth);
  if (m) return m[1];
  const cookie = req.headers.get('cookie') || '';
  const c = /(?:^|;\s*)mima_family=(v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/.exec(cookie);
  return c ? c[1] : null;
}

export function sessionCookie(token, days = 30) {
  return `mima_family=${token}; Path=/family-api; HttpOnly; Secure; SameSite=Lax; Max-Age=${days * 86400}`;
}
export const CLEAR_COOKIE = 'mima_family=; Path=/family-api; HttpOnly; Secure; SameSite=Lax; Max-Age=0';
