// v1.5.2-dev TEST-hookup proxy (dev copy only, not deployed anywhere).
// Routes (subset of src/api/contract.ts):
//   POST  /api/auth             { pin, role: 'studio' } -> session token (STUDIO_PIN from env)
//   GET   /api/roster?date=     Current_Attendances for that date, incl. absent_yes_no
//   PATCH /api/attendance/:id   { present?, absent? } -> writes ONLY present_yes_no / absent_yes_no
//   GET   /api/health           { ok, version, testBase: true } (never the base id or token)
// Everything else under /api -> 501. With DIST_DIR set it also serves the built app (one origin).
//
// Start:  node --env-file=.env.test server/proxy.mjs   
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GuardError, loadConfig, redact } from './config.mjs';
import { PayloadError, recordToRow, recordsToRoster } from './mapping.mjs';
import { UpstreamError, createAirtableClient } from './airtable.mjs';

const SESSION_MS = 12 * 60 * 60 * 1000;

function send(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(data);
}

async function readJson(req, limit = 16 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new PayloadError('too_large', 'Body too large.');
    chunks.push(c);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new PayloadError('bad_request', 'Body is not JSON.');
  }
}

function samePin(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.txt': 'text/plain' };

function serveStatic(dist, req, res) {
  const url = new URL(req.url, 'http://x');
  let p = path.normalize(decodeURIComponent(url.pathname)).replace(/^([/\\])+/, '');
  let file = path.join(dist, p);
  if (!file.startsWith(path.resolve(dist))) return send(res, 403, { code: 'forbidden' });
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}

/** Builds the request handler. `client` and `now` are injectable for tests. */
export function createHandler(cfg, { client = createAirtableClient(cfg), log = console.log, now = () => Date.now(), version = 'dev' } = {}) {
  const sessions = new Map();

  function authed(req) {
    const h = req.headers['authorization'] || '';
    const m = /^Bearer\s+(.+)$/.exec(h);
    if (!m) return false;
    const exp = sessions.get(m[1]);
    if (!exp || exp < now()) {
      sessions.delete(m[1]);
      return false;
    }
    return true;
  }

  return async function handler(req, res) {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname;
    try {
      if (!p.startsWith('/api/')) {
        if (cfg.distDir && (req.method === 'GET' || req.method === 'HEAD')) return serveStatic(cfg.distDir, req, res);
        return send(res, 404, { code: 'not_found', message: 'Not found.' });
      }
      if (req.method === 'GET' && p === '/api/health') return send(res, 200, { ok: true, version, testBase: cfg.isTestBase === true, profile: cfg.profile || 'test' });

      if (req.method === 'POST' && p === '/api/auth') {
        const body = await readJson(req);
        if (body.role !== 'studio') return send(res, 501, { code: 'not_in_test_hookup', message: 'Coach/admin PINs stay on the iPad in the TEST hookup.' });
        if (typeof body.pin !== 'string' || !samePin(body.pin, cfg.studioPin)) return send(res, 401, { code: 'bad_pin', message: 'Wrong passcode.' });
        const token = crypto.randomBytes(24).toString('base64url');
        const expiresAt = now() + SESSION_MS;
        sessions.set(token, expiresAt);
        return send(res, 200, { token, role: 'device', gymId: cfg.gymId, expiresAt });
      }

      if (!authed(req)) return send(res, 401, { code: 'unauthorized', message: 'Sign in again.' });

      if (req.method === 'GET' && p === '/api/roster') {
        const date = url.searchParams.get('date') || '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { code: 'bad_request', message: 'date must be YYYY-MM-DD.' });
        const records = await client.listByDate(date);
        return send(res, 200, recordsToRoster(records, { gymId: cfg.gymId, date, isTestBase: cfg.isTestBase, fields: client.fields }));
      }

      const m = /^\/api\/attendance\/([^/]+)$/.exec(p);
      if (req.method === 'PATCH' && m) {
        const id = decodeURIComponent(m[1]);
        const patch = await readJson(req);
        const rec = await client.patchAttendance(id, patch);
        log(`PATCH attendance ${id} ${JSON.stringify(patch)}`);
        return send(res, 200, recordToRow(rec, { gymId: cfg.gymId, date: '', isTestBase: cfg.isTestBase, fields: client.fields }));
      }

      return send(res, 501, { code: 'not_in_test_hookup', message: 'This route is not part of the TEST hookup.' });
    } catch (e) {
      if (e instanceof PayloadError || e instanceof UpstreamError) return send(res, e.status, { code: e.code, message: e.message });
      if (e instanceof GuardError) return send(res, 403, { code: 'live_base_refused', message: e.message });
      log(redact(`proxy error ${e && e.message}`, cfg));
      return send(res, 500, { code: 'error', message: 'Proxy error.' });
    }
  };
}

function main() {
  let cfg;
  try {
    cfg = loadConfig(process.env);
  } catch (e) {
    console.error(`[mima-test-proxy] NOT STARTING: ${e.message}`);
    process.exit(1);
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let version = 'dev';
  try {
    version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  } catch {
    /* ignore */
  }
  const distDir = cfg.distDir ? path.resolve(root, cfg.distDir) : null;
  const runCfg = { ...cfg, distDir };
  Object.defineProperty(runCfg, 'pat', { value: cfg.pat, enumerable: false });
  const handler = createHandler(Object.freeze(runCfg), { version, log: (s) => console.log(`[mima-test-proxy] ${redact(s, cfg)}`) });
  http.createServer(handler).listen(cfg.port, cfg.host, () => {
    console.log(`[mima-test-proxy] v${version} ${cfg.profile === 'production' ? 'PRODUCTION (live MiMA base only)' : 'TEST base only'}, ${cfg.rps} req/s max, http://${cfg.host}:${cfg.port}${distDir ? ' (serving the app)' : ''}`);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
