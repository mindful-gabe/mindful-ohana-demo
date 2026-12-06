import { enrollmentWritesEnabled, enrollmentWriteScope } from './enrollmentRules.mjs';
import { createEnrollmentWriteRoutes, ENROLL_PATH } from './enrollmentWrites.mjs';
// v1.5.3 Netlify proxy core (attendance-only launch). Runs inside netlify/functions/api.mjs and
// the local harness (scripts/local-harness.mjs). Web-standard Request in, Response out.
//
// Security model (Gabe, 15 Nov 2026):
//  * The Airtable token lives ONLY in the server env (AIRTABLE_PAT). Never sent, logged or echoed.
//  * Pinned allowlist: production -> base appDemohSDeqkOvhL only; test -> appDemoQQnVtsJJwI only;
//    table tblDemoBtlcYXsjdg only. Reads: the roster fields only. Writes: PATCH of an existing
//    record, ONLY present_yes_no + absent_yes_no. No create, no delete, never attendance_code.
//  * v1.6.0: one more write, PATCH /api/attendance/:id/hide. It needs the iPad session AND a
//    Coach/Admin session (X-Coach-Token, from the coach PIN), and writes ONLY
//    attendance_detail = "Hidden by Coach" (HIDE_DETAIL, v1.6.1+). Any other body is refused.
//  * PINs are checked here against salted scrypt hashes from env (constant-time compare); a
//    short-lived HMAC-signed session token is required on every read and write.
//  * v1.7.4: two more READ-ONLY routes, GET /api/attendance/:id/student (iPad session) and
//    GET /api/attendance/:id/coach (iPad session AND X-Coach-Token). They read the row first and
//    take the student from its student_linked (never from the client), then read Students,
//    Classes, Enrollments and Historical_Attendances (GET only, listed fields only). The roster
//    read adds one Classes read (cached) and one Students read per 25 students. No new writes.
//  * Wrong-PIN lockout per IP (and a global brake), per-IP request limit, upstream < 5 req/s.
//  * Every error response is generic: status + one word. No reasons, no upstream details.
//  * v1.7.7: GET /api/rates?date=&classId= (iPad session AND X-Coach-Token), READ-ONLY: both 60-day
//    rates for every card of one class, for the Coach-mode roster cards. Nothing is written.
//  * v1.7.8: POST /api/students/new (iPad session AND X-Coach-Token): Add student -> new student. The only
//    creates outside Current_Attendances: one Students record and one Guardians record (exact field allowlists).
//    Add walk-in may now carry an attendance type from a fixed list (Make Up stays the default).
//  * v1.8.3: GET /api/sms/status (iPad session) and POST /api/sms/send (iPad session AND X-Coach-Token):
//    one approved text to one number from the studio Quo line (QUO_API_KEY / QUO_FROM_NUMBER, server env only).
//    No key -> sending is off (the app stays drafts-only). TEST base -> only MIMA_SMS_TEST_ALLOWLIST numbers.
//    Each send is logged (who, when, to, text, Quo id) and is idempotent per requestId (a retry never texts twice).
//  * v1.8.5: POST /api/absence/check (iPad session AND X-Coach-Token), READ ONLY: for absent rows of a
//    completed class, the row notes and (with QUO_API_KEY) 7 days of Quo messages per guardian -> "absence known"
//    with a short snippet, or nothing heard. Nothing is written or sent; message history never leaves the server.
//  * v1.8.4 (UI only): GET /api/store/prices (iPad session), READ-ONLY: prices of the known Square items
//    (SQUARE_ACCESS_TOKEN, a read-only token, server env only). No token -> { live: false } and no prices. No writes.
//  * v1.8.2: POST /api/students/:id/photo (iPad session AND X-Coach-Token): one JPEG/PNG (<= 3 MB, bytes
//    checked) APPENDED to Students.main_photo through Airtable's content API. That field only; no PATCH, no delete.
import { anyCoachClockEnabled, clockV2Enabled, CLOCK_SETTINGS } from './clockV2.mjs';
import { createClockRuntime } from './clockRuntime.mjs';
import { payrollSyncEnabled, payrollTransport } from './payrollSync.mjs';
import { flagOn } from './flagDefaults.mjs';
import { offlineCoachPasscodesEnabled, offlineCoachVerifiers, OFFLINE_COACH_PATH } from './offlineCoach.mjs';
import { starMenuEnabled } from './starMenu.mjs';
import { contactShareViewEnabled, parentEnrollSearchEnabled, pausedChipEnabled } from './attendanceLeftovers.mjs';
import { enrichRosterPaused, enrichViewPaused } from './pausedChip.mjs';
import { searchStudentsWithParentEnrollments } from './parentEnrollSearch.mjs';
import { CONTACT_SHARE_VIEW_PATH, handleContactShareView } from './contactShareView.mjs';
import { coachMenuNestedEnabled } from './coachMenuNested.mjs';
import { pastEditSessionEnabled } from './pastEditSession.mjs';
import crypto from 'node:crypto';
import { GuardError, PROFILES, MAX_RPS_CEILING, DEFAULT_RPS, assertBaseForProfile, assertBaseForStudio } from './config.mjs';
import { STUDIO_AIRTABLE } from './airtableMap.mjs';
import { HIDE_DETAIL, ENROLLMENTS_TABLE, formulaNameFragment, CLASSES_TABLE, classLabel, PayloadError, newStudentToParts, STUDENTS_TABLE, GUARDIANS_TABLE, splitPersonName, PHOTO_MAX_BYTES, photoBytesOk, safePhotoName, cleanQuery, hideToFields, isRecId, rankStudentPicks, recordsToRoster, recordToRow, studentSearchFormula, studentToFields, studentToPick, walkInToFields , ROW_TAG_FIELDS } from './mapping.mjs';
import { UpstreamError, createAirtableClient } from './airtable.mjs';
import { createMoveOfDayRoutes, MOTD_PATH } from './moveOfDay.mjs';
import { createRatingsRoutes, RATINGS_PATH } from './ratings.mjs';
import { createDetailEditRoutes, DETAIL_EDIT_PATH, DETAIL_EDIT_STATUS_PATH, detailEditEnabled } from './detailEdit.mjs';
import { createSuggestionRoutes, SUGGESTIONS_PATH } from './suggestions.mjs';
import { payrollClockEnabled, PAYROLL_ERROR_TEXT } from './payrollClock.mjs';
import { buildClassRates, buildStudentView, enrichRoster, enrichRow } from './studentView.mjs';
import { ABSENCE_NOTE_FIELDS, FAMILY_LOOKBACK_DAYS, checkAbsences, quoRecent, redactContact } from './absence.mjs';
import { rollingWindow, runRolling } from './rollingAttendance.mjs';
export const ROLLING_PATH = '/api/admin/rolling-attendance';
import { EVAL_PATH, createEvaluationRoutes } from './evaluations.mjs';
import { AI_EVAL_PATH, aiEvaluation } from './aiEvaluation.mjs';
import { CLOSURES_PATH, closuresIcsUrl, createClosureRoutes } from './closures.mjs';
import { SCHEDULE_PATH, createScheduleRoute } from './schedule.mjs';
import { AI_ASK_PATH, aiAsk, buildAskContext } from './aiAsk.mjs';
import { noteToReneeOf, officeEnabled, officeItemOf, officeKeep } from './office.mjs';
import { createPlatformRoutes } from './platform.mjs';
import { inboxInMessagesEnabled } from './inboxInMessages.mjs';
import { adminTwoPaneEnabled } from './adminTwoPane.mjs';
import { priceListEnabled } from './priceList.mjs';
import { botIdentity, createOfficeInboxRoutes, createInboxLimiter } from './officeInbox.mjs';
import { createLostFoundRoutes, lostFoundEnabled } from './lostFound.mjs';
import { studioVoice } from './voice.mjs';
import { DEFAULT_TZ, dayIn, midnightAfter } from './studioTime.mjs';
import { adminPinsEnabled, createAdminPinRoutes, effectivePins, PIN_ERROR_TEXT } from './adminPins.mjs';
import { MEMBERSHIPS_CACHE_MS, membershipOf, officeMembershipsEnabled, personOf, BM_GUA, BM_STU, serverLogLine, unbilledEnrollmentOf } from './memberships.mjs';
import { hstDay } from './platform.mjs';
import { officeBeltsEnabled, officePrintEnabled, officeSigninEnabled, officeTodayEnabled } from './officeHome.mjs';
import { GUARDIAN_LINKS as RESOLVE_GUARDIAN_LINKS, NEW_GUARDIAN as RESOLVE_GUARDIAN, SF as RESOLVE_SF } from './mapping.mjs';
import { ENR as ASK_ENR, linkIds as promotionLinkIds } from './mapping.mjs';
import { addDaysIso as plannedAddDays } from './mapping.mjs';
/** Gabe 23 Nov 2026: a coach may change present/absent on a planned date up to this many days ahead. */
const PLANNED_MARK_DAYS = 31;
import { GUARDIAN_EMAIL_FIELD as RESOLVE_GUARDIAN_EMAIL } from './placeholderConvert.mjs';
import { contactsIn, bookedNames, placeholderResolveEnabled, rankCandidates, studentForMatch } from './placeholderResolve.mjs';
import { PLACEHOLDER_STUDENT_ID, convertToParts, guardianMatchFormula, guardianToPick, parseBooking, placeholderConvertEnabled, stripPhonesEmails } from './placeholderConvert.mjs';
import { officeWalkInsEnabled, walkInEnrollmentOf, walkInHistory, walkInRowOf, walkInStudentOf, WALKINS_CACHE_MS, WALKINS_DAYS, WALKINS_MAX_STUDENTS } from './walkins.mjs';
import { compactEvents, retentionEnabled, retentionEnrollmentOf, retentionStudentOf, retentionWindow, RET_WINDOWS } from './retention.mjs';
import { UNDO_DUE_BEFORE_FIELDS_BY_BASE } from './studios/mima.promotionFields.mjs';
import { contactShareEnabled, handleContactShare } from './contactShare.mjs';
import { createContactShareDeps } from './contactShareLive.mjs';
import { addPromoEligibility, promoEligibilityEnabled } from './promoEligibility.mjs';
import { contractorAppEnabled } from './contractorApp.mjs';
import { createContractorPaperwork } from './contractorPaperwork.mjs';
import { createContractorTimeOff } from './contractorTimeOff.mjs';
import { createContractorPayHistory } from './contractorPayHistory.mjs';
import { createContractorClasses } from './contractorClasses.mjs';
import { PROMOTION_EVENT_FIELD, promotionUndoEnabled, undoDueRestored, undoReadback, undoUntickCheck, PROMO_S5_FIELD, coachPromotionsEnabled, promoPersonOf, promotionToCheck, promotionWritesEnabled, promotionWriteToken, rankNameOf, rowBlockReason, sotmEnabled, sotmEventOf, sotmWritesEnabled, EVT, PROMO_STU, RANK, PROMOTION_AWARD_FIELD, PROMOTION_TO_FIELD, promoPracticeEnabled, promotionExperienceBoard, promotionUndoAccess } from './promotions.mjs';
import { officeBefore, officePatchFields, officeUndoFields, officeWritesEnabled, parseOfficeAction } from './officeWrites.mjs';
import { isHeadCoach, maskPhone, parseReviewerList, reviewerLabel, reviewerPinEnv, signReviewedText } from './reviewers.mjs';
import { COACH_PIN_ERROR_TEXT, coachSessionGuard, coachSignedOutAt, confirmAdmin, createCoachPinRoutes, effectiveCoaches, isDigitPin } from './coachPins.mjs';
import { COACH_PIN_CHANGE_PATH, COACH_SIGNIN_PATH, COACHES_PATH, createCoachSignIn, signInCoachModeEnabled } from './coachSignIn.mjs';
import { COACH_PHOTOS_PATH, createCoachPhotos } from './coachPhotos.mjs';
import { ADD_STUDENT_PLANNED_MAX_DAYS, addStudentPlannedEnabled } from './addStudentPlanned.mjs';
import { createTrust, TRUST_COACH_PATH, TRUST_DEVICE_PATH, TRUST_SIGNOUT_PATH } from './trust.mjs';
const OPEN_PATH = '/api/auth/open';
import { LOCKOUT_TEXT, lockedBody, rateBody } from './lockoutText.mjs';
import { ADMIN_LIMITED_TEXT, adminHubEnabled, adminOfficeEnabled, adminPeopleList, canOpenAdmin } from './adminAccess.mjs';
import { ACTION_ITEM_CLOSE_PATH, ACTION_ITEMS_PATH, actionItemsEnabled, actionItemsQuoEnabled, actionItemsRedraftEnabled, actionItemsSendAllowlist, actionItemsSendOpen, actionItemsWritesEnabled, createActionItemsRoutes } from './actionItems.mjs';
export { LOCKOUT_TEXT, lockedBody, rateBody };
import { coachNotesEnabled, noteEntry, noteFromBody, NOTE_ERROR_TEXT, NOTE_FIELD_MAX, NOTE_FIELDS, prependNote } from './coachNotes.mjs';
import { createFeedbackRoutes, feedbackFromBody, feedbackSecretOk } from './feedback.mjs';
import { consentTemplate, newSaleId, publicSale, purchaseConfig, saleFromBody, SALE_ERROR_TEXT, SALE_ITEMS, usd2 } from './purchases.mjs';
import { applyConsent, checkConsents, CONSENT_FLAGS_BUCKET, flagSale, queueSpark, saleKey, SALES_OPEN_KEY, SPARK_QUEUE_KEY } from './consent.mjs';
import { OWNER_OPEN_KEY, applyOwnerReply, approvalMode, approvedCount, autochargeOnYesEnabled, checkOwnerReplies, receiptText, sendOwnerApprovals } from './ownerApproval.mjs';

export const PINNED_TABLE = 'tblDemoBtlcYXsjdg';
export const NEVER_WRITE_FIELD = 'fldDemoDlyHcBZZkA';
export const SESSION_AUD = 'mima-attendance';
export const PIN_HASH_ENV = Object.freeze({ studio: 'MIMA_STUDIO_PIN_HASH', coach: 'MIMA_COACH_PIN_HASH', admin: 'MIMA_ADMIN_PIN_HASH' });
/**
 * Session lifetimes (Gabe, 15 Nov 2026): the iPad session lasts all day and ends at 11:59:59 PM
 * Pacific/Honolulu on the day it was issued (never past midnight HST). Coach/Admin elevation is
 * 10 minutes, also capped at that same end of day. HST is UTC-10 all year (no DST).
 */
// v1.9.0: 'reviewer' = a coach signed in with a PERSONAL PIN for the end-of-day message review (30 min).
export const SESSION_TTL_MS = Object.freeze({ device: 24 * 3600_000, coach: 10 * 60_000, admin: 10 * 60_000, reviewer: 30 * 60_000 });
export const HST_OFFSET_MS = -10 * 3600_000;
const DAY_MS = 24 * 3600_000;

/** Midnight HST (ms) that ends the HST day containing `ms`. Platform phase 4: any studio zone (`tz`, default HST). */
export function hstMidnightAfter(ms, tz = DEFAULT_TZ) {
  return midnightAfter(ms, tz);
}
/** 11:59:59 PM HST (or the studio's zone) on the day containing `ms`. */
export function hstEndOfDay(ms, tz = DEFAULT_TZ) {
  return hstMidnightAfter(ms, tz) - 1000;
}
/** "YYYY-MM-DD" today in Pacific/Honolulu (or the studio's zone). */
export function hstTodayString(ms, tz = DEFAULT_TZ) {
  return dayIn(ms, tz);
}
/** Expiry for a new session: end of the HST day for the iPad; 10 min (capped at end of day) for Coach/Admin. */
export function sessionExpiry(role, now, tz = DEFAULT_TZ) {
  const end = hstEndOfDay(now, tz);
  const midnight = end + 1000;
  // Issued in the day's very last second: still valid until midnight, never later.
  const capped = end > now ? end : midnight;
  if (role === 'device') return capped;
  return Math.min(now + SESSION_TTL_MS[role], capped);
}

// v1.14.28 (Gabe 22 Nov, item 1): only WRONG PINs count, a correct one clears the count, 5 wrong in 5 minutes -> a 2-minute
// lockout (no doubling).
// v1.14.34 (Gabe 22 Nov 2:22 PM, item 7): the count is PER DEVICE, not per IP: every iPad on the studio wifi shares one public
// IP, so one device's wrong tries must not lock out the whole studio. Each browser sends a random device id (X-Mima-Device).
// Because a new Guest window is a new device, two wider brakes stay: per IP (wifi) 30 wrong in 15 minutes, and all sites
// together 100 wrong in 15 minutes; each pauses for 2 minutes. A request without a device id counts as one "device" per IP.
export const LOCKOUT = Object.freeze({
  maxFails: 5, // wrong PINs per DEVICE inside the window...
  windowMs: 5 * 60_000,
  baseLockMs: 2 * 60_000, // ...lock that device for 2 minutes
  maxLockMs: 2 * 60_000,
  ipMaxFails: 30, // wrong PINs from one IP (all its devices) inside ipWindowMs -> that wifi pauses
  ipWindowMs: 15 * 60_000,
  ipLockMs: 2 * 60_000,
  accountMaxFails: 10, // v1.14.38 (review R3): wrong PINs for ONE coach (any device, any wifi) inside accountWindowMs...
  accountWindowMs: 15 * 60_000,
  accountLockMs: 2 * 60_000, // ...pause that coach's PIN checks for 2 minutes
  globalMaxFails: 100, // wrong PINs from everywhere inside globalWindowMs -> sign-in paused for everyone
  globalWindowMs: 15 * 60_000,
  globalLockMs: 2 * 60_000,
});
// v1.14.28: authPerMinute is a flood brake on the sign-in routes (all requests, right or wrong). It was 10, which a studio
// wifi with several iPads renewing sessions and coaches signing in could reach with only CORRECT logins; wrong PINs are
// limited by the lockout above, not by this.
// v1.14.44 (CALAHR 23 Nov B): every iPad and phone on the studio wifi shares ONE public IP, and one iPad marking a class while
// Office loads its tabs reached ~86 requests a minute, so the old 90/min per-IP brake answered "Too many requests from this
// wifi". The per-IP flood brake is now 400/min and each device (X-Mima-Device) gets its own 200/min. PIN tries keep their own,
// unchanged limits (authPerMinute, the lockout).
export const IP_LIMIT = Object.freeze({ perMinute: 400, perDevicePerMinute: 200, authPerMinute: 40 });

const GENERIC = { 400: 'bad_request', 401: 'unauthorized', 403: 'forbidden', 404: 'not_found', 405: 'method_not_allowed', 413: 'too_large', 415: 'unsupported', 429: 'too_many_requests', 500: 'error', 502: 'unavailable', 503: 'unavailable' };

/** Security headers on every API response (static files get the same via _headers). */
export const API_HEADERS = Object.freeze({
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'Cross-Origin-Resource-Policy': 'same-origin',
});

const b64u = (buf) => Buffer.from(buf).toString('base64url');

// ---------------- PIN hashing (scrypt, per-hash random salt): scrypt:N:r:p:salt:hash ----------------
const SCRYPT = { N: 1 << 15, r: 8, p: 1, keylen: 32, maxmem: 96 * 1024 * 1024 };

export function hashPin(pin, { salt = crypto.randomBytes(16) } = {}) {
  // v1.14.1 (Gabe t300u): letters allowed (personal review PINs = first 4 letters of the first name). Case-insensitive:
  // everything is lower-cased before hashing, so digit PINs and existing hashes are unchanged.
  const norm = String(pin).toLowerCase();
  if (!/^[a-z0-9]{4,8}$/.test(norm)) throw new Error('PIN must be 4 to 8 letters or digits.');
  const dk = crypto.scryptSync(norm, salt, SCRYPT.keylen, SCRYPT);
  // ':'-separated (no '$') so shells, dotenv and env imports never mangle it.
  return `scrypt:${SCRYPT.N}:${SCRYPT.r}:${SCRYPT.p}:${b64u(salt)}:${b64u(dk)}`;
}

export function parsePinHash(s) {
  const m = /^scrypt:(\d+):(\d+):(\d+):([A-Za-z0-9_-]{16,}):([A-Za-z0-9_-]{40,})$/.exec(String(s || '').trim());
  if (!m) return null;
  const N = Number(m[1]);
  if (N < 1 << 14 || N > 1 << 17 || (N & (N - 1)) !== 0) return null;
  return Object.freeze({ N, r: Number(m[2]), p: Number(m[3]), salt: Buffer.from(m[4], 'base64url'), dk: Buffer.from(m[5], 'base64url') });
}

const DUMMY = parsePinHash(hashPin('00000000', { salt: Buffer.alloc(16, 7) }));

/** Constant-time PIN check. Always runs scrypt (also for malformed input) so timing says nothing. */
export function verifyPin(pin, parsed) {
  const h = parsed || DUMMY;
  const lc = String(pin ?? '').toLowerCase();
  const candidate = /^[a-z0-9]{4,8}$/.test(lc) ? lc : 'x';
  const dk = crypto.scryptSync(candidate, h.salt, h.dk.length, { N: h.N, r: h.r, p: h.p, maxmem: SCRYPT.maxmem });
  const ok = crypto.timingSafeEqual(dk, h.dk);
  return ok && !!parsed && candidate !== 'x';
}

// ---------------- Sessions (HMAC-SHA256 signed, stateless) ----------------
/**
 * v1.14.27 (Gabe 22 Nov 2:19 PM, SECURITY): how a DEVICE session was unlocked. Every device session now names it ('pin' =
 * studio passcode, 'trust' = a trusted device that once entered it, 'coach' = a coach's own passcode). verifySession refuses a
 * device session without one, so every token issued before this fix (including the no-passcode "open access" ones) stops
 * working at once; trusted devices get a new one silently, everyone else sees the passcode screen.
 */
export const DEVICE_UNLOCKS = Object.freeze(['pin', 'trust', 'coach']);
export function signSession({ role, gymId, now = Date.now(), ttlMs, sub, tz = DEFAULT_TZ, unlock = 'pin' }, secret) {
  // `ttlMs` is only for tests that forge over-long tokens; verifySession refuses them.
  const exp = ttlMs != null ? now + ttlMs : sessionExpiry(role, now, tz);
  const payload = { v: 1, aud: SESSION_AUD, r: role, g: gymId, iat: now, exp, n: b64u(crypto.randomBytes(9)) };
  if (role === 'device') payload.u = String(unlock);
  if (sub) payload.s = String(sub); // v1.9.0: the reviewer key ("milo") on a reviewer session
  const body = b64u(JSON.stringify(payload));
  const sig = b64u(crypto.createHmac('sha256', secret).update(`v1.${body}`).digest());
  return { token: `v1.${body}.${sig}`, expiresAt: payload.exp };
}

/** Returns the session payload, or null when the token is missing, forged, expired or malformed. */
export function verifySession(token, secret, { now = Date.now(), gymId, tz = DEFAULT_TZ } = {}) {
  if (typeof token !== 'string' || token.length > 600) return null;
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
  if (!p || p.v !== 1 || p.aud !== SESSION_AUD || !(p.r in SESSION_TTL_MS)) return null;
  if (p.r === 'device' && !DEVICE_UNLOCKS.includes(p.u)) return null; // v1.14.27: no unlock named = an old or open-access token
  if (typeof p.exp !== 'number' || p.exp <= now || typeof p.iat !== 'number' || p.iat > now + 60_000) return null;
  // Never valid past midnight HST of the day it was issued, and Coach/Admin never past 10 min.
  if (p.exp > hstMidnightAfter(p.iat, tz) || p.exp - p.iat > SESSION_TTL_MS[p.r] + 1000) return null;
  if (now >= hstMidnightAfter(p.iat, tz)) return null;
  if (gymId && p.g !== gymId) return null;
  return p;
}

// ---------------- Config ----------------
/**
 * v1.8.0: Claude rewrite of a proposed parent text. Server-side only (the key never reaches the iPad).
 * Returns the new text, or null on any failure.
 */
/** Platform phase 3: the studio's name and description come from its voice (server/voice.mjs). */
export function aiSystemPrompt(voice = studioVoice()) {
  return (
    `You edit short SMS messages from ${voice.name} (${voice.aiDescription}) to a student's parent or guardian. ` +
    'Rewrite the message following the coach\'s instruction. Keep it warm, plain and short (under 320 characters unless asked). ' +
    'Keep every name, date, link and code exactly as given; never invent facts, prices, links or promises. ' +
    'Reply with the new message text only: no quotes, no preamble.'
  );
}
/** v1.14.101 (Gabe 28 Nov: a redraft also replaces Proposed actions): the prompt for an Action item's staff to-do actions. */
export function aiActionsSystemPrompt(voice = studioVoice()) {
  return (
    `You edit the short list of proposed staff actions on a ${voice.name} office to-do item (for example "Move Finn from Mon 3:10 to Tue 3:10"). ` +
    'Rewrite the actions following the coach\'s instruction; if the instruction does not change them, return them unchanged. ' +
    'Keep every name, class, date and amount exactly as given; never invent new facts, charges or promises. ' +
    'Reply with the actions text only: no quotes, no preamble.'
  );
}
export async function aiRewrite(ai, text, instruction, fetchImpl = globalThis.fetch, systemPrompt = null) {
  const system = systemPrompt || aiSystemPrompt(ai.voice);
  try {
    const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': ai.key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: ai.model,
        max_tokens: 400,
        system,
        messages: [{ role: 'user', content: `Message:\n${text}\n\nCoach's instruction:\n${instruction}` }],
      }),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const out = (j?.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join('').trim();
    return out && out.length <= 1200 ? out : null;
  } catch {
    return null;
  }
}

/** v1.8.4: the Square catalog items the Purchase window may price . */
export const STORE_SQUARE_ITEMS = Object.freeze([
  'GNE4KBYBM5ZVCJUGJYACDVFF', 'IKWOK5GPL2AUK4OVK53HDEPC', 'X3RZ6P3ZXIOJHZG7B42JTMRB', 'NJYVTYI77IR4VEPRDFUY6E2S',
  'KC4ZFRJRT4PXM5T5KXSVLEPD', 'U5QVRJIUSZ5MLEIRYIXXJX4W', 'UR33TOFYM4YDJ7NNY5NSXE7H', 'IHCJPMA4GO7OSYG6ZOBMIJ5Y',
  '2JKN47YLF254FSNIRZW4UJKM', 'DIXSG43TGRJRGJUIEJDLDJ2I', '5XRAG4MAZ46YSF6CWSY63YJ2', 'WTMYS4PGOYEJ3OYLOYU3HHKR',
  'CJC6P5YFWJZ2PJLIR44EPWMV', '5YJWRZNAGEPUK2ZSMWT7A5HV',
  'VDKPPQMTESM7ZVNRC2Z5YZU7', // v1.12.x: Gi Rental - 1 Month ($40 in the catalog, 18 Nov 2026)
]);
/**
 * READ-ONLY Square catalog read: POST /v2/catalog/batch-retrieve (a read despite the POST) for the listed item ids.
 * Returns { itemId: cents } for items with ONE fixed price (several prices or none -> left out; never guessed).
 */
