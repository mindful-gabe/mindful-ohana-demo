// Google Sign-In (Google Identity Services) ID token verification, server side.
// RS256 signature against Google's JWKS, then iss / aud / exp / email_verified.
import crypto from 'node:crypto';

export const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
export const GOOGLE_ISSUERS = Object.freeze(['accounts.google.com', 'https://accounts.google.com']);

export class GoogleTokenError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

export function createGoogleVerifier({ clientId, fetchImpl = globalThis.fetch, now = () => Date.now(), jwksUrl = GOOGLE_JWKS_URL, cacheMs = 3600_000 } = {}) {
  let cache = { at: 0, keys: new Map() };
  async function keyFor(kid) {
    if (cache.keys.has(kid) && now() - cache.at < cacheMs) return cache.keys.get(kid);
    const res = await fetchImpl(jwksUrl, { method: 'GET' });
    if (!res.ok) throw new GoogleTokenError('jwks_unavailable');
    const body = await res.json();
    const keys = new Map();
    for (const jwk of body.keys || []) {
      if (jwk.kty === 'RSA' && jwk.kid) keys.set(jwk.kid, crypto.createPublicKey({ key: jwk, format: 'jwk' }));
    }
    cache = { at: now(), keys };
    return keys.get(kid) || null;
  }

  return async function verify(idToken) {
    if (!clientId) throw new GoogleTokenError('google_not_configured');
    if (typeof idToken !== 'string' || idToken.length > 4096) throw new GoogleTokenError('bad_token');
    const parts = idToken.split('.');
    if (parts.length !== 3) throw new GoogleTokenError('bad_token');
    let header, claims;
    try {
      header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
      claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    } catch {
      throw new GoogleTokenError('bad_token');
    }
    if (header.alg !== 'RS256' || !header.kid) throw new GoogleTokenError('bad_alg');
    const key = await keyFor(header.kid);
    if (!key) throw new GoogleTokenError('unknown_key');
    const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
    if (!ok) throw new GoogleTokenError('bad_signature');
    if (!GOOGLE_ISSUERS.includes(claims.iss)) throw new GoogleTokenError('bad_issuer');
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.includes(clientId)) throw new GoogleTokenError('bad_audience');
    const t = Math.floor(now() / 1000);
    if (typeof claims.exp !== 'number' || claims.exp < t - 60) throw new GoogleTokenError('expired');
    if (typeof claims.iat === 'number' && claims.iat > t + 300) throw new GoogleTokenError('bad_iat');
    if (claims.email_verified !== true && claims.email_verified !== 'true') throw new GoogleTokenError('email_not_verified');
    const email = String(claims.email || '').trim().toLowerCase();
    if (!email) throw new GoogleTokenError('no_email');
    return { email, sub: String(claims.sub || ''), givenName: claims.given_name ? String(claims.given_name).slice(0, 40) : null };
  };
}
