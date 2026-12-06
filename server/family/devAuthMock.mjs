// DEV/TEST ONLY: mocks for checking both sign-in paths end to end without Google or a real text message.
// Imported only by scripts/family-dev.mjs and tests; never by netlify/functions (check-prod-bundle keeps it out).
//  - createMockGoogle: a local RSA key + JWKS, so the REAL verifier (google.mjs) checks signature, iss, aud, exp and
//    email_verified exactly as it would against Google.
//  - createMockQuoFetch: stands in for Quo's POST /v1/messages; records the text in an in-memory outbox, sends nothing.
import crypto from 'node:crypto';
import { createGoogleVerifier, GOOGLE_JWKS_URL } from './google.mjs';

export const DEV_GOOGLE_CLIENT_ID = 'dev-mock-client.apps.googleusercontent.com';

export function createMockGoogle({ clientId = DEV_GOOGLE_CLIENT_ID, now = () => Date.now() } = {}) {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const kid = 'dev-' + crypto.randomBytes(4).toString('hex');
  const jwk = { ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' };
  const fetchImpl = async (url) => {
    if (url !== GOOGLE_JWKS_URL) throw new Error('mock google: unexpected url');
    return new Response(JSON.stringify({ keys: [jwk] }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const verify = createGoogleVerifier({ clientId, fetchImpl, now });
  function mint({ email, aud = clientId, emailVerified = true, iss = 'https://accounts.google.com', expInSec = 3600, givenName = null, signWith = privateKey }) {
    const t = Math.floor(now() / 1000);
    const h = Buffer.from(JSON.stringify({ alg: 'RS256', kid, typ: 'JWT' })).toString('base64url');
    const p = Buffer.from(JSON.stringify({ iss, aud, sub: 'dev-' + crypto.createHash('sha256').update(String(email)).digest('hex').slice(0, 12), email, email_verified: emailVerified, given_name: givenName, iat: t, exp: t + expInSec })).toString('base64url');
    const sig = crypto.sign('RSA-SHA256', Buffer.from(`${h}.${p}`), signWith).toString('base64url');
    return `${h}.${p}.${sig}`;
  }
  const otherKey = () => crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey;
  return { clientId, verify, mint, otherKey };
}

export function createMockQuoFetch({ now = () => Date.now() } = {}) {
  const outbox = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    if (!['api.openphone.com', 'api.quo.com'].includes(u.host) || u.pathname !== '/v1/messages' || init.method !== 'POST') throw new Error('mock quo: unexpected request');
    if (!init.headers?.Authorization) return new Response('{}', { status: 401 });
    const b = JSON.parse(init.body);
    outbox.push({ to: b.to[0], from: b.from, content: b.content, at: new Date(now()).toISOString() });
    return new Response(JSON.stringify({ data: { id: 'AC' + crypto.randomBytes(6).toString('hex'), status: 'queued' } }), { status: 202, headers: { 'content-type': 'application/json' } });
  };
  return { fetchImpl, outbox };
}
