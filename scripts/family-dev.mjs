// Local family-app server for dev + screenshots: serves a built dist dir and the REAL family handler with the
// made-up fixture directory and the fake OTP provider (no SMS, no Airtable, no network). Never deploy this.
//   node scripts/family-dev.mjs [distDir] [port]
// FAMILY_DEV_AUTH=mock: phone codes go through the REAL Quo OTP adapter with a mock Quo API (texts land in an in-memory
// outbox at GET /__dev/outbox, nothing is sent), and Google sign-in uses the REAL verifier against a local mock JWKS
// (POST /__dev/google-token {email} mints a test ID token).
// Email sign-in always uses the mock outbox here (GET /__dev/mail?to=…; nothing is emailed). FAMILY_DEV_FLAGS=noemail turns it off.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { loadFamilyConfig } from '../server/family/config.mjs';
import { createFamilyHandler } from '../server/family/handler.mjs';
import { createAttendanceReader } from '../server/family/attendanceHistory.mjs';
import { createMockAttendanceFetch } from '../server/family/attendanceMock.mjs';
import { memoryDirectory } from '../server/family/directory.mjs';
import { communitySeed, familyFixture } from '../server/family/fixtures.mjs';
import { memoryCommunityStore } from '../server/family/community.mjs';
import { createFakeOtp, createQuoOtp } from '../server/family/otp.mjs';
import { createMockGoogle, createMockQuoFetch, DEV_GOOGLE_CLIENT_ID } from '../server/family/devAuthMock.mjs';
import { memoryRequestStore } from '../server/family/requests.mjs';
import { createEmailAuth, createMockEmailSender, memoryCodeStore } from '../server/family/emailAuth.mjs';

const dist = path.resolve(process.argv[2] || 'dist');
const port = Number(process.argv[3] || 5199);
const origin = `http://127.0.0.1:${port}`;
if (!fs.existsSync(path.join(dist, 'family.html'))) {
  throw new Error('Build the demo with npm run build before starting the Family server.');
}
const flags = process.env.FAMILY_DEV_FLAGS || '';
const v1Only = process.env.FAMILY_DEV_MODE === 'v1' || flags.split(',').includes('v1');
const mockAuth = process.env.FAMILY_DEV_AUTH === 'mock';
const cfg = loadFamilyConfig({
  FAMILY_ENABLED: '1',
  FAMILY_SESSION_SECRET: 'dev-only-not-a-secret-' + 'x'.repeat(24),
  FAMILY_OTP_PROVIDER: mockAuth ? 'quo' : 'fake',
  FAMILY_DIRECTORY: 'memory',
  FAMILY_FLAG_REQUESTS: v1Only || flags.includes('norequests') ? '' : '1',
  FAMILY_FLAG_SELF_SERVE_MAKEUPS: !v1Only && flags.includes('makeups') ? '1' : '',
  FAMILY_FLAG_COMMUNITY: v1Only || flags.includes('nocommunity') ? '' : '1',
  FAMILY_FLAG_KIDS: v1Only || flags.includes('nokids') ? '' : '1',
  FAMILY_FLAG_STUDIO_EVENTS: v1Only || flags.includes('noevents') ? '' : '1',
  FAMILY_FLAG_OPPORTUNITIES: v1Only || flags.includes('noopps') ? '' : '1',
  FAMILY_FLAG_INVITES: v1Only || flags.includes('noinvites') ? '' : '1',
  FAMILY_FLAG_EMAIL_REPLIES: v1Only || flags.includes('noemailreplies') ? '' : '1',
  FAMILY_FLAG_FAMILY_HOME: v1Only || flags.includes('nohome') ? '' : '1',
  FAMILY_FLAG_KID_TRAINING: v1Only || flags.includes('notraining') ? '' : '1',
  FAMILY_FLAG_CALENDAR_EXPORT: v1Only || flags.includes('nocalendar') ? '' : '1',
  FAMILY_FLAG_PROFILE_CHANGES: v1Only || flags.includes('noprofile') ? '' : '1',
  FAMILY_FLAG_APPLY_CHANGES: !v1Only && flags.includes('apply') ? '1' : '',
  FAMILY_FLAG_ASSISTING: !v1Only && flags.includes('assisting') ? '1' : '',
  FAMILY_FLAG_ATTENDANCE_HISTORY: flags.includes('noattendance') ? '' : '1',
  // v1.14.114-117: the newer guardian screens (on unless switched off here)
  FAMILY_FLAG_CHILD_SCHEDULE: flags.includes('noschedule') ? '' : '1',
  FAMILY_FLAG_SHOW_BILLING: flags.includes('nobilling') ? '' : '1',
  FAMILY_FLAG_MESSAGES: flags.includes('nomessages') ? '' : '1',
  FAMILY_FLAG_STUDIO_CALENDAR: flags.includes('nostudiocal') ? '' : '1',
  FAMILY_FLAG_WELCOME: flags.includes('nowelcome') ? '' : '1',
  FAMILY_FLAG_BELT_JOURNEY: flags.includes('nobelt') ? '' : '1',
  FAMILY_EMAIL_PROVIDER: flags.includes('noemail') ? 'none' : 'mock',
  FAMILY_EMAIL_MAGIC_LINK: v1Only || flags.includes('nolink') ? '' : '1',
  FAMILY_STAFF_TOKEN: 'dev-only-staff-token-' + 'y'.repeat(24),
  FAMILY_STAFF_HANDOFF_SECRET: 'dev-only-handoff-secret-' + 'z'.repeat(24),
});
const fixedNow = process.env.FAMILY_DEV_NOW ? Date.parse(process.env.FAMILY_DEV_NOW) : null;
const startedAt = Date.now();
// FAMILY_DEV_NOW pins the start time but the clock still ticks, so per-minute rate-limit windows expire during long shot runs.
const now = () => (fixedNow == null ? Date.now() : fixedNow + (Date.now() - startedAt));
const today = new Date(now() - 10 * 3600_000).toISOString().slice(0, 10);
const community = memoryCommunityStore();
for (const [id, familyId, settings] of communitySeed(cfg.secret)) community.sharing.set(id, { familyId, settings, updatedAt: new Date(now()).toISOString() });
const mockGoogle = mockAuth ? createMockGoogle({ clientId: DEV_GOOGLE_CLIENT_ID, now }) : null;
const mockQuo = mockAuth ? createMockQuoFetch({ now }) : null;
const otp = mockAuth
  ? createQuoOtp({ apiKey: 'dev-mock-quo-key', from: '+18085550100', secret: cfg.secret, fetchImpl: mockQuo.fetchImpl, now, studio: cfg.studio.name })
  : createFakeOtp({ code: cfg.fakeOtpCode });
