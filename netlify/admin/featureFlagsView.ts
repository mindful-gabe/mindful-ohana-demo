// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, loadSecureConfig } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { purchasesEnabled } from '../../server/purchases.mjs';
import { flagDefaultsOn, flagOn } from '../../server/flagDefaults.mjs';
import { createAdminHandler } from '../functions/admin-app';
import { featureSettings } from './featureSettings';
// @ts-expect-error existing server module is plain JavaScript
import { sendAllowlistSummary } from '../../server/actionItems.mjs';
import type { FeatureFlagsReport, FlagGroup, FlagSource, FlagState } from '../../src/admin/featureFlagsViewTypes';

type Profile = 'test' | 'production';

// Local TEST-only default, deliberately outside the global finished-feature defaults.
export function featureFlagsViewEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ADMIN_FLAGS_VIEW ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}

// Build-time source-name inventory. No filesystem reads in the deployed function.
// The coverage test checks this against every source file under server/ and netlify/.
// Includes configuration names and comment references, not only boolean feature gates.
/** Names that are configuration (credentials, contact details, URLs, plumbing), not on/off features: never listed as flags. */
export const isConfigName = (name: string) => /(HASH|SECRET|KEY|TOKEN|URL|EMAIL|PHONE|ALLOWLIST|ORIGINS|MODEL|BUILD_ENV|LOCAL_HARNESS|FLAG_DEFAULTS)/.test(name);

export const codeMimaNames: readonly string[] = [
  'MIMA_ADD_STUDENT_PLANNED', 'MIMA_ADMIN_APP', 'MIMA_ADMIN_BIRTHDAYS', 'MIMA_ADMIN_CONTACTS', 'MIMA_ADMIN_DECLUTTER', 'MIMA_ADMIN_ENROLL_ACTIONS', 'MIMA_ADMIN_FAMILIES', 'MIMA_ADMIN_FLAGS_VIEW', 'MIMA_ADMIN_HOME', 'MIMA_ADMIN_HUB', 'MIMA_ADMIN_OFFICE', 'MIMA_ADMIN_PEOPLE', 'MIMA_ADMIN_PERSON_LINE', 'MIMA_ADMIN_PINS', 'MIMA_ADMIN_PIN_HASH', 'MIMA_ADMIN_SIDEBAR', 'MIMA_ADMIN_SIDEBAR_NESTED', 'MIMA_ADMIN_TRENDS', 'MIMA_ADMIN_TWO_PANE', 'MIMA_ADMIN_WAITLIST',
  'MIMA_ACTION_ITEMS', 'MIMA_ACTION_ITEMS_QUO', 'MIMA_ACTION_ITEMS_REDRAFT', 'MIMA_ACTION_ITEMS_SEND_ALLOWLIST', 'MIMA_ACTION_ITEMS_WRITES', 'MIMA_AI_MODEL', 'MIMA_ANY_COACH_CLOCK', 'MIMA_ALLOWED_ORIGINS', 'MIMA_AUTOCHARGE_ON_YES', 'MIMA_BILLING_BOT_SECRET', 'MIMA_BILLING_JOBS', 'MIMA_BILLING_WEBHOOK_KEY', 'MIMA_BILLING_WEBHOOK_URL', 'MIMA_BUILD_ENV', 'MIMA_CLOCK_V2',
  'MIMA_CLOSURES_ICS_URL', 'MIMA_COACH_MENU_NESTED', 'MIMA_COACH_NOTES', 'MIMA_COACH_PIN_HASH', 'MIMA_COACH_PROMOTIONS', 'MIMA_CONTACT_LIST', 'MIMA_CONTRACTOR_APP', 'MIMA_CONTACT_SHARE', 'MIMA_CONTACT_SHARE_OPTOUT_FIELD', 'MIMA_CONTACT_SHARE_VIEW', 'MIMA_DEBUG_ERRORS',
  'MIMA_DETAIL_EDIT', 'MIMA_DO_TODAY', 'MIMA_DO_TODAY_RELMILOCE', 'MIMA_ENROLL_WRITES', 'MIMA_FEEDBACK_READ_SECRET', 'MIMA_FLAG_DEFAULTS', 'MIMA_GROUP_TEXTS_APPROVE', 'MIMA_INBOX_BOT_KEYS', 'MIMA_INBOX_IN_MESSAGES', 'MIMA_LOCAL_HARNESS', 'MIMA_LOST_FOUND',
  'MIMA_NIGHTLY_BACKUP', 'MIMA_OFFICE', 'MIMA_OFFICE_BELTS', 'MIMA_OFFICE_INBOX', 'MIMA_OFFICE_MEMBERSHIPS', 'MIMA_OFFICE_PRINT',
  'MIMA_OFFICE_SIGNIN', 'MIMA_OFFICE_TODAY', 'MIMA_OFFICE_WALKINS', 'MIMA_OFFICE_WRITES', 'MIMA_OFFLINE_COACH_PASSCODES', 'MIMA_OPEN_ACCESS',
  'MIMA_OWNER_APPROVAL_PHONE', 'MIMA_PARENT_ENROLL_SEARCH', 'MIMA_PARENT_SMS', 'MIMA_PAST_EDIT_SESSION', 'MIMA_PAUSED_CHIP', 'MIMA_PAUSE_STUDENT', 'MIMA_PAYROLL_CLOCK', 'MIMA_PAYROLL_PRIVATE_KEY', 'MIMA_PRICE_LIST',
  'MIMA_PAYROLL_SCRIPT_SECRET', 'MIMA_PAYROLL_SCRIPT_URL', 'MIMA_PAYROLL_SERVICE_EMAIL', 'MIMA_PAYROLL_SYNC',
  'MIMA_PAYROLL_TRANSPORT', 'MIMA_PLACEHOLDER_CONVERT', 'MIMA_PLACEHOLDER_RESOLVE', 'MIMA_PROMOTION_E1_CONFIRMED',
  'MIMA_PROMO_ELIGIBILITY', 'MIMA_PROMO_PRACTICE', 'MIMA_PROMOTION_UNDO', 'MIMA_PROMOTION_UNDO_LIVE_CONFIRMED', 'MIMA_PROMOTION_WRITES', 'MIMA_PURCHASES',
  'MIMA_PURCHASE_MAX_CENTS', 'MIMA_RETENTION', 'MIMA_REVIEWERS', 'MIMA_REVIEWER_', 'MIMA_ROLLING_ATTENDANCE', 'MIMA_ROLLING_GENERATE',
  'MIMA_SMS_DRY_RUN', 'MIMA_SMS_TEST_ALLOWLIST', 'MIMA_SIGNIN_COACH_MODE', 'MIMA_SOTM', 'MIMA_SOTM_WRITES', 'MIMA_STAR_MENU', 'MIMA_STUDIO_PIN_HASH',
  'MIMA_SUGGEST_PIN_CHANGE', 'MIMA_VERSION',
];

