// Family app server config. Every secret comes from env (Netlify env vars); nothing secret is ever logged or returned.
// The whole API is OFF unless FAMILY_ENABLED=1.

import { ASSISTING_CHOICES } from './attendanceHistory.mjs';

const DEFAULT_ASSISTING = Object.freeze(['Assistant', 'Assisting', 'Junior Assistant']);

export class FamilyConfigError extends Error {
  constructor(message) {
    super(message);
    this.name = 'FamilyConfigError';
  }
}

/** Studio-specific settings (multi-studio: add an entry, set FAMILY_GYM_ID). */
export const STUDIOS = Object.freeze({
  mima: Object.freeze({
    gym: 'mima',
    name: 'Mindful Martial Arts',
    shortName: 'MiMA',
    /** Mindful Ohana spec D1 (t317u/t318u): the parent app's user-facing name. Internal names (/family, FAMILY_*, cookies) stay. */
    appName: 'Mindful Ohana',
    kidsAppName: 'Mindful Ohana Kids',
    timezone: 'Pacific/Honolulu',
    signOff: '- Mindful Martial Arts team',
    officeDay: 'Tuesday',
    adminName: 'Renee',
    replyPromise: 'usually within one business day',
    giLinks: Object.freeze({
      child: 'https://www.mindfulmartialarts.com/product/gi-child-new-/CJC6P5YFWJZ2PJLIR44EPWMV?cp=true&sa=false&sbp=false&q=false&category_id=3SVNRHYWGHF32EL2B66L7D3L',
      adult: 'https://www.mindfulmartialarts.com/product/gi-adult-new-/5YJWRZNAGEPUK2ZSMWT7A5HV?cp=true&sa=false&sbp=false&q=false&category_id=3SVNRHYWGHF32EL2B66L7D3L',
    }),
    /** Non-class buckets families can't pick. */
    hiddenClassCodes: Object.freeze(['ID_99', '#13', '#14']),
  }),
});

export const FLAG_NAMES = Object.freeze(['selfServeMakeups', 'selfServeContactPrefs', 'showBilling']);
const on = (v) => /^(1|true|yes|on)$/i.test(String(v ?? '').trim());
const off = (v) => /^(0|false|no|off)$/i.test(String(v ?? '').trim());

