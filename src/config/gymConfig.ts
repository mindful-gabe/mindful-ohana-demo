// Gym configuration is DATA: belt and rank systems, stripe rules,
// branding, sign-off text, PIN policy. Phase 1 bundles MiMA's JSON; later the
// backend can serve the same shape per gym_id without code changes.
import mima from './gyms/mima.json';
import sampleDojo from './gyms/sample-dojo.studio.json';

export type StripeColor = string; // keys of beltSystem.stripeColors
export type BodyColor = string; // keys of beltSystem.bodyColors

export interface BeltDef {
  key: string;
  label: string;
  group: 'kids' | 'adult';
  body: BodyColor;
  /** Two-tone kids belts: the center stripe color ("white" or "black"). */
  center?: string;
  /** Stripe colors in the order they are earned. null = not documented yet. */
  stripeCycle: StripeColor[] | null;
  /** "red" on black belts; default black. */
  rankBar?: 'black' | 'red';
  next: string | null;
  /** Set when part of the cycle is our choice and Gabe still has to confirm it (shown in the belt chart). */
  toConfirm?: string;
  /** Where the cycle came from. */
  source?: string;
}

export interface BeltGeometry {
  heightOfWidth: number;
  tipOfWidth: number;
  rankBarOfWidth: number;
  bodyOfWidth: number;
  stripeOfRankBar: number;
  centerStripeOfHeight: number;
  slots: number;
  spacing: 'even';
  placement: 'tipFirstReplace';
}

export interface BeltSystem {
  name: string;
  geometry: BeltGeometry;
  bodyColors: Record<string, string>;
  centerColors: Record<string, string>;
  stripeColors: Record<string, string>;
  rankBarColors: { black: string; red: string };
  edges: { lightBodies: string[]; lightBodyEdge: string; edgedStripes: string[]; stripeEdge: string };
  unnamedStripeColor: StripeColor;
  belts: BeltDef[];
  notes?: string[];
}

export interface TimeClockStaffDef {
  /** Stable key ("gabe"). */
  key: string;
  /** Matches the Students record ("Gabe"; a leading "Coach " is ignored). */
  name: string;
  /** What the icon and login screen say ("Coach Gabe", "Thea"). */
  label: string;
  role: 'Head Coach' | 'Coach' | 'Assistant';
  /** v1.14: when they started coaching here (YYYY-MM-DD), for the card's "Head coach for 8 years" line. */
  startedOn?: string;
}

export interface TimeTrackingConfig {
  enabled: boolean;
  /** The only people who clock in. An explicit list, not a role rule. */
  timeClockStaff: TimeClockStaffDef[];
  /** The login screen shows only this many minutes before a class starts (default 120). */
  loginWindowMinutesBeforeClass: number;
  /** An entry still open this long after the day's last class ends is closed automatically (default 120). */
  autoClockOutAfterLastClassMinutes: number;
  /** …at last class end + this many minutes (default 15). */
  autoClockOutAtLastClassEndPlusMinutes: number;
  /** Used when a class's length isn't in its age-group text ("45 Minute Class"). */
  defaultClassMinutes: number;
  /** A shift must overlap a class by at least this many minutes to list it in classes_covered (1 = any overlap). */
  minClassOverlapMinutes: number;
  heartbeatSeconds: number;
  checkEverySeconds: number;
  /** How often an open entry's last_seen_at is sent to the proxy (it is kept on the iPad every minute). */
  lastSeenSyncMinutes: number;
  payPeriod: { kind: 'calendar-month'; format: 'YYYY-MM' };
  csvBooleans: [string, string];
}

export interface GymConfig {
  gymId: string;
  name: string;
  shortName: string;
  timezone: string;
  signOff: string;
  quo: { studioLine: string | null };
  pinPolicy: {
    length: number;
    unlockMinutes: number;
    coachPinFor: string[];
    adminPinFor: string[];
    adminPinAlsoUnlocksCoach: boolean;
    /**
     * When true, a personal clock-in PIN may not match the studio, Coach or Admin PIN
     * or another person's, and Coach/Admin PINs must also differ from each other and
     * from personal PINs. Off for now so every TEST code can be 1234; turn back on later.
     */
    requireUniquePins: boolean;
  };
  /** Staff time tracking. All times are minutes unless named otherwise. */
  timeTracking: TimeTrackingConfig;
  dates: {
    past: string;
    future: string;
    /** Inclusive studio-closed ranges. Possible-class counts skip these days. */
    breakWeeks?: { start: string; end: string; name?: string }[];
  };
  roster: {
    columns: number;
    roleOrder: string[];
    /** Enrollments.status options that set the roster role, with their real Airtable option IDs. */
    enrollmentStatusRoles: { status: string; optionId: string; role: 'assistant' | 'junior_assistant' | 'student' }[];
  };
  beltSystem: BeltSystem;
}

