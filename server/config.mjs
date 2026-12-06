// The restricted proxy uses server-only credentials and pins each profile to one base.

const DEFAULT_ATTENDANCE_TABLE = 'tblDemoBtlcYXsjdg';

/** Fictional production base ID. The test profile rejects it even if supplied explicitly. */
export const LIVE_BASE_ID = 'appDemohSDeqkOvhL';

/** The public schema preserves the profile and field mappings with synthetic Airtable IDs. */
export const PROFILES = Object.freeze({
  test: Object.freeze({ baseId: 'appDemoQQnVtsJJwI', absentField: 'fldDemokyOGSvrdpy', label: 'MiMA TEST' }),
  production: Object.freeze({ baseId: LIVE_BASE_ID, absentField: 'fldDemokyOGSvrdpy', label: 'MiMA LIVE' }),
});
export const ALLOWED_TEST_BASES = Object.freeze([PROFILES.test.baseId]);

/** Airtable allows 5 requests/second per base; we stay under it. */
export const MAX_RPS_CEILING = 4.5;
export const DEFAULT_RPS = 4;

export class GuardError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GuardError';
  }
}

/** Throws unless `id` is exactly the base pinned to `profile`. Returns the trimmed id. */
export function assertBaseForProfile(id, profile = 'test') {
  const p = PROFILES[profile];
  if (!p) throw new GuardError(`Unknown AIRTABLE_PROFILE "${profile}" (use test or production).`);
  if (id == null || String(id).trim() === '') throw new GuardError(`AIRTABLE_BASE_ID is not set. Set it to the ${p.label} base id.`);
  const v = String(id).trim();
  if (profile !== 'production' && v.toLowerCase().includes(LIVE_BASE_ID.toLowerCase())) {
    throw new GuardError('Refusing: AIRTABLE_BASE_ID is the LIVE MiMA base. The test profile only talks to the MiMA TEST copy.');
  }
  if (!/^app[A-Za-z0-9]{14}$/.test(v)) throw new GuardError('AIRTABLE_BASE_ID does not look like an Airtable base id (app + 14 letters/digits).');
  if (v !== p.baseId) {
    throw new GuardError(
      profile === 'production'
        ? 'Refusing: the production profile only talks to the live MiMA base.'
        : 'Refusing: AIRTABLE_BASE_ID is not the approved MiMA TEST base.',
    );
  }
  return v;
}

/**
 * Platform phase 4: the base guard for any studio. MiMA (or no map) -> exactly assertBaseForProfile (unchanged).
 * Another studio: never a MiMA base (live or TEST), only the base its map pins to that profile, and a mock studio
 * (made-up base) never on the production profile.
 */
export function assertBaseForStudio(id, profile = 'test', map = null) {
  if (!map || map.studioId === 'mima') return assertBaseForProfile(id, profile);
  if (profile !== 'test' && profile !== 'production') throw new GuardError(`Unknown AIRTABLE_PROFILE "${profile}" (use test or production).`);
  if (map.mock && profile === 'production') throw new GuardError(`Refusing: ${map.studioId} is a mock, fictional studio (no production base).`);
  const v = String(id ?? '').trim();
  if (!v) throw new GuardError('AIRTABLE_BASE_ID is not set.');
  const mima = [LIVE_BASE_ID, ...Object.values(PROFILES).map((p) => p.baseId)].map((x) => x.toLowerCase());
  if (mima.some((m) => v.toLowerCase().includes(m))) throw new GuardError(`Refusing: studio ${map.studioId} can never use a MiMA base.`);
  const pinned = map.bases?.[profile]?.baseId;
  if (!pinned) throw new GuardError(`Refusing: studio ${map.studioId} has no ${profile} base in its Airtable map.`);
  if (!/^app[A-Za-z0-9]{14}$/.test(v)) throw new GuardError('AIRTABLE_BASE_ID does not look like an Airtable base id (app + 14 letters/digits).');
  if (v !== pinned) throw new GuardError(`Refusing: AIRTABLE_BASE_ID is not the ${profile} base pinned for ${map.studioId}.`);
  return v;
}

/** The test-profile guard (kept for the TEST tooling): only the MiMA TEST base, never live. */
export function assertNotLiveBase(id) {
  return assertBaseForProfile(id, 'test');
}

function pinFrom(env, name, required) {
  const v = env[name];
  if (v == null || v === '') {
    if (required) throw new GuardError(`${name} is not set.`);
    return null;
  }
  if (!/^\d{4,8}$/.test(String(v))) throw new GuardError(`${name} must be 4 to 8 digits.`);
  return String(v);
}

/**
 * Reads and validates the server environment. Throws GuardError (the server must not start)
 * when the base is missing, malformed, or the live base, or when the token is missing.
 * The token is stored as a non-enumerable property so it never shows up in JSON.stringify,
 * console.log, or an error dump of the config.
 */
export function loadConfig(env = process.env) {
  const profile = env.AIRTABLE_PROFILE || 'test';
  const baseId = assertBaseForProfile(env.AIRTABLE_BASE_ID, profile);
  const pat = env.AIRTABLE_PAT;
  if (!pat || String(pat).trim() === '') throw new GuardError('AIRTABLE_PAT is not set (server environment only; never in the app or in git).');
  const studioPin = pinFrom(env, 'STUDIO_PIN', true);
  let rps = Number(env.AIRTABLE_MAX_RPS ?? DEFAULT_RPS);
  if (!Number.isFinite(rps) || rps <= 0) rps = DEFAULT_RPS;
  rps = Math.min(rps, MAX_RPS_CEILING);
  const port = Number(env.PORT ?? 8787);
  const cfg = {
    baseId,
    /** Current_Attendances by table ID (same ID in the MiMA TEST copy). */
    table: env.AIRTABLE_TABLE || DEFAULT_ATTENDANCE_TABLE,
    /** Field NAME used only inside filterByFormula (formulas take names). */
    dateFieldName: env.AIRTABLE_DATE_FIELD || 'attendance_date',
    studioPin,
    port: Number.isFinite(port) ? port : 8787,
    host: env.HOST || '127.0.0.1',
    rps,
    gymId: env.GYM_ID || 'mima-honolulu',
    distDir: env.DIST_DIR || null,
    profile,
    /** Writable field IDs for this base: present_yes_no + absent_yes_no (absent differs per base). */
    fields: Object.freeze({ present: 'fldDemoRJZCnyniBR', absent: PROFILES[profile].absentField }),
    /** Every row in the TEST base is a TEST record. In production this is false (live rows). */
    isTestBase: profile === 'test',
  };
  Object.defineProperty(cfg, 'pat', { value: String(pat).trim(), enumerable: false, writable: false });
  return Object.freeze(cfg);
}

/** Removes anything that looks like a token from a string before it is logged. */
export function redact(text, cfg) {
  let s = String(text);
  if (cfg && cfg.pat) s = s.split(cfg.pat).join('[redacted]');
  if (cfg && cfg.promotionPat) s = s.split(cfg.promotionPat).join('[redacted]'); // v1.10.0
  return s.replace(/\bpat[A-Za-z0-9]{14}\.[A-Za-z0-9]{20,}\b/g, '[redacted]').replace(/Bearer\s+[A-Za-z0-9._-]{10,}/g, 'Bearer [redacted]');
}
