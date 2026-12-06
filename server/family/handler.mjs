// Family API (Web Request -> Response). Routes under /family-api/*.
import { buildAttendanceHistory } from '../attendanceHistory.mjs';
import { publicConfig } from './config.mjs';
import { memberSince } from './tenure.mjs';
import { CLEAR_COOKIE, familyIdOf, logTag, readToken, sessionCookie, signFamilySession, verifyFamilySession } from './session.mjs';
import { createGoogleVerifier, GoogleTokenError } from './google.mjs';
import { maskEmail, maskPhone, toE164US } from './otp.mjs';
import { normEmail } from './emailAuth.mjs';
import { createPasswordAuth, createPasswordRoutes, memoryPasswordStore } from './passwordAuth.mjs';
import { LIMITS, createLimiter } from './ratelimit.mjs';
import { createCommunityRoutes } from './communityRoutes.mjs';
import { CommunityError, memoryCommunityStore } from './community.mjs';
import { KidsError, memoryKidsStore } from './kids.mjs';
import { createKidsRoutes } from './kidsRoutes.mjs';
import { createStaffAuth, createStaffRoutes } from './staff.mjs';
import { createEmailQueueRoutes } from './emailQueue.mjs';
import { memoryBoardStore } from './board.mjs';
import { createBoardRoutes } from './boardRoutes.mjs';
import { createPhotosRoutes } from './photosRoutes.mjs';
import { createOhanaRoutes } from './ohana/routes.mjs';
import { memoryPhotoMetaStore } from './photos.mjs';
import { memoryPhotoStore, r2PhotoStore } from './photoStore.mjs';
import { createInviteRoutes } from './invites.mjs';
import { buildFamilyWeek, reachFor } from './home.mjs';
import { collectClosures, createCalendarRoutes, createCalendarService, memoryCalendarStore } from './calendar.mjs';
import { buildChildSchedule, CHILD_SCHEDULE_DAYS } from './childSchedule.mjs';
import { memoryBillingReader } from './billing.mjs';
import { createPromotionsRoutes } from './promotionsView.mjs';
import { STUDIO_CALENDAR_PATH, createStudioCalendarRoutes } from './studioCalendar.mjs';
import { WELCOME_PATH, createWelcomeRoutes, memoryWelcomeStore } from './welcome.mjs';
import { streakOf } from './attendanceHistory.mjs';
import { beltGuidePublished, beltGuideView } from './beltGuide.mjs';
import { WRITE_FIELDS, checkStoredChange, createChangeApplier, memoryAuditStore, displayValue, guardianSlots, publicChange, validateChange } from './changes.mjs';
import { RequestError, REQUEST_SCHEMA, newRequestId, publicRequest, reviewedSignOff, validateRequest } from './requests.mjs';

export const FAMILY_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
});

const HST_MS = -10 * 3600_000;
export const hstToday = (ms) => new Date(ms + HST_MS).toISOString().slice(0, 10);

function json(status, body, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...FAMILY_HEADERS, ...extra } });
}
const err = (status, code, message) => json(status, { error: code, message });

async function body(req, limit = 4096) {
  const t = await req.text();
  if (t.length > limit) throw new RequestError('too_large', 'Request too large.');
  if (!t) return {};
  try {
    const v = JSON.parse(t);
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v;
  } catch {
    throw new RequestError('bad_json', 'Body must be a JSON object.');
  }
}

/** Child as the family sees it (only these fields ever leave the server). */
/** v1.14.117: a family's in-app message, as the family sees it (the reply only once a coach has posted it in the app). */
function publicMessage(r) {
  const posted = r.replyReview && r.replyReview.sentAt && r.replyReview.channel === 'app';
  return { id: r.id, at: r.createdAt, text: r.payload?.text || '', topic: r.payload?.topic || 'general', status: r.status,
    reply: posted ? { text: r.reply || '', at: r.replyReview.sentAt, reviewedBy: r.replyReview.reviewedBy || null } : null };
}

function publicChild(c, classesById) {
  return {
    id: c.id,
    firstName: c.firstName,
    lastName: c.lastName,
    photoUrl: c.photoUrl || null,
    rank: c.rank || null,
    firstDay: c.firstDay || null,
    classes60: c.classes60 || 0,
    enrollments: (c.enrollments || []).map((e) => {
      const cl = classesById.get(e.classId);
      return { id: e.id, classId: e.classId, className: cl?.name || null, day: cl?.day || null, time: cl?.time || null, status: e.status, pause: e.pauseStart || e.pauseEnd ? { start: e.pauseStart, end: e.pauseEnd } : null };
    }),
    history: (c.history || []).slice(0, 120).map((h) => ({ date: h.date, classId: h.classId, present: !!h.present, ...(h.unmarked ? { unmarked: true } : {}), ...(h.kind && h.kind !== 'regular' ? { kind: h.kind } : {}) })),
    // Phase 9: streak with the GO rules (Make Up covers a missed regular slot; Trial never counts). null = unknown.
    streak: c.history && c.history.length ? streakOf(c.history) : c.historyLive ? 0 : null,
    ...(c.historyLive ? { historyLive: true } : {}),
  };
}

/**
 * Mindful Ohana v1: read-only attendance history reusing server/attendanceHistory.mjs semantics (SOP Rule 9).
 * Caller MUST verify the child belongs to the signed-in family before calling this.
 * Sessions with no attendance taken (unmarked) never count in percentages; attended make-ups raise overall % (capped at 100);
 * missed make-ups never lower %; same-day student Present counts once.
 */