/** Checks a config object is internally consistent. Returns a list of problems (empty = OK). */
export function validateGymConfig(c: GymConfig): string[] {
  const p: string[] = [];
  const bs = c.beltSystem;
  const g = bs.geometry;
  const sum = g.tipOfWidth + g.rankBarOfWidth + g.bodyOfWidth;
  if (Math.abs(sum - 1) > 0.005) p.push(`tip + rank bar + body = ${sum.toFixed(3)}, expected 1`);
  if (g.stripeOfRankBar * g.slots >= 1) p.push('stripes do not fit on the rank bar');
  if (!(c.pinPolicy.length >= 4)) p.push('PIN length must be at least 4');
  for (const r of c.roster.enrollmentStatusRoles ?? []) {
    if (!/^sel[A-Za-z0-9]{14}$/.test(r.optionId)) p.push(`roster.enrollmentStatusRoles: "${r.status}" needs a real Airtable option ID`);
  }
  const tt = c.timeTracking;
  if (!tt) p.push('timeTracking is missing');
  else {
    if (!tt.timeClockStaff?.length) p.push('timeTracking.timeClockStaff is empty');
    const keys = new Set(tt.timeClockStaff.map((x) => x.key));
    if (keys.size !== tt.timeClockStaff.length) p.push('timeTracking.timeClockStaff keys must be unique');
    if (!(tt.loginWindowMinutesBeforeClass > 0)) p.push('timeTracking.loginWindowMinutesBeforeClass must be > 0');
    if (!(tt.autoClockOutAfterLastClassMinutes >= tt.autoClockOutAtLastClassEndPlusMinutes))
      p.push('timeTracking: auto clock-out must run at or after the time it closes entries');
    if (!(tt.minClassOverlapMinutes >= 1)) p.push('timeTracking.minClassOverlapMinutes must be ≥ 1');
  }
  const keys = new Set<string>();
  for (const b of bs.belts) {
    if (keys.has(b.key)) p.push(`duplicate belt ${b.key}`);
    keys.add(b.key);
    if (!bs.bodyColors[b.body]) p.push(`${b.key}: unknown body color ${b.body}`);
    if (b.center && !bs.centerColors[b.center]) p.push(`${b.key}: unknown center color ${b.center}`);
    for (const s of b.stripeCycle ?? []) if (!bs.stripeColors[s]) p.push(`${b.key}: unknown stripe color ${s}`);
  }
  for (const b of bs.belts) if (b.next && !keys.has(b.next)) p.push(`${b.key}: next belt ${b.next} is not defined`);
  if (!bs.stripeColors[bs.unnamedStripeColor]) p.push('unnamedStripeColor is not a stripe color');
  return p;
}

/**
 * Platform phase 3: a studio file may hold its gym settings as overrides on another studio ("extends": "mima").
 * Objects merge key by key; arrays and plain values replace. Keys starting with "_" are notes and are dropped.
 */
export function mergeGym<T>(base: T, over: unknown): T {
  if (over === undefined) return base;
  if (Array.isArray(over) || over === null || typeof over !== 'object' || base === null || typeof base !== 'object' || Array.isArray(base)) return over as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [k, v] of Object.entries(over as Record<string, unknown>)) {
    if (k.startsWith('_') || k === 'extends') continue;
    out[k] = mergeGym(out[k], v);
  }
  return out as T;
}

export const GYMS: Record<string, GymConfig> = {
  mima: mima as unknown as GymConfig,
};

/**
 * Platform phase 3: demo studios (fictional) exist only in mock / TEST builds. A production build (VITE_API_MODE=
 * production) folds this to an empty object, so no demo studio ships, and vite.config.ts refuses VITE_STUDIO there.
 */
export const DEMO_STUDIO_FILES: Record<string, { gym?: { extends?: string } & Record<string, unknown> }> =
  import.meta.env.VITE_API_MODE === 'production' ? {} : { 'sample-dojo': sampleDojo as never };
for (const [id, f] of Object.entries(DEMO_STUDIO_FILES)) {
  const base = GYMS[f.gym?.extends ?? 'mima'];
  if (base && f.gym) GYMS[id] = mergeGym(base, f.gym);
}

/** Which studio this build runs: VITE_STUDIO (mock/TEST builds only; vite.config.ts refuses it in production). Default MiMA. */
export const ACTIVE_GYM_ID: string = (() => {
  const want = String(import.meta.env.VITE_STUDIO ?? '').trim();
  return want && GYMS[want] ? want : 'mima';
})();
export const gymConfig: GymConfig = GYMS[ACTIVE_GYM_ID];