const mail = createMockEmailSender({ now });
const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: origin, mockSender: mail, now });
// Phase 9: the attendance reader against a fake Current_Attendances with the real table's quirks (sample names only).
const fixture = familyFixture(today);
const attendance = cfg.flags.attendanceHistory || cfg.flags.assisting
  ? createAttendanceReader({ baseId: 'appDemoZSaJKPQqgF', token: 'dev-mock-read-token', statusSource: 'checkbox', fetchImpl: createMockAttendanceFetch(fixture, today).fetchImpl, now, sleep: async () => {} })
  : null;
// Dev only: the apply step writes into the made-up fixture (never Airtable). FAMILY_DEV_FLAGS=apply turns it on.
const devApplier = { async apply(c) { const rec = fixture.guardians.find((x) => x.id === c.recordId) || fixture.students.find((x) => x.id === c.recordId); if (!rec) return { ok: false, status: 404 }; rec[c.field] = c.type === 'yesno' ? c.after === 'yes' : c.after; return { ok: true }; } };
const handler = createFamilyHandler(cfg, { applier: devApplier, attendance, email, directory: memoryDirectory(fixture), otp, ...(mockGoogle ? { googleVerify: mockGoogle.verify } : {}), requests: memoryRequestStore(), community, siteUrl: origin, now, log: (s) => console.log('[family-api]', s) });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

http
  .createServer(async (req, res) => {
    const url = new URL(req.url, origin);
    if (mockAuth && url.pathname === '/__dev/outbox') {
      const to = url.searchParams.get('to');
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ messages: mockQuo.outbox.filter((m) => !to || m.to === to) }));
      return;
    }
    if (url.pathname === '/__dev/mail') {
      const to = (url.searchParams.get('to') || '').toLowerCase();
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ messages: mail.outbox.filter((m) => !to || m.to === to) }));
      return;
    }
    if (mockAuth && url.pathname === '/__dev/google-token' && req.method === 'POST') {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const b = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      const opts = { email: b.email, ...(b.aud ? { aud: b.aud } : {}), ...(b.emailVerified === false ? { emailVerified: false } : {}), ...(b.expInSec ? { expInSec: b.expInSec } : {}), ...(b.badKey ? { signWith: mockGoogle.otherKey() } : {}) };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ credential: mockGoogle.mint(opts) }));
      return;
    }
    if (url.pathname.startsWith('/family-api/')) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const r = await handler(new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : Buffer.concat(chunks) }), { ip: '127.0.0.1' });
      const headers = Object.fromEntries(r.headers);
      // Local http: drop "Secure" so the cookie sticks on http://localhost in every browser.
      if (headers['set-cookie']) headers['set-cookie'] = headers['set-cookie'].replace(/; Secure/g, '');
      res.writeHead(r.status, headers);
      res.end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    let file = path.join(dist, url.pathname);
    if (url.pathname === '/family' || url.pathname.startsWith('/family/') || url.pathname === '/community' || url.pathname.startsWith('/v/') || url.pathname === '/kids' || url.pathname === '/family-staff' || url.pathname.startsWith('/kids/')) file = path.join(dist, 'family.html');
    if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(dist, url.pathname.startsWith('/family') ? 'family.html' : 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  })
  .listen(port, '127.0.0.1', () => console.log(`family demo at ${origin}/family (fake data, ${mockAuth ? 'mock Quo + mock Google auth' : `code ${cfg.fakeOtpCode}`})`));