export function buildChildAttendanceHistory(child, classesById, today) {
  const enrollments = child.enrollments || [];
  const byClass = new Map();
  for (const e of enrollments) {
    if (!e.classId) continue;
    const prev = byClass.get(e.classId) || { classId: e.classId, label: classesById.get(e.classId)?.name || 'Class', enrollmentIds: [], since: e.firstDay || child.firstDay || null };
    prev.enrollmentIds.push(e.id);
    byClass.set(e.classId, prev);
  }
  const detailOf = (kind) => (kind === 'makeup' ? 'Make Up' : kind === 'dropin' ? 'Drop In' : kind === 'trial' ? 'Trial' : null);
  const events = (child.history || []).map((h, idx) => {
    const isExtra = h.kind === 'makeup' || h.kind === 'dropin' || h.kind === 'trial';
    const enr = !isExtra && h.classId ? byClass.get(h.classId)?.enrollmentIds[0] ?? null : null;
    return {
      id: `${child.id}:${h.date}:${h.classId || 'none'}:${idx}`,
      date: h.date,
      classId: h.classId || null,
      present: !!h.present,
      absent: !h.present && !h.unmarked,
      detail: detailOf(h.kind),
      enrollmentId: enr,
      kind: isExtra ? 'makeup' : 'regular',
    };
  });
  const classRate = (classId, since) => {
    const marked = events.filter((e) => e.date && e.date <= today && e.kind === 'regular' && e.classId === classId && (e.present || e.absent));
    const possible = marked.length;
    const attended = new Set(marked.filter((e) => e.present).map((e) => e.date)).size;
    return { percent: possible ? Math.min(100, Math.round((attended / possible) * 100)) : 0, attended, possible, makeups: 0, since };
  };
  const classes = [...byClass.values()].map((c) => ({ classId: c.classId, label: c.label, enrollmentIds: c.enrollmentIds, rate: classRate(c.classId, c.since) }));
  const regularMarked = events.filter((e) => e.date && e.date <= today && e.kind === 'regular' && (e.present || e.absent));
  const overallPossible = regularMarked.length;
  const regularAttendedDays = new Set(regularMarked.filter((e) => e.present).map((e) => e.date)).size;
  const attendedMakeups = (child.history || []).filter((h) => h.date && h.date <= today && !h.unmarked && h.present && (h.kind === 'makeup' || h.kind === 'dropin')).length;
  const overallAttended = regularAttendedDays + attendedMakeups;
  const overall = overallPossible > 0
    ? { percent: Math.min(100, Math.round((overallAttended / overallPossible) * 100)), attended: overallAttended, possible: overallPossible, makeups: attendedMakeups, since: child.firstDay || null }
    : null;
  const labelOf = (classId) => (classId && classesById.get(classId)?.name) || 'Class';
  return buildAttendanceHistory({ events, classes, overall, today, labelOf });
}

