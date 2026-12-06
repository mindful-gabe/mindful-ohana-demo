// Local stand-in for Netlify (static site + the /api/* function).
//   MIMA_ENV_FILE   optional server environment file
//   MIMA_PAT_FILE   file holding the Airtable token (read here, never printed)
//   AIRTABLE_PROFILE  production | test     MIMA_FAKE_AIRTABLE=1 -> in-memory Airtable (no network)
//   MIMA_READ_ONLY=1  refuse every PATCH before it reaches the function (live read-only smoke)
//   PORT (8799)  HOST (127.0.0.1)  DIST_DIR (dist-netlify)
//   MIMA_ALLOWED_ORIGINS  extra origins to allow, comma-separated (loopback is always included)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSecureHandler, loadSecureConfig, memoryStore } from '../server/secure.mjs';
import { SITE_HEADERS, NO_CACHE } from '../server/siteHeaders.mjs';
import { createAirtableClient } from '../server/airtable.mjs';
import { createFakeAirtable } from './fake-airtable.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function readEnvFile(file) {
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2];
  }
  return out;
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.txt': 'text/plain', '.ico': 'image/x-icon' };

export async function startHarness(opts = {}) {
  const port = Number(opts.port ?? process.env.PORT ?? 8799);
  const host = String(opts.host ?? process.env.HOST ?? '127.0.0.1');
  const dist = path.resolve(root, opts.distDir ?? process.env.DIST_DIR ?? 'dist-netlify');
  const envFile = opts.envFile === undefined ? process.env.MIMA_ENV_FILE : opts.envFile;
  const fileEnv = envFile ? readEnvFile(envFile) : {};
  const pat = opts.pat ?? (process.env.MIMA_PAT_FILE ? fs.readFileSync(process.env.MIMA_PAT_FILE, 'utf8').trim() : 'patFAKEfakeFAKE00.fake');
  const origin = `http://127.0.0.1:${port}`;
  const extraOrigins = String(
    opts.allowedOrigins ?? (opts.env && opts.env.MIMA_ALLOWED_ORIGINS) ?? process.env.MIMA_ALLOWED_ORIGINS ?? '',
  )
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  if (host && host !== '127.0.0.1' && host !== '0.0.0.0' && host !== '::' && host !== '::0') {
    extraOrigins.push(`http://${host}:${port}`);
  }
  extraOrigins.push(`http://localhost:${port}`, `http://[::1]:${port}`);
  const allowedOrigins = [...new Set([origin, ...extraOrigins])];
  const env = { ...fileEnv, ...(opts.env || {}), AIRTABLE_PAT: pat, MIMA_LOCAL_HARNESS: '1', MIMA_ALLOWED_ORIGINS: allowedOrigins.join(',') };
  if (opts.profile || process.env.AIRTABLE_PROFILE) env.AIRTABLE_PROFILE = opts.profile || process.env.AIRTABLE_PROFILE;
  const cfg = loadSecureConfig(env);
  const fake = opts.fakeAirtable ?? (opts.fixture || process.env.MIMA_FAKE_AIRTABLE === '1' ? createFakeAirtable(cfg, opts.fixture) : null);
  const client = createAirtableClient(cfg, fake ? { fetchImpl: fake.fetch } : {});
  const readOnly = opts.readOnly ?? process.env.MIMA_READ_ONLY === '1';
  const logs = [];
  const { createMemoryCasBlobs } = await import('../server/contactShareLive.mjs');
  // v1.14.111: the Office Inbox reads its own deps (env + a Blobs-like store); locally an in-memory store (tests/officeInbox.fake.ts)
  const officeInboxDeps = /^(1|true)$/i.test(String(env.MIMA_OFFICE_INBOX ?? '').trim()) ? { env, store: memoryInboxBlobs() } : null;
  const handler = createSecureHandler(cfg, { client, store: memoryStore(), contactShareStore: createMemoryCasBlobs() /* v1.14.71: local only */, now: opts.now, log: (s) => logs.push(s), ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}), ...(officeInboxDeps ? { officeInboxDeps } : {}) }); // v1.9.0: a fake Quo for screenshots

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    if (url.pathname.startsWith('/api/') || url.pathname === '/lost' || url.pathname === '/lost/') {
      const mutation = req.method !== 'GET' && req.method !== 'HEAD';
      if (mutation && (opts.allowMutation ? !opts.allowMutation(req.method, url.pathname) : readOnly && url.pathname !== '/api/auth')) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        return res.end('{"error":"forbidden"}');
      }
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const request = new Request(url, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) });
      const ip = req.headers['x-test-ip'] || req.socket.remoteAddress;
      const r = await handler(request, { ip, siteUrl: origin });
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    let rel = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
    let file = path.join(dist, rel);
    if (!file.startsWith(dist)) {
      res.writeHead(403);
      return res.end();
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
    const h = { ...SITE_HEADERS, 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' };
    if (NO_CACHE.includes('/' + path.relative(dist, file))) h['Cache-Control'] = 'no-cache';
    res.writeHead(200, h);
    fs.createReadStream(file).pipe(res);
  });
  const listenHost = host === '0.0.0.0' ? '::' : host;
  await new Promise((r, j) => {
    server.once('error', j);
    server.listen({ port, host: listenHost, ipv6Only: false }, r);
  });

  return { server, origin, host, cfg, logs, fake, close: () => new Promise((r) => server.close(r)) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const h = await startHarness();
  const addr = h.server.address();
  const bind = typeof addr === 'object' && addr ? `${addr.family} ${addr.address}:${addr.port}` : String(addr);
  console.log(`[harness] ${h.cfg.profile} profile${h.fake ? ' (fake Airtable)' : ''}${process.env.MIMA_READ_ONLY === '1' ? ' READ-ONLY' : ''} on ${h.origin} (bind ${bind})`);
  setInterval(() => {
    while (h.logs.length) console.log('[api]', h.logs.shift());
  }, 500);
}

/** v1.14.111: an in-memory Netlify-Blobs-like store for the Office Inbox on the local harness (etags, onlyIfNew / onlyIfMatch, list). */
function memoryInboxBlobs() {
  const blobs = new Map();
  let version = 0;
  return {
    async get(key) { return structuredClone(blobs.get(key)?.value ?? null); },
    async setJSON(key, value, options = {}) {
      const existing = blobs.get(key);
      if ((options.onlyIfNew && existing) || (options.onlyIfMatch && existing?.etag !== options.onlyIfMatch)) return { modified: false };
      blobs.set(key, { value: structuredClone(value), etag: String(++version) });
      return { modified: true };
    },
    async list({ prefix, cursor }) {
      const keys = [...blobs.keys()].filter((k) => k.startsWith(prefix)).sort();
      const start = Number(cursor || 0), end = start + 50;
      return { blobs: keys.slice(start, end).map((key) => ({ key })), ...(end < keys.length ? { cursor: String(end) } : {}) };
    },
    async getWithMetadata(key) { const e = blobs.get(key); return e ? { data: structuredClone(e.value), etag: e.etag } : null; },
  };
}
