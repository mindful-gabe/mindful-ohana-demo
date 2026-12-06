// Security headers for the static site (written to <publish>/_headers at build time and used
// by the local harness, so the two can't drift). API responses set their own (server/secure.mjs).
export const SITE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://*.airtableusercontent.com https://dl.airtable.com",
  "font-src 'self'",
  "media-src 'self' blob:",
  // The photo cache fetches Airtable attachment URLs (signed, expiring; no token involved).
  "connect-src 'self' https://*.airtableusercontent.com https://dl.airtable.com",
  "worker-src 'self'",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests',
].join('; ');

export const SITE_HEADERS = Object.freeze({
  'Content-Security-Policy': SITE_CSP,
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  // v1.14.27 (Gabe item 5): microphone=(self) (was microphone=(), which blocked the feedback Dictate button in Chrome)
  'Permissions-Policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
});

/** Files that must never be served from a stale cache. */
// v1.14.12: '/' too: a home-screen launch or a refresh of the bare URL asks for '/', which the '/index.html' rule does not match.
export const NO_CACHE = ['/', '/index.html', '/sw.js', '/version.json', '/manifest.webmanifest', '/registerSW.js'];

/** Build files (/assets/*), including the 404 for a missing one. */
export const ASSET_CACHE_CONTROL = 'public, max-age=3600';

export function headersFile() {
  const lines = ['/*'];
  for (const [k, v] of Object.entries(SITE_HEADERS)) lines.push(`  ${k}: ${v}`);
  for (const p of NO_CACHE) lines.push('', p, '  Cache-Control: no-cache');
  // Gemini review of v1.14.41 (M1): Netlify applies this header by request path, so the deliberate 404 for a build file
  // that is not in this deploy (netlify.toml) was cached for a year as immutable. One hour bounds a cached 404; build
  // files are content-hashed and the service worker precaches them, so the app still loads from the iPad's cache.
  lines.push('', '/assets/*', `  Cache-Control: ${ASSET_CACHE_CONTROL}`);
  return lines.join('\n') + '\n';
}