export function createFamilyHandler(cfg, { directory, otp, requests, now = () => Date.now(), fetchImpl = globalThis.fetch, log = () => {}, googleVerify, onSetCookie, community = memoryCommunityStore(), kids = memoryKidsStore(), board = memoryBoardStore(), siteUrl = '', email = null, emailSender = null, passwords = memoryPasswordStore(), calendar = memoryCalendarStore(), welcome = memoryWelcomeStore(), closures = null, beltTestCalendar = null, studioCalendarIcs = null, promotionsReader = null, billingReader = null, invites = null, attendance = null, applier: injectedApplier = null, audit = memoryAuditStore(), photoMeta = memoryPhotoMetaStore(), photoStore: injectedPhotoStore = null } = {}) {
  // The one Airtable write path (approve -> apply). Needs the flag, a server-side write token, and a non-test site.
  const applier = cfg.flags.applyChanges && !cfg.testSite ? injectedApplier || createChangeApplier({ baseId: cfg.airtableBaseId, token: cfg.airtableWriteToken, fetchImpl }) : null;
  const limiter = createLimiter({ now });
  const verifyGoogle = googleVerify || createGoogleVerifier({ clientId: cfg.googleClientId, fetchImpl, now });
  const tag = (v) => logTag(v, cfg.secret);
  const passwordAuth = createPasswordAuth({ secret: cfg.secret, gym: cfg.gym, store: passwords, now });
  const resolvedSessions = new WeakMap();

  async function issue(guardianIds, via) {
    const gids = [...new Set(guardianIds)].sort();
    const fam = familyIdOf(gids, cfg.secret);
    const sv = cfg.flags.passwordAuth ? await passwordAuth.sessionVersion(gids) : 0;
    // Guardian ids travel inside the signed token, so the server never trusts the client for them.
    const { token } = signFamilySession({ fam, gids, gym: cfg.gym, via, ...(sv > 0 ? { sv } : {}), now: now(), days: cfg.sessionDays }, cfg.secret);
    return { fam, token };
  }

  function parseSession(req) {
    const p = verifyFamilySession(readToken(req), cfg.secret, { now: now(), gym: cfg.gym });
    if (!p) return null;
    const gids = p.g.filter((x) => typeof x === 'string');
    if (!gids.length || familyIdOf(gids, cfg.secret) !== p.fam) return null;
    return { fam: p.fam, via: p.via, gids, sv: typeof p.sv === 'number' ? p.sv : 0 };
  }

  function session(req) {
    if (resolvedSessions.has(req)) return resolvedSessions.get(req);
    return parseSession(req);
  }

  // The token is ONLY sent as an HttpOnly cookie, never in the body, so page scripts can't read it.
  function signedIn(s, display) {
    const c = sessionCookie(s.token, cfg.sessionDays);
    if (onSetCookie) onSetCookie(c); // test hook (happy-dom hides Set-Cookie); unused in production
    return json(200, { ok: true, display }, { 'set-cookie': c });
  }
  const noMatch = () => json(200, { ok: false, reason: 'no_match' });

  /** Phase 9: swap in the live day-by-day history (read when a page opens; cached 15 min per family). */
  async function withHistory(familyKey, children) {
    if (!cfg.flags.attendanceHistory || !attendance || !children.length) return children;
    const r = await attendance.forFamily(tag(familyKey), children.map((c) => ({ id: c.id, firstName: c.firstName, lastName: c.lastName })), hstToday(now()));
    if (!r.ok) return children; // keep whatever the directory had (falls back to "coming soon" when empty)
    for (const c of children) {
      c.history = r.byStudent.get(c.id) || [];
      c.historyLive = true;
    }
    return children;
  }

  /**
   * Phase 11: assisting credits for ONE student (lifetime). Returns a number > 0, or null = show nothing (flag off, list empty,
   * no reader or token, a failed read, or zero). Never 0, never an error. One request path, same reader/guards/cache as phase 9.
   */
  async function assistingCredits(key, student) {
    if (!cfg.flags.assisting || !attendance || !cfg.assistingDetails.length || !student) return null;
    const r = await attendance.assistingForFamily(tag(key), [{ id: student.id, firstName: student.firstName, lastName: student.lastName }], hstToday(now()), cfg.assistingDetails);
    const n = r.ok ? r.byStudent.get(student.id) : null;
    return n > 0 ? n : null;
  }

  async function loadAll(s) {
    const [fam, classes] = await Promise.all([directory.loadFamily(s.gids), directory.listClasses()]);
    const visible = classes.filter((c) => !cfg.studio.hiddenClassCodes.includes(c.code));
    return { fam, classes: visible, classesById: new Map(classes.map((c) => [c.id, c])) };
  }

  const staffAuth = createStaffAuth(cfg, now);
  const boardRoute = createBoardRoutes({ cfg, directory, store: board, requests, limiter, now, tag, json, err, body, familySession: session, staffAuth, log });
  const kidsRoute = createKidsRoutes({ cfg, directory, store: kids, limiter, now, tag, json, err, body, familySession: session, onSetCookie, staffAuth, myEvents: cfg.flags.studioEvents ? boardRoute.myEventsFor : null, email, withHistory: (studentId, list) => withHistory(`kid:${studentId}`, list), assistingCredits: (studentId, student) => assistingCredits(`kid:${studentId}`, student) });
  const communityRoute = createCommunityRoutes({ cfg, directory, store: community, otp, limiter, now, log, tag, json, err, body, familySession: session, staffAuth, siteUrl, ...(cfg.flags.assisting ? { assistingFor: async (k, st) => assistingCredits(k, st) } : {}), beltGuide: { published: () => beltGuidePublished(), view: () => beltGuideView() } });
  const inviteRoute = createInviteRoutes({ cfg, directory, store: invites || board, requests, otp, email, limiter, now, tag, json, err, body, familySession: session, staffAuth, signedIn, issue, siteUrl, log });
  const emailQueueRoute = createEmailQueueRoutes({ cfg, requests, directory, invites: invites || board, sender: email?.sender || null, limiter, now, tag, json, err, body, staffAuth, reviewedSignOff, log });
  // Family photos P1: bytes in a private R2 bucket (or memory in dev/tests); metadata in Blobs. Flag off = 404 (photosRoutes).
  let photoStore = injectedPhotoStore;
  if (!photoStore && cfg.flags.photos) {
    if (cfg.photosStore === 'r2') {
      try {
        photoStore = r2PhotoStore({ ...cfg.photosR2, fetchImpl, now });
      } catch {
        photoStore = null; // not configured: the photo routes answer 404 rather than half-working
      }
    } else photoStore = memoryPhotoStore({ now });
  }
  const photosRoute = createPhotosRoutes({ cfg, directory, meta: photoMeta, photoStore, now, tag, json, err, body, familySession: session, staffAuth, limiter, kids, log });
  const ohanaRoute = createOhanaRoutes({ cfg, directory, store: photoMeta, now, tag, json, err, body, familySession: session }); // Mindful Ohana D2 (flag off = 404)
  const staffRoute = createStaffRoutes({ cfg, requests, community, kids, board, directory, limiter, now, tag, json, err, body, staffAuth, onSetCookie, reviewedSignOff, applier, audit, log });
  const passwordRoute = createPasswordRoutes({ cfg, directory, passwordAuth, sender: emailSender || email?.sender || null, limiter, now, tag, json, err, body, issue, signedIn, siteUrl, log });
  const calendarService = createCalendarService({ secret: cfg.secret, gym: cfg.gym, store: calendar, now });
  const calendarRoute = createCalendarRoutes({ cfg, directory, calendarService, closures, now, tag, json, err, body, familySession: session, siteUrl, hstToday, log });
  const promotionsRoute = createPromotionsRoutes({ cfg, directory, board, promotionsReader, beltTestCalendar, withHistory, beltGuidePublished, now, tag, json, err, familySession: session, hstToday, log });
  const studioCalendarRoute = createStudioCalendarRoutes({ cfg, directory, board, closures, studioCalendarIcs, now, tag, json, err, familySession: session, hstToday, log });
  const welcomeRoute = createWelcomeRoutes({ cfg, store: welcome, limiter, now, tag, json, err, body, familySession: session, log });

  return async function handle(req, { ip = 'unknown' } = {}) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '');
    const route = `${req.method} ${path}`;
    const ipKey = tag(`ip:${ip}`);
    try {
      if (!cfg.enabled) return err(404, 'not_enabled', 'Mindful Ohana is not switched on yet.');
      if (!limiter.hit(`r:${ipKey}`, LIMITS.readsPerIp.limit, LIMITS.readsPerIp.windowMs)) return err(429, 'slow_down', 'Too many requests. Try again in a minute.');
      if ((req.method === 'POST' || req.method === 'PUT') && !/application\/json/i.test(req.headers.get('content-type') || '')) return err(415, 'json_only', 'Send JSON.');

      if (route === 'GET /family-api/health') return json(200, { ok: true });
      if (route === 'GET /family-api/config') return json(200, publicConfig(cfg));

      // Email + password sign-in.
      if (path.startsWith('/family-api/auth/password/')) {
        const out = await passwordRoute(route, req, ip);
        if (out) return out;
      }

      if (route === 'POST /family-api/auth/google') {
        if (!limiter.hit(`g:${ipKey}`, LIMITS.googlePerIp.limit, LIMITS.googlePerIp.windowMs)) return err(429, 'slow_down', 'Too many tries. Try again later.');
        const b = await body(req, 6000);
        let id;
        try {
          id = await verifyGoogle(b.credential);
        } catch (e) {
          log(`${route} 401 ${e instanceof GoogleTokenError ? e.code : 'error'}`);
          return err(401, 'google_failed', "We couldn't confirm that Google sign-in. Please try again.");
        }
        const gids = await directory.findGuardiansByEmail(id.email);
        log(`${route} match=${gids.length}`);
        if (!gids.length) return noMatch();
        return signedIn(await issue(gids, 'google'), maskEmail(id.email));
      }

      if (route === 'POST /family-api/auth/phone/start') {
        if (!otp) return err(503, 'phone_not_ready', 'Phone sign-in is not set up yet. Please use Google, or text the studio.');
        const b = await body(req);
        const e164 = toE164US(b.phone);
        if (!e164) return err(400, 'bad_phone', 'Enter a 10-digit US mobile number.');
        const pk = tag(`p:${e164}`);
        if (!limiter.hit(`os:${ipKey}`, LIMITS.otpStartPerIp.limit, LIMITS.otpStartPerIp.windowMs) || !limiter.hit(`op:${pk}`, LIMITS.otpStartPerPhone.limit, LIMITS.otpStartPerPhone.windowMs)) {
          return err(429, 'slow_down', 'Too many codes. Please wait 15 minutes.');
        }
        // Always answer the same way, so nobody can test which numbers are on file.
        const gids = await directory.findGuardiansByPhone(e164);
        const sent = gids.length ? await otp.start(e164) : null;
        log(`${route} sent=${sent?.ok ? 1 : 0}${sent && !sent.ok ? ` fail=${sent.reason || 'provider'}` : ''} p=${pk}`);
        return json(200, { ok: true, sentTo: maskPhone(e164) });
      }

      if (route === 'POST /family-api/auth/phone/verify') {
        if (!otp) return err(503, 'phone_not_ready', 'Phone sign-in is not set up yet.');
        const b = await body(req);
        const e164 = toE164US(b.phone);
        const code = String(b.code ?? '').replace(/\D/g, '');
        if (!e164 || code.length !== 6) return err(400, 'bad_code', 'Enter the 6-digit code.');
        const pk = tag(`p:${e164}`);
        if (limiter.locked(`ol:${pk}`)) return err(429, 'locked', 'Too many tries. Please wait 15 minutes and ask for a new code.');
        if (!limiter.hit(`ov:${pk}`, LIMITS.otpVerifyPerPhone.limit, LIMITS.otpVerifyPerPhone.windowMs)) {
          limiter.lock(`ol:${pk}`, LIMITS.otpVerifyPerPhone.lockMs);
          return err(429, 'locked', 'Too many tries. Please wait 15 minutes and ask for a new code.');
        }
        const gids = await directory.findGuardiansByPhone(e164);
        if (!gids.length) return err(401, 'bad_code', "That code didn't work. Check it and try again.");
        const r = await otp.check(e164, code);
        if (!r.ok) return err(401, 'bad_code', "That code didn't work. Check it and try again.");
        limiter.reset(`ov:${pk}`);
        log(`${route} ok p=${pk}`);
        return signedIn(await issue(gids, 'phone'), maskPhone(e164));
      }

      // Resolve session version once per request so password changes invalidate older sessions everywhere.
      const parsedSess = parseSession(req);
      if (parsedSess && cfg.flags.passwordAuth) {
        const currentSv = await passwordAuth.sessionVersion(parsedSess.gids);
        resolvedSessions.set(req, currentSv > 0 && parsedSess.sv !== currentSv ? null : parsedSess);
      } else {
        resolvedSessions.set(req, parsedSess);
      }

      // Mindful Ohana v1.1: signed, per-guardian, revocable .ics calendar export (behind FAMILY_FLAG_CALENDAR_FEED; off = 404).
      if (path.startsWith('/family-api/calendar/')) {
        return await calendarRoute(route, req);
      }

      // Phase 5: staff invite links, invite sign-in, welcome walkthrough. Off = 404.
      if (path.startsWith('/family-api/staff/invites') || path.startsWith('/family-api/auth/invite') || path === '/family-api/onboarding') {
        const out = await inviteRoute(route, req, ip);
        if (out) return out;
        return err(404, 'not_found', 'Not found.');
      }

      // ---------- email sign-in: code + optional magic link; guardians need no phone or Google ----------
      if (route === 'POST /family-api/auth/email/start') {
        if (!email) return err(503, 'email_not_ready', 'Email sign-in is not set up yet.');
        const b = await body(req);
        const e = normEmail(b.email);
        if (!e) return err(400, 'bad_email', 'Enter an email address like name@example.com.');
        const ek = tag(`e:${e}`);
        if (!limiter.hit(`es:${ipKey}`, LIMITS.otpStartPerIp.limit, LIMITS.otpStartPerIp.windowMs) || !limiter.hit(`ep:${ek}`, LIMITS.otpStartPerPhone.limit, LIMITS.otpStartPerPhone.windowMs)) {
          return err(429, 'slow_down', 'Too many codes. Please wait 15 minutes.');
        }
        // Same answer whether or not the address is on file.
        const gids = await directory.findGuardiansByEmail(e);
        const sent = gids.length ? await email.start('family', e, { gids }) : null;
        log(`${route} sent=${sent?.ok ? 1 : 0}${sent && !sent.ok ? ` fail=${sent.reason || 'provider'}` : ''} e=${ek}`);
        return json(200, { ok: true, sentTo: maskEmail(e), link: !!email.magicLink });
      }
      if (route === 'POST /family-api/auth/email/verify') {
        if (!email) return err(503, 'email_not_ready', 'Email sign-in is not set up yet.');
        const b = await body(req);
        const e = normEmail(b.email);
        const code = String(b.code ?? '').replace(/\D/g, '');
        if (!e || code.length !== 6) return err(400, 'bad_code', 'Enter the 6-digit code.');
        const ek = tag(`e:${e}`);
        if (limiter.locked(`el:${ek}`)) return err(429, 'locked', 'Too many tries. Please wait 15 minutes and ask for a new code.');
        if (!limiter.hit(`ev:${ek}`, LIMITS.otpVerifyPerPhone.limit, LIMITS.otpVerifyPerPhone.windowMs)) {
          limiter.lock(`el:${ek}`, LIMITS.otpVerifyPerPhone.lockMs);
          return err(429, 'locked', 'Too many tries. Please wait 15 minutes and ask for a new code.');
        }
        const gids = await directory.findGuardiansByEmail(e);
        if (!gids.length) return err(401, 'bad_code', "That code didn't work. Check it and try again.");
        const r = await email.check('family', e, code);
        if (!r.ok) return err(401, 'bad_code', "That code didn't work. Check it and try again.");
        limiter.reset(`ev:${ek}`);
        log(`${route} ok e=${ek}`);
        return signedIn(await issue(gids, 'email'), maskEmail(e));
      }
      if (route === 'POST /family-api/auth/email/link') {
        if (!email || !email.magicLink) return err(404, 'not_found', 'Not found.');
        if (!limiter.hit(`elk:${ipKey}`, 20, 15 * 60_000)) return err(429, 'slow_down', 'Too many tries. Please wait 15 minutes.');
        const b = await body(req);
        const r = await email.checkLink('family', b.token);
        const gids = Array.isArray(r.meta?.gids) ? r.meta.gids.filter((x) => typeof x === 'string') : [];
        if (!r.ok || !gids.length || !(await directory.loadFamily(gids)).guardians.length) return err(401, 'bad_link', 'That link has expired or was already used. Ask for a new code.');
        log(`${route} ok`);
        return signedIn(await issue(gids, 'email'), 'your email');
      }

      if (route === 'POST /family-api/auth/signout') return json(200, { ok: true }, { 'set-cookie': CLEAR_COOKIE });

      // Account link without a session (no match at sign-in): info-only request, rate-limited, nothing returned.
      if (route === 'POST /family-api/link-request') {
        if (!limiter.hit(`lr:${ipKey}`, 3, 3600_000)) return err(429, 'slow_down', 'Please try again later.');
        const b = await body(req);
        const v = validateRequest('account_link', b.payload, { child: null, classes: [], today: hstToday(now()), flags: cfg.flags });
        const at = new Date(now()).toISOString();
        await requests.put({ id: newRequestId(), schema: REQUEST_SCHEMA, gym: cfg.gym, type: 'account_link', risk: v.risk, status: 'new', familyId: null, guardianIds: [], studentId: null, studentName: '', submittedBy: { via: 'none', display: v.payload.name }, payload: v.payload, summary: v.summary, familyNote: '', createdAt: at, updatedAt: at, history: [{ at, by: 'family', status: 'new' }] });
        return json(200, { ok: true });
      }

      // Phase 2 Mindful Families: kid accounts, kid chat, guardian oversight, events.
      // Family photos P1: the kid's own photos (FAMILY_FLAG_KIDS + PHOTOS + KID_PHOTOS; off = 404). Under /family-api/kids/ so the kid cookie is sent.
      if (path === '/family-api/kids/photos' || path.startsWith('/family-api/kids/photos/')) return await photosRoute(route, req, ip);
      if (path.startsWith('/family-api/kids/')) {
        if (!cfg.flags.kids) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        return await kidsRoute(route, req, ip);
      }

      // Phase 4: studio events + Opportunities board (guardian /board/*, staff /staff/board/*).
      if (path.startsWith('/family-api/board/') || path.startsWith('/family-api/staff/board/')) {
        const out = await boardRoute(route, req, ip);
        if (out) return out;
        return err(404, 'not_found', 'Not found.');
      }

      // Family photos P1 (FAMILY_FLAG_PHOTOS, off = 404).
      if (path.startsWith('/family-api/photos') || path.startsWith('/family-api/notifications') || path.startsWith('/family-api/staff/photos')) return await photosRoute(route, req, ip);
      if (path.startsWith('/family-api/ohana/')) return await ohanaRoute(route, req, path);

      // Staff "Families" area: session, requests queue, replies contract, community lists.
      if (path.startsWith('/family-api/staff/')) {
        // Phase 6: coach-approved email replies and invites. Off = 404.
        const eq = await emailQueueRoute(route, req);
        if (eq) return eq;
        const out = await staffRoute(route, req, ip);
        if (out) return out;
      }

      // Community layer: family sharing settings, prospect access, recommendations, verified record links.
      if (/^\/family-api\/(community|prospect|staff|verify)\//.test(path)) {
        if (!cfg.flags.community) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        const out = await communityRoute(route, req, ip);
        if (out) return out;
        return err(404, 'not_found', 'Not found.');
      }

      // Mindful Ohana: read-only Belt & Promotion Journey + upcoming belt test dates (behind FAMILY_FLAG_BELT_JOURNEY; off = 404).
      if (/^\/family-api\/children\/[A-Za-z0-9_-]+\/promotions$/.test(path)) {
        const out = await promotionsRoute(route, req, path);
        if (out) return out;
      }

      // Mindful Ohana: read-only upcoming studio events & closures calendar (behind FAMILY_FLAG_STUDIO_CALENDAR; off = 404).
      if (path === STUDIO_CALENDAR_PATH) {
        const out = await studioCalendarRoute(route, req, path);
        if (out) return out;
      }

      // Mindful Ohana: first-run guardian welcome (behind FAMILY_FLAG_WELCOME; off = 404).
      if (path === WELCOME_PATH) {
        const out = await welcomeRoute(route, req, path);
        if (out) return out;
      }

      // ---------- signed-in routes ----------
      const s = session(req);
      if (!s) return err(401, 'signed_out', 'Please sign in.');
      const ftag = tag(s.fam);

      if (route === 'GET /family-api/me') {
        const { fam, classesById } = await loadAll(s);
        await withHistory(s.fam, fam.children);
        log(`${route} 200 f=${ftag}`);
        return json(200, {
          familyId: s.fam,
          via: s.via,
          today: hstToday(now()),
          guardians: fam.guardians.map((g) => ({ firstName: g.firstName })),
          contactPrefs: { smsPromos: fam.guardians.some((g) => g.smsPromos), smsSurveys: fam.guardians.some((g) => g.smsSurveys) },
          possibleDuplicate: s.gids.length > 1,
          children: fam.children.map((c) => publicChild(c, classesById)),
        });
      }
      if (path === '/family-api/me') return err(405, 'read_only', 'This endpoint is read-only.');

      // v1.14.117 (FAMILY_FLAG_MESSAGES): messages with the studio, IN THE APP ONLY. A message is stored as a "question" request with
      // replyChannel 'app' (staff draft a reply, a coach posts it in the app); it is never texted or emailed, and creating one notifies
      // nobody outside the staff desk. The family sees only its own messages, and a reply only once it has been posted.
      if (route === 'GET /family-api/messages' || route === 'POST /family-api/messages') {
        if (!cfg.flags.messages) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        if (req.method === 'POST') {
          const b = await body(req, 4000);
          if (!b || typeof b !== 'object' || Object.keys(b).some((k) => k !== 'text' && k !== 'topic')) return err(400, 'bad_payload', 'Send just the message.');
          if (!limiter.hit(`m:${ftag}`, LIMITS.requestsPerFamilyDay.limit, LIMITS.requestsPerFamilyDay.windowMs)) return err(429, 'slow_down', "That's a lot of messages for one day. Please text the studio.");
          const fam = await directory.loadFamily(s.gids);
          const v = validateRequest('question', { topic: b.topic, text: b.text }, { child: null, children: fam.children, classes: [], today: hstToday(now()), flags: cfg.flags });
          const at = new Date(now()).toISOString();
          const r = {
            id: newRequestId(), schema: REQUEST_SCHEMA, gym: cfg.gym, type: 'question', risk: v.risk, status: 'new', familyId: s.fam, guardianIds: s.gids,
            studentId: null, studentName: '', submittedBy: { via: s.via, display: fam.guardians[0]?.firstName || 'Family' }, payload: v.payload, summary: v.summary,
            familyNote: '', createdAt: at, updatedAt: at, replyChannel: 'app', origin: 'messages', history: [{ at, by: 'family', status: 'new', note: 'message (in app)' }],
          };
          await requests.put(r);
          log(`${route} 201 f=${ftag}`);
          return json(201, { message: publicMessage(r) });
        }
        const list = (await requests.listByFamily(s.fam)).filter((r) => r.gym === cfg.gym && r.type === 'question' && r.replyChannel === 'app' && r.status !== 'withdrawn');
        list.sort((a, b2) => String(a.createdAt).localeCompare(String(b2.createdAt)));
        log(`${route} 200 n=${list.length} f=${ftag}`);
        return json(200, { messages: list.map(publicMessage) });
      }
      if (path === '/family-api/messages') return err(405, 'method_not_allowed', 'Not allowed.');

      // v1.14.116 (FAMILY_FLAG_SHOW_BILLING): the memberships the signed-in guardian pays for, read only. Nothing is written or charged.
      if (route === 'GET /family-api/billing') {
        if (!cfg.flags.showBilling) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        const reader = billingReader || (cfg.directory === 'airtable' ? null : memoryBillingReader({ directory }));
        if (!reader) return json(200, { available: false, memberships: [] });
        const fam = await directory.loadFamily(s.gids);
        let r;
        try {
          r = await reader.forFamily(tag(s.fam), s.gids, fam.children);
        } catch {
          log(`${route} 503 read_failed f=${ftag}`);
          return err(503, 'billing_unavailable', "Couldn't load your billing summary right now. Please try again in a moment.");
        }
        log(`${route} 200 n=${r.memberships.length} f=${ftag}`);
        return json(200, { available: true, memberships: r.memberships, ...(r.sample ? { sample: true } : {}) });
      }
      if (path === '/family-api/billing') return err(405, 'read_only', 'This endpoint is read-only.');

      // v1.14.114 (FAMILY_FLAG_CHILD_SCHEDULE): one child's schedule, read only. Ownership is checked before anything else is read.
      const scheduleMatch = /^\/family-api\/children\/([A-Za-z0-9_-]+)\/schedule$/.exec(path);
      if (scheduleMatch) {
        if (!cfg.flags.childSchedule) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        if (req.method !== 'GET') return err(405, 'read_only', 'This endpoint is read-only.');
        const { fam, classesById } = await loadAll(s);
        const child = fam.children.find((c) => c.id === scheduleMatch[1]) || null;
        if (!child) {
          log(`GET /family-api/children/:id/schedule 403 f=${ftag}`);
          return err(403, 'not_your_child', "We couldn't find that student on your account.");
        }
        const today = hstToday(now());
        const to = new Date(Date.parse(today + 'T12:00:00Z') + (CHILD_SCHEDULE_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
        const [closedDates] = await Promise.all([collectClosures({ closures, from: today, to }), withHistory(s.fam, [child])]);
        log(`GET /family-api/children/:id/schedule 200 f=${ftag}`);
        return json(200, buildChildSchedule({ child, classesById, closures: closedDates, today }));
      }

      const childMatch = /^\/family-api\/children\/([A-Za-z0-9_-]+)$/.exec(path);
      if (childMatch) {
        if (req.method !== 'GET') return err(405, 'read_only', 'This endpoint is read-only.');
        const { fam, classesById } = await loadAll(s);
        const child = fam.children.find((c) => c.id === childMatch[1]) || null;
        // Strict authorization: check ownership BEFORE loading or building attendance history.
        if (!child) {
          log(`${route} 403 f=${ftag}`);
          return err(403, 'not_your_child', "We couldn't find that student on your account.");
        }
        await withHistory(s.fam, [child]);
        const today = hstToday(now());
        log(`${route} 200 f=${ftag}`);
        return json(200, {
          today,
          memberSince: memberSince(child.firstDay, today),
          child: publicChild(child, classesById),
          attendanceHistory: buildChildAttendanceHistory(child, classesById, today),
        });
      }

      if (route === 'GET /family-api/home') {
        // Mindful Ohana v1.1. Read-only; the family's own children, studio closures, and (only if FAMILY_FLAG_REQUESTS is on) own requests.
        if (!cfg.flags.familyHome) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        const today = hstToday(now());
        const weekEnd = new Date(Date.parse(today + 'T12:00:00Z') + 6 * 86_400_000).toISOString().slice(0, 10);
        const [{ fam, classesById }, list, contacts, closedDates] = await Promise.all([
          loadAll(s),
          cfg.flags.requests ? requests.listByFamily(s.fam) : Promise.resolve([]),
          directory.guardianContacts ? directory.guardianContacts(s.gids) : [],
          collectClosures({ closures, from: today, to: weekEnd }),
        ]);
        await withHistory(s.fam, fam.children);
        log(`${route} 200 f=${ftag}`);
        return json(200, { week: buildFamilyWeek({ children: fam.children, classesById, requests: list, closures: closedDates, today }), reach: reachFor(contacts) });
      }
      if (path === '/family-api/home') return err(405, 'read_only', 'This endpoint is read-only.');

      if (route === 'GET /family-api/profile') {
        // t281u: the family's own people, contact masked. Guardians are g1, g2... (no record ids leave the server).
        if (!cfg.flags.profileChanges || !directory.loadGuardianProfiles) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        const [profiles, fam] = await Promise.all([directory.loadGuardianProfiles(s.gids), directory.loadFamily(s.gids)]);
        log(`${route} 200 f=${ftag}`);
        return json(200, {
          guardians: guardianSlots(profiles).map((g) => ({ slot: g.slot, firstName: g.firstName, lastName: g.lastName, email: displayValue('email', g.email), phone: displayValue('phone', g.phone), hasEmail: !!g.email, hasPhone: !!g.phone, smsPromos: !!g.smsPromos, smsSurveys: !!g.smsSurveys })),
          students: fam.children.map((c) => ({ id: c.id, firstName: c.firstName, lastName: c.lastName })),
          fields: { guardian: ['firstName', 'lastName', 'email', 'phone', 'smsPromos', 'smsSurveys'], student: ['firstName', 'lastName'] },
        });
      }

      if (route === 'GET /family-api/classes') {
        const { classes } = await loadAll(s);
        return json(200, { classes: classes.map(({ id, name, title, day, time, ageGroup, spotsOpen }) => ({ id, name, title, day, time, ageGroup, spotsOpen })) });
      }
      if (path === '/family-api/classes') return err(405, 'read_only', 'This endpoint is read-only.');

      if (route === 'GET /family-api/requests') {
        if (!cfg.flags.requests && !cfg.flags.profileChanges) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        const list = await requests.listByFamily(s.fam);
        return json(200, { requests: list.map(publicRequest) });
      }

      if (route === 'POST /family-api/requests') {
        const b = await body(req);
        if (b.type === 'profile_change') {
          if (!cfg.flags.profileChanges || !directory.loadGuardianProfiles) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
          if (!limiter.hit(`q:${ftag}`, LIMITS.requestsPerFamilyDay.limit, LIMITS.requestsPerFamilyDay.windowMs)) return err(429, 'slow_down', "That's a lot of requests for one day. Please text the studio.");
          // One field per request, before value read here (never trusted from the browser); every request waits for Renee.
          const [profiles, fam] = await Promise.all([directory.loadGuardianProfiles(s.gids), directory.loadFamily(s.gids)]);
          const v = validateChange(b.payload ?? {}, { profiles, children: fam.children });
          const open = (await requests.listByFamily(s.fam)).filter((x) => x.type === 'profile_change' && ['new', 'in_review'].includes(x.status));
          if (open.some((x) => x.payload.change.recordId === v.change.recordId && x.payload.change.field === v.change.field)) return err(409, 'already_asked', 'You already asked for that change. Renee will review it soon.');
          if (open.length >= 12) return err(429, 'slow_down', 'Please wait for Renee to review your earlier changes first.');
          const at = new Date(now()).toISOString();
          const r = {
            id: newRequestId(), schema: REQUEST_SCHEMA, gym: cfg.gym, type: 'profile_change', risk: 'low', status: 'new', familyId: s.fam, guardianIds: s.gids,
            studentId: v.studentId, studentName: v.studentName, submittedBy: { via: s.via, display: fam.guardians[0]?.firstName || 'Family' },
            payload: { change: v.change }, summary: v.summary, familyNote: String(b.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 500), createdAt: at, updatedAt: at,
            history: [{ at, by: 'family', status: 'new' }],
          };
          await requests.put(r);
          log(`${route} 201 type=profile_change field=${v.change.key} f=${ftag}`);
          return json(201, { request: publicRequest(r) });
        }
        if (!cfg.flags.requests) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        if (!limiter.hit(`q:${ftag}`, LIMITS.requestsPerFamilyDay.limit, LIMITS.requestsPerFamilyDay.windowMs)) return err(429, 'slow_down', "That's a lot of requests for one day. Please text the studio.");
        const { fam, classes } = await loadAll(s);
        let child = null;
        if (b.studentId != null) {
          child = fam.children.find((c) => c.id === b.studentId) || null;
          // Strict authorization: a child id that is not this family's is refused (and looks the same as a bad id).
          if (!child) {
            log(`${route} 403 f=${ftag}`);
            return err(403, 'not_your_child', "We couldn't find that student on your account.");
          }
        }
        const v = validateRequest(String(b.type || ''), b.payload ?? {}, { child, children: fam.children, classes, today: hstToday(now()), flags: cfg.flags });
        const at = new Date(now()).toISOString();
        const r = {
          id: newRequestId(),
          schema: REQUEST_SCHEMA,
          gym: cfg.gym,
          type: b.type,
          risk: v.risk,
          status: v.status,
          familyId: s.fam,
          guardianIds: s.gids,
          studentId: child?.id || null,
          studentName: child ? `${child.firstName} ${child.lastName}`.trim() : '',
          submittedBy: { via: s.via, display: fam.guardians[0]?.firstName || 'Family' },
          payload: v.payload,
          summary: v.summary,
          familyNote: String(b.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 500),
          createdAt: at,
          updatedAt: at,
          history: [{ at, by: v.autoApplied ? 'auto' : 'family', status: v.status }],
        };
        await requests.put(r);
        log(`${route} 201 type=${r.type} risk=${r.risk} f=${ftag}`);
        return json(201, { request: publicRequest(r) });
      }

      const wd = /^POST \/family-api\/requests\/(frq_[A-Za-z0-9_-]{20})\/withdraw$/.exec(route);
      if (wd) {
        if (!cfg.flags.requests && !cfg.flags.profileChanges) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        const r = await requests.get(wd[1]);
        if (!r || r.familyId !== s.fam) return err(404, 'not_found', 'Request not found.');
        if (!['new', 'in_review'].includes(r.status)) return err(409, 'too_late', 'The studio already handled this one. Send us a message instead.');
        const at = new Date(now()).toISOString();
        r.status = 'withdrawn';
        r.updatedAt = at;
        r.history.push({ at, by: 'family', status: 'withdrawn' });
        await requests.put(r);
        return json(200, { request: publicRequest(r) });
      }

      return err(404, 'not_found', 'Not found.');
    } catch (e) {
      if (e instanceof RequestError) return err(400, e.code, e.message);
      if (e instanceof CommunityError || e instanceof KidsError) return err(e.status, e.code, e.message);
      log(`${route} 500 ${e && e.name ? e.name : 'error'}`);
      return err(500, 'server_error', 'Something went wrong on our side. Please try again.');
    }
  };
}