export function loadFamilyConfig(env = process.env) {
  const rawProfile = String(env.FAMILY_PROFILE || '').trim().toLowerCase();
  const airtableProfile = String(env.AIRTABLE_PROFILE || '').trim().toLowerCase();
  const profile = rawProfile === 'production' ? 'production'
    : rawProfile === 'test' ? 'test'
    : rawProfile === 'dev' ? 'dev'
    : airtableProfile === 'test' ? 'test'
    : 'dev';
  const explicitEnabled = String(env.FAMILY_ENABLED ?? '').trim();
  const explicitPasswordAuth = String(env.FAMILY_FLAG_PASSWORD_AUTH ?? '').trim();
  const explicitFamilyHome = String(env.FAMILY_FLAG_FAMILY_HOME ?? '').trim();
  const explicitCalendarExport = String(env.FAMILY_FLAG_CALENDAR_EXPORT ?? '').trim();
  const explicitCalendarFeed = String(env.FAMILY_FLAG_CALENDAR_FEED ?? '').trim();
  const explicitBeltJourney = String(env.FAMILY_FLAG_BELT_JOURNEY ?? '').trim();
  const explicitChildSchedule = String(env.FAMILY_FLAG_CHILD_SCHEDULE ?? '').trim();
  const explicitAttendanceHistory = String(env.FAMILY_FLAG_ATTENDANCE_HISTORY ?? '').trim();
  const explicitShowBilling = String(env.FAMILY_FLAG_SHOW_BILLING ?? '').trim();
  const explicitMessages = String(env.FAMILY_FLAG_MESSAGES ?? '').trim();
  const explicitStudioCalendar = String(env.FAMILY_FLAG_STUDIO_CALENDAR ?? '').trim();
  const explicitWelcome = String(env.FAMILY_FLAG_WELCOME ?? '').trim();
  const flagDefaultsOn = !off(env.MIMA_FLAG_DEFAULTS);
  // Same TEST-first default pattern as other repo flags: explicit value wins; unset = ON for TEST profile only, OFF in production/dev.
  const enabled = explicitEnabled ? on(explicitEnabled) : profile === 'test' && flagDefaultsOn;
  const passwordAuth = explicitPasswordAuth ? on(explicitPasswordAuth) : profile === 'test' && flagDefaultsOn;
  const familyHome = explicitFamilyHome ? on(explicitFamilyHome) : profile === 'test' && flagDefaultsOn;
  const calendarExport = explicitCalendarExport ? on(explicitCalendarExport) : profile === 'test' && flagDefaultsOn;
  // v1.14.98 (Claude Code review of feat/agy-ohana-home): the signed, subscribable .ics feed is NEW behaviour (a public
  // capability URL), so it has its own flag instead of riding on FAMILY_FLAG_CALENDAR_EXPORT (the in-browser week file).
  const calendarFeed = explicitCalendarFeed ? on(explicitCalendarFeed) : profile === 'test' && flagDefaultsOn;
  // Mindful Ohana: read-only Belt & Promotion Journey + upcoming belt test dates (TEST on, LIVE off).
  const beltJourney = explicitBeltJourney ? on(explicitBeltJourney) : profile === 'test' && flagDefaultsOn;
  // v1.14.114: one child's class schedule (weekly classes + the next 4 weeks, closures and pauses). TEST on, LIVE off.
  const childSchedule = explicitChildSchedule ? on(explicitChildSchedule) : profile === 'test' && flagDefaultsOn;
  // v1.14.115: live day-by-day attendance history now follows the TEST-first rule (was off until set on both sites). LIVE: still off
  // unless FAMILY_FLAG_ATTENDANCE_HISTORY=1 (Gabe's Phase 9 'off until I say go' stands for LIVE). Needs the read token to load.
  const attendanceHistory = explicitAttendanceHistory ? on(explicitAttendanceHistory) : profile === 'test' && flagDefaultsOn;
  // v1.14.116: the read-only membership & billing summary (GET /family-api/billing). TEST on, LIVE off.
  const showBilling = explicitShowBilling ? on(explicitShowBilling) : profile === 'test' && flagDefaultsOn;
  // v1.14.117: Messages with the studio, in the app only (draft + coach review + posted in the app; never texted or emailed). TEST on, LIVE off.
  const messages = explicitMessages ? on(explicitMessages) : profile === 'test' && flagDefaultsOn;
  // Mindful Ohana: read-only upcoming studio events & closures calendar on the Schedule tab (TEST on, LIVE off).
  const studioCalendar = explicitStudioCalendar ? on(explicitStudioCalendar) : profile === 'test' && flagDefaultsOn;
  // Mindful Ohana: first-run guardian welcome card + guided tour + Family-tab replay (TEST on, LIVE off).
  const welcome = explicitWelcome ? on(explicitWelcome) : profile === 'test' && flagDefaultsOn;
  const gym = env.FAMILY_GYM_ID || 'mima';
  const studio = STUDIOS[gym];
  if (!studio) throw new FamilyConfigError(`Unknown FAMILY_GYM_ID "${gym}".`);
  const secret = String(env.FAMILY_SESSION_SECRET ?? '');
  if (enabled && secret.length < 32) throw new FamilyConfigError('FAMILY_SESSION_SECRET must be set (32+ characters).');
  const otpProvider = env.FAMILY_OTP_PROVIDER || (profile === 'production' ? 'twilio-verify' : 'fake');
  if (profile === 'production' && otpProvider === 'fake') throw new FamilyConfigError('The fake OTP provider is not allowed in production.');
  if (!['fake', 'twilio-verify', 'quo', 'none'].includes(otpProvider)) throw new FamilyConfigError(`Unknown FAMILY_OTP_PROVIDER "${otpProvider}".`);
  const directory = env.FAMILY_DIRECTORY || (profile === 'production' ? 'airtable' : 'memory');
  if (profile === 'production' && directory === 'memory') throw new FamilyConfigError('The fixture directory is not allowed in production.');
  const flags = Object.freeze({
    // Mindful Ohana v1 is read-only "My kids": guardian requests stay built but OFF by default everywhere.
    requests: on(env.FAMILY_FLAG_REQUESTS),
    // Email + password sign-in: ON in TEST by default, OFF in LIVE/production.
    passwordAuth,
    selfServeMakeups: on(env.FAMILY_FLAG_SELF_SERVE_MAKEUPS),
    selfServeContactPrefs: on(env.FAMILY_FLAG_SELF_SERVE_CONTACT_PREFS),
    showBilling,
    // Community layer (Who trains here, recommendations, verified record links). Off until Gabe turns it on.
    community: on(env.FAMILY_FLAG_COMMUNITY),
    // Phase 2 "Mindful Families" (kid accounts, kid chat, events board). Off until Gabe turns it on.
    kids: on(env.FAMILY_FLAG_KIDS),
    // Phase 4: studio events with guardian RSVP, and the Opportunities board. Off until Gabe turns them on.
    studioEvents: on(env.FAMILY_FLAG_STUDIO_EVENTS),
    opportunities: on(env.FAMILY_FLAG_OPPORTUNITIES),
    // Phase 5: staff invite links + the guardian welcome walkthrough. Off until Gabe turns it on.
    invites: on(env.FAMILY_FLAG_INVITES),
    emailReplies: on(env.FAMILY_FLAG_EMAIL_REPLIES),
    // Mindful Ohana v1.1: family home "This week", "How we reach you" (masked, read-only), attendance by month. ON in TEST by default, OFF in LIVE/production.
    familyHome,
    // Phase 8: the kid's own "My training" card in the kid app (needs FAMILY_FLAG_KIDS too). Off until Gabe says go.
    kidTraining: on(env.FAMILY_FLAG_KID_TRAINING),
    // Phase 9: read-only day-by-day attendance from Current_Attendances. Off by default.
    attendanceHistory,
    // Mindful Ohana v1.1: signed, per-guardian, revocable .ics calendar export (read-only, HST, closures excluded). ON in TEST by default, OFF in LIVE/production.
    calendarExport,
    // v1.14.98: the private calendar link (/family-api/calendar/*): create, reset, turn off, and the .ics feed it serves. TEST on, LIVE off.
    calendarFeed,
    // Mindful Ohana: read-only Belt & Promotion Journey + upcoming belt test dates (/family-api/children/:id/promotions). TEST on, LIVE off.
    beltJourney,
    // v1.14.114: GET /family-api/children/:id/schedule (read only). TEST on, LIVE off.
    childSchedule,
    // v1.14.117: GET/POST /family-api/messages + staff 'post in app'. In-app only. TEST on, LIVE off.
    messages,
    // Mindful Ohana: read-only upcoming studio events & closures calendar (/family-api/studio-calendar). TEST on, LIVE off.
    studioCalendar,
    // Mindful Ohana: first-run guardian welcome (/family-api/welcome). TEST on, LIVE off.
    welcome,
    assisting: on(env.FAMILY_FLAG_ASSISTING),
    // t281u: parents ask for changes (names, contact, opt-ins) that Renee approves. The Airtable WRITE on approve is a separate flag.
    profileChanges: on(env.FAMILY_FLAG_PROFILE_CHANGES),
    // Writes are limited to the fields in server/family/changes.mjs. Never runs on a test site.
    applyChanges: on(env.FAMILY_FLAG_APPLY_CHANGES),
    // Family photos P1 (. All OFF until Gabe says go.
    photos: on(env.FAMILY_FLAG_PHOTOS),
    // Mindful Ohana D2: the shared settings routes. OFF by default.
    ohanaFoundations: on(env.FAMILY_FLAG_OHANA_FOUNDATIONS),
    kidPhotos: on(env.FAMILY_FLAG_KID_PHOTOS),
    photoProfiles: on(env.FAMILY_FLAG_PHOTO_PROFILES),
    // §4.3 weekly "new photos" email: OFF; the first live send also needs FAMILY_PHOTO_DIGEST_WORDING_APPROVED=1 (Gabe's OK).
    photoDigest: on(env.FAMILY_FLAG_PHOTO_DIGEST),
  });
  // Where photo BYTES live: memory (dev/tests) or a private Cloudflare R2 bucket. Never Netlify. Production needs r2.
  const photosStore = String(env.PHOTOS_STORE || (profile === 'production' ? 'r2' : 'memory')).trim().toLowerCase();
  if (!['memory', 'r2'].includes(photosStore)) throw new FamilyConfigError(`Unknown PHOTOS_STORE "${photosStore}".`);
  if (profile === 'production' && photosStore === 'memory' && flags.photos) throw new FamilyConfigError('The memory photo store is not allowed in production.');
  // Phase 5 email sign-in. "none" = no email sign-in. "mock" = local outbox (dev/tests only).
  // Phase 6: Postmark is the recommended default. It only applies when an API key is set, so nothing turns on by itself.
  const emailKey = String(env.FAMILY_EMAIL_API_KEY || '').trim();
  const emailProvider = String(env.FAMILY_EMAIL_PROVIDER || (emailKey ? 'postmark' : 'none')).trim().toLowerCase();
  if (!['none', 'mock', 'postmark', 'resend', 'sendgrid'].includes(emailProvider)) throw new FamilyConfigError(`Unknown FAMILY_EMAIL_PROVIDER "${emailProvider}".`);
  if (profile === 'production' && emailProvider === 'mock') throw new FamilyConfigError('The mock email provider is not allowed in production.');
  const emailFrom = String(env.FAMILY_EMAIL_FROM || '').trim();
  if (emailFrom && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailFrom)) throw new FamilyConfigError('FAMILY_EMAIL_FROM must be a plain address like codes@example.org.');
  // Phase 9: which present/absent source the attendance reader may use. attendance_code is refused outright.
  const attStatus = String(env.FAMILY_ATTENDANCE_STATUS_SOURCE || '').trim().toLowerCase();
  if (attStatus && /attendance_code|fldDemoDlyHcBZZkA/i.test(attStatus)) throw new FamilyConfigError('attendance_code is never read by the family app.');
  if (attStatus && attStatus !== 'checkbox') throw new FamilyConfigError(`Unknown FAMILY_ATTENDANCE_STATUS_SOURCE "${attStatus}".`);
  // Phase 11: which attendance_detail values count as assisting credits. Gabe chose (Nov 18, 10:57 AM HST): Assistant, Assisting,
  // Junior Assistant. "Assistant - Paused" is EXCLUDED (a coach placeholder meaning the assistant is on break). Unset = that default;
  // set to an empty value = none (show nothing). Only the four known choices are accepted.
  const assistingDetails = [...new Set(String(env.FAMILY_ASSISTING_DETAILS ?? DEFAULT_ASSISTING.join(',')).split(',').map((v) => v.trim()).filter(Boolean))].map((v) => {
    const hit = ASSISTING_CHOICES.find((c) => c.toLowerCase() === v.toLowerCase());
    if (!hit) throw new FamilyConfigError(`FAMILY_ASSISTING_DETAILS: "${v}" is not one of ${ASSISTING_CHOICES.join(', ')}.`);
    return hit;
  });
  const cfg = {
    enabled,
    assistingDetails: Object.freeze(assistingDetails),
    profile,
    studio,
    gym,
    googleClientId: env.FAMILY_GOOGLE_CLIENT_ID || null,
    otpProvider,
    emailProvider,
    // Ready = the mock outbox (dev) or a real provider with both a key and a from address.
    emailReady: emailProvider === 'mock' || (emailProvider !== 'none' && !!emailKey && !!emailFrom),
    emailMagicLink: (emailProvider === 'mock' || (emailProvider !== 'none' && !!emailKey && !!emailFrom)) && on(env.FAMILY_EMAIL_MAGIC_LINK),
    fakeOtpCode: /^\d{6}$/.test(String(env.FAMILY_FAKE_OTP_CODE ?? '')) ? String(env.FAMILY_FAKE_OTP_CODE) : '246810',
    directory,
    airtableBaseId: env.FAMILY_AIRTABLE_BASE_ID || null,
    photosStore,
    attendanceStatusSource: attStatus || 'checkbox', // present_yes_no + absent_yes_no
    flags,
    // A test site (or TEST profile) never sends a code to a number or address that is not on its allowlist
    // (an EMPTY allowlist sends nothing) and never writes to Airtable.
    testSite: on(env.FAMILY_TEST_SITE) || profile === 'test',
    sessionDays: 30,
    kids: Object.freeze({
      retentionDefaultDays: [30, 90, 180, 365].includes(Number(env.FAMILY_KIDS_RETENTION_DAYS)) ? Number(env.FAMILY_KIDS_RETENTION_DAYS) : 90,
      moderationRetentionDays: 365,
      kidSessionDays: 14,
    }),
    community: Object.freeze({ prospectMinutes: Math.max(5, Math.min(Number(env.FAMILY_PROSPECT_MINUTES) || 60, 24 * 60)) }),
  };
  // Secrets: non-enumerable so a JSON dump or a log of cfg never shows them.
  Object.defineProperty(cfg, 'secret', { value: secret, enumerable: false });
  Object.defineProperty(cfg, 'staffToken', { value: env.FAMILY_STAFF_TOKEN && env.FAMILY_STAFF_TOKEN.length >= 32 ? env.FAMILY_STAFF_TOKEN : null, enumerable: false });
  Object.defineProperty(cfg, 'staffHandoffSecret', { value: env.FAMILY_STAFF_HANDOFF_SECRET && env.FAMILY_STAFF_HANDOFF_SECRET.length >= 32 ? env.FAMILY_STAFF_HANDOFF_SECRET : null, enumerable: false });
  Object.defineProperty(cfg, 'airtablePat', { value: env.FAMILY_AIRTABLE_PAT || null, enumerable: false });
  // Phase 9: a separate read-only PAT (data.records:read on this base only) for Current_Attendances. Never logged.
  Object.defineProperty(cfg, 'airtableReadToken', { value: String(env.FAMILY_AIRTABLE_READ_TOKEN || '').trim() || null, enumerable: false });
  Object.defineProperty(cfg, 'twilio', {
    value: { accountSid: env.TWILIO_ACCOUNT_SID || null, authToken: env.TWILIO_AUTH_TOKEN || null, serviceSid: env.TWILIO_VERIFY_SERVICE_SID || null },
    enumerable: false,
  });
  // Quo texting for sign-in codes (FAMILY_OTP_PROVIDER=quo). Same env names as the iPad app on `test`.
  const e164 = (v) => {
    const d = String(v ?? '').replace(/\D/g, '');
    return d.length === 10 ? `+1${d}` : d.length === 11 && d[0] === '1' ? `+${d}` : null;
  };
  const quoFrom = /^PN[A-Za-z0-9]+$/.test(String(env.QUO_FROM_NUMBER || '').trim()) ? String(env.QUO_FROM_NUMBER).trim() : e164(env.QUO_FROM_NUMBER);
  let quoBase = 'https://api.openphone.com';
  if (env.QUO_API_BASE) {
    let u = null;
    try {
      u = new URL(String(env.QUO_API_BASE));
    } catch {
      /* invalid */
    }
    if (!u || u.protocol !== 'https:' || !['api.openphone.com', 'api.quo.com'].includes(u.host)) throw new FamilyConfigError('QUO_API_BASE must be https://api.openphone.com or https://api.quo.com.');
    quoBase = `https://${u.host}`;
  }
  const isTestSite = on(env.FAMILY_TEST_SITE) || profile === 'test';
  Object.defineProperty(cfg, 'quo', {
    value: Object.freeze({ apiKey: String(env.QUO_API_KEY || '').trim() || null, from: quoFrom, base: quoBase, allowlist: Object.freeze((() => { const l = String(env.MIMA_SMS_TEST_ALLOWLIST || '').split(',').map(e164).filter(Boolean); return isTestSite && !l.length ? ['+10000000000'] : l; })()) }),
    enumerable: false,
  });
  Object.defineProperty(cfg, 'email', {
    value: Object.freeze({ provider: emailProvider, apiKey: emailKey || null, from: emailFrom || null, replyTo: String(env.FAMILY_EMAIL_REPLY_TO || '').trim() || null, allowlist: Object.freeze((() => { const l = String(env.FAMILY_EMAIL_TEST_ALLOWLIST || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean); return isTestSite && !l.length ? ['nobody@invalid.invalid'] : l; })()) }),
    enumerable: false,
  });
  // Family photos: the R2 keys (one bucket, Object Read & Write). Server env only; never in a response, a log or the browser.
  Object.defineProperty(cfg, 'photosR2', {
    value: Object.freeze({ accountId: String(env.PHOTOS_R2_ACCOUNT_ID || '').trim() || null, accessKeyId: String(env.PHOTOS_R2_ACCESS_KEY_ID || '').trim() || null, secret: String(env.PHOTOS_R2_SECRET || '').trim() || null, bucket: String(env.PHOTOS_R2_BUCKET || '').trim() || null }),
    enumerable: false,
  });
  // t281u: the ONLY Airtable write token the family app can hold. Server env only; never in a response, a log or the browser.
  Object.defineProperty(cfg, 'airtableWriteToken', { value: cfg.testSite ? null : String(env.FAMILY_AIRTABLE_WRITE_TOKEN || '').trim() || null, enumerable: false });
  return Object.freeze(cfg);
}

/** What the browser may know (no secrets). */
export function publicConfig(cfg) {
  return {
    studio: { name: cfg.studio.name, shortName: cfg.studio.shortName, appName: cfg.studio.appName, kidsAppName: cfg.studio.kidsAppName, signOff: cfg.studio.signOff, adminName: cfg.studio.adminName, officeDay: cfg.studio.officeDay, replyPromise: cfg.studio.replyPromise, giLinks: cfg.studio.giLinks },
    auth: { google: !!cfg.googleClientId, googleClientId: cfg.googleClientId, phone: cfg.otpProvider !== 'none', fakeOtp: cfg.otpProvider === 'fake', email: !!cfg.emailReady, emailLink: !!cfg.emailMagicLink, mockEmail: cfg.emailProvider === 'mock', password: !!cfg.flags.passwordAuth, passwordReset: !!cfg.flags.passwordAuth && !!cfg.emailReady },
    flags: cfg.flags,
  };
}