export async function squarePrices(token, fetchImpl = globalThis.fetch) {
  const r = await fetchImpl('https://connect.squareup.com/v2/catalog/batch-retrieve', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Square-Version': '2024-11-20' },
    body: JSON.stringify({ object_ids: STORE_SQUARE_ITEMS, include_related_objects: false }),
    redirect: 'error',
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw Object.assign(new Error(`square ${r.status}`), { status: r.status });
  const j = await r.json();
  const out = {};
  for (const o of Array.isArray(j?.objects) ? j.objects : []) {
    if (o?.type !== 'ITEM' || !STORE_SQUARE_ITEMS.includes(o.id)) continue;
    const prices = new Set(
      (o.item_data?.variations || [])
        .map((v) => v?.item_variation_data?.price_money)
        .filter((m) => m && m.currency === 'USD' && Number.isInteger(m.amount))
        .map((m) => m.amount),
    );
    if (prices.size === 1) out[o.id] = [...prices][0];
  }
  return out;
}

/**
 * v1.14.132 (SQUARE_ACCESS_TOKEN now set, read only, on LIVE and TEST): one cached source of Square catalog prices for both the
 * /api/store/prices route and the Purchase sheet. Good reads are cached 10 minutes. A 401 / 403 (bad or unauthorised key) is
 * remembered for 10 minutes and anything else (5xx, network, timeout) for 60 seconds, so a failing Square is not called on every
 * open. While Square fails, the last good prices are used if they are under 6 hours old; otherwise { live: false } and the app falls
 * back to the studio price list. The token never leaves the server; logs carry the status code only.
 */
export const SQUARE_OK_MS = 10 * 60_000;
export const SQUARE_AUTH_FAIL_MS = 10 * 60_000;
export const SQUARE_FAIL_MS = 60_000;
export const SQUARE_STALE_OK_MS = 6 * 60 * 60_000;
export function createSquarePriceSource({ token, fetchImpl = globalThis.fetch, now = () => Date.now(), log = () => {} }) {
  let good = null; // { t, prices }
  let fail = null; // { t, status }
  return async function squarePriceRead() {
    if (!token) return { live: false, prices: {}, reason: 'no_token' };
    const t = now();
    if (good && t - good.t < SQUARE_OK_MS) return { live: true, prices: good.prices };
    const failFor = fail && (fail.status === 401 || fail.status === 403 ? SQUARE_AUTH_FAIL_MS : SQUARE_FAIL_MS);
    if (!fail || t - fail.t >= failFor) {
      try {
        const prices = await squarePrices(token, fetchImpl);
        good = { t, prices };
        fail = null;
        return { live: true, prices };
      } catch (e) {
        const status = Number.isInteger(e?.status) ? e.status : 0;
        fail = { t, status };
        log(`square prices unavailable (status ${status || 'network/timeout'})`);
      }
    }
    if (good && t - good.t < SQUARE_STALE_OK_MS) return { live: true, prices: good.prices, stale: true };
    return { live: false, prices: {}, reason: fail?.status === 401 || fail?.status === 403 ? 'square_auth' : 'square_unavailable' };
  };
}

/** v1.8.3: a valid US number (area code and exchange start 2-9) -> "+1XXXXXXXXXX"; anything else -> null. */
export function smsE164(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? `+1${ten}` : null;
}
/** The only Quo API host the key may ever be sent to (Quo's documented public API, formerly OpenPhone). */
export const QUO_API_HOSTS = Object.freeze(['api.openphone.com']);
/** Same number + same words -> same fingerprint (used to refuse a reused request id and accidental duplicates). */
export function smsFingerprint(to, text) {
  return crypto.createHash('sha256').update(`${to}\n${text}`).digest('hex').slice(0, 32);
}

/**
 * v1.8.3: send ONE text through Quo's public API (formerly OpenPhone): POST {base}/v1/messages with the
 * API key in the Authorization header, body { content, from, to: [number] }. Returns { ok, status, id, state }.
 */
export async function quoSend(sms, to, content, fetchImpl = globalThis.fetch) {
  let r;
  try {
    r = await fetchImpl(`${sms.base}/v1/messages`, {
      method: 'POST',
      headers: { Authorization: sms.key, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, from: sms.from, to: [to] }),
      redirect: 'error', // a redirect can never carry the key to another host
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return { ok: false, status: 0, id: null, state: 'unreachable' };
  }
  let j = null;
  try {
    j = await r.json();
  } catch {
    j = null;
  }
  const d = j && typeof j === 'object' ? (j.data && typeof j.data === 'object' ? j.data : j) : {};
  return { ok: r.ok, status: r.status, id: typeof d.id === 'string' ? d.id : null, state: typeof d.status === 'string' ? d.status : r.ok ? 'sent' : 'failed' };
}

export function loadSecureConfig(env) {
  const profile = env.AIRTABLE_PROFILE || 'production';
  if (!PROFILES[profile]) throw new GuardError('Unknown AIRTABLE_PROFILE.');
  // Platform phase 4: STUDIO_ID picks the studio's Airtable map (server/studios/<id>.airtable.mjs). MiMA: unchanged.
  const studioIdEarly = String(env.STUDIO_ID || 'mima').trim();
  const airtableMap = STUDIO_AIRTABLE[studioIdEarly] || null;
  const baseId =
    !airtableMap || studioIdEarly === 'mima'
      ? assertBaseForProfile(env.AIRTABLE_BASE_ID || PROFILES[profile].baseId, profile)
      : assertBaseForStudio(env.AIRTABLE_BASE_ID || airtableMap.bases[profile]?.baseId, profile, airtableMap);
  if (env.AIRTABLE_TABLE && env.AIRTABLE_TABLE !== PINNED_TABLE) throw new GuardError('Refusing: only the Current_Attendances table is allowed.');
  const pat = String(env.AIRTABLE_PAT || '').trim();
  if (!pat) throw new GuardError('AIRTABLE_PAT is not set.');
  const secret = String(env.SESSION_SECRET || '');
  if (secret.length < 32) throw new GuardError('SESSION_SECRET must be at least 32 characters.');
  const pins = {};
  for (const [role, name] of Object.entries(PIN_HASH_ENV)) {
    const v = env[name];
    if (!v) {
      if (role === 'admin') continue; // optional: Admin features are hidden in the attendance-only launch
      throw new GuardError(`${name} is not set.`);
    }
    const parsed = parsePinHash(v);
    if (!parsed) throw new GuardError(`${name} is not a valid PIN hash.`);
    pins[role] = parsed;
  }
  let rps = Number(env.AIRTABLE_MAX_RPS ?? DEFAULT_RPS);
  if (!Number.isFinite(rps) || rps <= 0) rps = DEFAULT_RPS;
  const origins = String(env.MIMA_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  const localHttpOrigin = /^http:\/\/(127\.0\.0\.1|\[::1\]|localhost|10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[0-1])(?:\.\d{1,3}){2})(:\d+)?$/i;
  for (const o of origins) {
    if (/^https:\/\/[a-z0-9.-]+$/i.test(o)) continue;
    if (env.MIMA_LOCAL_HARNESS === '1' && localHttpOrigin.test(o)) continue;
    throw new GuardError('MIMA_ALLOWED_ORIGINS must be https origins.');
  }
  const studioId = String(env.STUDIO_ID || 'mima').trim();
  try {
    studioVoice(studioId);
  } catch {
    throw new GuardError('Unknown STUDIO_ID (see server/voice.mjs).');
  }
  if (studioId === 'sample-dojo' && profile === 'production') throw new GuardError('Refusing: sample-dojo is a fictional demo studio (TEST / local only).');
  const cfg = {
    profile,
    contactShareEnv: env.MIMA_CONTACT_SHARE,
    /** v1.14.71: optional Guardians checkbox field id (ticked = never shared). Unset = no opt-out field read. */
    contactShareOptOutField: env.MIMA_CONTACT_SHARE_OPTOUT_FIELD,
    baseId,
    table: PINNED_TABLE,
    dateFieldName: 'attendance_date',
    gymId: env.GYM_ID || 'mima-honolulu',
    rps: Math.min(rps, MAX_RPS_CEILING),
    // v1.14.18: tagged (soft-deleted) rows are ignored by field ID; only bases that have the tag field read it.
    fields: Object.freeze({ present: 'fldDemoRJZCnyniBR', absent: PROFILES[profile].absentField, tagged: ROW_TAG_FIELDS[baseId]?.flag ?? null }),
    isTestBase: profile === 'test',
    offlineCoachPasscodes: offlineCoachPasscodesEnabled(env, profile, baseId),
    enrollWrites: enrollmentWritesEnabled(env, profile, baseId),
    /** v1.9.0: Office mode for Renee. TEST: on unless MIMA_OFFICE=0. Production: only with MIMA_OFFICE=1. */
    office: officeEnabled(env, profile),
    /** v1.9.1: Office writes 5 Students fields (logged before/after). v1.14.18 (Gabe t387u): ON by default
     * with Office; MIMA_OFFICE_WRITES=0 turns it off; MIMA_FLAG_DEFAULTS=0 = the old default (off unless =1). */
    officeWrites: officeWritesEnabled(env) && officeEnabled(env, profile),
    /** v1.9.1: retention + progression (READ only). TEST: on unless MIMA_RETENTION=0. Production: MIMA_RETENTION=1. */
    retention: retentionEnabled(env, profile),
    /** v1.9.3 (Gabe, Nov 18): Lost & Found. TEST on unless MIMA_LOST_FOUND=0; production only with MIMA_LOST_FOUND=1. */
    lostFound: lostFoundEnabled(env, profile),
    /** v1.9.4 (Gabe, Nov 18): Office > Memberships, READ only. TEST on unless MIMA_OFFICE_MEMBERSHIPS=0; production only with =1. */
    officeMemberships: officeEnabled(env, profile) && officeMembershipsEnabled(env, profile),
    /** v1.10.10 (Gabe t259u): Office > Passwords & PINs. TEST on unless MIMA_ADMIN_PINS=0; production only with =1. Needs Office. */
    /** v1.13.0 (Gabe t278u): coach clock-in / My hours (records time, computes pay; writes nowhere else). ON unless MIMA_PAYROLL_CLOCK=0, on LIVE too. */
    payrollClock: payrollClockEnabled(env),
    clockV2: clockV2Enabled(env),
    /** v1.14.64: any coach clocks in/out with their own PIN without changing Coach Mode. MIMA_ANY_COACH_CLOCK: TEST on, LIVE off. */
    anyCoachClock: anyCoachClockEnabled(env, profile),
    /** v1.14.70: star menu in Student details / Student view + Purchase options in it. MIMA_STAR_MENU: TEST on, LIVE off. */
    starMenu: starMenuEnabled(env, profile),
    pausedChip: pausedChipEnabled(env, profile),
    parentEnrollSearch: parentEnrollSearchEnabled(env, profile),
    contactShareView: contactShareViewEnabled(env, profile),
    /** A3 (Gabe's 7-option rule): Coach tools menu shows <= 7 top-level options with an in-menu More sub-list. MIMA_COACH_MENU_NESTED: TEST on, LIVE off. */
    coachMenuNested: coachMenuNestedEnabled(env, profile),
    /** Nov 28 : past-date editing banner, finish/lock summary & class-day calendar dots. MIMA_PAST_EDIT_SESSION: TEST on, LIVE off. */
    pastEditSession: pastEditSessionEnabled(env, profile),
    timeTracking: CLOCK_SETTINGS,
    payrollSync: payrollSyncEnabled(env),
    payrollTransport: payrollTransport(env),
    /** v1.15 hook (Gabe 21 Nov): Admin / View enrollments menu item (the app itself is built separately, src/admin/). OFF unless MIMA_ADMIN_APP=1, on TEST and LIVE. */
    adminApp: flagOn(env, 'MIMA_ADMIN_APP', false), // v1.14.18 (Gabe t387u): ON by default; admins only; =0 turns it off
    adminPins: adminPinsEnabled(env, profile), // v1.11.1: no longer needs Office; LIVE with Office off = PINs-only (see /api/office/status pinsOnly)
    /** v1.9.5 (Gabe, Nov 18): Office "Today" home (re-uses existing reads). TEST on unless MIMA_OFFICE_TODAY=0; production only with =1. */
    officeToday: officeEnabled(env, profile) && officeTodayEnabled(env, profile),
    /** v1.9.7: Office Print / export (re-uses loaded data; no new routes). TEST on unless MIMA_OFFICE_PRINT=0; production only with =1. */
    officePrint: officeEnabled(env, profile) && officePrintEnabled(env, profile),
    /** v1.9.8: Office class sign-in sheets (paper backup; re-uses the loaded roster; no new routes). TEST on unless MIMA_OFFICE_SIGNIN=0; production only with =1. */
    officeSignin: officeEnabled(env, profile) && officeSigninEnabled(env, profile),
    /** v1.9.9: Office belt review sheets (print; re-uses the loaded roster; no new routes). TEST on unless MIMA_OFFICE_BELTS=0; production only with =1. */
    officeBelts: officeEnabled(env, profile) && officeBeltsEnabled(env, profile),
    /** v1.9.6: Office › Added by hand, READ only. TEST on unless MIMA_OFFICE_WALKINS=0; production only with =1. */
    officeWalkIns: officeEnabled(env, profile) && officeWalkInsEnabled(env, profile),
    /** v1.10.0: coach Promotions screen (reads). TEST on unless MIMA_COACH_PROMOTIONS=0; production only with =1. */
    coachPromotions: coachPromotionsEnabled(env, profile),
    /** v1.10.0: the promoted? tick. TEST base only unless production has MIMA_PROMOTION_WRITES=1 + its own AIRTABLE_PROMOTION_PAT. */
    promotionWrites: promotionWritesEnabled(env, profile, baseId),
    /** v1.10.0: Student of the Month marks (on-device unless sotmWrites). TEST on unless MIMA_SOTM=0; production only with =1. */
    sotm: sotmEnabled(env, profile),
    /** v1.10.0: SOTM create on Rank_Promotion_Events. TEST base only (never production in this version). */
    sotmWrites: sotmWritesEnabled(env, profile, baseId),
    /** Undo sends only promoted? = false. LIVE requires explicit automation confirmation. */
    promotionUndo: promotionUndoEnabled(env, profile, baseId),
    promoPractice: promoPracticeEnabled(env),
    promoEligibility: promoEligibilityEnabled(env),
    contractorApp: contractorAppEnabled(env),
    addStudentPlanned: addStudentPlannedEnabled(env),
    /** v1.11.3: "New student from this booking" on placeholder-linked cards. TEST on unless MIMA_PLACEHOLDER_CONVERT=0; production only with =1. */
    placeholderConvert: placeholderConvertEnabled(env, profile),
    /** t282u: "Find the booked student" relink WRITE (the ranked list is always on). TEST on unless MIMA_PLACEHOLDER_RESOLVE=0; production only with =1. */
    placeholderResolve: placeholderResolveEnabled(env, profile),
    /** v1.14: the studio calendar's public iCal feed for closures (read only; null = not set). */
    closuresIcs: closuresIcsUrl(env),
    /** v1.14.5 (Gabe 20 Nov 2026): rolling 3-week attendance CREATE switch. OFF unless exactly "1". Dry runs work either way. */
    rollingGenerate: String(env.MIMA_ROLLING_GENERATE ?? '').trim() === '1',
    // v1.14.14 had "open access" (a device session for anyone, no passcode; ON unless MIMA_OPEN_ACCESS=0). REMOVED in v1.14.27
    // (Gabe 22 Nov 2:19 PM, SECURITY: a fresh Chrome Guest window went straight in on LIVE). There is no switch any more:
    // a device with no valid unlock always gets the passcode screen, and MIMA_OPEN_ACCESS is ignored on every site.
    openAccess: false,
    /** v1.14.35 (Gabe item 9): who may open Admin and Office (server/adminAccess.mjs); empty = Gabe and Renee. */
    adminPeopleEnv: Object.freeze({ MIMA_ADMIN_PEOPLE: String(env.MIMA_ADMIN_PEOPLE ?? '') }),
    /** v1.14.36 (item 8): Office inside Admin (MIMA_ADMIN_OFFICE; TEST on, LIVE off). */
    adminOffice: adminOfficeEnabled(env, profile),
    /** v1.14.64: one "Admin" tile for every coach (Check-ins, Promotions, Messages; Gabe + Renee also Admin settings). MIMA_ADMIN_HUB: TEST on, LIVE off. */
    adminHub: adminHubEnabled(env, profile),
    /** v1.14.64: Admin > Messages reads Airtable Action Items (MIMA_ACTION_ITEMS: TEST on, LIVE off). Writes: MIMA_ACTION_ITEMS_WRITES exactly "1" (TEST or LIVE, own base only). */
    actionItems: actionItemsEnabled(env, profile),
    actionItemsWrites: actionItemsWritesEnabled(env),
    /** Send's recipient allowlist (normalized numbers). Unset = Send blocked on every site. Never logged or returned. */
    actionItemsSendAllowlist: actionItemsSendAllowlist(env),
    /** MIMA_ACTION_ITEMS_SEND_ALLOWLIST exactly "OPEN": every valid number, LIVE profile only (TEST: treated as unset). */
    actionItemsSendOpen: actionItemsSendOpen(env, profile),
    /** v1.14.69 (queue E phase 3): Quo text history in the item detail, READ ONLY. TEST only with MIMA_ACTION_ITEMS_QUO=1; never on LIVE. */
    actionItemsQuo: actionItemsQuoEnabled(env, profile),
    /** v1.14.93: the redraft (new reply in, old reply into the AI chat log). MIMA_ACTION_ITEMS_REDRAFT: TEST on, LIVE off. Writes TEST only. */
    actionItemsRedraft: actionItemsRedraftEnabled(env, profile),
    inboxInMessages: inboxInMessagesEnabled(env, profile), // TEST on, LIVE off
    adminTwoPane: adminTwoPaneEnabled(env, profile, baseId), // Dec 4, 2026: two-pane Work Items & Office Inbox (TEST only)
    // v1.14.25 (Gabe 22 Nov 10:04 AM): the "suggest changing your PIN" prompt. OFF unless =1 (Gabe: off for a couple of weeks).
    suggestPinChange: /^(1|on|true)$/i.test(String(env.MIMA_SUGGEST_PIN_CHANGE ?? '').trim()),
    /** v1.14.84: the iPad sign-in lands in Coach Mode (one PIN). MIMA_SIGNIN_COACH_MODE: TEST on, LIVE off. */
    signInCoachMode: signInCoachModeEnabled(env, profile),
    /** t292 (Gabe t292u): Coach-mode type pills write attendance_detail. OFF on every site unless MIMA_DETAIL_EDIT=1. */
    detailEdit: detailEditEnabled(env),
    /** v1.12.x (Gabe t266u): coach notes writable (two free-text notes fields only). On unless MIMA_COACH_NOTES=0. */
    coachNotes: coachNotesEnabled(env),
    /** v1.12.x (Gabe t266u): parent texting from Coach view. LIVE only with MIMA_PARENT_SMS=1 (plus the Quo key); TEST allowlist / dry run. */
    // v1.14.18 (Gabe t387u): ON by default (LIVE already had =1); every text still needs a reviewer's personal-PIN approval.
    parentSms: profile === 'production' ? /^(1|on|true)$/i.test(String(env?.MIMA_PARENT_SMS ?? '').trim()) : flagOn(env, 'MIMA_PARENT_SMS', true), // LIVE: explicit =1 only (keeps pre-release behaviour)
    allowedOrigins: Object.freeze(origins),
    /** Plain http only for the local harness on loopback or private bind addresses (never on Netlify). */
    allowHttp: env.MIMA_LOCAL_HARNESS === '1' && !env.NETLIFY && !env.SITE_ID,
    version: env.MIMA_VERSION || '1.14.152',
    /** Platform phase 3: which studio's voice the server uses (signatures, AI prompt). Default MiMA. */
    studioId,
    voice: studioVoice(studioId),
    /** Platform phase 4: the studio day (session end of day, "today") follows the studio's time zone. */
    timezone: studioVoice(studioId).timezone || DEFAULT_TZ,
  };
  Object.defineProperty(cfg, 'pat', { value: pat, enumerable: false });
  // v1.10.0: the promotion/SOTM write token (production: its own AIRTABLE_PROMOTION_PAT; TEST may reuse the TEST-only PAT).
  const promotionPat = cfg.promotionWrites || cfg.sotmWrites || cfg.promotionUndo ? promotionWriteToken(env, profile) : '';
  Object.defineProperty(cfg, 'promotionPat', { value: promotionPat, enumerable: false });
  // Platform phase 4: non-enumerable so JSON/log dumps of cfg are unchanged; the Airtable client reads it.
  if (airtableMap && studioId !== 'mima') Object.defineProperty(cfg, 'airtableMap', { value: airtableMap, enumerable: false });
  Object.defineProperty(cfg, 'secret', { value: secret, enumerable: false });
  // v1.8.0: optional AI rewrite for proposed parent texts. Key only in Netlify env; non-enumerable so it is never logged.
  const aiKey = String(env.ANTHROPIC_API_KEY || '').trim();
  Object.defineProperty(cfg, 'ai', { value: aiKey ? Object.freeze({ key: aiKey, model: String(env.MIMA_AI_MODEL || 'claude-haiku-5-5') }) : null, enumerable: false });
  Object.defineProperty(cfg, 'pins', { value: Object.freeze(pins), enumerable: false });
  // v1.8.3: Quo sending. Key + from line only in Netlify env; non-enumerable so it is never logged.
  // Missing key or from line -> sending is off (kill switch). The key only ever goes to a Quo API host.
  const quoKey = String(env.QUO_API_KEY || '').trim();
  const quoFrom = smsE164(env.QUO_FROM_NUMBER);
  let quoBase = 'https://api.openphone.com';
  if (env.QUO_API_BASE) {
    const u = new URL(String(env.QUO_API_BASE));
    if (u.protocol !== 'https:' || !QUO_API_HOSTS.includes(u.host)) throw new GuardError('QUO_API_BASE must be https://api.openphone.com.');
    quoBase = `https://${u.host}`;
  }
  // v1.8.4: read-only Square token for catalog prices. Non-enumerable; never logged or returned.
  cfg.priceList = priceListEnabled(env, profile); // v1.14.112: the studio price list (src/config/priceList.ts), TEST on / LIVE off
  Object.defineProperty(cfg, 'squareToken', { value: String(env.SQUARE_ACCESS_TOKEN || '').trim() || null, enumerable: false });
  // v1.9.0: personal reviewer PINs (only reviewers whose hash is set are on). Non-enumerable; never logged.
  const reviewers = [];
  const reviewerPins = {};
  for (const r of parseReviewerList(env.MIMA_REVIEWERS)) {
    const v = env[reviewerPinEnv(r.key)];
    if (!v) continue;
    const parsed = parsePinHash(v);
    if (!parsed) throw new GuardError(`${reviewerPinEnv(r.key)} is not a valid PIN hash.`);
    reviewers.push(r);
    reviewerPins[r.key] = parsed;
  }
  Object.defineProperty(cfg, 'reviewers', { value: Object.freeze(reviewers), enumerable: false });
  Object.defineProperty(cfg, 'reviewerPins', { value: Object.freeze(reviewerPins), enumerable: false });
  const allow = String(env.MIMA_SMS_TEST_ALLOWLIST || '').split(',').map(smsE164).filter(Boolean);
  Object.defineProperty(cfg, 'sms', { value: quoKey && quoFrom ? Object.freeze({ key: quoKey, from: quoFrom, base: quoBase, allowlist: Object.freeze(allow) }) : null, enumerable: false });
  // v1.12.x: TEST without a Quo key = DRY RUN (the whole send flow runs and is logged; nothing goes to Quo). Never on LIVE.
  Object.defineProperty(cfg, 'smsDryRun', { value: profile === 'test' && !cfg.sms && String(env.MIMA_SMS_DRY_RUN || '').trim() !== '0', enumerable: false });
  // v1.12.4 (Gabe t274u): purchases are RECORD ONLY (no Square payments, no keys). Billing is Spark Bot's, after consent + Gabe's OK.
  Object.defineProperty(cfg, 'purchase', { value: purchaseConfig(env, profile), enumerable: false });
  // v1.14.16 (Gabe t372u): Gabe's personal cell for charge approvals. Server env only; never returned, never logged in full.
  // v1.14.93: the bot keys (hashes) for the Action Items redraft route; same keys as the Office Inbox bots. Not enumerable.
  Object.defineProperty(cfg, 'inboxBotKeys', { value: String(env.MIMA_INBOX_BOT_KEYS || ''), enumerable: false });
  Object.defineProperty(cfg, 'ownerApprovalPhone', { value: smsE164(env.MIMA_OWNER_APPROVAL_PHONE || '') || null, enumerable: false });
  // v1.14.16: after 10 Gabe-approved charges a clear YES may go straight to the Spark queue, only with MIMA_AUTOCHARGE_ON_YES=1.
  Object.defineProperty(cfg, 'autochargeOnYes', { value: autochargeOnYesEnabled(env), enumerable: false });
  // v1.12.x (Gabe t267u): the bot's read secret for in-app feedback (server env only; the export route is off without it).
  Object.defineProperty(cfg, 'feedbackSecret', { value: String(env.MIMA_FEEDBACK_READ_SECRET || '').trim().length >= 24 ? String(env.MIMA_FEEDBACK_READ_SECRET).trim() : null, enumerable: false });
  return Object.freeze(cfg);
}

// ---------------- Lockout store ----------------
/** In-memory store (tests, local harness, and fallback). */
export function memoryStore() {
  const m = new Map();
  return { async get(k) { return m.has(k) ? structuredClone(m.get(k)) : null; }, async set(k, v) { m.set(k, structuredClone(v)); }, async del(k) { m.delete(k); }, _map: m };
}

/** Netlify Blobs store (strong consistency) so lockouts survive cold starts and span instances. */
/**
 * v1.14.38 (review R10): what a Blobs failure was, without any value or secret: the error's class name and HTTP status only
 * ("BlobsConsistencyError", "MissingBlobsEnvironmentError", "BlobsInternalError 401" ...).
 */
export function blobsErrorName(e) {
  const name = String(e?.name || e?.constructor?.name || 'Error').replace(/[^A-Za-z0-9_]/g, '').slice(0, 40) || 'Error';
  const m = /\b(4\d\d|5\d\d)\b/.exec(String(e?.status ?? e?.message ?? ''));
  return m ? `${name} ${m[1]}` : name;
}

export function blobsStore(getStore, { log = () => {}, now = () => Date.now() } = {}) {
  const s = getStore({ name: 'mima-auth-guard', consistency: 'strong' });
  // If Blobs is ever unreachable, fall back to this instance's memory so sign-in keeps working.
  // v1.14.38 (review R10): that fallback used to be completely silent, so on LIVE lockouts and in-app PIN changes quietly lived
  // only in one function instance's memory. Now every fallback is remembered (kind + error class), logged once per instance and
  // per error, and reported by /api/health (checks.store) and the deep probe (/api/health?deep=1 writes then reads one key).
  const mem = memoryStore();
  const seen = new Set();
  const state = { kind: 'blobs', lastError: null, lastErrorAt: null, fallbacks: 0 };
  const fellBack = (op, e) => {
    const name = blobsErrorName(e);
    state.lastError = name;
    state.lastErrorAt = new Date(now()).toISOString();
    state.fallbacks += 1;
    if (!seen.has(`${op}:${name}`)) {
      seen.add(`${op}:${name}`);
      log(`store fallback: Blobs ${op} failed (${name}); using this instance's memory`);
    }
  };
  return {
    state,
    async get(k, { strict = false } = {}) {
      try {
        return (await s.get(k, { type: 'json' })) ?? null;
      } catch (e) {
        if (strict || /^(payroll-|notif:)/.test(k)) throw e;
        fellBack('read', e);
        return mem.get(k);
      }
    },
    async set(k, v, { strict = false } = {}) {
      await mem.set(k, v);
      try {
        await s.setJSON(k, v);
      } catch (e) {
        if (strict || /^(payroll-|notif:)/.test(k)) throw e;
        fellBack('write', e); /* memory copy kept */
      }
    },
    /** v1.9.3: Lost & Found removes photos after 60 days. */
    async del(k) {
      await mem.del(k);
      try {
        await s.delete(k);
      } catch {
        /* best effort */
      }
    },
    /** v1.14.38 (R10): write one key and read it back from Blobs itself (never the memory copy). 'ok' or the error class. */
    async probe() {
      const at = now();
      try {
        await s.setJSON('health:probe', { at });
        const v = await s.get('health:probe', { type: 'json' });
        return v && v.at === at ? 'ok' : 'read_back_mismatch';
      } catch (e) {
        return blobsErrorName(e);
      }
    },
  };
}

/** v1.14.38 (R10): the store used when Blobs could not even be opened (api.mjs): memory, with the reason. */
export function memoryFallbackStore(reason) {
  const m = memoryStore();
  return Object.assign(m, { state: { kind: 'memory', lastError: reason || 'unavailable', lastErrorAt: null, fallbacks: 0 }, probe: async () => `memory (${reason || 'unavailable'})` });
}

function ipKey(ip, secret) {
  return 'ip-' + crypto.createHmac('sha256', secret).update(`ip:${ip || 'unknown'}`).digest('hex').slice(0, 32);
}
function deviceKey(ip, device, secret) {
  return 'dev-' + crypto.createHmac('sha256', secret).update(`dev:${ip || 'unknown'}#${device || 'none'}`).digest('hex').slice(0, 32);
}
export const DEVICE_ID_RE = /^[A-Za-z0-9_-]{16,64}$/;
/** v1.14.34: the lockout id is "ip" or "ip#device" (the handler adds the device id from X-Mima-Device). */
export function lockId(ip, device) {
  return typeof device === 'string' && DEVICE_ID_RE.test(device) ? `${ip || 'unknown'}#${device}` : String(ip || 'unknown');
}
function splitLockId(id) {
  const s = String(id || 'unknown');
  const i = s.lastIndexOf('#');
  return i > 0 ? [s.slice(0, i), s.slice(i + 1)] : [s, null];
}

export function createLockout(store, secret, { now = () => Date.now(), policy = LOCKOUT } = {}) {
  const keys = (id) => {
    const [ip, device] = splitLockId(id);
    return { dev: deviceKey(ip, device, secret), ip: ipKey(ip, secret) };
  };
  /** v1.14.34: { ms, scope } = how long until this device may try again, and why ('device' | 'wifi' | 'all'). */
  async function why(id) {
    const t = now();
    const k = keys(id);
    const [dev, ipr, all] = await Promise.all([store.get(k.dev), store.get(k.ip), store.get('global')]);
    const c = [['device', dev?.until || 0], ['wifi', ipr?.until || 0], ['all', all?.until || 0]].map(([s, u]) => [s, u - t]).filter(([, ms]) => ms > 0);
    if (!c.length) return { ms: 0, scope: null };
    c.sort((a, b) => b[1] - a[1]);
    return { ms: c[0][1], scope: c[0][0] };
  }
  const bump = async (key, window, max, lockMs) => {
    const t = now();
    const s = (await store.get(key)) || { fails: [], locks: 0, until: 0 };
    s.fails = (s.fails || []).filter((x) => x > t - window).concat(t);
    if (s.fails.length >= max) {
      s.until = t + lockMs;
      s.locks = (s.locks || 0) + 1;
      s.fails = [];
    }
    await store.set(key, s);
  };
  // v1.14.38 (review R3): a per-coach count, so new device ids (Guest windows) or other wifis can't keep guessing one coach's PIN
  const acctKey = (key) => 'acct-' + crypto.createHmac('sha256', secret).update(`acct:${key}`).digest('hex').slice(0, 32);
  async function accountWait(key) {
    if (typeof key !== 'string' || !key) return 0;
    const r = await store.get(acctKey(key));
    return Math.max(0, (r?.until || 0) - now());
  }
  return {
    why,
    accountWait,
    async accountFail(key) {
      if (typeof key !== 'string' || !key) return;
      await bump(acctKey(key), policy.accountWindowMs ?? policy.windowMs, policy.accountMaxFails ?? 10, policy.accountLockMs ?? policy.baseLockMs);
    },
    async accountSuccess(key) {
      if (typeof key !== 'string' || !key) return;
      const k = acctKey(key);
      const r = await store.get(k);
      if (r && ((r.fails && r.fails.length) || r.until)) await store.set(k, { fails: [], locks: 0, until: 0 });
    },
    async wait(id) {
      return (await why(id)).ms;
    },
    async locked(id) {
      return (await why(id)).ms > 0;
    },
    async fail(id) {
      const k = keys(id);
      await bump(k.dev, policy.windowMs, policy.maxFails, Math.min(policy.baseLockMs, policy.maxLockMs));
      await bump(k.ip, policy.ipWindowMs ?? policy.windowMs, policy.ipMaxFails ?? policy.maxFails, policy.ipLockMs ?? policy.baseLockMs);
      await bump('global', policy.globalWindowMs, policy.globalMaxFails, policy.globalLockMs);
    },
    // v1.14.28: a correct PIN clears this DEVICE's count completely (it never counted the correct one). The wifi and global
    // counts are left alone, so a correct login on one iPad never wipes out wrong tries from another device.
    async success(id) {
      const k = keys(id).dev;
      const s = await store.get(k);
      if (s && ((s.fails && s.fails.length) || s.locks || s.until)) await store.set(k, { fails: [], locks: 0, until: 0 });
    },
  };
}

/** Per-IP sliding-minute counter (per function instance; Netlify's rateLimit rule backs it up). */
// Gemini review of v1.14.44 (3.2): when the map grew past 5,000 keys it was cleared, which also reset every live brake
// (auth:, sms:, all:). Now only keys with no hit in the last minute are dropped; if it is still too big, the least recently
// used keys go first. Device buckets live in their own limiter (see devAllow), so header churn never touches auth:/all:.
export function createIpLimiter({ now = () => Date.now(), perMinute = IP_LIMIT.perMinute, maxKeys = 5000 } = {}) {
  const hits = new Map();
  const prune = (t) => {
    for (const [k, arr] of hits) if (!arr.length || arr[arr.length - 1] <= t - 60_000) hits.delete(k);
    while (hits.size > maxKeys) hits.delete(hits.keys().next().value);
  };
  function allow(key, limit = perMinute) {
    const t = now();
    const arr = (hits.get(key) || []).filter((x) => x > t - 60_000);
    hits.delete(key); // re-insert: Map order = least recently used first
    if (arr.length >= limit) {
      hits.set(key, arr);
      return false;
    }
    arr.push(t);
    hits.set(key, arr);
    if (hits.size > maxKeys) prune(t);
    return true;
  }
  allow.size = () => hits.size;
  return allow;
}

/** Most distinct device ids one network IP may use in a minute; more (rotating ids) share the "none" bucket. */
export const DEVICES_PER_IP = 24;
/** Per-device bucket key, scoped to the network IP. A missing, malformed or rotated device id shares `dev:<ip>:none`. */
export function createDeviceKeyer({ now = () => Date.now(), perIp = DEVICES_PER_IP } = {}) {
  const seen = new Map(); // ip -> Map(device -> last seen)
  return function deviceKey(netIp, header) {
    const t = now();
    const dev = /^[A-Za-z0-9_-]{16,64}$/.test(header || '') ? header : '';
    if (!dev) return `dev:${netIp}:none`;
    let m = seen.get(netIp);
    if (!m) {
      m = new Map();
      seen.set(netIp, m);
      if (seen.size > 2000) seen.delete(seen.keys().next().value);
    }
    for (const [d, at] of m) if (at <= t - 60_000) m.delete(d);
    if (!m.has(dev) && m.size >= perIp) return `dev:${netIp}:none`;
    m.set(dev, t);
    return `dev:${netIp}:${dev}`;
  };
}

// ---------------- Handler ----------------
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
const fail = (status) => json(status, { error: GENERIC[status] || 'error' });

async function readBody(req, limit = 2048) {
  const type = req.headers.get('content-type') || '';
  if (!/^application\/json\b/i.test(type)) throw Object.assign(new Error('type'), { status: 415 });
  const text = await req.text();
  if (text.length > limit) throw Object.assign(new Error('size'), { status: 413 });
  let v;
  try {
    v = JSON.parse(text);
  } catch {
    throw Object.assign(new Error('json'), { status: 400 });
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw Object.assign(new Error('shape'), { status: 400 });
  return v;
}

function validDate(d) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  const t = Date.parse(`${d}T00:00:00Z`);
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d;
}

/**
 * Builds the request handler. Deps are injectable for tests:
 *   client (Airtable client), store (lockout), now, log (gets short codes only, never secrets).
 */
export function createSecureHandler(cfg, { client = createAirtableClient(cfg), store = memoryStore(), now = () => Date.now(), log = () => {}, fetchImpl = globalThis.fetch, contactShareDeps = null, contactShareStore = null, officeInboxDeps = null } = {}) {
  const lockout = createLockout(store, cfg.secret, { now });
  const ipAllow = createIpLimiter({ now });
  const devAllow = createIpLimiter({ now, perMinute: IP_LIMIT.perDevicePerMinute });
  const deviceKey = createDeviceKeyer({ now });
  const FIELDS = client.fields;
  const undoInFlight = new Set();
  // v1.8.4 / v1.14.132: Square prices, one cached source per function instance (see createSquarePriceSource)
  const squareSource = createSquarePriceSource({ token: cfg.squareToken, fetchImpl, now, log: (x) => log(`GET store prices ${x}`) });
  const quoCache = {}; // v1.8.5: the studio line's Quo phone-number id
  // v1.14.71: contact share on TEST and LIVE. Real deps are built from the strong Blobs store the function passes in
  // (contactShareStore); tests may still inject contactShareDeps. Flag off (LIVE default) = never built, every route 404.
  const contactShareOn = () => ['test', 'production'].includes(cfg.profile) && cfg.baseId === PROFILES[cfg.profile]?.baseId
    && contactShareEnabled({ AIRTABLE_PROFILE: cfg.profile, MIMA_CONTACT_SHARE: cfg.contactShareEnv });
  const csDeps = contactShareDeps
    ?? (contactShareStore && contactShareOn()
      ? createContactShareDeps({ cfg, env: { AIRTABLE_PROFILE: cfg.profile, MIMA_CONTACT_SHARE: cfg.contactShareEnv, MIMA_CONTACT_SHARE_OPTOUT_FIELD: cfg.contactShareOptOutField },
        client, raw: contactShareStore, fetchImpl, now, quoRecent, toE164: smsE164, quoCache,
        enrolledField: RESOLVE_SF.enrolled, firstField: RESOLVE_SF.first, nameField: RESOLVE_SF.name, studentsTable: STUDENTS_TABLE, placeholderId: PLACEHOLDER_STUDENT_ID,
        guardianLinks: RESOLVE_GUARDIAN_LINKS, guardiansTable: GUARDIANS_TABLE, guardianFields: { first: RESOLVE_GUARDIAN.first, last: RESOLVE_GUARDIAN.last, phone: RESOLVE_GUARDIAN.phone, email: RESOLVE_GUARDIAN.email } })
      : null);
  // v1.14.72 (CALAHR 1.14.71, blocker 1): why contact share is off, without any value (Office status + one boot log line).
  const contactShareWhy = () => (!['test', 'production'].includes(cfg.profile) || cfg.baseId !== PROFILES[cfg.profile]?.baseId ? 'base'
    : !contactShareEnabled({ AIRTABLE_PROFILE: cfg.profile, MIMA_CONTACT_SHARE: cfg.contactShareEnv }) ? (String(cfg.contactShareEnv ?? '').trim() ? 'flag_value' : 'flag_unset')
      : !csDeps ? 'no_store' : null);
  log(`contact share: ${contactShareWhy() ? `off (${contactShareWhy()})` : 'on'}`);
  const platform = createPlatformRoutes(cfg, { client, now, store }); // platform: /api/health, /api/beacon, /api/platform/serverlog
  const moveOfDay = createMoveOfDayRoutes(cfg, { store, client, now }); // v1.12.0 Move of the Day (pending store)
  const evaluations = createEvaluationRoutes(cfg, { store, now }); // v1.14.7 class-by-class evaluation (coach only, Blobs)
  const trust = createTrust(cfg, { store, now }); // v1.14.13 trusted devices: a code once per device, ever
  // v1.14.133 (Gabe 28 Nov): coach photos for the sign-in picker, only for a trusted device (server/coachPhotos.mjs)
  const coachPhotos = createCoachPhotos({ client, coachList: async () => (await effectiveCoaches(cfg, store, parsePinHash)).list, trust, now, log: (x) => log(`POST /api/auth/coach-photos ${x}`) });
  const ratings = createRatingsRoutes(cfg, { store, now }); // v1.13.0 (t291u) coach ratings (Blobs only, no Airtable)
  const closures = createClosureRoutes(cfg, { fetchImpl, now, url: cfg.closuresIcs }); // v1.14 A4 (read only)
  const schedule = createScheduleRoute({ client, closures, now }); // v1.14.19 (Gabe item 2): class weekdays + closures (read only)
  const suggestions = createSuggestionRoutes(cfg, { store, now, randomId: (p) => `${p}_${crypto.randomBytes(12).toString('base64url')}` }); // t292 Suggest as… (Blobs only)
  const detailEdit = createDetailEditRoutes(cfg, {
    client,
    store,
    now,
    fields: FIELDS,
    todayHst: () => hstTodayString(now(), cfg.timezone),
    toRow: (rec, date) => recordToRow(rec, { gymId: cfg.gymId, date, isTestBase: cfg.isTestBase, fields: FIELDS }),
  }); // t292 type pills (MIMA_DETAIL_EDIT)
  // v1.14.94: the app's own redraft uses the same Claude rewrite as the Messages AI rewrite (key only on the server; null without it)
  const actionItemsRoute = createActionItemsRoutes(cfg, { client, now, log, fetchImpl, quoRecent, toE164: smsE164, quoCache,
    aiRedraft: cfg.ai?.key ? (text, instruction) => aiRewrite({ ...cfg.ai, voice: cfg.voice }, text, instruction, fetchImpl) : null,
    aiRedraftActions: cfg.ai?.key ? (text, instruction) => aiRewrite({ ...cfg.ai, voice: cfg.voice }, text, instruction, fetchImpl, aiActionsSystemPrompt(cfg.voice)) : null }); // v1.14.64 Admin > Messages; v1.14.69 Quo history (read only)
  const lostFound = createLostFoundRoutes(cfg, { store, now, ipAllow, log, randomId: (p) => `${p}_${crypto.randomBytes(12).toString('base64url')}` }); // v1.9.3 Lost & Found
  const membershipsCache = new Map(); // v1.9.4: Office > Memberships, 5 minutes per function instance
  const walkInsCache = new Map(); // v1.9.6: Office > Added by hand, 5 minutes per function instance
  const retentionCache = new Map(); // v1.9.1: retention reads, 10 minutes per function instance
  // v1.14.38 (review R5): Admin changes are confirmed with the shared Admin PIN or Gabe's / Renee's own PIN, everywhere
  const confirmAdminPin = (pin, actor) => confirmAdmin(cfg, { store, verifyPin, parsePinHash, effectivePins, canOpenAdmin }, pin, actor);
  const enrollmentRoutes = createEnrollmentWriteRoutes(cfg, { adapter: client, store, now,
    today: () => hstTodayString(now(), cfg.timezone),
    // The request wrapper below supplies the rate-limited existing PIN confirmation.
    confirmPin: async (pin, actor) => isDigitPin(pin) && (await confirmAdminPin(pin, actor)) === 'ok',
  });
  const adminPinRoutes = createAdminPinRoutes(cfg, { store, now, lockout, hashPin, verifyPin, parsePinHash, confirmAdminPin }); // v1.10.10
  const coachPinRoutes = createCoachPinRoutes(cfg, { store, now, lockout, hashPin, verifyPin, parsePinHash, effectivePins }); // v1.12.x t267u
  const contractorPaperwork = createContractorPaperwork({ store, today: () => hstTodayString(now(), cfg.timezone) }); // v1.14.121
  const contractorTimeOff = createContractorTimeOff({ store, today: () => hstTodayString(now(), cfg.timezone), now }); // v1.14.126
  const { payroll: payrollRoutes, notifications } = createClockRuntime(cfg, { store, client, closures, now, lockout, verifyPin, parsePinHash, effectivePins, effectiveCoaches, confirmAdminPin });
  const contractorPayHistory = createContractorPayHistory({ readCoachHistory: payrollRoutes.readCoachHistory, now, tz: cfg.timezone });
  const contractorClasses = createContractorClasses({ client, closures, contractorTimeOff, payNameForCoach: payrollRoutes.payNameForCoach, today: () => hstTodayString(now(), cfg.timezone), tz: cfg.timezone, defaultClassMinutes: cfg.timeTracking?.defaultClassMinutes ?? 55 });
  const coachSignIn = createCoachSignIn(cfg, { store, now, lockout, hashPin, verifyPin, parsePinHash, effectivePins, signSession, trust, log, notifications, onSignIn: payrollRoutes.signIn }); // v1.14.25
  const feedbackRoutes = createFeedbackRoutes(cfg, { store, now }); // v1.12.x t267u
  // Office Inbox v1 : 404 unless MIMA_OFFICE_INBOX=1. Own Blobs store; bots use hashed mimabot_ tokens.
  const officeInbox = createOfficeInboxRoutes({
    cfg,
    env: officeInboxDeps?.env || {},
    store: officeInboxDeps?.store,
    now,
    notifications,
    headers: API_HEADERS,
    log,
    verifySession: (token) => verifySession(token, cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone }),
    isRevoked: async (session) => !!(await coachSessionGuard(cfg, store, parsePinHash).revocation(session)),
    ipAllow: createInboxLimiter(now),
    // v1.14.62 (CALAHR 1615 #2): check that a linked Airtable record exists, so a real student no longer shows "⚠ not found".
    // Students / enrollments / guardians are checked in their own table; an Airtable hiccup never marks a link as missing.
    resolveLink: async (link) => {
      const table = { student: STUDENTS_TABLE, enrollment: ENROLLMENTS_TABLE, guardian: GUARDIANS_TABLE }[link.type];
      const label = link.label || link.ref;
      if (!table || !client?.recordExists) return { label };
      try { return (await client.recordExists(table, link.ref)) ? { label } : null; } catch { return { label }; }
    },
  });

  return async function handle(req, { ip: netIp = 'unknown', siteUrl = null } = {}) {
    // v1.14.34 (Gabe item 7): the lockout counts per device (X-Mima-Device), so `ip` below is "ip#device" for the lockout and the
    // PIN routes; the per-minute request limits use the bare network IP (netIp).
    const ip = lockId(netIp, req.headers.get('x-mima-device'));
    const url = new URL(req.url);
    const path = url.pathname;
    const method = req.method.toUpperCase();
    const sessionGuard = coachSessionGuard(cfg, store, parsePinHash);
    const coachToken = verifySession(req.headers.get('x-coach-token'), cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone });
    const checkedCoach = coachToken && ['coach', 'admin'].includes(coachToken.r) ? coachToken : null;
    const note = (code, status) => {
      log(`${status} ${method} ${path.replace(/rec[A-Za-z0-9]{14}/, 'rec…')} ${code}`);
      if (code === 'auth_rate') return json(429, rateBody());
      // Gemini 3.2: the request brakes say how long to wait.
      if (code === 'ip_rate' || code === 'device_rate') {
        return new Response(JSON.stringify({ error: 'too_many_requests', code, retryAfterSec: 30 }), { status: 429, headers: { ...API_HEADERS, 'Retry-After': '30' } });
      }
      return fail(status);
    };
    // v1.14.28: the lockout reply carries the real wait (seconds) and the words the app shows.
    const lockedReply = async () => {
      const w = await lockout.why(ip);
      log(`429 ${method} ${path} locked_out ${w.scope || 'device'}`);
      return json(429, lockedBody(w.ms || LOCKOUT.baseLockMs, w.scope || 'device'));
    };
    try {
      // 1. HTTPS only (Netlify terminates TLS; the request URL is https). Local harness may use http.
      if (url.protocol !== 'https:' && !cfg.allowHttp) return note('not_https', 403);
      // Office Inbox bot routes: server-to-server (no Origin, no device session). A mimabot_ credential is refused everywhere else.
      // v1.14.93: the bot's redraft for one Action item (server-to-server, the Inbox bot keys). TEST base only + MIMA_ACTION_ITEMS_REDRAFT.
      {
        const m = /^\/api\/action-items\/bot\/(rec[A-Za-z0-9]{14})\/redraft$/.exec(path);
        if (m) {
          if (!ipAllow(`all:${netIp}`)) return note('ip_rate', 429);
          if (method !== 'POST') return note('method', 405);
          const who = botIdentity(req.headers.get('authorization') || '', { MIMA_INBOX_BOT_KEYS: cfg.inboxBotKeys });
          if (!who) return note('no_bot_credential', 401);
          if (!ipAllow(`ai-bot:${who}`, 30)) return note('bot_rate', 429);
          const body = await readBody(req, 8192);
          // v1.14.101: { reply?, actions? } (at least one): Proposed actions are redrafted the same way as the reply
          if (!body || typeof body !== 'object' || Object.keys(body).some((k) => k !== 'reply' && k !== 'actions')) return note('bad_request', 400);
          const r = await actionItemsRoute.applyRedraft(m[1], { ...('reply' in body ? { reply: body.reply } : {}), ...('actions' in body ? { actions: body.actions } : {}) }, { key: who, label: who.replace(/^bot:/, '') });
          return json(r.status, r.body);
        }
      }
      {
        const inboxBotPath = path === '/api/office-inbox/bot' || path.startsWith('/api/office-inbox/bot/');
        const inboxCredential = /^Bearer\s+mimabot_/i.test(req.headers.get('authorization') || '');
        if (inboxBotPath || inboxCredential) {
          if (!ipAllow(`all:${netIp}`)) return note('ip_rate', 429);
          const response = await officeInbox(req, path, method);
          if (response) return response;
        }
      }
      // 2. Same-origin only. No CORS headers are ever sent, so browsers on other sites can't read replies.
      const allowed = new Set([...cfg.allowedOrigins, ...(siteUrl ? [String(siteUrl).replace(/\/+$/, '')] : []), url.origin]);
      const origin = req.headers.get('origin');
      // v1.9.3: the public Lost & Found page (/lost) and its photos open from a text or another site (cross-site GET
      // allowed); the claim form POST must be same-origin. No session. Rate limits + honeypot in server/lostFound.mjs.
      if (path === '/lost' || path === '/lost/' || path.startsWith('/api/lost/')) {
        if (!ipAllow(`all:${netIp}`)) return note('ip_rate', 429);
        const sf = req.headers.get('sec-fetch-site');
        // A form POST from /lost carries Sec-Fetch-Site: same-origin (browser-set). Older browsers: an allowed Origin.
        const sameOrigin = sf ? sf === 'same-origin' && (!origin || origin === 'null' || allowed.has(origin)) : !!origin && allowed.has(origin);
        const r = await lostFound.publicRoute(req, url, { ip: netIp, sameOrigin });
        if (r) {
          log(`${r.status} ${method} ${path.replace(/lf_[A-Za-z0-9_-]+/, 'lf…')}`);
          return r;
        }
      }
      if (origin && !allowed.has(origin)) return note('bad_origin', 403);
      if (method !== 'GET' && method !== 'HEAD' && !origin) return note('no_origin', 403);
      const sfs = req.headers.get('sec-fetch-site');
      if (sfs && sfs !== 'same-origin' && sfs !== 'none') return note('cross_site', 403);
      if (method === 'OPTIONS') return note('preflight', 403);
      // 3. Per-device, then per-IP request limit (v1.14.44; Gemini review of v1.14.44, 3.2, v1.14.47). The device bucket is
      // checked FIRST, so a device over its own 200/min is refused without using up the studio's shared 400/min. Device
      // buckets are scoped to the network IP; a missing / malformed / rotated X-Mima-Device shares one "none" bucket per IP.
      if (!devAllow(deviceKey(netIp, req.headers.get('x-mima-device') || ''))) return note('device_rate', 429);
      if (!ipAllow(`all:${netIp}`)) return note('ip_rate', 429);

      // Check once before dispatch for routes whose Coach guards remain synchronous; platform uses the same cache below.
      if (!path.startsWith('/api/platform/') && checkedCoach && await sessionGuard.revocation(checkedCoach)) return json(401, { error: 'signed_out' });

      // Office Inbox human routes: device + admin session + Gabe/Renee identity (checked in server/officeInbox.mjs).
      if (path === '/api/office-inbox' || path.startsWith('/api/office-inbox/')) return await officeInbox(req, path, method);

      // Platform (server/platform.mjs): GET /api/health[?deep=1] and POST /api/beacon. No session needed.
      if (path === '/api/health' || path === '/api/beacon' || path.startsWith('/api/platform/'))
        return await platform(req, url, { json, note, ipAllow, ip: netIp, readBody, log, headers: API_HEADERS, coachRevoked: (c) => sessionGuard.revocation(c), verify: (t) => verifySession(t, cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone }) });

      // v1.12.x (Gabe t267u): the bot reads in-app feedback with a server-only secret header (never an iPad session).
      // Off (404) unless MIMA_FEEDBACK_READ_SECRET is set. GET ?since=ISO&shots=1. Wrong secret counts toward the lockout.
      if (path === '/api/feedback/export') {
        if (method !== 'GET') return note('method', 405);
        if (!cfg.feedbackSecret) return note('feedback_export_off', 404);
        if (await lockout.locked(ip)) return lockedReply();
        if (!feedbackSecretOk(req.headers.get('x-mima-feedback-secret') || '', cfg.feedbackSecret)) {
          await lockout.fail(ip);
          return note('bad_secret', 401);
        }
        const keys = [...url.searchParams.keys()];
        if (keys.some((k) => k !== 'since' && k !== 'shots')) return note('bad_query', 400);
        const out = await feedbackRoutes.exportSince(url.searchParams.get('since'), url.searchParams.get('shots') === '1');
        log(`200 GET /api/feedback/export ${out.count}`);
        return json(200, out);
      }

      // v1.14.1: the bot's reply to one feedback item (same server-only secret as the export). POST { id, text, by? }.
      // The coach who sent the feedback sees it under App feedback > My feedback and replies. Plain text only, never sent anywhere.
      if (path === '/api/feedback/reply') {
        if (method !== 'POST') return note('method', 405);
        if (!cfg.feedbackSecret) return note('feedback_export_off', 404);
        if (await lockout.locked(ip)) return lockedReply();
        if (!feedbackSecretOk(req.headers.get('x-mima-feedback-secret') || '', cfg.feedbackSecret)) {
          await lockout.fail(ip);
          return note('bad_secret', 401);
        }
        const b = await readBody(req, 4000);
        const text = typeof b.text === 'string' ? b.text.replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim() : '';
        const by = typeof b.by === 'string' && /^[A-Za-z][A-Za-z .'-]{0,39}$/.test(b.by.trim()) ? b.by.trim() : 'The app team';
        if (!text || text.length > 1000 || Object.keys(b).some((k) => !['id', 'text', 'by'].includes(k))) return note('bad_request', 400);
        const r = await feedbackRoutes.reply(b.id, text, by);
        if (!r) return note('not_found', 404);
        if (!r.ok) return json(409, { error: r.error });
        log(`200 POST /api/feedback/reply ${String(b.id).slice(0, 12)}…`);
        return json(200, { ok: true });
      }

      // The billing queue and flagged replies can be marked as filed. Same server-only secret as feedback (MIMA_FEEDBACK_READ_SECRET, header
      // X-Mima-Feedback-Secret). GET ?poll=1 first reads Quo for new replies (read only). POST { ids, notionUrl } marks queue / flag
      // entries as filed so they are not filed twice. Nothing here charges, sends or writes Airtable.
      // v1.14.16 (Gabe t372u): Gabe approves every charge by text (testing phase). The approval text goes through the same studio
      // Quo sender as every text (TEST: allowlist or dry run only). Gabe's reply is read READ ONLY from Quo.
      const consentMode = async () => approvalMode({ autochargeOnYes: cfg.autochargeOnYes, approvedCount: await approvedCount(store) });
      const ownerFlow = async ({ read = true } = {}) => {
        const at = () => new Date(now()).toISOString();
        const send = async (to, text, requestId) => {
          const [st, out] = await sendThroughQuo({ to, text, requestId, confirmDuplicate: false, by: 'owner-approval' });
          return { ok: st === 200 || st === 201, dryRun: !!out.dryRun, error: out.error };
        };
        const sent = await sendOwnerApprovals(store, { ownerPhone: cfg.ownerApprovalPhone, send, now, saleKey, flag: (rec, reason) => flagSale(store, rec, reason, at()) });
        const replies = read
          ? await checkOwnerReplies(store, { sms: cfg.sms, ownerPhone: cfg.ownerApprovalPhone, fetchImpl, now, quoRecent, cache: quoCache, saleKey, onApprove: (rec) => queueSpark(store, rec, at(), 'gabe-by-text', 'gabe-approved'), onHold: (rec) => flagSale(store, rec, 'owner_reply_not_yes', at()) })
          : { checked: 0, approved: [], held: [], quo: 'skipped' };
        if (sent.length || replies.approved.length || replies.held.length) log(`owner approvals sent=${sent.length} approved=${replies.approved.length} held=${replies.held.length} quo=${replies.quo}`);
        return { sent, ...replies };
      };
      // v1.14.16: Spark Bot confirms a charge it made (same bot secret as the export). The parent then gets a receipt text.
      // POST { id, ref? }. Only a Gabe-approved (or auto-approved) sale in the queue can be marked charged; a repeat is a no-op.
      if (path === '/api/store/queue/charged') {
        if (method !== 'POST') return note('method', 405);
        if (!cfg.feedbackSecret) return note('bot_export_off', 404);
        if (await lockout.locked(ip)) return lockedReply();
        if (!feedbackSecretOk(req.headers.get('x-mima-feedback-secret') || '', cfg.feedbackSecret)) {
          await lockout.fail(ip);
          return note('bad_secret', 401);
        }
        const body = await readBody(req, 1024);
        const id = typeof body.id === 'string' && /^sale_[A-Za-z0-9_-]{6,30}$/.test(body.id) ? body.id : null;
        const ref = typeof body.ref === 'string' ? body.ref.trim().slice(0, 80) : null;
        if (!id || Object.keys(body).some((k) => k !== 'id' && k !== 'ref')) return note('bad_request', 400);
        const rec = await store.get(saleKey(id));
        if (!rec || rec.method !== 'charge') return note('not_found', 404);
        if (rec.billing === 'charged') return json(200, { ok: true, repeat: true, sale: publicSale(rec) });
        const approved = rec.ownerApproval?.status === 'approved' || rec.ownerApproval?.status === 'auto';
        if (rec.billing !== 'awaiting-spark-charge' || !approved) return json(409, { error: 'not_approved', message: 'Only a charge Gabe approved can be marked charged.' });
        const at = new Date(now()).toISOString();
        const code = rec.ownerApproval?.code || id.slice(-5).toUpperCase();
        let next = { ...rec, billing: 'charged', charged: { at, ref, by: 'spark-bot' } };
        await store.set(saleKey(id), next);
        const [st, out] = await sendThroughQuo({ to: rec.payerPhone, text: receiptText(rec, code), requestId: `receipt_${id}`.slice(0, 64), confirmDuplicate: false, by: 'receipt' });
        next = { ...next, receipt: { status: st === 200 || st === 201 ? (out.dryRun ? 'dry-run' : 'sent') : out.error || 'failed', at } };
        await store.set(saleKey(id), next);
        const q = (await store.get(SPARK_QUEUE_KEY)) || [];
        await store.set(SPARK_QUEUE_KEY, (Array.isArray(q) ? q : []).map((x) => (x.id === id ? { ...x, status: 'charged', chargedAt: at, chargeRef: ref } : x)));
        log(`200 POST /api/store/queue/charged receipt=${next.receipt.status}`);
        return json(200, { ok: true, sale: publicSale(next) });
      }
      if (path === '/api/store/queue/export') {
        if (method !== 'GET' && method !== 'POST') return note('method', 405);
        if (!cfg.feedbackSecret) return note('bot_export_off', 404);
        if (await lockout.locked(ip)) return lockedReply();
        if (!feedbackSecretOk(req.headers.get('x-mima-feedback-secret') || '', cfg.feedbackSecret)) {
          await lockout.fail(ip);
          return note('bad_secret', 401);
        }
        if (method === 'POST') {
          const body = await readBody(req, 8192);
          const ids = Array.isArray(body.ids) ? body.ids.filter((x) => typeof x === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(x)).slice(0, 100) : [];
          const notionUrl = typeof body.notionUrl === 'string' && /^https:\/\/(www\.|app\.)?notion\.(so|com)\//.test(body.notionUrl) ? body.notionUrl.slice(0, 300) : null;
          if (!ids.length || Object.keys(body).some((k) => k !== 'ids' && k !== 'notionUrl')) return note('bad_request', 400);
          for (const key of [SPARK_QUEUE_KEY, CONSENT_FLAGS_BUCKET]) {
            const list = (await store.get(key)) || [];
            await store.set(key, (Array.isArray(list) ? list : []).map((x) => (ids.includes(x.id) ? { ...x, notion: notionUrl || 'filed', filedAt: new Date(now()).toISOString() } : x)));
          }
          log(`200 POST /api/store/queue/export filed ${ids.length}`);
          return json(200, { ok: true, filed: ids.length });
        }
        const keys = [...url.searchParams.keys()];
        if (keys.some((k) => k !== 'poll' && k !== 'all')) return note('bad_query', 400);
        let poll = null;
        if (url.searchParams.get('poll') === '1' && cfg.purchase.mode !== 'off') {
          poll = await checkConsents({ store, sms: cfg.sms, fetchImpl, now, quoRecent, cache: quoCache, mode: await consentMode() });
          poll.owner = await ownerFlow();
        }
        const all = url.searchParams.get('all') === '1';
        const queue = ((await store.get(SPARK_QUEUE_KEY)) || []).filter((x) => all || !x.notion);
        const flags = ((await store.get(CONSENT_FLAGS_BUCKET)) || []).filter((x) => all || (!x.notion && !x.resolved));
        log(`200 GET /api/store/queue/export queue=${queue.length} flags=${flags.length}`);
        return json(200, { site: cfg.isTestBase ? 'test' : 'live', purchases: cfg.purchase.mode, poll, queue, flags, now: new Date(now()).toISOString() });
      }

      if (path === '/api/auth') {
        if (method !== 'POST') return note('method', 405);
        if (!ipAllow(`auth:${netIp}`, IP_LIMIT.authPerMinute)) return note('auth_rate', 429);
        if (await lockout.locked(ip)) return lockedReply();
        const body = await readBody(req);
        const role = body.role;
        if (role !== 'studio' && role !== 'coach' && role !== 'admin') return note('bad_role', 400);
        // v1.14.38 (review R1): the Coach and Admin dialogs only work on an unlocked device (a valid device session). Before, anyone
        // could try PINs here with no session, each try checked against every coach's PIN, and a refused match reset the counter.
        if (role !== 'studio') {
          const dm = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.get('authorization') || '');
          const dev = dm && verifySession(dm[1], cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone });
          if (!dev || dev.r !== 'device') return note('no_session', 401);
        }
        // Every attempt that does not end in a session counts toward the lockout; only a granted session clears it.
        let accountTargets = [];
        const refuse = async (status, code, payload) => {
          await lockout.fail(ip);
          for (const key of accountTargets) await lockout.accountFail(key);
          log(`${status} POST /api/auth ${code}`);
          return payload ? json(status, payload) : fail(status);
        };
        const MUST_CHANGE = { error: 'must_change', message: 'Your PIN was reset by the head coach. Choose a new one first (Change my PIN).' };
        // v1.10.10: PINs changed in Office > Passwords & PINs override the env hashes (flag MIMA_ADMIN_PINS).
        const pins = await effectivePins(cfg, store, parsePinHash);
        const eff = role === 'studio' ? null : await sessionGuard.effective();
        const anyPersonal = !!eff && eff.list.some((c) => eff.pins[c.key]);
        // The signed-in coach on this device (their personal session), if any.
        const rt = /^([A-Za-z0-9._-]+)$/.exec(req.headers.get('x-reviewer-token') || '');
        const rs = role !== 'studio' && rt ? verifySession(rt[1], cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone }) : null;
        const rsCoach = eff && rs && rs.r === 'reviewer' && typeof rs.s === 'string' ? eff.list.find((c) => c.key === rs.s) || null : null;
        // v1.14.38 (review R8): a personal session from before that coach's PIN reset names nobody
        const person = rsCoach && !(await sessionGuard.revocation(rs)) ? rsCoach : null;
        const personIsAdmin = !!person && canOpenAdmin(person, cfg.adminPeopleEnv);
        // v1.14.44 (CALAHR 23 Nov C, Gabe: one sign-in): Gabe or Renee, already signed in on this unlocked device with their own PIN
        // (a valid, un-revoked personal session), open Office without typing the PIN again. No PIN is checked here, so nothing
        // counts toward the lockout; everyone else (no personal session, a coach who is not in MIMA_ADMIN_PEOPLE) is refused.
        if (body.fromSession === true && role === 'admin') {
          if (body.pin !== undefined) return note('bad_request', 400);
          if (!person || !personIsAdmin) {
            log(`401 POST /api/auth admin session_needed${person ? ` coach=${person.key}` : ''}`);
            return json(401, { error: 'session_needed', message: 'Enter your PIN to open Admin.' });
          }
          if (person.mustChange) return json(409, MUST_CHANGE);
          const s = signSession({ role: 'admin', gymId: cfg.gymId, now: now(), tz: cfg.timezone, sub: person.key }, cfg.secret);
          log(`200 POST /api/auth admin coach=${person.key} from_session`);
          return json(200, { token: s.token, role: 'admin', gymId: cfg.gymId, expiresAt: s.expiresAt, who: { key: person.key, first: person.first, title: person.title } });
        }
        // Shared studio/device access never uses an account bucket. Shared Coach Mode still works when a person is paused.
        const sharedCoach = role === 'coach' && pins.coach && verifyPin(body.pin, pins.coach);
        const sharedAdmin = role !== 'studio' && pins.admin && verifyPin(body.pin, pins.admin);
        const sharedAccess = sharedCoach || (sharedAdmin && (role === 'coach' && !personIsAdmin || !anyPersonal));
        const namedKey = person?.key || (typeof body.coach === 'string' ? body.coach : typeof body.person === 'string' ? body.person : null);
        let candidates = eff ? eff.list.filter((c) => eff.pins[c.key] &&
          (namedKey ? c.key === namedKey : role !== 'admin' || canOpenAdmin(c, cfg.adminPeopleEnv))) : [];
        if (role !== 'studio' && !sharedAccess) {
          // Unnamed legacy dialogs check several PINs: charge every candidate checked, and never check a locked account.
          // A supplied identity limits verification to that coach; rotating device ids or IPs cannot reset their bucket.
          const available = [];
          let wait = 0;
          for (const c of candidates) {
            const ms = await lockout.accountWait(c.key);
            if (ms > 0) wait = Math.max(wait, ms);
            else available.push(c);
          }
          if (candidates.length && !available.length) return json(429, lockedBody(wait, 'coach'));
          candidates = available;
          // v1.14.39 (item 13 review): a PIN-only try (nobody named, e.g. the shared iPad's Coach dialog) counts in ONE shared
          // "unnamed" bucket per dialog, not against every coach: 10 typos on the iPad must not lock every coach's own PIN on
          // every phone (Gabe item 7: never lock the whole studio). Named tries still count against that coach only.
          if (namedKey) accountTargets = candidates.map((c) => c.key);
          else if (candidates.length) {
            const sweep = `*unnamed-${role}`;
            const sw = await lockout.accountWait(sweep);
            if (sw > 0) return json(429, lockedBody(sw, 'pin'));
            accountTargets = [sweep];
          }
        }
        const ownMatch = () => (isDigitPin(body.pin) ? candidates.find((c) => verifyPin(body.pin, eff.pins[c.key])) || null : null);
        let granted = null;
        let coachWho = null;
        if (role === 'studio') granted = verifyPin(body.pin, pins.studio) ? 'device' : null;
        else if (role === 'coach') {
          // The shared coach PIN, the coach's OWN PIN (v1.14.29), or the shared Admin PIN (Coach Mode; Admin only for Gabe/Renee).
          if (sharedCoach) granted = 'coach';
          else if (sharedAdmin) {
            granted = !anyPersonal || personIsAdmin ? 'admin' : 'coach';
            if (granted === 'admin' && personIsAdmin) coachWho = person;
          } else {
            coachWho = ownMatch();
            if (coachWho?.mustChange) return refuse(409, 'must_change', MUST_CHANGE); // v1.14.34: a reset PIN opens nothing
            if (coachWho) granted = 'coach';
          }
        } else {
          // v1.14.35 (Gabe item 9): Admin (+ Office) only for Gabe or Renee, server-enforced. A coach the device knows is not one
          // of them is refused BEFORE any PIN is checked (the answer says nothing about the PIN).
          if (person && !personIsAdmin) {
            log(`403 POST /api/auth admin_limited coach=${person.key}`);
            return refuse(403, 'admin_limited', { error: 'admin_limited', message: ADMIN_LIMITED_TEXT });
          }
          // The shared Admin PIN counts only with Gabe or Renee signed in (or on a site with no personal PINs at all).
          if (sharedAdmin && (!anyPersonal || personIsAdmin)) {
            granted = 'admin';
            if (personIsAdmin) coachWho = person;
          } else {
            const own = ownMatch();
            if (own && canOpenAdmin(own, cfg.adminPeopleEnv)) {
              if (own.mustChange) return refuse(409, 'must_change', MUST_CHANGE);
              granted = 'admin';
              coachWho = own;
            }
            // anyone else's PIN (or the shared Admin PIN with nobody named) is just a wrong PIN here: 401, counted
          }
        }
        if (!granted) return refuse(401, 'bad_pin');
        await lockout.success(ip);
        if (coachWho && accountTargets.includes(coachWho.key)) await lockout.accountSuccess(coachWho.key);
        if (coachWho) log(`200 POST /api/auth ${granted} coach=${coachWho.key}`);
        const s = signSession({ role: granted, gymId: cfg.gymId, now: now(), tz: cfg.timezone, ...(coachWho ? { sub: coachWho.key } : {}) }, cfg.secret);
        // v1.14.13 (Gabe): { remember: true } with the studio passcode -> a device trust token, so this device never asks again.
        let remember = null;
        if (granted === 'device' && body.remember === true) {
          if (cfg.offlineCoachPasscodes) {
            try {
              remember = await trust.issue('device', null, { studioUnlocked: true });
            } catch {
              // The regular trust record can fall back to memory during a Blobs outage.
              remember = await trust.issue('device');
            }
          } else {
            remember = await trust.issue('device');
          }
        }
        if (remember) log('200 POST /api/auth device trusted');
        return json(200, { token: s.token, role: granted, gymId: cfg.gymId, expiresAt: s.expiresAt, ...(remember ? { trust: remember, ...(cfg.offlineCoachPasscodes ? { offlineCoachPasscodes: true } : {}) } : {}), ...(coachWho ? { who: { key: coachWho.key, first: coachWho.first, title: coachWho.title } } : {}) });
      }

      if (path === OFFLINE_COACH_PATH) {
        if (!cfg.offlineCoachPasscodes) return note('route', 404);
        if (method !== 'POST' || url.search) return note('bad_request', 400);
        if (!ipAllow(`coaches:${netIp}`, 60)) return note('auth_rate', 429);
        const body = await readBody(req);
        const device = await trust.check(body?.trust, 'device', { strict: true });
        if (!device?.studioUnlocked) return note('studio_unlock_required', 403);
        return json(200, await offlineCoachVerifiers(cfg, store, parsePinHash, device.id));
      }

      // v1.14.13 (Gabe): a trusted device opens with no passcode: its trust token is traded for today's device session.
      if (path === TRUST_DEVICE_PATH) {
        if (method !== 'POST') return note('method', 405);
        if (!ipAllow(`auth:${netIp}`, IP_LIMIT.authPerMinute)) return note('auth_rate', 429);
        const body = await readBody(req);
        if (Object.keys(body || {}).some((k) => k !== 'trust')) return note('bad_request', 400);
        if (!(await trust.check(body.trust, 'device'))) return note('trust_invalid', 401);
        const s = signSession({ role: 'device', gymId: cfg.gymId, now: now(), tz: cfg.timezone, unlock: 'trust' }, cfg.secret);
        return json(200, { token: s.token, role: 'device', gymId: cfg.gymId, expiresAt: s.expiresAt });
      }
      // v1.14.27 (SECURITY): the v1.14.14 no-passcode route is gone. It never hands out a session again, on any site.
      if (path === OPEN_PATH) return note('open_removed', 404);
      // v1.14.13: "Sign out this device" forgets its trust tokens on the server (no session needed: the tokens prove it).
      if (path === TRUST_SIGNOUT_PATH) {
        if (method !== 'POST') return note('method', 405);
        if (!ipAllow(`auth:${netIp}`, IP_LIMIT.authPerMinute)) return note('auth_rate', 429);
        const body = await readBody(req);
        if (Object.keys(body || {}).some((k) => k !== 'device' && k !== 'coach')) return note('bad_request', 400);
        const d = body.device ? await trust.revoke(body.device, 'device') : false;
        const c = body.coach ? await trust.revoke(body.coach, 'coach') : false;
        log(`200 POST ${TRUST_SIGNOUT_PATH} device=${d} coach=${c}`);
        return json(200, { ok: true });
      }

      // v1.14.25 (Gabe 22 Nov 10:04 AM): the coach login (name + own PIN = app + Coach Mode) and "Change my PIN". No session
      // needed: the personal PIN is the proof (lockout + per-IP limits as /api/auth). server/coachSignIn.mjs.
      if (path === COACH_PHOTOS_PATH) {
        if (method !== 'POST' || url.search) return note('bad_request', 400);
        if (!ipAllow(`coaches:${netIp}`, 60)) return note('auth_rate', 429);
        const [st, out] = await coachPhotos(await readBody(req));
        return json(st, out);
      }
      if (path === COACHES_PATH || path === COACH_SIGNIN_PATH || path === COACH_PIN_CHANGE_PATH) {
        // the names list (no PIN involved) has its own, roomier limit so loading it never uses up the PIN attempts
        if (path === COACHES_PATH ? !ipAllow(`coaches:${netIp}`, 60) : !ipAllow(`auth:${netIp}`, IP_LIMIT.authPerMinute)) return note('auth_rate', 429);
        if (path === COACHES_PATH) {
          if (method !== 'GET' || url.search) return note('bad_request', 400);
          const [st, out] = await coachSignIn.coaches();
          return json(st, out);
        }
        if (method !== 'POST') return note('method', 405);
        const body = await readBody(req);
        const [st, out] = path === COACH_SIGNIN_PATH ? await coachSignIn.signIn(body, { ip }) : await coachSignIn.changePin(body, { ip });
        return json(st, out);
      }

      // Everything below needs a valid session.
      // Hidden even from unauthenticated callers when disabled or outside the pinned TEST base.
      if (path.startsWith('/api/enrollments/') && !enrollmentWriteScope(cfg)) return note('route', 404);
      const isContactShare = path.startsWith('/api/contact-share/');
      // v1.14.71: TEST or LIVE, on that profile's own pinned base, flag on (LIVE: MIMA_CONTACT_SHARE=1), deps wired.
      if (isContactShare && (!csDeps || !contactShareOn())) {
        return note('route', 404);
      }
      if (path === CONTACT_SHARE_VIEW_PATH && (!cfg.contactShareView || !csDeps || !contactShareOn())) {
        return note('route', 404);
      }
      const known =
        isContactShare ||
        path === CONTACT_SHARE_VIEW_PATH ||
        ENROLL_PATH.test(path) ||
        path === '/api/roster' ||
        path === SCHEDULE_PATH ||
        path === MOTD_PATH ||
        path === RATINGS_PATH ||
        path === SUGGESTIONS_PATH ||
        path === DETAIL_EDIT_STATUS_PATH ||
        DETAIL_EDIT_PATH.test(path) ||
        path === '/api/students' ||
        path === '/api/students/new' ||
        path === '/api/placeholder-convert' ||
        path === '/api/placeholder-resolve' ||
        path === '/api/rates' ||
        path === '/api/attendance' ||
        path === '/api/session/refresh' ||
        path === TRUST_COACH_PATH ||
        path === ROLLING_PATH ||
        path === '/api/ai/rewrite' ||
        path === AI_ASK_PATH ||
        path === AI_EVAL_PATH ||
        path === EVAL_PATH ||
        path === CLOSURES_PATH ||
        /^\/api\/attendance\/[^/]+\/recent$/.test(path) ||
        /^\/api\/attendance\/[^/]+\/history$/.test(path) ||
        path === '/api/sms/status' ||
        path === '/api/store/prices' ||
        path === '/api/absence/check' ||
        path === '/api/sms/send' ||
        path === '/api/review/reviewers' ||
        path === '/api/review/auth' ||
        path === '/api/review/send' ||
        path === '/api/review/log' ||
        path === '/api/office/status' ||
        path === '/api/office/today' ||
        path === '/api/office/undo' ||
        path === '/api/office/log' ||
        path === '/api/office/memberships' ||
        path === '/api/admin/pins' ||
        path === '/api/admin/coaches' ||
        path === '/api/feedback' ||
        path === '/api/notifications' ||
        path === '/api/contractor/paperwork' ||
        path === '/api/contractor/paperwork/all' ||
        path === '/api/contractor/timeoff' ||
        path === '/api/contractor/timeoff/all' ||
        path === '/api/contractor/pay-history' ||
        path === '/api/contractor/classes' ||
        path === '/api/payroll/me' ||
        path === '/api/payroll/clock' ||
        path === '/api/payroll/admin' ||
        path === '/api/store/config' ||
        path === '/api/store/consent/check' ||
        path === '/api/store/consent/resolve' ||
        path === '/api/store/consent/simulate' ||
        path === '/api/store/consent/simulate-owner' ||
        path === '/api/store/consent/template' ||
        path === '/api/store/sale' ||
        path === '/api/store/sales' ||
        /^\/api\/attendance\/[^/]+\/notes$/.test(path) ||
        path === '/api/office/walkins' ||
        path === '/api/retention/students' ||
        path === '/api/retention/attendance' ||
        path === '/api/retention/guardians' ||
        path === '/api/office/guardians' ||
        path === '/api/promotions/board' ||
        path === '/api/promotions/award' ||
        path === '/api/promotions/check' ||
        path === '/api/promotions/sotm' ||
        path === '/api/promotions/undo' ||
        path === '/api/promotions/undo-status' ||
        /^\/api\/office\/students\/[^/]+\/(guardians|action)$/.test(path) ||
        /^\/api\/retention\/students\/[^/]+\/guardians$/.test(path) ||
        path === '/api/lostfound/items' ||
        path === ACTION_ITEMS_PATH ||
        ACTION_ITEM_CLOSE_PATH.test(path) ||
        /^\/api\/lostfound\/items\/[^/]+\/(photo|status)$/.test(path) ||
        /^\/api\/students\/[^/]+\/photo(\/current)?$/.test(path) ||
        /^\/api\/attendance\/[^/]+$/.test(path) ||
        /^\/api\/attendance\/[^/]+\/(hide|student|coach|guardians)$/.test(path);
      if (!known) return note('route', 404);
      const m = /^Bearer ([A-Za-z0-9._-]+)$/.exec(req.headers.get('authorization') || '');
      const session = m && verifySession(m[1], cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone });
      if (!session) return note('no_session', 401);
      // v1.9.0: a reviewer token only works as X-Reviewer-Token on the review routes, never as the iPad session.
      if (session.r === 'reviewer') return note('no_session', 401);

      if (path === '/api/roster') {
        if (method !== 'GET') return note('method', 405);
        const keys = [...url.searchParams.keys()];
        const date = url.searchParams.get('date') || '';
        if (keys.length !== 1 || keys[0] !== 'date' || !validDate(date)) return note('bad_query', 400);
        const t0 = Date.now();
        const records = await client.listByDate(date, { includePauseEnd: !!cfg.pausedChip });
        const tRead = Date.now() - t0;
        const roster = recordsToRoster(records, { gymId: cfg.gymId, date, isTestBase: cfg.isTestBase, fields: FIELDS });
        enrichRosterPaused(roster, records, { today: hstTodayString(now(), cfg.timezone), enabled: !!cfg.pausedChip });
        // v1.7.4: friendly class names and the any-class 60-day count (both degrade, never block the roster).
        const out = await enrichRoster(client, roster, (c) => log(`200 GET /api/roster ${c}`));
        log(`200 GET /api/roster rows=${out.rows.length} ms=${Date.now() - t0} read=${tRead}`); // v1.14.72: timing (CALAHR perf 6)
        return json(200, out);
      }

      // v1.14.19 (Gabe 21 Nov item 2): which weekdays have classes + closed dates, so the app opens on (and swipes to) class dates.
      if (path === SCHEDULE_PATH) {
        if (method !== 'GET') return note('method', 405);
        if (url.search) return note('bad_query', 400);
        try {
          return json(200, await schedule(hstTodayString(now(), cfg.timezone)));
        } catch {
          return json(200, { weekdays: [], closures: [], complete: false, calendar: 'failed' });
        }
      }

      if (path.startsWith('/api/enrollments/')) {
        if (!ipAllow(`enroll:${netIp}`, 30)) return note('enrollment_rate', 429);
        const actor = checkedCoach;
        const who = actor?.s && (await sessionGuard.effective()).list.find((person) => person.key === actor.s);
        if (!who || !canOpenAdmin(who, cfg.adminPeopleEnv) || actor.r !== 'admin') return note('no_admin_session', 403);
        if (method !== 'GET' && method !== 'POST') return note('method', 405);
        if (method === 'POST' && (await lockout.locked(ip) || await lockout.accountWait(actor.s))) return note('locked_out', 429);
        const body = method === 'POST' ? await readBody(req, 4096) : {};
        const [status, out] = await enrollmentRoutes({ method, path, body, actor, query: url.searchParams });
        if (method === 'POST' && out.error === 'pin_confirm_required') {
          await lockout.fail(ip);
          await lockout.accountFail(actor.s);
        }
        return json(status, out);
      }

      // v1.7.0: coach-only routes need the iPad session AND a coach/admin session (X-Coach-Token).
      const coachSession = () => checkedCoach;
      // v1.9.0 / v1.12.x (t267u): the PERSONAL coach session (X-Reviewer-Token). The person comes from the env reviewers plus
      // the coaches set up in Office > PINs; one whose PIN was removed or disabled is signed out at once.
      const reviewerSession = async () => {
        const rt = /^([A-Za-z0-9._-]+)$/.exec(req.headers.get('x-reviewer-token') || '');
        const r = rt && verifySession(rt[1], cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone });
        if (!r || r.r !== 'reviewer' || typeof r.s !== 'string') return null;
        if (await sessionGuard.revocation(r)) return null;
        const { list } = await sessionGuard.effective();
        return { ...r, who: list.find((x) => x.key === r.s) };
      };
      if (isContactShare) {
        if (method !== 'GET' && method !== 'POST') return note('method', 405);
        const rev = await reviewerSession();
        if (!rev?.who) return note('no_reviewer_session', 403);
        if (!ipAllow(`contact-share:${netIp}`, 30)) return note('contact_share_rate', 429);
        const body = method === 'POST' ? await readBody(req, 4096) : undefined;
        const out = await handleContactShare({
          method, path, body, query: url.searchParams,
          coachSession: { r: 'reviewer', s: rev.s },
        }, {
          ...csDeps,
          env: { ...csDeps.env, AIRTABLE_PROFILE: cfg.profile, MIMA_CONTACT_SHARE: cfg.contactShareEnv ?? csDeps.env.MIMA_CONTACT_SHARE },
          baseId: cfg.baseId,
          now,
        });
        return json(out.status, out.body);
      }
      if (path === CONTACT_SHARE_VIEW_PATH) {
        if (!ipAllow(`contact-share-view:${netIp}`, 60)) return note('contact_share_rate', 429);
        const out = await handleContactShareView(
          { method, path, query: url.searchParams, coachSession: coachSession() },
          { ...csDeps, env: { ...csDeps.env, AIRTABLE_PROFILE: cfg.profile, MIMA_CONTACT_SHARE: cfg.contactShareEnv ?? csDeps.env.MIMA_CONTACT_SHARE, MIMA_CONTACT_SHARE_VIEW: cfg.contactShareView ? '1' : '0' }, baseId: cfg.baseId, now },
        );
        return json(out.status, out.body);
      }
      // t269u: copy the student's current profile photo into Students.old_photos (append only), once per attachment.
      const archiveCurrentPhoto = async (sid) => {
        try {
          const list = await client.studentPhotos(sid);
          const cur = list[list.length - 1];
          if (!cur) return 'none';
          const key = `photoarch:${sid}:${String(cur.id || cur.url).slice(0, 40)}`;
          if (await store.get(key)) return 'already';
          const dl = await client.downloadAttachment(cur);
          const base = String(cur.filename || 'photo').replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 60) || 'photo';
          await client.appendOldPhoto(sid, Buffer.from(dl.bytes).toString('base64'), dl.type, `old-${base}`);
          await store.set(key, { at: new Date(now()).toISOString(), att: String(cur.id || '') });
          return 'copied';
        } catch (e) {
          log(`photo archive failed: ${e && e.code ? e.code : 'error'}`);
          return 'failed';
        }
      };
      // v1.12.0 (Gabe t268u): Move of the Day, kept in the pending store (no Airtable field yet; see server/moveOfDay.mjs).
      if (path === MOTD_PATH) {
        return await moveOfDay(req, url, {
          method, json, note, readBody, coachSession, todayHst: () => hstTodayString(now(), cfg.timezone),
          dateOfRow: async (id) => {
            try {
              const rec = await client.attendanceRow(id);
              const d = rec?.fields?.[FIELDS.date];
              return typeof d === 'string' ? d.slice(0, 10) : null;
            } catch {
              return null;
            }
          },
        });
      }
      // v1.13.0 (Gabe t291u): coach ratings Excellent / Poor / Unacceptable, kept in Blobs only (see server/ratings.mjs).
      if (path === RATINGS_PATH) {
        const lk = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => typeof x === 'string') : []);
        return await ratings(req, url, {
          method, json, note, readBody, coachSession,
          todayHst: () => hstTodayString(now(), cfg.timezone),
          who: () => `${coachSession()?.r || 'coach'} session`, // the role only; the PIN session carries no name
          rowFacts: async (id) => {
            try {
              const rec = await client.attendanceRow(id);
              const d = rec?.fields?.[FIELDS.date];
              if (typeof d !== 'string') return null;
              // Same class key as the roster (server/mapping.mjs): the linked class, else "class:<class name>".
              let classIds = lk(rec.fields?.[FIELDS.classLink]);
              const cn = rec.fields?.[FIELDS.className];
              const cname = Array.isArray(cn) ? cn[0] : cn;
              if (!classIds.length && typeof cname === 'string' && cname) classIds = [`class:${cname}`];
              return { date: d.slice(0, 10), studentIds: lk(rec.fields?.[FIELDS.student]), classIds };
            } catch {
              return null;
            }
          },
        });
      }
      // t292 (Gabe t292u): Suggest as… (Blobs only, never an Enrollment) and the Coach-mode type pills (attendance_detail only).
      if (path === SUGGESTIONS_PATH) return await suggestions(req, url, { method, json, note, readBody, coachSession, reviewerSession });
      if (path === DETAIL_EDIT_STATUS_PATH || DETAIL_EDIT_PATH.test(path)) return await detailEdit(req, url, { method, path, json, note, readBody, coachSession, reviewerSession });
      // v1.14.64: Admin > Messages: Airtable Action Items (read; the close write is flag-gated, OFF by default).
      if (path === ACTION_ITEMS_PATH || ACTION_ITEM_CLOSE_PATH.test(path)) return await actionItemsRoute(req, url, { method, path, json, note, readBody, coachSession, reviewerSession });
      // v1.9.3: Lost & Found staff routes (coach: add items + photos, list; admin: claims + status).
      if (path.startsWith('/api/lostfound/')) {
        const c = coachSession();
        if (!cfg.lostFound) return note('lostfound_off', 404);
        if (!c) return note('no_coach_session', 403);
        const readRaw = async (r, max) => {
          const declared = Number(r.headers.get('content-length') || 0);
          if (declared > max) return null;
          const b = new Uint8Array(await r.arrayBuffer());
          return b.length > max ? null : b;
        };
        return await lostFound.staffRoute(req, url, { role: c.r, ip: netIp, json, note, readBody, readRaw, photoBytesOk });
      }
      const rowOf = (rec, date = '') => recordToRow(rec, { gymId: cfg.gymId, date, isTestBase: cfg.isTestBase, fields: FIELDS });

      // v1.8.0 (Gabe, 17 Nov 2026: "Coach mode should time out five minutes after inactivity, not after being
      // activated"): POST /api/session/refresh renews a still-valid coach/admin session (X-Coach-Token) for another
      // 10 minutes (never past midnight HST). The iPad calls it only while Coach mode is on and the coach is tapping.
      if (path === '/api/session/refresh') {
        if (method !== 'POST') return note('method', 405);
        const c = coachSession();
        if (!c) return note('no_coach_session', 403);
        if (!ipAllow(`refresh:${netIp}`, 30)) return note('refresh_rate', 429);
        // v1.14.2 (Gabe t314u): a phone sign-in's coach session carries the coach (sub). Renewing it keeps the person and also
        // renews their personal session, so a signed-in phone never asks for a second PIN. A coach whose PIN was removed or
        // disabled gets no personal session (and the phone asks again).
        const who = typeof c.s === 'string' ? (await sessionGuard.effective()).list.find((x) => x.key === c.s) : null;
        const s2 = signSession({ role: c.r, gymId: cfg.gymId, now: now(), tz: cfg.timezone, ...(who ? { sub: who.key } : {}) }, cfg.secret);
        const out = { token: s2.token, role: c.r, gymId: cfg.gymId, expiresAt: s2.expiresAt };
        if (who) {
          const r2 = signSession({ role: 'reviewer', gymId: cfg.gymId, now: now(), sub: who.key, tz: cfg.timezone }, cfg.secret);
          out.reviewer = { token: r2.token, expiresAt: r2.expiresAt, reviewer: { key: who.key, label: reviewerLabel(who), title: who.title, first: who.first, head: isHeadCoach(who) } };
        }
        return json(200, out);
      }

      // v1.14.13 (Gabe): a phone that remembers its coach trades the coach trust (plus this device session) for a Coach-mode
      // session and a personal session as that coach: no PIN. A coach whose PIN was removed or disabled gets nothing.
      if (path === TRUST_COACH_PATH) {
        if (method !== 'POST') return note('method', 405);
        if (!ipAllow(`auth:${netIp}`, IP_LIMIT.authPerMinute)) return note('auth_rate', 429);
        const body = await readBody(req);
        if (Object.keys(body || {}).some((k) => k !== 'trust')) return note('bad_request', 400);
        const t = await trust.check(body.trust, 'coach');
        // v1.14.38 (review R8): a PIN reset (or a turned-off PIN) signs the coach out of every device trusted before it
        const cut = t ? await coachSignedOutAt(store, t.sub) : 0;
        if (t && cut && !(Date.parse(t.at) >= cut)) {
          await trust.revoke(body.trust, 'coach');
          return note('trust_signed_out', 401);
        }
        const who = t ? (await effectiveCoaches(cfg, store, parsePinHash)).list.find((x) => x.key === t.sub) : null;
        if (!who || who.mustChange) return note('trust_invalid', 401);
        const r2 = signSession({ role: 'reviewer', gymId: cfg.gymId, now: now(), sub: who.key, tz: cfg.timezone }, cfg.secret);
        const c2 = signSession({ role: 'coach', gymId: cfg.gymId, now: now(), sub: who.key, tz: cfg.timezone }, cfg.secret);
        log(`200 POST ${TRUST_COACH_PATH} coach=${who.key}`);
        return json(200, { token: r2.token, expiresAt: r2.expiresAt, reviewer: { key: who.key, label: reviewerLabel(who), title: who.title, first: who.first, head: isHeadCoach(who) }, coach: { token: c2.token, role: 'coach', gymId: cfg.gymId, expiresAt: c2.expiresAt } });
      }

      // v1.9.0: Office mode for Renee. READ ONLY. status = iPad session; the rest need the ADMIN PIN
      // session (X-Coach-Token with role admin; the shared coach PIN is not enough). Off -> 404 office_off.
      // v1.9.1: retention + progression. READ ONLY; coach or admin session (X-Coach-Token). Off -> 404.
      if (path.startsWith('/api/retention/')) {
        if (method !== 'GET') return note('method', 405);
        if (!cfg.retention) return note('retention_off', 404);
        if (!coachSession()) return note('no_coach_session', 403);
        const todayHst = hstTodayString(now(), cfg.timezone);
        if (path === '/api/retention/students') {
          if (url.search) return note('bad_query', 400);
          const hit = retentionCache.get(`s:${todayHst}`);
          if (hit && now() - hit.at < 10 * 60_000) return json(200, hit.body);
          const [stu, enr] = await Promise.all([client.retentionStudents(), client.retentionEnrollments()]);
          const students = stu.records.map(retentionStudentOf).filter((x) => x.active);
          const ids = new Set(students.map((x) => x.id));
          const enrollments = enr.records.map((r) => retentionEnrollmentOf(r, todayHst)).filter((e) => e.current && e.studentId && ids.has(e.studentId));
          let labels = new Map();
          try {
            labels = await client.classInfo([...new Set(enrollments.map((e) => e.classId).filter(Boolean))]);
          } catch {
            /* class names are optional */
          }
          for (const e of enrollments) {
            const i = labels.get(e.classId);
            e.className = i ? classLabel(i.name, i.simpleName) || null : null;
          }
          const body = { today: todayHst, students, enrollments, complete: stu.complete && enr.complete, windows: RET_WINDOWS };
          retentionCache.set(`s:${todayHst}`, { at: now(), body });
          log(`200 GET /api/retention/students ${students.length} students ${enrollments.length} enrollments`);
          return json(200, body);
        }
        if (path === '/api/retention/attendance') {
          const keys = [...url.searchParams.keys()];
          const w = Number(url.searchParams.get('w'));
          if (keys.length !== 1 || keys[0] !== 'w' || !Number.isInteger(w) || w < 0 || w >= RET_WINDOWS) return note('bad_query', 400);
          const hit = retentionCache.get(`w${w}:${todayHst}`);
          if (hit && now() - hit.at < 10 * 60_000) return json(200, hit.body);
          const win = retentionWindow(todayHst, w);
          const out = await client.retentionWindowRows(win.formula);
          const body = { w, from: win.from, to: win.to, presentOnly: win.presentOnly, events: compactEvents(out.records, FIELDS, win), complete: out.complete };
          retentionCache.set(`w${w}:${todayHst}`, { at: now(), body });
          log(`200 GET /api/retention/attendance w=${w} ${out.records.length} rows`);
          return json(200, body);
        }
        // v1.14.52 (CALAHR round 4, item 1): one batched read for a whole Check-ins list (up to 25 students).
        if (path === '/api/retention/guardians') {
          const keys = [...url.searchParams.keys()];
          const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
          if (keys.length !== 1 || keys[0] !== 'ids' || !ids.length || ids.length > 25 || !ids.every(isRecId)) return note('bad_query', 400);
          const uniq = [...new Set(ids)];
          let byStudent = {};
          if (typeof client.guardiansOfStudents === 'function') byStudent = await client.guardiansOfStudents(uniq);
          else for (const sid of uniq) {
            const g = await client.guardiansOfStudent(sid);
            byStudent[sid] = Array.isArray(g) ? { guardians: g, pronoun: null } : { guardians: g.guardians, pronoun: g.pronoun ?? null };
          }
          log(`200 GET /api/retention/guardians ${uniq.length} students`);
          return json(200, { students: byStudent });
        }
        const sid = decodeURIComponent(path.split('/')[4] || '');
        if (!isRecId(sid) || url.search) return note('bad_id', 400);
        const g = await client.guardiansOfStudent(sid);
        return json(200, Array.isArray(g) ? { guardians: g, pronoun: null } : { guardians: g.guardians, pronoun: g.pronoun ?? null });
      }

      // v1.10.0 (Gabe, Nov 18): coach Promotions. Coach or admin session (X-Coach-Token) on every route.
      // board/check: READ only. award: promoted? = true on ONE of today's rows (MIMA_PROMOTION_WRITES).
      // sotm: ONE Rank_Promotion_Events create with 3 fields (MIMA_SOTM_WRITES, TEST base only). Never a rank field.
      if (path.startsWith('/api/promotions/')) {
        if (!cfg.coachPromotions) return note('promotions_off', 404);
        const c = coachSession();
        if (!c) return note('no_coach_session', 403);
        const writeRoute = path === '/api/promotions/award' || path === '/api/promotions/sotm' || path === '/api/promotions/undo';
        if (method !== (writeRoute ? 'POST' : 'GET')) return note('method', 405);
        const todayHst = hstTodayString(now(), cfg.timezone);
        const rankOf = (rec) => ({ rankId: Array.isArray(rec?.fields?.[PROMO_STU.rankLink]) ? rec.fields[PROMO_STU.rankLink][0] ?? null : null, rankText: (() => { const v = rec?.fields?.[PROMO_STU.rankText]; const x = Array.isArray(v) ? v[0] : v; return x ? String(x) : null; })() });
        const month = todayHst.slice(0, 7);
        /** Students already promoted this month (an event row this month, or last_promotion_date this month). */
        const promotedThisMonthSet = async (people) => {
          const ev = await client.monthPromotionEvents(month);
          if (ev.complete === false) throw new Error('Incomplete promotion event list');
          const set = new Set();
          for (const r of ev.records) {
            const status = r.fields?.[EVT.event];
            if ((status?.name ?? status) === 'Promoted') for (const id of promotionLinkIds(r.fields?.[EVT.student])) set.add(id);
          }
          for (const p of Object.values(people)) if (validDate(p.lastPromotion) && p.lastPromotion.slice(0, 7) === month) set.add(p.id);
          return set;
        };
        const rankShort = new Map(); // short names ("3 Yellow (GW)") for the suggested-vs-row note only
        const rankNameMap = async (ids) => {
          const m = new Map();
          const ok = [...new Set(ids.filter((x) => isRecId(x)))];
          for (const rr of ok.length ? await client.rankNames(ok) : []) {
            m.set(rr.id, rankNameOf(rr));
            const short = rr.fields?.[RANK.simple];
            if (typeof short === 'string' && short.trim()) rankShort.set(rr.id, short.trim());
          }
          return m;
        };
        if (path === '/api/promotions/board') {
          const dates = url.searchParams.getAll('date');
          if (url.search && ([...url.searchParams.keys()].length !== 1 || dates.length !== 1 || !validDate(dates[0]) || dates[0] > todayHst)) {
            return note('bad_query', 400);
          }
          const viewDate = dates[0] ?? todayHst;
          const past = viewDate < todayHst;
          if (past && !cfg.promotionUndo && !cfg.promoPractice) return json(403, { error: 'promotion_undo_off', message: 'Undo is off on this site.' });
          const [due, attRecords, flags] = await Promise.all([
            past && !cfg.promoPractice ? { records: [], complete: true } : client.promotionDueStudents(),
            client.listByDate(viewDate),
            client.promotionRows(viewDate, past || cfg.promoPractice),
          ]);
          const baseRoster = recordsToRoster(attRecords, { gymId: cfg.gymId, date: viewDate, isTestBase: cfg.isTestBase, fields: FIELDS });
          const roster = past ? baseRoster : await enrichRoster(client, baseRoster, () => {});
          const flagById = new Map(flags.records.map((r) => [r.id, r.fields || {}]));
          const people = {};
          for (const r of due.records) {
            const p = promoPersonOf(r);
            if (p.due) people[r.id] = p; // says YES
            else if (p.alreadyPromoted) people[r.id] = p; // v1.10.1: "NO - PROMOTED THIS MONTH (date)" kept so the row shows already promoted
          }
          const dueIds = Object.keys(people).filter((id) => people[id].due);
          const todayStudentIds = past && !cfg.promoPractice ? [] : [...new Set(roster.rows.filter((r) => r.role === 'student' && r.studentId && !people[r.studentId]).map((r) => r.studentId))];
          try {
            for (const r of todayStudentIds.length ? await client.promotionStudents(todayStudentIds) : []) people[r.id] = { ...promoPersonOf(r), due: null };
          } catch {
            /* rows still show from the roster */
          }
          const toIds = past && !cfg.promoPractice ? [] : flags.records.flatMap((r) => (Array.isArray(r.fields?.[PROMOTION_TO_FIELD]) ? r.fields[PROMOTION_TO_FIELD] : []));
          let rankNames = new Map();
          let rankNamesOk = true;
          try {
            rankNames = await rankNameMap(toIds);
          } catch {
            rankNamesOk = false; // every row is then "Not nominated" (never guess a rank)
          }
          let monthSet = null;
          try {
            monthSet = past ? new Set() : await promotedThisMonthSet(people);
          } catch {
            monthSet = null; // unknown -> no tick today
          }
          const rows = roster.rows
            .filter((r) => r.role === 'student' && r.studentId)
            .filter((r) => {
              const f = flagById.get(r.id);
              const event = f?.[PROMOTION_EVENT_FIELD];
              return cfg.promoPractice || !past || (f && (undoUntickCheck(f).ok || (event?.name ?? event) === 'Promotion Undone'));
            })
            .map((r) => {
              const f = flagById.get(r.id) || {};
              const check = rankNamesOk ? promotionToCheck(f[PROMOTION_TO_FIELD], rankNames) : { ok: false, rankName: null, reason: 'promotion_to_unknown' };
              const row = { rowId: r.id, studentId: r.studentId, name: r.studentName, classId: r.classId, className: r.className, detail: r.attendanceDetail, rank: r.rank, startedOn: r.startedOn, presents60Class: r.presents60ThisEnrollment, presents60Any: r.presents60AnyClass, promoted: f[PROMOTION_AWARD_FIELD] === true, present: f[FIELDS.present] === true, date: r.date, promotionTo: check.rankName, promotionToShort: check.ok ? rankShort.get(check.rankId) || null : null, promotionEvent: typeof f[PROMOTION_EVENT_FIELD] === 'string' ? f[PROMOTION_EVENT_FIELD] : f[PROMOTION_EVENT_FIELD]?.name ?? null };
              const blocked = monthSet === null ? (people[r.studentId]?.due ? 'month_unknown' : 'not_due') : rowBlockReason({ person: people[r.studentId], row, check, promotedThisMonth: monthSet.has(r.studentId), today: todayHst });
              return { ...row, blocked };
            });
          if (past) {
            const recorded = rows.filter((row) => row.promoted).map((row) => ({
              row, eventId: undoUntickCheck(flagById.get(row.rowId)).eventId,
            }));
            const datesById = new Map(recorded.length
              ? (await client.promotionEventDates([...new Set(recorded.map(({ eventId }) => eventId))]))
                  .map((event) => [event.id, String(event.fields?.[EVT.date] ?? '').slice(0, 10)])
              : []);
            for (const { row, eventId } of recorded) {
              const date = datesById.get(eventId);
              if (validDate(date)) row.awardedOn = date;
            }
          }
          if (cfg.promoPractice) {
            const byEvent = new Map();
            for (const row of rows.filter((r) => r.promoted)) {
              const eventId = undoUntickCheck(flagById.get(row.rowId)).eventId;
              if (!isRecId(eventId)) continue;
              if (!byEvent.has(eventId)) {
                try {
                  byEvent.set(eventId, await client.promotionEventRecord(eventId));
                } catch {
                  byEvent.set(eventId, null); // missing time requires Gabe/Renee; never guess midnight
                }
              }
              const createdAt = byEvent.get(eventId)?.createdTime;
              if (typeof createdAt === 'string' && Number.isFinite(Date.parse(createdAt))) row.recordedAt = createdAt;
            }
          }
          let pastSotm = [];
          if (!past && cfg.sotm) {
            try {
              const ev = await client.sotmEvents();
              pastSotm = ev.records.map(sotmEventOf).filter(Boolean);
              const missing = [...new Set(pastSotm.map((e) => e.studentId).filter((id) => !people[id]))];
              const names = new Map();
              for (const st of missing.length ? await client.promotionStudents(missing) : []) names.set(st.id, promoPersonOf(st).name);
              pastSotm = pastSotm.map((e) => ({ ...e, name: people[e.studentId]?.name ?? names.get(e.studentId) ?? null })).sort((a, b) => String(b.date).localeCompare(String(a.date)));
            } catch {
              pastSotm = [];
            }
          }
          log(`200 GET /api/promotions/board ${dueIds.length} due ${rows.length} rows (read only)`);
          let board = {
            today: todayHst,
            viewDate: past ? viewDate : undefined,
            due: dueIds,
            promotedThisMonth: monthSet ? [...monthSet].filter((id) => people[id]) : null,
            people, rows,
            classes: roster.classes.map((k) => ({ id: k.id, label: k.label })),
            pastSotm,
            complete: due.complete && flags.complete,
            writes: !past && !!cfg.promotionWrites,
            promotionUndo: !!cfg.promotionUndo,
            sotm: !past && !!cfg.sotm,
            sotmWrites: !past && !!cfg.sotmWrites,
            readAt: new Date(now()).toISOString(),
          };
          // v1.14.119 (MIMA_PROMO_ELIGIBILITY, TEST on / LIVE off): 60-day attendance vs Gabe's 50% rule, per person. Read only.
          if (cfg.promoEligibility && !past) board = await addPromoEligibility(board, { rows: (fr) => client.rosterWindowRows(fr), fields: FIELDS, today: todayHst, log: (x) => log(`GET /api/promotions/board ${x}`) });
          const practiceAllowed = cfg.profile === 'test' || ['gabe', 'renee'].includes(c.s);
          return json(200, promotionExperienceBoard(board, cfg.promoPractice, practiceAllowed));
        }
        if (path === '/api/promotions/check') {
          const keys = [...url.searchParams.keys()];
          const rowId = url.searchParams.get('row') || '';
          if (keys.length !== 1 || keys[0] !== 'row' || !isRecId(rowId)) return note('bad_query', 400);
          const log2 = (await store.get(`promolog:${todayHst}`)) || [];
          const entry = (Array.isArray(log2) ? [...log2].reverse() : []).find((e) => e.rowId === rowId && e.result === 'applied');
          if (!entry) return note('not_found', 404);
          const [row, stu, ev] = await Promise.all([client.promotionRow(rowId), client.promotionStudents([entry.studentId]), client.promotionEventsSince(entry.at)]);
          const after = rankOf(stu[0]);
          const events = ev.records.filter((r) => promotionLinkIds(r.fields?.[EVT.student]).includes(entry.studentId)).map((r) => r.id);
          const rankChanged = (after.rankId ?? after.rankText) !== (entry.before.rankId ?? entry.before.rankText);
          // Mismatch = the rank changed to something other than the row's promotion_to (or was wiped).
          const rankMatches = !!after.rankId && after.rankId === entry.promotionToId;
          return json(200, { rowId, promoted: row?.fields?.[PROMOTION_AWARD_FIELD] === true, eventFound: events.length > 0, events: events.length, rankChanged, rankMatches, rankText: after.rankText, beforeRankText: entry.before.rankText, expectedRank: entry.promotionTo ?? null, at: entry.at });
        }
        const undoRefusal = (status, code, message) => json(status, { error: code, message });
        if (path === '/api/promotions/undo-status') {
          if (!cfg.promotionUndo) return undoRefusal(403, 'promotion_undo_off', 'Undo is off on this site. Ask Gabe/Renee.');
          const keys = [...url.searchParams.keys()];
          const rowId = url.searchParams.get('row') || '';
          if (keys.length !== 1 || keys[0] !== 'row' || !isRecId(rowId)) return note('bad_query', 400);
          const row = await client.promotionRow(rowId);
          const s5 = String(row?.fields?.[PROMO_S5_FIELD] ?? '').trim();
          const eventId = isRecId(s5) ? s5 : await store.get(`undoev:${rowId}`); // N1b clears S5
          if (!isRecId(eventId)) return note('not_found', 404);
          const event = await client.promotionEventRecord(eventId);
          const rb = undoReadback(event);
          const caEv = row?.fields?.[PROMOTION_EVENT_FIELD];
          let dueRestored;
          if (rb.status === 'Undone') {
            const students = promotionLinkIds(event?.fields?.[EVT.student]).filter(isRecId);
            const [student] = students.length === 1 ? await client.promotionStudents(students) : [];
            const field = UNDO_DUE_BEFORE_FIELDS_BY_BASE[cfg.baseId];
            const before = field ? event?.fields?.[field] : undefined;
            dueRestored = undoDueRestored(student?.fields?.[PROMO_STU.due], before);
          }
          return json(200, { rowId, status: rb.status, reason: rb.reason, eventStatus: rb.eventStatus, rowEvent: caEv?.name ?? caEv ?? null, dueRestored, at: new Date(now()).toISOString() });
        }
        if (path === '/api/promotions/undo') {
          if (!cfg.promotionUndo) return undoRefusal(403, 'promotion_undo_off', 'Undo is off on this site. Ask Gabe/Renee.');
          if (!ipAllow(`undo:${netIp}`, 6)) return note('undo_rate', 429);
          const body = await readBody(req, 1024);
          const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(body.requestId) ? body.requestId : null;
          const rowId = typeof body.rowId === 'string' && isRecId(body.rowId) ? body.rowId : null;
          if (!rowId || !requestId || Object.keys(body).some((k) => k !== 'rowId' && k !== 'requestId')) return note('bad_request', 400);
          const requestKey = `undoreq:${rowId}:${requestId}`;
          const eventKey = `undoev:${rowId}`;
          const duplicate = () => json(200, { ok: true, duplicate: true });
          if (undoInFlight.has(rowId)) return undoRefusal(409, 'undo_in_progress', 'An undo is already being sent for this class row.');
          undoInFlight.add(rowId);
          try {
            if (await store.get(requestKey)) return duplicate();
            const { fields = {} } = await client.promotionRow(rowId) ?? {};
            if (!cfg.isTestBase) {
              const date = String(fields[FIELDS.date] ?? '').slice(0, 10);
              const days = (Date.parse(todayHst) - Date.parse(date)) / 86_400_000;
              if (!validDate(date) || days < 0 || days > 14) {
                return undoRefusal(409, 'too_old', 'Undo is available for today and the previous 14 days. Ask Gabe/Renee.');
              }
            }
            const chk = undoUntickCheck(fields);
            if (!chk.ok) {
              const saved = await store.get(eventKey);
              const caEvent = fields[PROMOTION_EVENT_FIELD]?.name ?? fields[PROMOTION_EVENT_FIELD];
              if (saved && (chk.reason === 'not_ticked' && saved === chk.eventId
                || caEvent === 'Promotion Undone' && fields[PROMOTION_AWARD_FIELD] !== true)) return duplicate();
              return undoRefusal(409, chk.reason, 'Airtable has not finished recording this promotion, or it is already unticked. Ask Gabe/Renee.');
            }
            if (cfg.promoPractice) {
              const recorded = await client.promotionEventRecord(chk.eventId);
              const isAdmin = c.r === 'admin' && ['gabe', 'renee'].includes(c.s);
              if (!promotionUndoAccess(recorded?.createdTime, isAdmin, now())) {
                return undoRefusal(403, 'too_old', 'Un-tick within 24 hours with a PIN. For older promotions, ask Gabe or Renee.');
              }
            }
            await store.set(eventKey, chk.eventId);
            await client.undoUntick(rowId);
            await store.set(requestKey, chk.eventId);
            log('200 POST /api/promotions/undo promoted?=false 1 field');
            return json(200, { ok: true, status: 'Untick sent' });
          } finally {
            undoInFlight.delete(rowId);
          }
        }
        if (!ipAllow(`promo:${netIp}`, 30)) return note('promo_rate', 429);
        const body = await readBody(req, 1024);
        const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(body.requestId) ? body.requestId : null;
        if (path === '/api/promotions/award') {
          if (!cfg.promotionWrites) return note('promotion_writes_off', 403);
          const rowId = typeof body.rowId === 'string' && isRecId(body.rowId) ? body.rowId : null;
          if (!rowId || !requestId || Object.keys(body).some((k) => k !== 'rowId' && k !== 'requestId')) return note('bad_request', 400);
          const logKey = `promolog:${todayHst}`;
          const entries = (await store.get(logKey)) || [];
          const list = Array.isArray(entries) ? entries : [];
          const dup = list.find((e) => e.requestId === requestId && e.result === 'applied');
          if (dup) return json(200, { ok: true, duplicate: true, entry: dup });
          // A different request can re-award only after N1b has finished reversing the prior award on its source row.
          const reversed = async (entry, fields, eventId) =>
            isRecId(eventId) && eventId !== entry.priorUndoEventId
            && fields?.[PROMOTION_AWARD_FIELD] !== true
            && (fields?.[PROMOTION_EVENT_FIELD]?.name ?? fields?.[PROMOTION_EVENT_FIELD]) === 'Promotion Undone'
            && undoReadback(await client.promotionEventRecord(eventId)).status === 'Undone';
          // Read the row first: the student comes from its student_linked (never from the client).
          const row = await client.promotionRow(rowId);
          const rf = row?.fields || {};
          const priorUndoEventId = await store.get(`undoev:${rowId}`);
          const priorOnRow = list.findLast((e) => e.rowId === rowId && e.result === 'applied');
          if (priorOnRow && !await reversed(priorOnRow, rf, priorUndoEventId)) {
            return json(200, { ok: true, duplicate: true, entry: priorOnRow });
          }
          const date = rf[FIELDS.date] ? String(rf[FIELDS.date]).slice(0, 10) : '';
          if (date !== todayHst) return note('not_today', 409);
          const links = Array.isArray(rf[FIELDS.student]) ? rf[FIELDS.student].filter(isRecId) : [];
          if (links.length !== 1) return note('no_student', 409);
          const studentId = links[0];
          if (rf[PROMOTION_AWARD_FIELD] === true) return note('already_ticked', 409);
          if (rf[FIELDS.present] !== true) return note('not_present', 409);
          // HARD GUARD (Sept incident): promotion_to must be exactly one real rank; blank / "NA" wipes the rank.
          const toVal = rf[PROMOTION_TO_FIELD];
          const check = promotionToCheck(toVal, await rankNameMap(Array.isArray(toVal) ? toVal : []));
          if (!check.ok) return note(check.reason || 'promotion_to_blank', 409);
          const [stu] = await client.promotionStudents([studentId]);
          const person = stu ? promoPersonOf(stu) : null;
          if (!person || !person.due) return note(person && (person.alreadyPromoted || person.promotedOn) ? 'already_promoted' : 'not_due', 409);
          if (person.rank && String(check.rankName).trim().toLowerCase() === String(person.rank).trim().toLowerCase()) return note('already_promoted', 409);
          if ((await promotedThisMonthSet({ [studentId]: person })).has(studentId)) return note('promoted_this_month', 409);
          const priorForStudent = list.findLast((e) => e.studentId === studentId && e.result === 'applied');
          if (priorForStudent && priorForStudent !== priorOnRow) {
            const previousUndo = await store.get(`undoev:${priorForStudent.rowId}`);
            if (!isRecId(previousUndo) || !await reversed(priorForStudent, (await client.promotionRow(priorForStudent.rowId))?.fields, previousUndo)) {
              return note('promoted_this_month', 409);
            }
          }
          const before = rankOf(stu);
          const entry = { id: `pl_${crypto.randomBytes(9).toString('base64url')}`, at: new Date(now()).toISOString(), requestId, rowId, studentId, by: c.r, before, dueBefore: person.due, priorUndoEventId, promotionTo: check.rankName, promotionToId: check.rankId, result: 'pending', test: cfg.isTestBase };
          list.push(entry);
          await store.set(logKey, list);
          try {
            await client.awardPromotion(rowId);
            entry.result = 'applied';
          } catch (e) {
            entry.result = 'failed';
            await store.set(logKey, list);
            throw e;
          }
          await store.set(logKey, list);
          log(`200 POST /api/promotions/award promoted?=true 1 field`);
          return json(200, { ok: true, entry });
        }
        // /api/promotions/sotm
        if (!cfg.sotmWrites) return note('sotm_writes_off', 403);
        const studentId = typeof body.studentId === 'string' && isRecId(body.studentId) ? body.studentId : null;
        if (!studentId || !requestId || Object.keys(body).some((k) => k !== 'studentId' && k !== 'requestId')) return note('bad_request', 400);
        const logKey = `sotmlog:${todayHst.slice(0, 7)}`;
        const entries = (await store.get(logKey)) || [];
        const list = Array.isArray(entries) ? entries : [];
        const dup = list.find((e) => (e.requestId === requestId || e.studentId === studentId) && e.result === 'applied');
        if (dup) return json(200, { ok: true, duplicate: true, entry: dup });
        const [stu] = await client.promotionStudents([studentId]);
        if (!stu || String(stu.fields?.[PROMO_STU.enrolled] ?? '').toLowerCase() !== 'yes') return note('not_active', 409);
        const ev = await client.sotmEvents();
        const already = ev.records.map(sotmEventOf).find((e) => e && e.studentId === studentId && String(e.date || '').slice(0, 7) === todayHst.slice(0, 7));
        if (already) return json(200, { ok: true, duplicate: true, entry: { id: already.id, studentId, date: already.date, result: 'applied' } });
        const entry = { id: `sl_${crypto.randomBytes(9).toString('base64url')}`, at: new Date(now()).toISOString(), requestId, studentId, date: todayHst, by: c.r, result: 'pending', test: cfg.isTestBase };
        list.push(entry);
        await store.set(logKey, list);
        try {
          const rec = await client.createSotm(studentId, todayHst);
          entry.result = 'applied';
          entry.eventId = rec?.id ?? null;
        } catch (e) {
          entry.result = 'failed';
          await store.set(logKey, list);
          throw e;
        }
        await store.set(logKey, list);
        log(`200 POST /api/promotions/sotm 1 Rank_Promotion_Events row (3 fields)`);
        return json(200, { ok: true, entry });
      }

      // v1.10.10 (Gabe t259u): Office > Passwords & PINs. Admin session + the current Admin PIN typed again for each change.
      if (path === '/api/admin/pins') {
        if (method !== 'GET' && method !== 'POST') return note('method', 405);
        if (!cfg.adminPins) return note('admin_pins_off', 404);
        if (url.search) return note('bad_query', 400);
        const c = coachSession();
        if (!c || c.r !== 'admin') return note('no_admin_session', 403);
        if (method === 'GET') return json(200, await adminPinRoutes.status());
        if (await lockout.locked(ip)) return lockedReply();
        const r = await adminPinRoutes.change(await readBody(req), { ip, actor: typeof c.s === 'string' ? c.s : 'admin' });
        if (r.status !== 200) {
          log(`${r.status} POST /api/admin/pins ${r.error}`);
          return json(r.status, { error: r.error, message: PIN_ERROR_TEXT[r.error] || 'error' });
        }
        const line = `200 POST /api/admin/pins ${r.body.action} ${r.body.target}${r.body.warnings.length ? ' (' + r.body.warnings.join(',') + ')' : ''}`;
        log(line);
        return json(200, r.body);
      }

      // v1.12.x (Gabe t267u): Office > PINs > Coach PINs. Same gate as /api/admin/pins (flag, Admin session, Admin PIN re-typed).
      if (path === '/api/admin/coaches') {
        if (method !== 'GET' && method !== 'POST') return note('method', 405);
        if (!cfg.adminPins) return note('admin_pins_off', 404);
        if (url.search) return note('bad_query', 400);
        const c = coachSession();
        if (!c || c.r !== 'admin') return note('no_admin_session', 403);
        if (method === 'GET') return json(200, await coachPinRoutes.status());
        if (await lockout.locked(ip)) return lockedReply();
        const r = await coachPinRoutes.change(await readBody(req), { ip, actor: typeof c.s === 'string' ? c.s : 'admin' });
        if (r.status !== 200) {
          log(`${r.status} POST /api/admin/coaches ${r.error}`);
          return json(r.status, { error: r.error, message: COACH_PIN_ERROR_TEXT[r.error] || 'error' });
        }
        log(`200 POST /api/admin/coaches ${r.body.action} ${r.body.key}`);
        return json(200, r.body);
      }

      if (path.startsWith('/api/office/')) {
        const writeRoute = path === '/api/office/undo' || /^\/api\/office\/students\/[^/]+\/action$/.test(path);
        if (method !== (writeRoute ? 'POST' : 'GET')) return note('method', 405);
        if (path === '/api/office/status') {
          if (url.search) return note('bad_query', 400);
          const c = coachSession();
          return json(200, { contactShare: !!csDeps && contactShareOn(), contactShareOff: contactShareWhy(), contactShareView: !!cfg.contactShareView && !!csDeps && contactShareOn(), pausedChip: !!cfg.pausedChip, parentEnrollSearch: !!cfg.parentEnrollSearch, purchases: cfg.purchase.mode !== 'off', starMenu: !!cfg.starMenu, coachMenuNested: !!cfg.coachMenuNested, pastEditSession: !!cfg.pastEditSession, addStudentPlanned: !!cfg.addStudentPlanned, adminPeople: adminPeopleList(cfg.adminPeopleEnv), adminOffice: !!cfg.adminOffice && !!cfg.adminApp, adminHub: !!cfg.adminHub, actionItems: !!cfg.actionItems, actionItemsWrites: !!cfg.actionItems && !!cfg.actionItemsWrites, actionItemsQuo: !!cfg.actionItems && !!cfg.actionItemsQuo && !!cfg.sms, actionItemsRedraft: !!cfg.actionItems && !!cfg.actionItemsWrites && !!cfg.actionItemsRedraft && cfg.profile === 'test', actionItemsRedraftRequests: !!cfg.actionItems && !!cfg.actionItemsWrites && cfg.profile === 'test', inboxInMessages: !!cfg.actionItems && !!cfg.inboxInMessages, adminTwoPane: !!cfg.adminTwoPane, adminTwoPaneWrites: !!cfg.adminTwoPane && !!cfg.actionItems && !!cfg.actionItemsWrites && cfg.profile === 'test', clockV2: !!cfg.clockV2, anyCoachClock: !!cfg.anyCoachClock && !!cfg.payrollClock, payrollClock: !!cfg.payrollClock, adminApp: !!cfg.adminApp, enabled: !!cfg.office, admin: !!(c && c.r === 'admin'), adminPinSet: !!cfg.pins.admin, adminPins: !!cfg.adminPins, pinsOnly: !!cfg.adminPins && !cfg.office, writes: !!cfg.officeWrites, retention: !!cfg.retention, lostFound: !!cfg.lostFound, memberships: !!cfg.officeMemberships, home: !!cfg.officeToday, walkIns: !!cfg.officeWalkIns, print: !!cfg.officePrint, signin: !!cfg.officeSignin, belts: !!cfg.officeBelts, promotions: !!cfg.coachPromotions, promotionWrites: !!cfg.promotionWrites, sotm: !!cfg.sotm, sotmWrites: !!cfg.sotmWrites });
        }
        if (!cfg.office) return note('office_off', 404);
        const c = coachSession();
        if (!c || c.r !== 'admin') return note('no_admin_session', 403);
        // v1.9.6: Office > Added by hand, READ only (Current_Attendances rows with no enrollment + history).
        if (path === '/api/office/walkins') {
          if (!cfg.officeWalkIns) return note('walkins_off', 404);
          if (url.search) return note('bad_query', 400);
          const todayHst = hstTodayString(now(), cfg.timezone);
          const hit = walkInsCache.get(todayHst);
          if (hit && now() - hit.at < WALKINS_CACHE_MS) return json(200, { ...hit.body, cachedForMs: now() - hit.at });
          const flagged = await client.walkInRows();
          const rows = flagged.records.map((r) => walkInRowOf(r, todayHst, client.fields)).filter(Boolean);
          rows.sort((a, b) => b.date.localeCompare(a.date) || a.name.localeCompare(b.name));
          const allIds = [...new Set(rows.map((r) => r.studentId).filter(Boolean))];
          const ids = allIds.slice(0, WALKINS_MAX_STUDENTS);
          let complete = flagged.complete && allIds.length <= WALKINS_MAX_STUDENTS;
          let students = [];
          let enrollments = [];
          let history = {};
          let classes = new Map();
          try {
            students = (await client.walkInStudents(ids)).map(walkInStudentOf);
          } catch {
            complete = false;
          }
          const byId = new Map(students.map((s) => [s.id, s]));
          const frags = ids.map((id) => formulaNameFragment(byId.get(id)?.name ?? rows.find((r) => r.studentId === id)?.name)).filter(Boolean);
          try {
            const h = await client.walkInHistoryRows(frags);
            history = walkInHistory(h.records, ids, todayHst, client.fields);
            if (!h.complete) complete = false;
          } catch {
            complete = false;
          }
          try {
            const enrIds = students.flatMap((s) => s.enrollmentIds.map((e) => [e, s.id]));
            const owner = new Map(enrIds);
            enrollments = (await client.walkInEnrollments(enrIds.map(([e]) => e))).filter((r) => owner.has(r.id)).map((r) => walkInEnrollmentOf(r, owner.get(r.id), todayHst));
          } catch {
            complete = false;
          }
          const classIds = new Set([...rows.map((r) => r.classId), ...enrollments.map((e) => e.classId), ...Object.values(history).flatMap((l) => l.map((ev) => ev[1]))].filter(Boolean));
          try {
            classes = await client.classInfo([...classIds]);
          } catch {
            /* class names are optional */
          }
          const classNames = {};
          for (const [id, i] of classes) classNames[id] = classLabel(i.name, i.simpleName) || 'Class';
          const body = {
            today: todayHst,
            days: WALKINS_DAYS,
            rows,
            students: students.map(({ enrollmentIds, ...s }) => s),
            enrollments,
            history,
            classNames,
            complete,
            readAt: new Date(now()).toISOString(),
          };
          walkInsCache.set(todayHst, { at: now(), body });
          const line = `200 GET /api/office/walkins ${rows.length} rows ${ids.length} students (read only)`;
          log(line);
          await serverLogLine(store, now(), line, (ms) => hstDay(ms, cfg.timezone));
          return json(200, body);
        }
        // v1.9.4: Office > Memberships, READ only (Billing_Memberships + names + billable enrollments).
        if (path === '/api/office/memberships') {
          if (!cfg.officeMemberships) return note('memberships_off', 404);
          if (url.search) return note('bad_query', 400);
          const hit = membershipsCache.get('all');
          if (hit && now() - hit.at < MEMBERSHIPS_CACHE_MS) return json(200, { ...hit.body, cachedForMs: now() - hit.at });
          const [bm, enr] = await Promise.all([client.membershipRecords(), client.billableEnrollments()]);
          const memberships = bm.records.map(membershipOf);
          const unbilled = enr.records.map(unbilledEnrollmentOf).filter(Boolean);
          const stuIds = [...new Set([...memberships.flatMap((m) => m.studentIds), ...unbilled.map((e) => e.studentId).filter(Boolean)])];
          const payerIds = [...new Set(memberships.map((m) => m.payerId).filter(Boolean))];
          let students = [];
          let guardians = [];
          let classes = new Map();
          let namesComplete = true;
          try {
            [students, guardians] = await Promise.all([client.studentNames(stuIds), client.guardianNames(payerIds)]);
          } catch {
            namesComplete = false; // names are optional; memberships still show their own name
          }
          try {
            classes = await client.classInfo([...new Set(unbilled.map((e) => e.classId).filter(Boolean))]);
          } catch {
            /* class names are optional */
          }
          for (const e of unbilled) {
            const i = classes.get(e.classId);
            e.className = i ? classLabel(i.name, i.simpleName) || null : null;
          }
          const body = {
            memberships,
            unbilledEnrollments: unbilled,
            students: students.map((r) => personOf(r, BM_STU)),
            payers: guardians.map((r) => personOf(r, BM_GUA)),
            complete: bm.complete && enr.complete && namesComplete,
            readAt: new Date(now()).toISOString(),
          };
          membershipsCache.set('all', { at: now(), body });
          const line = `200 GET /api/office/memberships ${memberships.length} memberships ${unbilled.length} unbilled enrollments (read only)`;
          log(line);
          await serverLogLine(store, now(), line, (ms) => hstDay(ms, cfg.timezone)); // platform phase 4: the studio day
          return json(200, body);
        }
        // v1.9.1: Renee's mark -> 5 Students fields, logged first (before/after) for undo.
        if (writeRoute || path === '/api/office/log') {
          if (path === '/api/office/log') {
            const keys = [...url.searchParams.keys()];
            const date = url.searchParams.get('date') || hstTodayString(now(), cfg.timezone);
            if (keys.some((k) => k !== 'date') || !validDate(date)) return note('bad_query', 400);
            const list = (await store.get(`officelog:${date}`)) || [];
            return json(200, { date, entries: Array.isArray(list) ? list : [] });
          }
          if (!cfg.officeWrites) return note('office_writes_off', 403);
          if (!ipAllow(`office:${netIp}`, 60)) return note('office_rate', 429);
          const todayHst = hstTodayString(now(), cfg.timezone);
          const logKey = `officelog:${todayHst}`;
          const prev = (await store.get(logKey)) || [];
          const entries = Array.isArray(prev) ? prev : [];
          const body = await readBody(req, 4096);
          if (path === '/api/office/undo') {
            const logId = typeof body.logId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.logId) ? body.logId : null;
            if (!logId || Object.keys(body).some((k) => k !== 'logId')) return note('bad_request', 400);
            const entry = entries.find((e) => e.id === logId);
            if (!entry || entry.result !== 'applied') return note('not_found', 404);
            if (entry.undoneAt) return json(200, { ok: true, duplicate: true, entry });
            const cur = await client.officeStudentFields(entry.studentId);
            const { fields, changed } = officeUndoFields(entry, cur);
            if (changed.length) return note('changed_since', 409);
            await client.patchOfficeStudent(entry.studentId, fields);
            entry.undoneAt = new Date(now()).toISOString();
            await store.set(logKey, entries);
            log(`200 POST /api/office/undo ${Object.keys(fields).length} fields`);
            return json(200, { ok: true, entry });
          }
          const sid = decodeURIComponent(path.split('/')[4] || '');
          const action = parseOfficeAction(body);
          if (!isRecId(sid) || !action) return note('bad_request', 400);
          const done = entries.find((e) => e.requestId === action.requestId && e.result === 'applied');
          if (done) return json(200, { ok: true, duplicate: true, entry: done });
          const cur = await client.officeStudentFields(sid);
          if (!cur) return note('not_found', 404);
          const before = officeBefore(cur);
          const fields = officePatchFields(before, action, { nowIso: new Date(now()).toISOString(), todayHst });
          const entry = { id: `ol_${crypto.randomBytes(9).toString('base64url')}`, at: new Date(now()).toISOString(), requestId: action.requestId, studentId: sid, by: action.by ?? null, before: Object.fromEntries(Object.keys(fields).map((k) => [k, before[k] ?? null])), after: fields, result: 'pending', test: cfg.isTestBase };
          entries.push(entry);
          await store.set(logKey, entries.slice(-500));
          try {
            await client.patchOfficeStudent(sid, fields);
            entry.result = 'applied';
          } catch (e) {
            entry.result = 'failed';
            entry.error = e?.code || 'error';
          }
          await store.set(logKey, entries.slice(-500));
          log(`${entry.result === 'applied' ? 200 : 502} POST /api/office/students/rec…/action ${Object.keys(fields).length} fields`);
          return entry.result === 'applied' ? json(200, { ok: true, entry }) : note('upstream_error', 502);
        }
        // v1.14.52 (CALAHR round 4, item 1): one batched guardians read for the Follow-ups list (up to 25 students), instead of
        // one request per card (116 cards = 116 requests, the main source of the 429s).
        if (path === '/api/office/guardians') {
          if (method !== 'GET') return note('method', 405);
          const keys = [...url.searchParams.keys()];
          const ids = (url.searchParams.get('ids') || '').split(',').filter(Boolean);
          if (keys.length !== 1 || keys[0] !== 'ids' || !ids.length || ids.length > 25 || !ids.every(isRecId)) return note('bad_query', 400);
          const uniq = [...new Set(ids)];
          let byStudent = {};
          if (typeof client.guardiansOfStudents === 'function') byStudent = await client.guardiansOfStudents(uniq);
          else for (const sid of uniq) {
            const g = await client.guardiansOfStudent(sid);
            byStudent[sid] = Array.isArray(g) ? { guardians: g, pronoun: null } : { guardians: g.guardians, pronoun: g.pronoun ?? null };
          }
          log(`200 GET /api/office/guardians ${uniq.length} students`);
          return json(200, { students: byStudent });
        }
        if (path === '/api/office/today') {
          const keys = [...url.searchParams.keys()];
          if (keys.length > 0) return note('bad_query', 400);
          const todayHst = hstTodayString(now(), cfg.timezone);
          const [stu, ntk] = await Promise.all([
            client.officeStudents(),
            client.notesToRenee().catch(() => ({ records: [], complete: false, failed: true })),
          ]);
          const items = stu.records.map((r) => officeItemOf(r, todayHst)).filter((x) => officeKeep(x, todayHst));
          const notes = ntk.records.map(noteToReneeOf).filter((n) => n.open);
          log(`200 GET /api/office/today ${items.length} people ${notes.length} notes`);
          return json(200, { today: todayHst, items, notes, complete: stu.complete && ntk.complete !== false, notesOk: !ntk.failed, writes: false });
        }
        const sid = decodeURIComponent(path.split('/')[4] || '');
        if (!isRecId(sid) || url.search) return note('bad_id', 400);
        const g = await client.guardiansOfStudent(sid);
        return json(200, Array.isArray(g) ? { guardians: g, pronoun: null } : { guardians: g.guardians, pronoun: g.pronoun ?? null });
      }

      // v1.8.0: GET /api/attendance/:id/guardians (coach only, read only): the student's guardian_1..3 names and
      // phones, for the Messages window (proposed texts go to every guardian).
      if (method === 'GET' && /^\/api\/attendance\/[^/]+\/guardians$/.test(path)) {
        const gid = decodeURIComponent(path.split('/')[3] || '');
        if (!isRecId(gid) || url.search) return note('bad_id', 400);
        if (!coachSession()) return note('no_coach_session', 403);
        const rec = await client.getRecord(gid);
        if (!rec) return note('not_found', 404);
        const sl = rec.fields?.[FIELDS.student];
        const sid = Array.isArray(sl) ? sl.map((x) => (typeof x === 'object' && x ? x.id : x)).find((x) => isRecId(x)) : null;
        if (!sid) return json(200, { guardians: [], pronoun: null });
        const g = await client.guardiansOfStudent(sid);
        return json(200, Array.isArray(g) ? { guardians: g, pronoun: null } : { guardians: g.guardians, pronoun: g.pronoun ?? null });
      }
      if (/^\/api\/attendance\/[^/]+\/guardians$/.test(path)) return note('method', 405);

      // v1.8.5: absence check-ins (coach only, read only). Body exactly { rowIds: [up to 40 record ids] }.
      if (path === '/api/absence/check') {
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        if (!ipAllow(`absence:${netIp}`, 10)) return note('absence_rate', 429);
        const body = await readBody(req, 4096);
        const ids = Array.isArray(body.rowIds) ? body.rowIds : null;
        if (!ids || !ids.length || ids.length > 40 || !ids.every((x) => isRecId(x)) || Object.keys(body).some((k) => k !== 'rowIds')) return note('bad_request', 400);
        const results = await checkAbsences({ client, cfg, rowIds: [...new Set(ids)], nowMs: now(), todayHst: hstTodayString(now(), cfg.timezone), fetchImpl, toE164: smsE164, cache: quoCache });
        return json(200, { results });
      }

      // v1.8.4: read-only Square prices for the Purchase window (cached 10 min). Never a write.
      if (path === '/api/store/prices') {
        if (method !== 'GET' || url.search) return note('bad_request', 400);
        // v1.14.112: priceList = may the app fall back to the studio price list (labelled "price list") for items Square did not price
        const pl = { priceList: !!cfg.priceList };
        const sq = await squareSource();
        return json(200, { live: sq.live, prices: sq.prices, ...pl });
      }

      // v1.8.3: is in-app sending on? (No key -> off; TEST with no allowlisted number -> off.) No numbers returned.
      const smsOn = () => cfg.parentSms && ((!!cfg.sms && (!cfg.isTestBase || cfg.sms.allowlist.length > 0)) || cfg.smsDryRun);
      if (path === '/api/sms/status') {
        if (method !== 'GET' || url.search) return note('bad_request', 400);
        // v1.14.4 (gap audit A8): ai = is ANTHROPIC_API_KEY set (yes/no only, never the key), so Ask AI says up front when it's not set up.
        return json(200, { enabled: smsOn(), testOnly: cfg.isTestBase, dryRun: !!cfg.smsDryRun && cfg.parentSms, ai: !!cfg.ai?.key });
      }
      // v1.8.3: POST /api/sms/send (coach only): ONE approved text to ONE number, from the studio Quo line.
      // Body exactly { to, text, requestId }. Same requestId again -> the first result, never a second text.
      // v1.8.3 core, shared by /api/sms/send and v1.9.0 /api/review/send: ONE text to ONE number from the
      // studio Quo line. Same requestId again -> the first result, never a second text. Returns [status, body, entry].
      // v1.14.16: a hoisted function so the bot routes above (queue export / charged) can use it too.
      async function sendThroughQuo({ to, text, requestId, confirmDuplicate, by }) {
        if (!cfg.parentSms) return [503, { error: 'sms_off', message: "Texting from the app isn't turned on for this site yet. Use Open in Quo or Copy text. Nothing was sent." }];
        if (!cfg.sms && cfg.smsDryRun) {
          // v1.12.x: TEST dry run. Nothing goes to Quo; the attempt is logged like a real send, marked dryRun.
          const at = new Date(now()).toISOString();
          const entry = { state: 'dry-run', fp: smsFingerprint(to, text), at, by, to, text, id: `DRYRUN_${requestId.slice(0, 12)}`, status: 'dry-run', test: true, dryRun: true };
          const dayKey = `smslog:${hstTodayString(now(), cfg.timezone)}`;
          const day = (await store.get(dayKey)) || [];
          await store.set(dayKey, [...(Array.isArray(day) ? day : []), entry].slice(-500));
          log(`200 POST ${path} to ${maskPhone(to)} dry-run by=${by}`);
          return [200, { id: entry.id, status: 'dry-run', sentAt: at, dryRun: true }, entry];
        }
        if (!cfg.sms) return [503, { error: 'sms_off', message: "Sending from the app isn't set up yet. Use Open in Quo or Copy text. Nothing was sent." }];
        if (cfg.isTestBase && !cfg.sms.allowlist.includes(to))
          return [403, { error: 'not_allowed_on_test', message: 'TEST site: texts can only go to the test number on the allowlist. Nothing was sent.' }];
        const fp = smsFingerprint(to, text);
        const key = `sms:${requestId}`;
        const prior = await store.get(key);
        if (prior && prior.fp !== fp) return [409, { error: 'request_changed', message: 'This text changed after an earlier send attempt. Tap Send again to send the new text.' }];
        if (prior && prior.state === 'sent') return [200, { id: prior.id, status: prior.status, sentAt: prior.at, repeat: true }, prior];
        if (prior && prior.state === 'pending')
          return [409, { error: 'maybe_sent', message: 'An earlier try may already have sent this text. Check Quo before sending it again, then Mark as sent if it went out.' }];
        // Same number and same words in the last 24 hours (another iPad, a second card) -> ask first.
        const dupKey = `smsdup:${fp}`;
        const dup = await store.get(dupKey);
        if (!confirmDuplicate && dup && now() - dup.t < 24 * 3600_000)
          return [409, { error: 'duplicate', message: 'This exact text already went to this number in the last 24 hours. Send it again anyway?' }];
        // Mark the attempt BEFORE calling Quo: if the answer is lost, a retry is refused instead of texting twice.
        await store.set(key, { state: 'pending', fp, at: new Date(now()).toISOString(), by });
        const out = await quoSend(cfg.sms, to, text, fetchImpl);
        const masked = maskPhone(to);
        if (!out.ok && out.status === 0) {
          log(`503 POST ${path} to ${masked} quo no answer`);
          return [503, { error: 'maybe_sent', message: 'No answer from Quo: this text may or may not have been sent. Check Quo before sending it again.' }];
        }
        if (!out.ok) {
          await store.set(key, { state: 'failed', fp });
          log(`502 POST ${path} to ${masked} quo ${out.status}`);
          return [502, { error: 'quo_failed', message: `Quo refused the text (error ${out.status}). Nothing was sent.` }];
        }
        const at = new Date(now()).toISOString();
        const entry = { state: 'sent', fp, at, by, to, text, id: out.id, status: out.state, test: cfg.isTestBase };
        await store.set(key, entry);
        await store.set(dupKey, { t: now() });
        const dayKey = `smslog:${hstTodayString(now(), cfg.timezone)}`;
        const day = (await store.get(dayKey)) || [];
        await store.set(dayKey, [...(Array.isArray(day) ? day : []), entry].slice(-500));
        log(`201 POST ${path} to ${masked} id=${out.id ?? '?'} by=${by}`);
        return [201, { id: out.id, status: out.state, sentAt: at }, entry];
      }

      if (path === '/api/sms/send') {
        if (method !== 'POST') return note('method', 405);
        const coach = coachSession();
        if (!coach) return note('no_coach_session', 403);
        if (!ipAllow(`sms:${netIp}`, 10)) return note('sms_rate', 429);
        const body = await readBody(req, 4096);
        const to = smsE164(body.to);
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.requestId) ? body.requestId : null;
        const confirmDuplicate = body.confirmDuplicate === true;
        if (!to || !text || text.length > 1600 || !requestId || Object.keys(body).some((k) => !['to', 'text', 'requestId', 'confirmDuplicate'].includes(k))) return note('bad_request', 400);
        // v1.12.x (Gabe t267u): anything that SENDS needs the coach's personal PIN. The shared coach PIN can't send.
        if (!(await reviewerSession())) return json(403, { error: 'personal_pin_required', message: 'Sending needs your personal coach passcode. Nothing was sent.' });
        const [st, out] = await sendThroughQuo({ to, text, requestId, confirmDuplicate, by: coach.r });
        return json(st, out);
      }

      // ---------- v1.9.0: end-of-day review with PERSONAL reviewer PINs ----------
      // Who can review (names only; never hashes). Empty list = personal PINs not set up yet.
      if (path === '/api/review/reviewers') {
        if (method !== 'GET' || url.search) return note('bad_request', 400);
        const { list } = await effectiveCoaches(cfg, store, parsePinHash);
        return json(200, { reviewers: list.map((r) => ({ key: r.key, label: reviewerLabel(r), title: r.title, first: r.first, head: isHeadCoach(r) })), smsEnabled: smsOn(), testOnly: cfg.isTestBase, dryRun: !!cfg.smsDryRun && cfg.parentSms });
      }
      // POST { reviewer, pin } -> a 30-minute reviewer session for that ONE person. Same lockout as the other PINs.
      if (path === '/api/review/auth') {
        if (method !== 'POST') return note('method', 405);
        if (!ipAllow(`auth:${netIp}`, IP_LIMIT.authPerMinute)) return note('auth_rate', 429);
        if (await lockout.locked(ip)) return lockedReply();
        const body = await readBody(req);
        const key = typeof body.reviewer === 'string' ? body.reviewer : '';
        if (Object.keys(body).some((k) => k !== 'reviewer' && k !== 'pin' && k !== 'phone' && k !== 'remember' && k !== 'clockAction')) return note('bad_request', 400);
        if (body.clockAction !== undefined && !['in', 'out', 'identify'].includes(body.clockAction)) return note('bad_request', 400);
        if (body.phone !== undefined && body.phone !== true) return note('bad_request', 400);
        if (body.remember !== undefined && (body.remember !== true || body.phone !== true)) return note('bad_request', 400);
        const eff = await effectiveCoaches(cfg, store, parsePinHash);
        const who = eff.list.find((r) => r.key === key);
        // v1.14.38 (review R3): the per-coach count applies here too
        const aw = who ? await lockout.accountWait(who.key) : 0;
        if (aw > 0) return json(429, lockedBody(aw, 'coach'));
        const ok = verifyPin(isDigitPin(body.pin) ? body.pin : 'x', who && isDigitPin(body.pin) ? eff.pins[who.key] : null); // always runs scrypt; v1.14.37 numbers only
        if (!who || !ok) {
          await lockout.fail(ip);
          if (who) await lockout.accountFail(who.key);
          return note('bad_pin', 401);
        }
        // A temporary PIN opens no session and must not clear refused change attempts.
        if (who.mustChange) return json(409, { error: 'must_change', message: 'Your PIN was reset by the head coach. Choose a new one first (Change my PIN).' });
        await lockout.success(ip);
        await lockout.accountSuccess(who.key);
        const s2 = signSession({ role: 'reviewer', gymId: cfg.gymId, now: now(), sub: who.key, tz: cfg.timezone }, cfg.secret);
        log(`200 POST /api/review/auth reviewer=${who.key}`);
        const defaultPin = String(body.pin ?? '').toLowerCase() === String(who.first).toLowerCase().replace(/[^a-z]/g, '').slice(0, 4);
        // v1.14.64 / v1.14.65 (MIMA_CLOCK_V2 ON in LIVE): a clock identify (in, out, correct a
        // time, open a clock notification) opens no Coach-mode session, no trust and no sign-in reminder, on every site: it only
        // proves who is clocking, so Coach Mode on the device stays exactly as it was.
        const clockOnly = body.clockAction !== undefined;
        if (cfg.clockV2 && !clockOnly) await notifications.reminder(who, defaultPin, cfg.suggestPinChange);
        const clockNotice = body.phone === true && !body.clockAction ? await payrollRoutes.signIn(who) : null;
        // v1.14.2 (Gabe t314u): only coaches use the phone app, so a phone signs in ONCE with the coach's own PIN. { phone: true }
        // also returns a Coach-mode session that carries the coach (sub), instead of asking for the shared coach PIN as well.
        const coach = body.phone === true && !clockOnly ? signSession({ role: 'coach', gymId: cfg.gymId, now: now(), sub: who.key, tz: cfg.timezone }, cfg.secret) : null;
        if (coach) log(`200 POST /api/review/auth phone coach=${who.key}`);
        // v1.14.13 (Gabe): { phone: true, remember: true } -> a coach trust token: this phone remembers the coach, never asks again.
        const coachTrust = coach && body.remember === true ? await trust.issue('coach', who.key) : null;
        return json(200, { token: s2.token, expiresAt: s2.expiresAt, defaultPin, clockNotice, reviewer: { key: who.key, label: reviewerLabel(who), title: who.title, first: who.first, head: isHeadCoach(who) }, ...(coach ? { coach: { token: coach.token, role: 'coach', gymId: cfg.gymId, expiresAt: coach.expiresAt } } : {}), ...(coachTrust ? { coachTrust } : {}) });
      }
      // POST { to, text, requestId, kind, originalText?, approvedAt, confirmDuplicate? } with X-Reviewer-Token.
      // The server adds the reviewer's signature itself, sends ONE text, and writes the audit log (also failures).
      if (path === '/api/review/send') {
        if (method !== 'POST') return note('method', 405);
        const rev = await reviewerSession();
        if (!rev) return note('no_reviewer_session', 403);
        if (!ipAllow(`sms:${netIp}`, 20)) return note('sms_rate', 429);
        const body = await readBody(req, 8192);
        const allowedKeys = ['to', 'text', 'requestId', 'kind', 'originalText', 'approvedAt', 'confirmDuplicate', 'student', 'handEdited'];
        const to = smsE164(body.to);
        const draft = typeof body.text === 'string' ? body.text.trim() : '';
        const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(body.requestId) ? body.requestId : null;
        const kind = typeof body.kind === 'string' && /^[a-z-]{3,30}$/.test(body.kind) ? body.kind : null;
        const original = typeof body.originalText === 'string' ? body.originalText.slice(0, 1600) : null;
        const approvedAt = typeof body.approvedAt === 'string' && body.approvedAt.length <= 40 ? body.approvedAt : null;
        const student = typeof body.student === 'string' ? body.student.slice(0, 80) : null;
        if (!to || !draft || draft.length > 1500 || !requestId || !kind || !approvedAt || Object.keys(body).some((k) => !allowedKeys.includes(k))) return note('bad_request', 400);
        if (body.handEdited !== undefined && typeof body.handEdited !== 'boolean') return note('bad_request', 400);
        // v1.14.65: { handEdited: true } = the coach rewrote it by hand: signed without the AI note.
        const finalText = signReviewedText(draft, rev.who, cfg.voice, kind, body.handEdited === true);
        const [st, out, entry] = await sendThroughQuo({ to, text: finalText, requestId, confirmDuplicate: body.confirmDuplicate === true, by: `reviewer:${rev.who.key}` });
        const audit = {
          at: new Date(now()).toISOString(),
          reviewer: rev.who.key,
          reviewerLabel: reviewerLabel(rev.who),
          kind,
          student,
          to: maskPhone(to),
          approvedAt,
          edited: original != null && original.trim() !== draft,
          originalText: original,
          finalText,
          result: st === 201 || st === 200 ? 'sent' : out.error || 'failed',
          quoId: entry?.id ?? null,
          quoStatus: entry?.status ?? null,
          requestId,
          test: cfg.isTestBase,
        };
        const logKey = `reviewlog:${hstTodayString(now(), cfg.timezone)}`;
        const prevLog = (await store.get(logKey)) || [];
        await store.set(logKey, [...(Array.isArray(prevLog) ? prevLog : []), audit].slice(-500));
        return json(st, st < 300 ? { ...out, finalText, reviewer: audit.reviewerLabel } : out);
      }
      // GET ?date=YYYY-MM-DD: the day's review audit log (reviewer session or coach/admin session). Numbers masked.
      if (path === '/api/review/log') {
        if (method !== 'GET') return note('method', 405);
        if (!(await reviewerSession()) && !coachSession()) return note('no_reviewer_session', 403);
        const keys = [...url.searchParams.keys()];
        const date = url.searchParams.get('date') || hstTodayString(now(), cfg.timezone);
        if (keys.some((k) => k !== 'date') || !validDate(date)) return note('bad_query', 400);
        const list = (await store.get(`reviewlog:${date}`)) || [];
        return json(200, { date, entries: Array.isArray(list) ? list : [] });
      }

      // ---------- v1.12.x (Gabe t266u): coach notes writable ----------
      // GET  /api/attendance/:id/notes  (coach session): this row's in-class notes, the student's file notes, admin notes (read only).
      // POST /api/attendance/:id/notes  (coach session; X-Reviewer-Token optional = the coach's name) { scope: 'row'|'student', text, requestId }
      //   Adds ONE entry on top of ONE free-text notes field (by field ID); the old text stays underneath, unchanged.
      if (/^\/api\/attendance\/[^/]+\/notes$/.test(path)) {
        if (method !== 'GET' && method !== 'POST') return note('method', 405);
        if (!cfg.coachNotes) return note('coach_notes_off', 404);
        const nid = decodeURIComponent(path.split('/')[3] || '');
        if (!isRecId(nid) || url.search) return note('bad_id', 400);
        const c = coachSession();
        if (!c) return note('no_coach_session', 403);
        if (method === 'GET') {
          const n = await client.getNotes(nid);
          return json(200, { ...n, writable: true });
        }
        if (!ipAllow(`notes:${netIp}`, 30)) return note('notes_rate', 429);
        const v = noteFromBody(await readBody(req, 4096));
        if (!v.ok) return json(400, { error: v.error, message: NOTE_ERROR_TEXT[v.error] || 'error' });
        const doneKey = `note:${v.requestId}`;
        const done = await store.get(doneKey);
        if (done) return json(200, { ...done.result, repeat: true }); // a retry never adds the note twice
        const rev = await reviewerSession();
        const who = rev ? reviewerLabel(rev.who) : c.r === 'admin' ? 'Admin' : 'Coach';
        const cur = await client.getNotes(nid);
        const target = v.scope === 'student' ? cur.studentId : nid;
        if (!target) return json(400, { error: 'no_student', message: NOTE_ERROR_TEXT.no_student });
        const old = v.scope === 'student' ? cur.studentNotes || '' : cur.rowNotes || '';
        if (old.length > NOTE_FIELD_MAX) return json(409, { error: 'field_full', message: NOTE_ERROR_TEXT.field_full });
        const entry = noteEntry(v.text, who, now(), cfg.timezone);
        const saved = await client.writeNote(v.scope, target, prependNote(old, entry));
        const result = { ok: true, scope: v.scope, entry, notes: saved, by: who, personal: !!rev };
        await store.set(doneKey, { at: now(), result });
        log(`200 POST /api/attendance/rec…/notes ${v.scope} by=${rev ? rev.who.key : c.r}`);
        return json(200, result);
      }

      // ---------- v1.12.x (Gabe t267u): in-app feedback (personal PIN) ----------
      // POST { text, kind?, screen?, appVersion?, screenshot?, requestId } with X-Reviewer-Token. GET = my last 10.
      if (path === '/api/feedback') {
        if (method !== 'GET' && method !== 'POST') return note('method', 405);
        const rev = await reviewerSession();
        if (!rev) return json(403, { error: 'personal_pin_required', message: 'Feedback needs your personal coach passcode.' });
        if (method === 'GET') return json(200, { items: await feedbackRoutes.mine(rev.who.key) });
        if (!ipAllow(`feedback:${netIp}`, 20)) return note('feedback_rate', 429);
        const v = feedbackFromBody(await readBody(req, 800_000));
        if (!v.ok) return json(400, { error: v.error, message: v.error === 'bad_screenshot' ? 'That screenshot is too big or not a picture. Send without it.' : 'Type your feedback first.' });
        const r = await feedbackRoutes.add(v.item, { key: rev.who.key, label: reviewerLabel(rev.who), head: isHeadCoach(rev.who) });
        log(`${r.status} POST /api/feedback by=${rev.who.key}${v.item.screenshot ? ' +shot' : ''}`);
        return json(r.status, r.body);
      }

      // ---------- v1.13.0 (Gabe t278u): coach clock-in / My hours (records time and computes pay only) ----------
      // One safe summary for the shared iPad; details ONLY for the authenticated coach.
      if (path === '/api/notifications') {
        if (!cfg.clockV2) return note('clock_v2_off', 404);
        if (method !== 'GET' || [...url.searchParams.keys()].some((k) => k !== 'mine')) return note('bad_request', 400);
        if (!coachSession()) return note('no_coach_session', 403);
        await payrollRoutes.endOfNight(); // on-launch / resume backup, same rule as the scheduled job
        if (url.searchParams.has('mine')) {
          const rev = await reviewerSession();
          if (!rev) return note('personal_pin_required', 403);
          return json(200, { items: await notifications.mine(rev.who.key, cfg.suggestPinChange) });
        }
        const { list } = await effectiveCoaches(cfg, store, parsePinHash);
        return json(200, { items: await notifications.summary(list, cfg.suggestPinChange) });
      }
      // Contractor app part 3 (MIMA_CONTRACTOR_APP, TEST on / LIVE off): read-only pay history across past months & weeks.
      // Own data only (personal passcode). Reuses the payroll ledger's own per-shift numbers; never writes or sends anything.
      if (path === '/api/contractor/pay-history') {
        if (!cfg.contractorApp) return note('contractor_app_off', 404);
        if (!cfg.payrollClock) return note('payroll_off', 404);
        if (method !== 'GET') return note('method', 405);
        if ([...url.searchParams.keys()].some((k) => k !== 'year')) return note('bad_query', 400);
        const rev = await reviewerSession();
        if (!rev?.who) return json(403, { error: 'personal_pin_required', message: 'Your pay history needs your personal coach passcode.' });
        const r = await contractorPayHistory.forCoach(rev.who, url.searchParams.get('year'));
        if (r.status !== 200) return note(r.error, r.status);
        return json(200, r.body);
      }
      // Contractor app part 4 (MIMA_CONTRACTOR_APP, TEST on / LIVE off): a coach's own upcoming classes & weekly schedule.
      // Own data only (personal passcode). Strictly read-only: never writes Airtable/Blobs or reads contacts/attendance_code.
      if (path === '/api/contractor/classes') {
        if (!cfg.contractorApp) return note('contractor_app_off', 404);
        if (method !== 'GET') return note('method', 405);
        if (url.search) return note('bad_query', 400);
        const rev = await reviewerSession();
        if (!rev?.who) return json(403, { error: 'personal_pin_required', message: 'Your classes need your personal coach passcode.' });
        const r = await contractorClasses.forCoach(rev.who);
        if (r.status !== 200) return note(r.error, r.status);
        return json(200, r.body);
      }
      // v1.14.121 (MIMA_CONTRACTOR_APP, TEST on / LIVE off): the contractor paperwork checklist. A coach ticks their OWN items with
      // their personal passcode; the Admin session sees everyone's ticks. Only done / not-done + date is stored (no documents, no
      // tax or bank details). Nothing is sent anywhere.
      if (path === '/api/contractor/paperwork' || path === '/api/contractor/paperwork/all') {
        if (!cfg.contractorApp) return note('contractor_app_off', 404);
        if (url.search) return note('bad_query', 400);
        if (path === '/api/contractor/paperwork/all') {
          if (method !== 'GET') return note('method', 405);
          const c = coachSession();
          if (!c || c.r !== 'admin') return note('no_admin_session', 403);
          const { list } = await sessionGuard.effective();
          return json(200, await contractorPaperwork.all(list));
        }
        const rev = await reviewerSession();
        if (!rev?.who) return json(403, { error: 'personal_pin_required', message: 'Your paperwork needs your personal coach passcode.' });
        if (method === 'GET') return json(200, { items: contractorPaperwork.items, mine: await contractorPaperwork.mine(rev.who.key) });
        if (method !== 'POST') return note('method', 405);
        if (!ipAllow(`paperwork:${netIp}`, 60)) return note('paperwork_rate', 429);
        const r = await contractorPaperwork.mark(rev.who.key, await readBody(req), rev.who.first || rev.who.key);
        if (r.status !== 200) return json(r.status, { error: r.error, message: 'Pick one item and done true or false.' });
        log(`200 POST /api/contractor/paperwork by=${rev.who.key}`);
        return json(200, r.body);
      }
      // v1.14.126 (MIMA_CONTRACTOR_APP): time off. A coach writes their OWN dates + a short note (personal passcode); the Admin
      // session sees everyone's upcoming time off. A written note only: nothing is sent, approved or written to Airtable.
      if (path === '/api/contractor/timeoff' || path === '/api/contractor/timeoff/all') {
        if (!cfg.contractorApp) return note('contractor_app_off', 404);
        if (url.search) return note('bad_query', 400);
        if (path === '/api/contractor/timeoff/all') {
          if (method !== 'GET') return note('method', 405);
          const c = coachSession();
          if (!c || c.r !== 'admin') return note('no_admin_session', 403);
          const { list } = await sessionGuard.effective();
          return json(200, await contractorTimeOff.upcoming(list));
        }
        const rev = await reviewerSession();
        if (!rev?.who) return json(403, { error: 'personal_pin_required', message: 'Time off needs your personal coach passcode.' });
        if (method === 'GET') return json(200, { items: await contractorTimeOff.mine(rev.who.key) });
        if (method !== 'POST') return note('method', 405);
        if (!ipAllow(`timeoff:${netIp}`, 60)) return note('timeoff_rate', 429);
        const r = await contractorTimeOff.write(rev.who.key, await readBody(req));
        const words = { bad_dates: 'Pick a first and last day, today or later (up to 120 days long).', too_many: 'Too many time-off notes saved. Ask Gabe.', not_found: 'That note is gone.' };
        if (r.status !== 200) return json(r.status, { error: r.error, message: words[r.error] || 'Pick the dates and try again.' });
        log(`200 POST /api/contractor/timeoff by=${rev.who.key}`);
        return json(200, r.body);
      }
      // me/clock: the coach's PERSONAL PIN session (X-Reviewer-Token). admin: Admin session. Rates never go anywhere else.
      if (path === '/api/payroll/me' || path === '/api/payroll/clock' || path === '/api/payroll/admin') {
        if (!cfg.payrollClock) return note('payroll_off', 404);
        const fail = (r) => {
          log(`${r.status} ${method} ${path} ${r.error}`);
          return json(r.status, { error: r.error, message: PAYROLL_ERROR_TEXT[r.error] || 'error' });
        };
        if (path === '/api/payroll/admin') {
          if (method !== 'GET' && method !== 'POST') return note('method', 405);
          const c = coachSession();
          if (!c || c.r !== 'admin') return note('no_admin_session', 403);
          if (method === 'GET') {
            const keys = [...url.searchParams.keys()];
            if (keys.some((k) => k !== 'month')) return note('bad_query', 400);
            return json(200, await payrollRoutes.adminView(url.searchParams.get('month')));
          }
          if (await lockout.locked(ip)) return lockedReply();
          const r = await payrollRoutes.admin(await readBody(req), { ip, actor: typeof c.s === 'string' ? c.s : 'admin' });
          if (r.status !== 200) return fail(r);
          log(`200 POST /api/payroll/admin`);
          return json(200, r.body);
        }
        const rev = await reviewerSession();
        if (!rev) return json(403, { error: 'personal_pin_required', message: 'Clock-in and My hours need your personal coach passcode.' });
        if (path === '/api/payroll/me') {
          if (method !== 'GET') return note('method', 405);
          if ([...url.searchParams.keys()].some((k) => k !== 'month')) return note('bad_query', 400);
          // v1.14.120: contractorApp tells My hours to show the weekly Statement tab (MIMA_CONTRACTOR_APP, TEST on / LIVE off).
          return json(200, { ...(await payrollRoutes.me(rev.who, url.searchParams.get('month'))), contractorApp: !!cfg.contractorApp });
        }
        if (method !== 'POST') return note('method', 405);
        if (!ipAllow(`payroll:${netIp}`, 60)) return note('payroll_rate', 429);
        const r = await payrollRoutes.clock(rev.who, await readBody(req));
        if (r.status !== 200) return fail(r);
        log(`200 POST /api/payroll/clock by=${rev.who.key}`);
        return json(200, r.body);
      }

      // ---------- v1.12.4 (Gabe t274u + t275u): purchases = RECORD ONLY; "Charge" = a consent text, Spark bills after YES ----------
      const pc = cfg.purchase;
      const priceOf = async () => {
        const sqPrices = (await squareSource()).prices; // READ-ONLY catalog prices (v1.8.4), cached (v1.14.132)
        return (item) => (item.squareId ? (Number.isInteger(sqPrices[item.squareId]) ? sqPrices[item.squareId] : null) : Number.isInteger(item.priceCents) ? item.priceCents : null);
      };
      const today = () => hstTodayString(now(), cfg.timezone);
      const smsReady = () => !!cfg.parentSms && (!!cfg.sms || !!cfg.smsDryRun);
      if (path === '/api/store/config') {
        if (method !== 'GET' || url.search) return note('bad_request', 400);
        if (!coachSession()) return note('no_coach_session', 403);
        const p = await priceOf();
        const on = pc.mode !== 'off';
        return json(200, {
          enabled: on,
          mode: pc.mode,
          methods: { paid: on, venmo: on, charge: on && smsReady() },
          maxCents: pc.maxCents,
          today: today(),
          items: SALE_ITEMS.filter((i) => !i.pending).map((i) => ({ key: i.key, name: i.name, priceCents: p(i) })),
        });
      }
      // POST { itemKey, discountCents, studentFirst, parentFirst, soldOn? } -> { text }: Gabe's default consent wording (coach edits it).
      if (path === '/api/store/consent/template') {
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        if (pc.mode === 'off') return json(404, { error: 'purchases_off', message: SALE_ERROR_TEXT.purchases_off });
        const body = await readBody(req, 2048);
        const item = SALE_ITEMS.find((i) => i.key === body.itemKey && !i.pending);
        const p = await priceOf();
        const list = item ? p(item) : null;
        const d = Number.isInteger(body.discountCents) ? body.discountCents : 0;
        if (!item || !Number.isInteger(list) || d < 0 || d > list || Object.keys(body).some((k) => !['itemKey', 'discountCents', 'studentFirst', 'parentFirst', 'soldOn'].includes(k))) return note('bad_request', 400);
        const str = (v) => (typeof v === 'string' ? v.trim().slice(0, 40) : '');
        const soldOn = typeof body.soldOn === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.soldOn) ? body.soldOn : today();
        return json(200, { text: consentTemplate({ parentFirst: str(body.parentFirst), studentFirst: str(body.studentFirst), item, listCents: list, discountCents: d, soldOn, today: today() }) });
      }
      if (path === '/api/store/sale') {
        if (method !== 'POST') return note('method', 405);
        const c = coachSession();
        if (!c) return note('no_coach_session', 403);
        if (pc.mode === 'off') return json(404, { error: 'purchases_off', message: SALE_ERROR_TEXT.purchases_off });
        const rev = await reviewerSession();
        if (!rev) return json(403, { error: 'personal_pin_required', message: 'Recording a sale needs your personal coach passcode. Nothing was recorded.' });
        if (!ipAllow(`store:${netIp}`, 20)) return note('store_rate', 429);
        const p = await priceOf();
        const v = saleFromBody(await readBody(req, 6144), { items: SALE_ITEMS, priceOf: p, maxCents: pc.maxCents, today: today() });
        if (!v.ok) return json(v.error === 'price_changed' ? 409 : 400, { error: v.error, message: SALE_ERROR_TEXT[v.error] || 'error', ...(v.totalCents != null ? { totalCents: v.totalCents } : {}) });
        const sale = v.sale;
        const doneKey = `sale:${sale.requestId}`;
        const prior = await store.get(doneKey);
        if (prior && prior.state === 'done') return json(200, { ...prior.result, repeat: true });
        if (prior && prior.state === 'pending') return json(409, { error: 'maybe_sent', message: 'An earlier try may already have sent the consent text. Check the sales list (and Quo) before trying again.' });
        const coachLabel = reviewerLabel(rev.who);
        const at = new Date(now()).toISOString();
        let payerPhone = null;
        if (sale.method === 'charge') {
          if (!smsReady()) return json(503, { error: 'sms_off', message: SALE_ERROR_TEXT.sms_off });
          payerPhone = smsE164(sale.payerPhone);
          const g = await client.guardiansOfStudent(sale.studentId).catch(() => null);
          const phones = (Array.isArray(g) ? g : g?.guardians || []).map((x) => smsE164(x.phone)).filter(Boolean);
          if (!payerPhone || !phones.includes(payerPhone)) return json(400, { error: 'payer_not_guardian', message: SALE_ERROR_TEXT.payer_not_guardian });
          // One open consent per number: a "yes" must point at exactly one sale.
          const open = (await store.get(SALES_OPEN_KEY)) || [];
          for (const id of Array.isArray(open) ? open : []) {
            const r = await store.get(saleKey(id));
            if (r && r.payerPhone === payerPhone && r.consent?.status === 'pending') return json(409, { error: 'open_sale_same_phone', message: SALE_ERROR_TEXT.open_sale_same_phone });
          }
        }
        const id = newSaleId();
        const rec = {
          id,
          requestId: sale.requestId,
          at,
          soldOn: sale.soldOn,
          by: rev.who.key,
          byLabel: coachLabel,
          fromHeadCoach: isHeadCoach(rev.who),
          studentId: sale.studentId,
          studentName: sale.studentName,
          rowId: sale.rowId,
          item: sale.item.name,
          itemKey: sale.item.key,
          listCents: sale.listCents,
          discountCents: sale.discountCents,
          totalCents: sale.totalCents,
          method: sale.method,
          paidKind: sale.paidKind,
          note: sale.note,
          payerName: sale.payerName,
          payerPhone,
          billing: sale.method === 'charge' ? 'awaiting-consent' : sale.method === 'venmo' ? 'venmo' : 'paid',
          consent: { status: 'none' },
          test: cfg.isTestBase,
        };
        if (sale.method === 'charge') {
          await store.set(doneKey, { state: 'pending', at });
          const finalText = signReviewedText(sale.consentText, rev.who, cfg.voice);
          const [st, out, entry] = await sendThroughQuo({ to: payerPhone, text: finalText, requestId: `consent_${sale.requestId}`.slice(0, 64), confirmDuplicate: sale.confirmDuplicate, by: `reviewer:${rev.who.key}` });
          const ok = st === 200 || st === 201;
          const logKey = `reviewlog:${hstTodayString(now(), cfg.timezone)}`;
          const prevLog = (await store.get(logKey)) || [];
          await store.set(logKey, [...(Array.isArray(prevLog) ? prevLog : []), { at, reviewer: rev.who.key, reviewerLabel: coachLabel, kind: 'purchase-consent', student: sale.studentName, to: maskPhone(payerPhone), approvedAt: at, edited: null, originalText: null, finalText, result: ok ? (out.dryRun ? 'dry-run' : 'sent') : out.error || 'failed', quoId: entry?.id ?? null, quoStatus: entry?.status ?? null, requestId: sale.requestId, saleId: id, test: cfg.isTestBase }].slice(-500));
          if (!ok && out.error !== 'maybe_sent') {
            await store.delete?.(doneKey);
            if (!store.delete) await store.set(doneKey, { state: 'failed', at });
            log(`${st} POST /api/store/sale charge consent not sent ${out.error}`);
            return json(st, { ...out, message: `${out.message || 'The consent text was not sent.'} Nothing was recorded.` });
          }
          rec.consent = { status: ok ? 'pending' : 'needs-review', sentAt: at, text: finalText, quoId: entry?.id ?? null, dryRun: !!out.dryRun };
          await store.set(saleKey(id), rec);
          if (ok) {
            const open = (await store.get(SALES_OPEN_KEY)) || [];
            await store.set(SALES_OPEN_KEY, [...(Array.isArray(open) ? open : []), id].slice(-500));
          } else await applyConsent(store, rec, 'other', { at, by: 'quo-no-answer' });
        } else await store.set(saleKey(id), rec);
        const dayKey = `salelog:${sale.soldOn}`;
        const day = (await store.get(dayKey)) || [];
        await store.set(dayKey, [...(Array.isArray(day) ? day.filter((x) => typeof x === 'string') : []), id].slice(-500));
        const result = { ok: true, sale: publicSale(await store.get(saleKey(id))) };
        await store.set(doneKey, { state: 'done', result });
        log(`201 POST /api/store/sale ${sale.method} ${usd2(sale.totalCents)} by=${rev.who.key}${sale.method === 'charge' ? ` consent=${rec.consent.status}` : ''}`);
        return json(201, result);
      }
      // GET ?date=YYYY-MM-DD (that day's sales) or ?scope=open (consent texts waiting, and ones a person must look at).
      if (path === '/api/store/sales') {
        if (method !== 'GET') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        const keys = [...url.searchParams.keys()];
        if (keys.some((k) => k !== 'date' && k !== 'scope')) return note('bad_query', 400);
        if (url.searchParams.get('scope') === 'open') {
          const open = (await store.get(SALES_OPEN_KEY)) || [];
          const flags = ((await store.get(CONSENT_FLAGS_BUCKET)) || []).filter((f) => !f.resolved);
          const owner = (await store.get(OWNER_OPEN_KEY)) || []; // v1.14.16: consented, waiting for Gabe's OK by text
          const ids = [...new Set([...(Array.isArray(open) ? open : []), ...(Array.isArray(owner) ? owner : []), ...flags.map((f) => f.id)])];
          const sales = [];
          for (const id of ids) {
            const r = await store.get(saleKey(id));
            if (r) sales.push(publicSale(r));
          }
          return json(200, { scope: 'open', sales });
        }
        const date = url.searchParams.get('date') || today();
        if (!validDate(date)) return note('bad_query', 400);
        const list = (await store.get(`salelog:${date}`)) || [];
        const sales = [];
        for (const id of Array.isArray(list) ? list : []) {
          if (typeof id !== 'string') continue; // v1.12.1 mock entries (TEST only) are not sale records
          const r = await store.get(saleKey(id));
          if (r) sales.push(publicSale(r));
        }
        return json(200, { date, sales });
      }
      // POST {}: read Quo (read only) for replies to open consent texts. The app calls this while the sales list is open.
      if (path === '/api/store/consent/check') {
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        if (pc.mode === 'off') return json(404, { error: 'purchases_off', message: SALE_ERROR_TEXT.purchases_off });
        if (!ipAllow(`consent:${netIp}`, 12)) return note('consent_rate', 429);
        const out = await checkConsents({ store, sms: cfg.sms, fetchImpl, now, quoRecent, cache: quoCache, mode: await consentMode() });
        const owner = await ownerFlow();
        out.owner = { sent: owner.sent.length, approved: owner.approved.length, held: owner.held.length, quo: owner.quo };
        for (const id of [...owner.sent, ...owner.approved, ...owner.held]) if (!out.changed.includes(id)) out.changed.push(id);
        const sales = [];
        for (const id of out.changed) {
          const r = await store.get(saleKey(id));
          if (r) sales.push(publicSale(r));
        }
        log(`200 POST /api/store/consent/check open=${out.checked} changed=${out.changed.length} quo=${out.quo}`);
        return json(200, { ...out, sales });
      }
      // POST { saleId, decision: 'yes'|'no'|'expired' } (personal PIN): a coach / Renee decides a flagged or waiting consent after
      // reading the reply in Quo. 'yes' puts it in the Spark queue (Spark still waits for Gabe's OK to charge).
      if (path === '/api/store/consent/resolve') {
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        if (pc.mode === 'off') return json(404, { error: 'purchases_off', message: SALE_ERROR_TEXT.purchases_off });
        const rev = await reviewerSession();
        if (!rev) return json(403, { error: 'personal_pin_required', message: 'Deciding a reply needs your personal coach passcode.' });
        const body = await readBody(req, 1024);
        const id = typeof body.saleId === 'string' && /^sale_[A-Za-z0-9_-]{6,30}$/.test(body.saleId) ? body.saleId : null;
        const decision = ['yes', 'no', 'expired'].includes(body.decision) ? body.decision : null;
        if (!id || !decision || Object.keys(body).some((k) => k !== 'saleId' && k !== 'decision')) return note('bad_request', 400);
        const rec = await store.get(saleKey(id));
        if (!rec || rec.method !== 'charge') return note('not_found', 404);
        if (!['pending', 'needs-review'].includes(rec.consent?.status)) return json(409, { error: 'already_decided', message: 'That reply was already decided.' });
        const at = new Date(now()).toISOString();
        const by = `person:${rev.who.key}`;
        let next;
        if (decision === 'expired') {
          next = { ...rec, consent: { ...rec.consent, status: 'expired', decidedAt: at, decidedBy: by } };
          await store.set(saleKey(id), next);
          const open = (await store.get(SALES_OPEN_KEY)) || [];
          await store.set(SALES_OPEN_KEY, (Array.isArray(open) ? open : []).filter((x) => x !== id));
        } else next = await applyConsent(store, rec, decision, { at, by, mode: await consentMode() });
        const flags = (await store.get(CONSENT_FLAGS_BUCKET)) || [];
        await store.set(CONSENT_FLAGS_BUCKET, (Array.isArray(flags) ? flags : []).map((f) => (f.id === id ? { ...f, resolved: true, resolvedBy: reviewerLabel(rev.who), resolvedAt: at } : f)));
        if (decision === 'yes') {
          await ownerFlow({ read: false }); // Gabe's approval text goes out now; his reply is read on the next check
          next = (await store.get(saleKey(id))) || next;
        }
        log(`200 POST /api/store/consent/resolve ${decision} by=${rev.who.key}`);
        return json(200, { ok: true, sale: publicSale(next) });
      }
      // TEST site only: pretend the parent replied (there is no real parent on TEST). POST { saleId, reply }.
      if (path === '/api/store/consent/simulate') {
        if (!cfg.isTestBase || cfg.profile === 'production') return note('not_found', 404);
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        const body = await readBody(req, 1024);
        const rec = typeof body.saleId === 'string' ? await store.get(saleKey(body.saleId)) : null;
        if (!rec || rec.consent?.status !== 'pending' || typeof body.reply !== 'string' || body.reply.length > 300) return note('bad_request', 400);
        const { classifyReply } = await import('./purchases.mjs');
        const at = new Date(now()).toISOString();
        let next = await applyConsent(store, rec, classifyReply(body.reply), { replyText: body.reply, replyAt: at, at, by: 'reply-simulated', mode: await consentMode() });
        if (next.billing === 'awaiting-owner-approval') {
          await ownerFlow({ read: false });
          next = (await store.get(saleKey(rec.id))) || next;
        }
        return json(200, { ok: true, sale: publicSale(next) });
      }
      // v1.14.16, TEST site only: pretend GABE replied to his approval text (there is no Quo reply on a dry-run TEST). { reply }.
      if (path === '/api/store/consent/simulate-owner') {
        if (!cfg.isTestBase || cfg.profile === 'production') return note('not_found', 404);
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        const body = await readBody(req, 1024);
        if (typeof body.reply !== 'string' || !body.reply.trim() || body.reply.length > 300 || Object.keys(body).some((k) => k !== 'reply')) return note('bad_request', 400);
        const at = new Date(now()).toISOString();
        const r = await applyOwnerReply(store, body.reply, { replyAt: null, at, saleKey, onApprove: (rec) => queueSpark(store, rec, at, 'gabe-simulated', 'gabe-approved'), onHold: (rec) => flagSale(store, rec, 'owner_reply_not_yes', at) });
        const sales = [];
        for (const id of [...r.approved, ...r.held]) sales.push(publicSale(await store.get(saleKey(id))));
        return json(200, { ok: true, ...r, sales });
      }

      // v1.8.0: POST /api/ai/rewrite (coach only): rewrite a proposed text per the coach's instruction, with Claude.
      // The key (ANTHROPIC_API_KEY) lives only in Netlify env. Without it: 503 ai_not_configured. Nothing is sent.
      if (path === '/api/ai/rewrite') {
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        if (!ipAllow(`ai:${netIp}`, 20)) return note('ai_rate', 429);
        const body = await readBody(req);
        const text = typeof body.text === 'string' ? body.text.trim() : '';
        const instruction = typeof body.instruction === 'string' ? body.instruction.trim() : '';
        if (!text || text.length > 1200 || !instruction || instruction.length > 400 || Object.keys(body).some((k) => k !== 'text' && k !== 'instruction'))
          return note('bad_request', 400);
        if (!cfg.ai?.key) return json(503, { error: 'ai_not_configured', message: "AI rewrite isn't set up yet (ANTHROPIC_API_KEY in Netlify)." });
        const out = await aiRewrite({ ...cfg.ai, voice: cfg.voice }, text, instruction);
        if (!out) return json(502, { error: 'ai_failed', message: 'The AI rewrite did not work. Edit the text by hand, or try again.' });
        return json(200, { text: out });
      }
      // v1.14: the family's last 30 days of Quo messages for a row (server side; phones and emails removed).
      const linkOf = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => isRecId(x)) : []);
      const familyMessages = async (rid) => {
        const rec = await client.getRecord(rid).catch(() => null);
        const sid = linkOf(rec?.fields?.[client.fields.student])[0];
        if (!sid) return [];
        const g = await client.guardiansOfStudent(sid).catch(() => ({ guardians: [] }));
        const since = new Date(now() - FAMILY_LOOKBACK_DAYS * 86_400_000).toISOString();
        const all = [];
        for (const gd of (Array.isArray(g) ? g : g.guardians) || []) {
          const phone = smsE164(gd.phone);
          if (!phone) continue;
          const r = await quoRecent(cfg.sms, phone, since, fetchImpl, quoCache);
          if (!r.ok) return null;
          all.push(...r.messages);
        }
        return all
          .filter((m) => m.createdAt)
          .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
          .map((m) => ({ direction: m.direction, text: redactContact(String(m.text || '')).slice(0, 300), date: dayIn(Date.parse(m.createdAt), cfg.timezone) }));
      };
      // v1.14.5: Admin only. GET = dry run (read only): what the next three
      // class weeks need, dedupe against existing rows, closures, the Sunday-clear candidates (report only). POST { confirm,
      // acceptBuiltInClosures } = CREATE the planned rows, only with MIMA_ROLLING_GENERATE=1 and the dry run's run id.
      // Never deletes, never writes attendance_code.
      if (path === ROLLING_PATH) {
        const c = coachSession();
        if (!c || c.r !== 'admin') return note('admin_only', 403);
        if (!ipAllow(`rolling:${netIp}`, 6)) return note('rolling_rate', 429);
        const today = hstTodayString(now(), cfg.timezone);
        const { from, to } = rollingWindow(today);
        const cal = await closures.list?.(from, to);
        const base = { today, closures: (cal || []).map((x) => ({ date: x.date, title: x.title })), enabled: !!cfg.rollingGenerate, calendarConfigured: !!cal, log };
        if (method === 'GET') {
          if (url.search) return note('bad_query', 400);
          return json(200, await runRolling(client, base));
        }
        if (method !== 'POST') return note('method', 405);
        const b = await readBody(req, 2000);
        if (Object.keys(b).some((k) => k !== 'confirm' && k !== 'acceptBuiltInClosures')) return note('bad_request', 400);
        const out = await runRolling(client, { ...base, mode: 'create', confirm: typeof b.confirm === 'string' ? b.confirm : null, acceptBuiltInClosures: b.acceptBuiltInClosures === true });
        return json(out.ok ? 200 : out.error === 'generate_off' ? 403 : 409, out);
      }
      // v1.14: studio closures from the website calendar's iCal feed (read only).
      if (path === CLOSURES_PATH) return await closures(req, url, { method, json, note, coachSession });
      // v1.14: the last 3 messages with this row's family (coach only; never logged).
      if (/^\/api\/attendance\/[^/]+\/recent$/.test(path)) {
        if (method !== 'GET' || url.search) return note('bad_request', 400);
        if (!coachSession()) return note('no_coach_session', 403);
        const rid = decodeURIComponent(path.split('/')[3] || '');
        if (!isRecId(rid)) return note('bad_id', 400);
        if (!cfg.sms) return json(200, { status: 'no_key', messages: [] });
        const msgs = await familyMessages(rid);
        return json(200, { status: msgs ? 'ok' : 'failed', messages: (msgs || []).slice(0, 3).map((m) => ({ ...m, text: m.text.slice(0, 160) })) });
      }
      // v1.14: ask the AI about the person on a card. The context is built here and never leaves the server.
      // v1.14.7 (Gabe 3:25 PM): class evaluations (coach only) and the AI that turns the coach's dictation into picks.
      if (path === EVAL_PATH) return await evaluations(req, url, { method, json, note, readBody, coachSession, todayHst: () => hstTodayString(now(), cfg.timezone) });
      if (path === AI_EVAL_PATH) {
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        if (!ipAllow(`ai:${netIp}`, 20)) return note('ai_rate', 429);
        const b = await readBody(req, 16_000);
        if (Object.keys(b || {}).some((k) => !['transcript', 'instruction', 'planned', 'students'].includes(k))) return note('bad_request', 400);
        const students = Array.isArray(b.students) ? b.students.filter((x) => x && isRecId(x.rowId) && typeof x.name === 'string').slice(0, 60).map((x) => ({ rowId: x.rowId, name: x.name.slice(0, 80) })) : [];
        if (typeof b.transcript !== 'string' || b.transcript.length > 6000 || (b.instruction != null && (typeof b.instruction !== 'string' || b.instruction.length > 600))) return note('bad_request', 400);
        if (!cfg.ai?.key) return json(503, { error: 'ai_not_configured', message: "AI isn't set up yet (ANTHROPIC_API_KEY in Netlify). The iPad picks from the words instead." });
        const out = await aiEvaluation({ ...cfg.ai }, { transcript: b.transcript, instruction: b.instruction || null, planned: typeof b.planned === 'string' ? b.planned.slice(0, 1000) : null, students }, fetchImpl);
        log(`${out ? 200 : 502} POST ${AI_EVAL_PATH} tlen=${b.transcript.length} students=${students.length}`);
        return out ? json(200, out) : json(502, { error: 'ai_failed', message: 'The AI could not read that. Pick by hand or try again.' });
      }
      if (path === AI_ASK_PATH) {
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        if (!ipAllow(`ai:${netIp}`, 20)) return note('ai_rate', 429);
        const body = await readBody(req);
        const rid = typeof body.rowId === 'string' ? body.rowId : '';
        const question = typeof body.question === 'string' ? body.question.trim() : '';
        if (!isRecId(rid) || !question || question.length > 400 || Object.keys(body).some((k) => k !== 'rowId' && k !== 'question')) return note('bad_request', 400);
        if (!cfg.ai?.key) return json(503, { error: 'ai_not_configured', message: "Ask AI isn't set up yet (ANTHROPIC_API_KEY in Netlify)." });
        let view = { row: {} };
        try {
          view = await buildStudentView(client, cfg, rid, { forCoach: true, today: hstTodayString(now(), cfg.timezone) });
        } catch {
          /* answer from the notes and messages we can read */
        }
        const notes = [];
        let status = null;
        try {
          const rec = await client.getRecord(rid);
          const rowNote = rec.fields?.[NOTE_FIELDS.row];
          if (typeof rowNote === 'string') notes.push({ label: 'Coach notes on this class', text: rowNote });
          const enr = linkOf(rec.fields?.[client.fields.enrollment])[0];
          if (enr) {
            const e = (await client.enrollmentRecords([enr]))[0];
            const st = e?.fields?.[ASK_ENR.status];
            status = typeof st === 'string' ? st : st?.name ?? null;
          }
          const sid = linkOf(rec.fields?.[client.fields.student])[0] ?? view?.row?.studentId;
          if (isRecId(sid)) {
            const srec = await client.studentRecord(sid, [NOTE_FIELDS.student]);
            const sn = srec?.fields?.[NOTE_FIELDS.student];
            if (typeof sn === 'string') notes.push({ label: 'Notes about the student', text: sn });
          }
        } catch {
          /* answer from the facts we have */
        }
        const messages = cfg.sms ? (await familyMessages(rid)) || [] : [];
        const answer = await aiAsk({ ...cfg.ai, voice: cfg.voice }, question, buildAskContext({ view, notes, status, messages }), fetchImpl);
        log(`${answer ? 200 : 502} POST ${AI_ASK_PATH} student=${String(view?.row?.studentId || '').replace(/rec[A-Za-z0-9]{14}/, 'rec…')} qlen=${question.length}`);
        if (!answer) return json(502, { error: 'ai_failed', message: 'The AI could not answer. Try again, or ask a shorter question.' });
        return json(200, { answer });
      }
      const linkIds = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter(Boolean) : []);
      const findRow = (records, studentId, classId) =>
        records.find((r) => linkIds(r.fields?.[FIELDS.student]).includes(studentId) && linkIds(r.fields?.[FIELDS.classLink]).includes(classId));

      const isHiddenByCoach = (rec) => {
        const v = rec?.fields?.[FIELDS.detail];
        const x = Array.isArray(v) ? v[0] : v;
        return (x && typeof x === 'object' ? String(x.name ?? '') : String(x ?? '')) === HIDE_DETAIL;
      };

      // v1.14.4 (gap audit, t319u): GET /api/attendance/:id/history = the full Attendance history (every row, not just the last
      // 60 days), only when the coach taps "Show older classes". Same iPad session as the Students' View. Read only.
      if (/^\/api\/attendance\/[^/]+\/history$/.test(path)) {
        if (method !== 'GET') return note('method', 405);
        const hid = decodeURIComponent(path.split('/')[3] || '');
        if (!isRecId(hid) || url.search) return note('bad_id', 400);
        if (!ipAllow(`history:${netIp}`, 30)) return note('history_rate', 429);
        const view = await buildStudentView(client, cfg, hid, { today: hstTodayString(now(), cfg.timezone), allRows: true, log: (c) => log(`200 GET history ${c}`) });
        return json(200, { attendanceHistory: view.attendanceHistory ?? null });
      }
      // v1.7.4: GET /api/attendance/:id/student (Students' View) and /coach (Coach view; coach session too). Read only.
      if (method === 'GET' && /^\/api\/attendance\/[^/]+\/(student|coach)$/.test(path)) {
        const vid = decodeURIComponent(path.split('/')[3] || '');
        if (!isRecId(vid) || url.search) return note('bad_id', 400);
        const forCoach = path.endsWith('/coach');
        if (forCoach && !coachSession()) return note('no_coach_session', 403);
        const view = await buildStudentView(client, cfg, vid, { forCoach, today: hstTodayString(now(), cfg.timezone), log: (c) => log(`200 GET ${forCoach ? 'coach' : 'student'} ${c}`) });
        await enrichViewPaused(client, view, { today: hstTodayString(now(), cfg.timezone), enabled: !!cfg.pausedChip, log: (c) => log(`200 GET ${forCoach ? 'coach' : 'student'} ${c}`) });
        return json(200, view);
      }
      if (path.endsWith('/coach')) return note('method', 405);

      // v1.7.7: GET /api/rates?date=&classId= (coach only). Both 60-day rates for every card of one class. Read only.
      if (path === '/api/rates') {
        if (method !== 'GET') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        const keys = [...url.searchParams.keys()].sort();
        const date = url.searchParams.get('date') || '';
        const classId = url.searchParams.get('classId') || '';
        if (keys.length !== 2 || keys[0] !== 'classId' || keys[1] !== 'date' || !validDate(date) || !isRecId(classId)) return note('bad_query', 400);
        return json(200, await buildClassRates(client, cfg, date, classId, { today: hstTodayString(now(), cfg.timezone), log: (c) => log(`200 GET /api/rates ${c}`) }));
      }

      // t282u: "Find the booked student" on a placeholder-linked booking row (coach session). GET = ranked suggestions,
      // READ only, always on. POST = relink ONLY that row's student_linked (fldDemoNGvSZjUkeG) to the chosen student,
      // flag MIMA_PLACEHOLDER_RESOLVE (off by default on live sites). Never attendance_code / present_yes_no.
      if (path === '/api/placeholder-resolve') {
        if (!coachSession()) return note('no_coach_session', 403);
        const loadPlaceholder = async (rid) => {
          if (!isRecId(rid)) return { err: note('bad_id', 400) };
          const cur = await client.getRecord(rid);
          const ids = linkIds(cur.fields?.[FIELDS.student]);
          if (ids.length !== 1 || ids[0] !== PLACEHOLDER_STUDENT_ID) return { err: json(409, { error: 'not_placeholder', message: 'This card is not linked to the placeholder student any more.' }) };
          const date = cur.fields?.[FIELDS.date] ? String(cur.fields[FIELDS.date]).slice(0, 10) : '';
          return { cur, date, classId: linkIds(cur.fields?.[FIELDS.classLink])[0] || '' };
        };
        const sameClassRows = async (date, classId, rowId) => (date && classId ? (await client.listByDate(date)).filter((r) => r.id !== rowId && linkIds(r.fields?.[FIELDS.classLink]).includes(classId)) : []);
        if (method === 'GET') {
          const keys = [...url.searchParams.keys()];
          if (keys.length !== 1 || keys[0] !== 'rowId') return note('bad_query', 400);
          const { cur, date, classId, err } = await loadPlaceholder(url.searchParams.get('rowId'));
          if (err) return err;
          const text = typeof cur.fields?.[FIELDS.nameText] === 'string' ? cur.fields[FIELDS.nameText] : '';
          const notes = typeof cur.fields?.[ABSENCE_NOTE_FIELDS.adminReviewNotes] === 'string' ? cur.fields[ABSENCE_NOTE_FIELDS.adminReviewNotes] : '';
          const names = bookedNames(text);
          const { phones, emails } = contactsIn(text, notes);
          // guardians whose phone / email is on the booking -> their students (strongest signal)
          const byStudent = new Map();
          const parts = [...phones.map((d) => `FIND("${d}", REGEX_REPLACE({${RESOLVE_GUARDIAN.phone}}&"", "[^0-9]", ""))`), ...emails.filter((e) => /^[a-z0-9._%+@-]+\.[a-z]{2,}$/.test(e)).map((e) => `LOWER({${RESOLVE_GUARDIAN_EMAIL}}&"")="${e}"`)];
          if (parts.length) {
            for (const g of await client.guardiansByContact(`OR(${parts.slice(0, 6).join(', ')})`)) {
              const gp = String(g.fields?.[RESOLVE_GUARDIAN.phone] ?? '').replace(/\D/g, '').slice(-10);
              const ge = String(g.fields?.[RESOLVE_GUARDIAN_EMAIL] ?? '').trim().toLowerCase();
              const kind = gp.length === 10 && phones.includes(gp) ? 'phone' : ge && emails.includes(ge) ? 'email' : null;
              if (!kind) continue;
              for (const sid of linkIds(g.fields?.[RESOLVE_GUARDIAN.students])) if (!byStudent.has(sid) || kind === 'phone') byStudent.set(sid, { kind, ends: kind === 'phone' ? gp.slice(-4) : undefined });
            }
          }
          const isActive = (rec) => studentToPick(rec).active;
          const pool = new Map((await client.listStudentsForMatch()).map((r) => [r.id, r]));
          const missing = [...byStudent.keys()].filter((id) => !pool.has(id) && id !== PLACEHOLDER_STUDENT_ID);
          if (missing.length) for (const r of await client.studentsForMatchByIds(missing.slice(0, 25))) pool.set(r.id, r);
          pool.delete(PLACEHOLDER_STUDENT_ID);
          const students = [...pool.values()].map((r) => studentForMatch(r, RESOLVE_SF, RESOLVE_GUARDIAN_LINKS, isActive));
          const ranked = rankCandidates(names, students, { byStudent }, { limit: 8 });
          const firstNames = await client.guardianFirstNames(ranked.map((c) => c.guardianIds[0]).filter(Boolean));
          const onClass = await sameClassRows(date, classId, cur.id);
          const candidates = ranked.map(({ guardianIds, score, ...c }) => {
            const dup = onClass.find((r) => linkIds(r.fields?.[FIELDS.student]).includes(c.id));
            return { ...c, guardianFirst: (guardianIds[0] && firstNames.get(guardianIds[0])) || null, alreadyOnClassRowId: dup ? dup.id : null };
          });
          log(`200 GET /api/placeholder-resolve ${candidates.length} suggestions (read only)`);
          return json(200, { enabled: cfg.placeholderResolve === true, booked: stripPhonesEmails(text), bookedNames: names.map((n) => n.display), guardianPhoneEnds: phones.map((p) => p.slice(-4)), hasEmail: emails.length > 0, candidates });
        }
        if (method !== 'POST') return note('method', 405);
        if (!cfg.placeholderResolve) return json(403, { error: 'placeholder_resolve_off', message: 'Linking a booking to a student from the iPad is not turned on yet.' });
        const body = await readBody(req);
        const okKeys = ['rowId', 'studentId'];
        if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !okKeys.includes(k))) return note('field_refused', 403);
        if (!isRecId(body.studentId) || body.studentId === PLACEHOLDER_STUDENT_ID) return note('bad_id', 400);
        const { date, classId, err } = await loadPlaceholder(body.rowId);
        if (err) return err;
        if (date && date > hstTodayString(now(), cfg.timezone)) return note('future_date', 400);
        if (!(await client.recordExists(STUDENTS_TABLE, body.studentId))) return note('not_a_student', 400);
        // A duplicate is a HARD refusal (no "link anyway"; Renee / Gabe decide).
        const dup = findRow(await sameClassRows(date, classId, body.rowId), body.studentId, classId);
        if (dup) return json(409, { error: 'duplicate', message: 'Duplicate. Tell Renee (Admin).', row: rowOf(dup, date) });
        // ...and the row is re-read immediately before the PATCH: write only if it is STILL exactly [placeholder].
        const fresh = await client.getRecord(body.rowId);
        const freshIds = linkIds(fresh.fields?.[FIELDS.student]);
        if (!Array.isArray(fresh.fields?.[FIELDS.student]) || freshIds.length !== 1 || freshIds[0] !== PLACEHOLDER_STUDENT_ID)
          return json(409, { error: 'not_placeholder', message: 'This card is not linked to the placeholder student any more. Nothing changed.' });
        const rt = /^([A-Za-z0-9._-]+)$/.exec(req.headers.get('x-reviewer-token') || '');
        const rsess = rt && verifySession(rt[1], cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone });
        const coachLabel = rsess && rsess.r === 'reviewer' && typeof rsess.s === 'string' ? `reviewer:${rsess.s}` : `session:${coachSession().r}`;
        const rec = await client.setStudent(body.rowId, body.studentId); // student_linked ONLY
        // Audit line for EVERY write (same Blobs pattern as smslog): rowId, old value, new student id, coach, time.
        const auditKey = `resolvelog:${hstTodayString(now(), cfg.timezone)}`;
        try {
          const day = (await store.get(auditKey)) || [];
          await store.set(auditKey, [...(Array.isArray(day) ? day : []), { rowId: body.rowId, old: freshIds, newStudentId: body.studentId, coach: coachLabel, at: new Date(now()).toISOString() }].slice(-500));
        } catch (e) {
          log(`500 audit write failed for placeholder-resolve ${body.rowId}`);
        }
        log('200 POST /api/placeholder-resolve (1 relink of student_linked)');
        return json(200, { row: await enrichRow(client, rowOf(rec, date)), duplicateRowId: null });
      }

      // v1.11.3: placeholder-linked booking row -> a new Students record (flag MIMA_PLACEHOLDER_CONVERT; OFF on LIVE by default).
      // GET ?rowId= : pre-fill from the booking text + possible duplicates (READ only). POST: ONE Students create + ONE relink.
      if (path === '/api/placeholder-convert') {
        if (!coachSession()) return note('no_coach_session', 403);
        const loadRow = async (rid) => {
          if (!isRecId(rid)) return { err: note('bad_id', 400) };
          const cur = await client.getRecord(rid);
          const ids = linkIds(cur.fields?.[FIELDS.student]);
          if (ids.length !== 1 || ids[0] !== PLACEHOLDER_STUDENT_ID) return { err: json(409, { error: 'not_placeholder', message: 'This card is not linked to the placeholder student.' }) };
          const date = cur.fields?.[FIELDS.date] ? String(cur.fields[FIELDS.date]).slice(0, 10) : '';
          return { cur, date };
        };
        if (method === 'GET') {
          if (!cfg.placeholderConvert) return json(200, { enabled: false });
          const keys = [...url.searchParams.keys()];
          if (keys.length !== 1 || keys[0] !== 'rowId') return note('bad_query', 400);
          const { cur, err } = await loadRow(url.searchParams.get('rowId'));
          if (err) return err;
          const text = typeof cur.fields?.[FIELDS.nameText] === 'string' ? cur.fields[FIELDS.nameText] : '';
          const prefill = parseBooking(text);
          const fold = (x) => String(x || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[’‘ʻ`]/g, "'");
          const seen = new Map();
          for (const q of [prefill.firstName.slice(0, 4), prefill.lastName, `${prefill.firstName} ${prefill.lastName}`.trim()]) {
            const clean = cleanQuery(q);
            if (!clean) continue;
            for (const mode of ['starts', 'contains']) for (const r of await client.searchStudents(studentSearchFormula(clean, { all: true, mode }))) seen.set(r.id, r);
          }
          const picks = [...seen.values()].map(studentToPick).filter((p) => p.id !== PLACEHOLDER_STUDENT_ID);
          const lc = fold(prefill.lastName);
          const fc = fold(prefill.firstName);
          const studentMatches = picks
            .filter((p) => { const n = fold(p.name); return (fc.length >= 3 && n.startsWith(fc.slice(0, 4))) || (lc && n.endsWith(lc)); })
            .sort((a, b) => Number(fold(b.name) === `${fc} ${lc}`) - Number(fold(a.name) === `${fc} ${lc}`))
            .slice(0, 6);
          const gf = guardianMatchFormula({ phone: prefill.guardianPhone, email: prefill.guardianEmail, lastName: prefill.guardianName ? splitPersonName(prefill.guardianName).last : prefill.lastName });
          const guardianMatches = gf ? (await client.searchGuardians(gf)).map((g) => guardianToPick(g, { phone: prefill.guardianPhone, email: prefill.guardianEmail })).sort((a, b) => ['phone', 'email', 'name'].indexOf(a.match) - ['phone', 'email', 'name'].indexOf(b.match)).slice(0, 5) : [];
          log(`200 GET /api/placeholder-convert ${studentMatches.length} students ${guardianMatches.length} guardians (read only)`);
          return json(200, { enabled: true, prefill: { firstName: prefill.firstName, lastName: prefill.lastName, guardianName: prefill.guardianName, guardianPhoneEnds: prefill.guardianPhone.slice(-4) || null, guardianEmail: !!prefill.guardianEmail, booked: stripPhonesEmails(text) }, studentMatches, guardianMatches });
        }
        if (method !== 'POST') return note('method', 405);
        if (!cfg.placeholderConvert) return json(403, { error: 'placeholder_convert_off', message: 'New student from a booking is not turned on yet.' });
        const body = await readBody(req);
        const todayHst = hstTodayString(now(), cfg.timezone);
        let parts;
        try {
          parts = convertToParts(body, todayHst);
        } catch (e) {
          if (e instanceof PayloadError) return json(e.code === 'field_not_allowed' ? 403 : 400, { error: e.code, message: e.message });
          throw e;
        }
        const { date, err } = await loadRow(parts.rowId);
        if (err) return err;
        if (date && date > todayHst) return note('future_date', 400);
        if (parts.guardianId && !(await client.recordExists(GUARDIANS_TABLE, parts.guardianId))) return note('not_a_guardian', 400);
        const fold = (x) => String(x || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[’‘ʻ`]/g, "'");
        const want = fold(parts.displayName);
        if (want && !/["\\]/.test(want)) {
          const norm = `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(LOWER(TRIM({student}&"")),"’","'"),"‘","'"),"ʻ","'")`;
          const same = (await client.searchStudents(`REGEX_REPLACE(${norm}, " +", " ")="${want}"`)).map(studentToPick).filter((p) => fold(p.name) === want);
          if (same.some((p) => p.active)) return json(409, { error: 'existing_student', message: 'An active student already has that name. Relink to them instead.', matches: same });
          if (same.length && !parts.confirmNew) return json(409, { error: 'possible_match', message: 'A student with that name is already in the database. Relink to them, or confirm this is a different person.', matches: same });
        }
        try {
          const out = await client.createStudentForBooking(parts);
          const row = { ...(await enrichRow(client, rowOf(out.row, date))), studentName: parts.displayName, firstName: parts.displayName.split(' ')[0] };
          log('201 POST /api/placeholder-convert (1 Students create + 1 relink)');
          return json(201, { row, studentId: out.studentId });
        } catch (e) {
          if (e && e.code === 'relink_failed') return json(502, { error: 'relink_failed', message: 'The student was saved, but the card was not moved onto them. Use Change student and pick them.', studentId: e.studentId, name: parts.displayName });
          throw e;
        }
      }

      // v1.7.0: GET /api/students?q=…[&all=1] (coach only). Returns only id, name, photo, active.
      if (path === '/api/students') {
        if (method !== 'GET') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        const keys = [...url.searchParams.keys()];
        if (keys.some((k) => k !== 'q' && k !== 'all')) return note('bad_query', 400);
        const q = cleanQuery(url.searchParams.get('q'));
        if (!q) return note('bad_query', 400);
        const all = url.searchParams.get('all') === '1';
        const students = await searchStudentsWithParentEnrollments({ client, q, all, today: hstTodayString(now(), cfg.timezone), enabled: !!cfg.parentEnrollSearch, log: (c) => log(`200 GET /api/students ${c}`) });
        return json(200, { students });
      }

      // v1.8.2: POST /api/students/:id/photo (coach only). Body = the photo bytes (image/jpeg or image/png,
      // <= 3 MB, magic bytes checked). The student must be a record in the pinned base's Students table. The photo is
      // APPENDED to Students.main_photo via Airtable's content API; nothing else is written, nothing is deleted.
      const photoPath = /^\/api\/students\/([^/]+)\/photo(\/current)?$/.exec(path);
      if (photoPath) {
        const sid = decodeURIComponent(photoPath[1]);
        // t269u: GET /api/students/:id/photo/current (coach only, read only): the current profile photo's bytes, so the
        // iPad can re-crop it (Airtable's attachment URLs expire and can't be drawn on a canvas from another origin).
        if (photoPath[2]) {
          if (method !== 'GET') return note('method', 405);
          if (!coachSession()) return note('no_coach_session', 403);
          if (!ipAllow(`photoget:${netIp}`, 30)) return note('photo_rate', 429);
          if (!isRecId(sid) || url.search) return note('bad_id', 400);
          const list = await client.studentPhotos(sid);
          const cur = list[list.length - 1];
          if (!cur) return note('no_photo', 404);
          const dl = await client.downloadAttachment(cur);
          return new Response(dl.bytes, { status: 200, headers: { ...API_HEADERS, 'Content-Type': dl.type, 'X-Attachment-Id': String(cur.id || '') } });
        }
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        if (!ipAllow(`photo:${netIp}`, 20)) return note('photo_rate', 429);
        if (!isRecId(sid) || url.search) return note('bad_id', 400);
        const type = (req.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
        if (type !== 'image/jpeg' && type !== 'image/png') return note('photo_type', 415);
        const declared = Number(req.headers.get('content-length') || 0);
        if (declared > PHOTO_MAX_BYTES) return note('photo_size', 413);
        const buf = new Uint8Array(await req.arrayBuffer());
        if (buf.length > PHOTO_MAX_BYTES) return note('photo_size', 413);
        if (!photoBytesOk(buf, type)) return note('photo_bytes', 415);
        if (!(await client.recordExists(STUDENTS_TABLE, sid))) return note('not_a_student', 400);
        // t269u (Gabe: "the old photo should be put into the old photos field"): before the new or re-cropped photo is
        // added, the CURRENT photo is appended to Students.old_photos (once per attachment; remembered in Blobs). If
        // that copy fails, the new photo is NOT saved, so no photo can be lost.
        const archived = await archiveCurrentPhoto(sid);
        if (archived === 'failed') return json(502, { error: 'archive_failed', message: 'Could not copy the current photo to Old photos, so nothing changed. Try again.' });
        const att = await client.uploadMainPhoto(sid, Buffer.from(buf).toString('base64'), type, safePhotoName(req.headers.get('x-filename'), type));
        log(`201 POST /api/students/rec…/photo ${buf.length}B archived=${archived}`);
        return json(201, { ...att, archived });
      }

      // v1.7.8: POST /api/students/new (coach only): a brand-new student from Add student. Creates the Students
      // record, a Guardians record (name + phone, linked as guardian_1) and the walk-in row (Present, Admin To Review).
      // Refuses a future date, an unknown class, and a likely duplicate (an exact name match: active -> always
      // refused; inactive -> refused unless the coach confirms it is a different person).
      if (path === '/api/students/new') {
        if (method !== 'POST') return note('method', 405);
        if (!coachSession()) return note('no_coach_session', 403);
        const body = await readBody(req);
        const todayHst = hstTodayString(now(), cfg.timezone);
        let parts;
        try {
          parts = newStudentToParts(body, todayHst);
        } catch (e) {
          if (e instanceof PayloadError) return json(e.code === 'field_not_allowed' ? 403 : 400, { error: e.code, message: e.message });
          throw e;
        }
        if (body.date > todayHst) return note('future_date', 400);
        if (!(await client.recordExists(CLASSES_TABLE, body.classId))) return note('not_a_class', 400);
        // Search by the first word (first_name starts with it), then compare FULL names exactly
        // (a whole-name search can never match the first_name/last_name formula).
        // Exact full-name match on Students.student (first & " " & last), whatever the size of the table.
        // The name passed cleanName (letters, spaces, . ' ’ - only), so it is safe inside the quoted formula.
        // v1.8.0: fold apostrophes (' ’ ‘ ʻ) and inner spaces on both sides before comparing.
        const fold = (x) => String(x || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/[’‘ʻ`]/g, "'");
        const want = fold(parts.displayName);
        if (want && !/["\\]/.test(want)) {
          const norm = `SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(LOWER(TRIM({student}&"")),"’","'"),"‘","'"),"ʻ","'")`;
          const found = await client.searchStudents(`REGEX_REPLACE(${norm}, " +", " ")="${want}"`);
          const same = found.map(studentToPick).filter((p) => fold(p.name) === want);
          if (same.some((p) => p.active)) return json(409, { error: 'existing_student', message: 'An active student already has that name. Add them from the search results instead.', matches: same });
          if (same.length && !parts.confirmNew) return json(409, { error: 'possible_match', message: 'A student with that name is already in the database. Is this a different person?', matches: same });
        }
        try {
          const out = await client.createNewStudent(parts);
          const base = rowOf(out.row, body.date);
          // A just-created row has no lookups yet: name it from what was saved (the roster reload fills the rest).
          const row = { ...(await enrichRow(client, base)), studentName: parts.displayName, firstName: parts.displayName.split(' ')[0] };
          log(`201 POST /api/students/new${out.warnings.length ? ' ' + out.warnings.join(',') : ''}`);
          return json(201, { row, studentId: out.studentId, warnings: out.warnings });
        } catch (e) {
          if (e && e.code === 'row_not_saved') return json(502, { error: 'row_not_saved', message: 'The student was saved, but adding them to this class did not work. Tap Add and mark Present to try again.', studentId: e.studentId, name: parts.displayName });
          throw e;
        }
      }

      // v1.7.1: POST /api/attendance (coach only): add a walk-in for today or a past date (HST), never a future date.
      if (path === '/api/attendance' && method === 'POST') {
        if (!coachSession()) return note('no_coach_session', 403);
        const body = await readBody(req);
        const todayHst = hstTodayString(now(), cfg.timezone);
        try {
          walkInToFields(body, todayHst);
        } catch {
          return note('field_refused', 403);
        }
        // v1.14.134 (MIMA_ADD_STUDENT_PLANNED): a planned date up to 60 days ahead is allowed; the row is created unmarked
        if (body.date > todayHst && (!cfg.addStudentPlanned || body.newStudent === true || body.date > plannedAddDays(todayHst, ADD_STUDENT_PLANNED_MAX_DAYS))) return note('future_date', 400);
        if (!(await client.recordExists(STUDENTS_TABLE, body.studentId))) return note('not_a_student', 400);
        if (!(await client.recordExists(CLASSES_TABLE, body.classId))) return note('not_a_class', 400);
        const existing = findRow(await client.listByDate(body.date), body.studentId, body.classId);
        // v1.14.62 (Gabe 23 Nov, Jasper): a row hidden by a coach (paused student who shows up anyway) is not "already on the roster":
        // answer with its own code so the iPad can offer "Add back as Make-up" (POST /api/attendance/:id/unhide) instead of refusing.
        if (existing && isHiddenByCoach(existing)) return json(409, { error: 'hidden_row', message: 'This student has a hidden row for this class today (for example a paused student). You can add them back as a make-up.', row: rowOf(existing, body.date) });
        if (existing) return json(409, { error: 'duplicate', message: 'That student already has a row for this class on this date.', row: rowOf(existing, body.date) });
        const rec = await client.createWalkIn(body, todayHst);
        return json(201, await enrichRow(client, rowOf(rec, body.date)));
      }
      if (path === '/api/attendance') return note('method', 405);

      // v1.14.62 (Gabe 23 Nov, Jasper): POST /api/attendance/:id/unhide (coach only). Brings ONE "Hidden by Coach" row back as a
      // Make Up, marked Present. Writes only attendance_detail + present_yes_no, typecast off. Any other row is refused.
      if (/^\/api\/attendance\/[^/]+\/unhide$/.test(path)) {
        if (method !== 'POST') return note('method', 405);
        const uid = decodeURIComponent(path.split('/')[3] || '');
        if (!isRecId(uid) || url.search) return note('bad_id', 400);
        if (!coachSession()) return note('no_coach_session', 403);
        const cur = await client.getRecord(uid);
        const uDate = cur.fields?.[FIELDS.date] ? String(cur.fields[FIELDS.date]).slice(0, 10) : '';
        if (!uDate || uDate > hstTodayString(now(), cfg.timezone)) return note('future_date', 400);
        if (!isHiddenByCoach(cur)) return json(409, { error: 'not_hidden', message: 'That row is not hidden. Nothing changed.' });
        const rec = await client.unhideAsMakeup(uid);
        log('200 POST /api/attendance/rec…/unhide');
        return json(200, await enrichRow(client, rowOf(rec, uDate)));
      }

      // v1.7.0: PATCH /api/attendance/:id/student (coach only): writes ONLY student_linked.
      if (path.endsWith('/student')) {
        if (method !== 'PATCH') return note('method', 405);
        const sid = decodeURIComponent(path.split('/')[3] || '');
        if (!isRecId(sid) || url.search) return note('bad_id', 400);
        if (!coachSession()) return note('no_coach_session', 403);
        const body = await readBody(req);
        try {
          studentToFields(body);
        } catch {
          return note('field_refused', 403);
        }
        if (!(await client.recordExists(STUDENTS_TABLE, body.studentId))) return note('not_a_student', 400);
        const cur = await client.getRecord(sid);
        const date = cur.fields?.[FIELDS.date] ? String(cur.fields[FIELDS.date]).slice(0, 10) : '';
        if (date && date > hstTodayString(now(), cfg.timezone)) return note('future_date', 400);
        const classId = linkIds(cur.fields?.[FIELDS.classLink])[0];
        if (date && classId) {
          const other = (await client.listByDate(date)).filter((r) => r.id !== sid);
          const dup = findRow(other, body.studentId, classId);
          if (dup) return json(409, { error: 'duplicate', message: 'That student already has a row for this class on this date.', row: rowOf(dup, date) });
        }
        const rec = await client.setStudent(sid, body.studentId);
        return json(200, await enrichRow(client, rowOf(rec, date)));
      }

      // v1.6.0: /api/attendance/:id/hide (coach only; attendance_detail = HIDE_DETAIL only)
      if (path.endsWith('/hide')) {
        if (method !== 'PATCH') return note('method', 405);
        const hid = decodeURIComponent(path.split('/')[3] || '');
        if (!/^rec[A-Za-z0-9]{14}$/.test(hid) || url.search) return note('bad_id', 400);
        const ct = /^([A-Za-z0-9._-]+)$/.exec(req.headers.get('x-coach-token') || '');
        const coach = ct && verifySession(ct[1], cfg.secret, { now: now(), gymId: cfg.gymId, tz: cfg.timezone });
        if (!coach || (coach.r !== 'coach' && coach.r !== 'admin')) return note('no_coach_session', 403);
        const body = await readBody(req);
        try {
          hideToFields(body);
        } catch {
          return note('field_refused', 403);
        }
        const curHide = await client.getRecord(hid);
        const hideDate = curHide.fields?.[FIELDS.date] ? String(curHide.fields[FIELDS.date]).slice(0, 10) : '';
        if (hideDate && hideDate > hstTodayString(now(), cfg.timezone)) return note('future_date', 400);
        const rec = await client.hideAttendance(hid);
        return json(200, recordToRow(rec, { gymId: cfg.gymId, date: hideDate, isTestBase: cfg.isTestBase, fields: FIELDS }));
      }

      // /api/attendance/:id
      if (method !== 'PATCH') return note('method', 405); // no POST create, no DELETE, no GET of raw records
      const id = decodeURIComponent(path.split('/').pop());
      if (!/^rec[A-Za-z0-9]{14}$/.test(id) || url.search) return note('bad_id', 400);
      const patch = await readBody(req);
      const keys = Object.keys(patch);
      if (!keys.length || keys.some((k) => k !== 'present' && k !== 'absent') || keys.some((k) => typeof patch[k] !== 'boolean')) return note('field_refused', 403);
      const curPatch = await client.getRecord(id);
      const patchDate = curPatch.fields?.[FIELDS.date] ? String(curPatch.fields[FIELDS.date]).slice(0, 10) : '';
      // Gabe 23 Nov 2026 (LIVE "Error (tap to retry)"): since v1.14.19 a coach may change a mark on a planned (future) date
      // after the coach PIN and "Are you sure?", but this route still refused every future date with 400 future_date, so the
      // change sat in the iPad's queue as an error for good. Present/absent on a planned date up to 31 days ahead is allowed
      // (the app asks for the coach PIN first); further ahead is still refused. Every other route keeps its future_date rule.
      const todayHst = hstTodayString(now(), cfg.timezone);
      if (patchDate && patchDate > plannedAddDays(todayHst, PLANNED_MARK_DAYS)) {
        log(`400 ${method} /api/attendance/rec… future_date`);
        return json(400, { error: 'future_date', message: `Attendance can be planned up to ${PLANNED_MARK_DAYS} days ahead. Nothing changed.` });
      }
      // Gemini review of v1.14.41 (H1): a planned-date mark needs a coach session (X-Coach-Token from the coach PIN),
      // not just the iPad session, matching the app's coach-PIN prompt. Today's class stays one tap on the iPad session.
      if (patchDate && patchDate > todayHst && !coachSession()) {
        // A named code so the iPad keeps the change waiting for the next coach PIN instead of showing a red error.
        log(`403 ${method} /api/attendance/rec… no_coach_session`);
        return json(403, { error: 'no_coach_session', message: 'A planned-date change needs the coach PIN. It will send after the next coach PIN.' });
      }
      const rec = await client.patchAttendance(id, patch);
      return json(200, recordToRow(rec, { gymId: cfg.gymId, date: patchDate, isTestBase: cfg.isTestBase, fields: FIELDS }));
    } catch (e) {
      if (e && typeof e.status === 'number' && GENERIC[e.status] && !(e instanceof UpstreamError)) return note(e.message, e.status);
      if (e instanceof PayloadError) return note('payload', 403);
      if (e instanceof UpstreamError) return note(`upstream_${e.status}`, e.status === 404 ? 404 : e.status === 400 ? 400 : 503);
      if (e instanceof GuardError) return note('guard', 403);
      if (process.env.MIMA_DEBUG_ERRORS === '1') console.error(e);
      return note('internal', 500);
    }
  };
}