function groupFor(name: string): FlagGroup {
  if (/^MIMA_(?:ADMIN)_/.test(name)) return 'Admin';
  if (/^MIMA_(?:OFFICE)/.test(name)) return 'Admin screens'; // v1.14.64: "Admin" everywhere, never "Office"
  if (/PROMOTION|SOTM/.test(name)) return 'Promotions';
  if (/PAYROLL|CLOCK/.test(name)) return 'Payroll';
  if (/SMS|COACH_NOTES|ACTION_ITEMS/.test(name)) return 'Messaging';
  if (/PURCHASE|AUTOCHARGE/.test(name)) return 'Billing';
  if (/DETAIL_EDIT|PLACEHOLDER|ROLLING|RETENTION|OPEN_ACCESS|PAST_EDIT/.test(name)) return 'Attendance';
  return 'Other';
}

function explicit(env: NodeJS.ProcessEnv, name: string): boolean | undefined {
  const value = String(env[name] ?? '').trim();
  return /^(1|on|true)$/i.test(value) ? true : /^(0|off|false)$/i.test(value) ? false : undefined;
}

export function buildFeatureFlagsView(env: NodeJS.ProcessEnv, profile: Profile, baseId: string): FeatureFlagsReport {
  const site = profile === 'test' ? 'TEST' : 'LIVE';
  // Reuse the existing private registry through its public reader. Discard its
  // other-site defaults: repository defaults are not evidence of deployed state.
  const registered = featureSettings(env, profile, baseId).flags;
  const effective = new Map(registered.map((row) => [row.name, row[site]]));
  // Runtime corrections for known drift in the legacy comparison registry.
  effective.set('MIMA_OPEN_ACCESS', false); // retired; secure config ignores it
  effective.set('MIMA_PURCHASES', purchasesEnabled(env, profile));
  effective.set('MIMA_PARENT_SMS', profile === 'production'
    ? explicit(env, 'MIMA_PARENT_SMS') === true : flagOn(env, 'MIMA_PARENT_SMS', true));

  function source(name: string): FlagSource {
    const enabled = effective.get(name)!;
    if (name === 'MIMA_OPEN_ACCESS') return 'kept off by Gabe';
    // A list of numbers, not on/off: "set" when it has a valid number; the value itself is never read back out.
    if (name === 'MIMA_ACTION_ITEMS_SEND_ALLOWLIST') return enabled ? 'set on this site' : 'unset (Send blocked)';
    // Parent gates can disable a child even when the child's own override is ON.
    const parent = name.startsWith('MIMA_' + 'OFFICE_') ? 'MIMA_OFFICE'
      : ['MIMA_PROMOTION_WRITES', 'MIMA_PROMOTION_UNDO', 'MIMA_SOTM', 'MIMA_SOTM_WRITES'].includes(name) ? 'MIMA_COACH_PROMOTIONS' : null;
    if (parent && effective.get(parent) === false) return source(parent);
    if (name === 'MIMA_SOTM_WRITES' && effective.get('MIMA_SOTM') === false) return source('MIMA_SOTM');
    if (name === 'MIMA_SOTM_WRITES' && profile === 'production') return 'kept off by Gabe';
    const override = explicit(env, name);
    // Exactly "1" is required by the rolling generator; aliases do not turn it on.
    const matchesOverride = name === 'MIMA_ROLLING_GENERATE'
      ? String(env[name] ?? '').trim() === '1' || override === false : override !== undefined && override === enabled;
    if (matchesOverride) return 'set on this site';
    // An explicit ON can still be blocked by base/privilege/confirmation guards.
    if (override === true && !enabled) return 'not computed';
    if (!enabled && ['MIMA_AUTOCHARGE_ON_YES', 'MIMA_ROLLING_GENERATE', 'MIMA_PROMOTION_UNDO'].includes(name)) return 'kept off by Gabe';
    if (!enabled && profile === 'production' && ['MIMA_PARENT_SMS', 'MIMA_PURCHASES'].includes(name)) return 'kept off by Gabe';
    if (!enabled && ['MIMA_PROMOTION_WRITES', 'MIMA_SOTM_WRITES'].includes(name)) return 'not computed';
    // These independent readers predate (and do not consult) the global undo switch.
    if (['MIMA_ADMIN_PINS', 'MIMA_COACH_NOTES', 'MIMA_PAYROLL_CLOCK'].includes(name)) return 'default (finished features on)';
    return flagDefaultsOn(env) ? 'default (finished features on)' : 'old default (MIMA_FLAG_DEFAULTS=0)';
  }
  const unknown = (): FlagState => ({ enabled: null, source: 'not computed' });
  const names = new Set(registered.map((row) => row.name));
  const allowlist = sendAllowlistSummary(env, profile) as { mode: 'open' | 'list' | 'unset'; set: boolean; count: number };
  const labelFor = (name: string, label: string) => name === 'MIMA_OPEN_ACCESS' ? 'Open access (retired; always off)'
    : name === 'MIMA_ACTION_ITEMS_SEND_ALLOWLIST' ? `${label} (${site}: ${allowlist.mode === 'open' ? 'open (real parents)' : allowlist.mode === 'list' ? `${allowlist.count} number${allowlist.count === 1 ? '' : 's'}` : 'unset (Send blocked)'})` : label;
  return {
    currentSite: site,
    flags: registered.map(({ name, label }) => {
      const current: FlagState = { enabled: effective.get(name)!, source: source(name) };
      return { name, label: labelFor(name, label), group: groupFor(name),
        TEST: site === 'TEST' ? current : unknown(), LIVE: site === 'LIVE' ? current : unknown() };
    }),
    notInRegistry: codeMimaNames.filter((name) => !names.has(name) && !isConfigName(name)).slice().sort(),
  };
}

export function createFeatureFlagsViewHandler({ env, store, fetchImpl = fetch, now = Date.now }: {
  env: NodeJS.ProcessEnv; store: { get(key: string): Promise<unknown> }; fetchImpl?: typeof fetch; now?: () => number;
}) {
  const cfg = loadSecureConfig(env);
  const authorize = createAdminHandler({ env, store, fetchImpl, now });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const statusOnly = url.pathname === '/admin-api/feature-flags/status';
    if (!statusOnly && url.pathname !== '/admin-api/feature-flags') return denied(404);
    if (req.method !== 'GET') return denied(405);
    if (url.search) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    const enabled = featureFlagsViewEnabled(env, cfg.profile);
    if (!statusOnly && !enabled) return denied(404);
    try {
      const accessUrl = new URL(req.url);
      accessUrl.pathname = '/admin-api/access';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      // Propagate denied access, including the signed_out code; successful access names stay in this handler.
      if (!access.ok) return access;
      if (!(await access.json() as { authorized: boolean }).authorized) return denied(403);
      if (statusOnly) return json(200, { enabled });
      return json(200, buildFeatureFlagsView(env, cfg.profile as Profile, cfg.baseId));
    } catch { return denied(503); }
  };
}
