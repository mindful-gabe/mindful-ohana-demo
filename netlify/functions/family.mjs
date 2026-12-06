// Netlify Function for the Family App: /family-api/*. OFF unless FAMILY_ENABLED=1 (
// Reads FAMILY_* and TWILIO_* env vars. Never writes Airtable (directory adapter is GET-only).
import { getStore } from '@netlify/blobs';
import { FAMILY_HEADERS, createFamilyHandler } from '../../server/family/handler.mjs';
import { loadFamilyConfig } from '../../server/family/config.mjs';
import { airtableDirectory, memoryDirectory } from '../../server/family/directory.mjs';
import { blobsOtpStore, createOtpProvider, memoryOtpStore } from '../../server/family/otp.mjs';
import { blobsRequestStore, memoryRequestStore } from '../../server/family/requests.mjs';
import { blobsCommunityStore, memoryCommunityStore } from '../../server/family/community.mjs';
import { blobsKidsStore, memoryKidsStore } from '../../server/family/kids.mjs';
import { blobsBoardStore, memoryBoardStore } from '../../server/family/board.mjs';
import { createEmailAuth } from '../../server/family/emailAuth.mjs';
import { blobsPasswordStore, memoryPasswordStore } from '../../server/family/passwordAuth.mjs';
import { blobsCalendarStore, memoryCalendarStore } from '../../server/family/calendar.mjs';
import { closuresIcsUrl, createClosureRoutes } from '../../server/closures.mjs';
import { beltTestCalendarFromEnv, createAirtablePromotionsReader } from '../../server/family/promotionsView.mjs';
import { studioCalendarIcsFromEnv } from '../../server/family/studioCalendar.mjs';
import { welcomeStoreFor } from '../../server/family/welcome.mjs';
import { blobsAuditStore } from '../../server/family/changes.mjs';
import { createAttendanceReader } from '../../server/family/attendanceHistory.mjs';
import { createAirtableBillingReader } from '../../server/family/billing.mjs';

let handler = null;
let failed = false;

function envObject() {
  try {
    // eslint-disable-next-line no-undef
    if (typeof Netlify !== 'undefined' && Netlify.env && Netlify.env.toObject) return { ...process.env, ...Netlify.env.toObject() };
  } catch {
    /* fall through */
  }
  return { ...process.env };
}

export async function createNetlifyFamilyHandler(env = envObject()) {
  const cfg = loadFamilyConfig(env);
  // Master flag OFF (default in production): answer 404 immediately without initializing Airtable or Blobs.
  if (!cfg.enabled) {
    return async () => new Response(JSON.stringify({ error: 'not_enabled', message: 'Mindful Ohana is not switched on yet.' }), { status: 404, headers: FAMILY_HEADERS });
  }
  let directory;
  if (cfg.directory === 'airtable') directory = airtableDirectory({ baseId: cfg.airtableBaseId, pat: cfg.airtablePat });
  else directory = memoryDirectory((await import('../../server/family/fixtures.mjs')).familyFixture());
  let requests;
  let community;
  let kids;
  let board;
  try {
    requests = blobsRequestStore(getStore, cfg.gym);
    community = blobsCommunityStore(getStore, cfg.gym);
    kids = blobsKidsStore(getStore, cfg.gym);
    board = blobsBoardStore(getStore, cfg.gym);
  } catch {
    requests = memoryRequestStore();
    community = memoryCommunityStore();
    kids = memoryKidsStore();
    board = memoryBoardStore();
  }
  const siteUrl = String(env.FAMILY_SITE_URL || env.URL || '').replace(/\/$/, '');
  let otpStore;
  try {
    otpStore = blobsOtpStore(getStore);
  } catch {
    otpStore = memoryOtpStore();
  }
  const email = createEmailAuth(cfg, { store: otpStore, siteUrl });
  // Phase 9: read-only Current_Attendances reader. Needs the flag, the read-only PAT, the base id and a confirmed
  // status source; any of them missing = no reader (screens fall back to "coming soon").
  let attendance = null;
  if ((cfg.flags.attendanceHistory || cfg.flags.assisting) && cfg.directory === 'airtable' && cfg.airtableReadToken) {
    try {
      attendance = createAttendanceReader({ baseId: cfg.airtableBaseId, token: cfg.airtableReadToken, statusSource: cfg.attendanceStatusSource, log: (s) => console.log(`[family-api] ${s}`) });
    } catch {
      console.log('[family-api] attendance history off: reader settings incomplete');
    }
  }
  let audit;
  try { audit = blobsAuditStore(getStore, cfg.gym); } catch { audit = undefined; }
  let passwords;
  try { passwords = blobsPasswordStore(getStore, cfg.gym); } catch { passwords = memoryPasswordStore(); }
  let calendar;
  try { calendar = blobsCalendarStore(getStore, cfg.gym); } catch { calendar = memoryCalendarStore(); }
  // Memory only for local development and tests; on a deployed site a Blobs failure surfaces as 503 (welcome.mjs).
  const welcome = welcomeStoreFor(env, getStore, cfg.gym, (s) => console.log(`[family-api] ${s}`));
  const closures = createClosureRoutes({}, { url: closuresIcsUrl(env) });
  const beltTestCalendar = beltTestCalendarFromEnv(env);
  const studioCalendarIcs = studioCalendarIcsFromEnv(env);
  let promotionsReader = null;
  if (cfg.flags.beltJourney && cfg.directory === 'airtable' && cfg.airtableBaseId && (cfg.airtableReadToken || cfg.airtablePat)) {
    try {
      promotionsReader = createAirtablePromotionsReader({ baseId: cfg.airtableBaseId, pat: cfg.airtableReadToken || cfg.airtablePat });
    } catch {
      console.log('[family-api] belt journey airtable reader unavailable');
    }
  }
  // v1.14.116: read-only billing summary (FAMILY_FLAG_SHOW_BILLING). The read-only token only; no token = "not available yet".
  let billingReader = null;
  if (cfg.flags.showBilling && cfg.directory === 'airtable' && cfg.airtableBaseId && cfg.airtableReadToken) {
    try { billingReader = createAirtableBillingReader({ baseId: cfg.airtableBaseId, pat: cfg.airtableReadToken }); } catch { console.log('[family-api] billing reader unavailable'); }
  }
  return createFamilyHandler(cfg, { audit, attendance, billingReader, directory, otp: createOtpProvider(cfg, { store: otpStore }), requests, community, kids, board, siteUrl, email, passwords, calendar, welcome, closures, beltTestCalendar, studioCalendarIcs, promotionsReader, invites: board, log: (s) => console.log(`[family-api] ${s}`) });
}

async function boot() {
  if (handler || failed) return handler;
  try {
    handler = await createNetlifyFamilyHandler(envObject());
  } catch (e) {
    failed = true;
    console.log(`[family-api] NOT SERVING: ${e && e.name === 'FamilyConfigError' ? e.message : 'config error'}`);
  }
  return handler;
}

export default async function family(req, context) {
  const h = await boot();
  if (!h) return new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: FAMILY_HEADERS });
  return h(req, { ip: context?.ip });
}

export const config = {
  path: '/family-api/*',
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};
