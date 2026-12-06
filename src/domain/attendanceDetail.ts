// Current_Attendances.attendance_detail (fldDemorSfWeITcDx) — the roster type
// field. Alias and legacy option
// names map to the same badge so old values still look right.

export type BadgeKey =
  | 'MAKEUP' | 'TRIAL' | 'DROPIN' | 'COACH' | 'ASSISTANT' | 'JRASSISTANT' | 'NEW' | 'OBSERVING'
  | 'SEENOTE' | 'PAUSED' | 'LASTDAY' | 'CHECKTYPE' | 'UNKNOWN' | 'REGULAR';

export interface BadgeStyle {
  label: string;
  fg: string;
  bg: string;
}

export const BADGES: Record<BadgeKey, BadgeStyle> = {
  MAKEUP: { label: 'MAKE-UP', fg: '#C4561A', bg: '#FFE8D2' },
  TRIAL: { label: 'TRIAL', fg: '#9B2C2C', bg: '#FDECEC' },
  DROPIN: { label: 'DROP-IN', fg: '#9B1B4D', bg: '#FCE4EF' },
  // t292 (Gabe t292u): coaches bright blue, junior assistants grey; assistants keep the light blue (all WCAG AA).
  COACH: { label: 'COACH', fg: '#FFFFFF', bg: '#1F6AF5' }, // 4.7:1 contrast with white
  ASSISTANT: { label: 'ASSISTANT', fg: '#1B4B7A', bg: '#DCE8F6' },
  JRASSISTANT: { label: 'JR ASSISTANT', fg: '#3F4650', bg: '#E3E6EA' },
  NEW: { label: 'NEW', fg: '#8A6D00', bg: '#FFF3C4' },
  OBSERVING: { label: 'OBSERVING', fg: '#B45309', bg: '#FFEDD5' },
  SEENOTE: { label: 'SEE NOTE', fg: '#4A5560', bg: '#E8EAED' },
  PAUSED: { label: 'PAUSED', fg: '#3F6B4A', bg: '#E3F0E6' },
  LASTDAY: { label: 'LAST DAY', fg: '#A33B2A', bg: '#FDE8E4' },
  CHECKTYPE: { label: 'CHECK TYPE', fg: '#8A6D00', bg: '#FFF3C4' },
  UNKNOWN: { label: 'UNKNOWN', fg: '#9B2C2C', bg: '#FDECEC' },
  // v1.14: regular students get a pill too, so every card has the same layout. Card only.
  REGULAR: { label: 'REGULAR', fg: '#2D4A3A', bg: '#E4F1E8' },
};

/**
 * none     – no badge (Regular)
 * badge    – show the badge
 * quiet    – no roster badge; Coach notice + Coach view only (Cancelling/Switching Soon)
 * hide     – hide the row from the roster
 */
export type Treatment = 'none' | 'badge' | 'quiet' | 'hide';
export type StaffGroup = 'coach' | 'assistant' | 'junior_assistant' | null;

export interface DetailOption {
  name: string;
  id: string;
  treatment: Treatment;
  badge?: BadgeKey;
  staff?: StaffGroup;
  /** Offered as a choice in Coach view (not an alias, legacy, or hidden option). */
  selectable: boolean;
}

const o = (
  name: string,
  id: string,
  treatment: Treatment,
  extra: Partial<Omit<DetailOption, 'name' | 'id' | 'treatment'>> = {},
): DetailOption => ({ name, id, treatment, selectable: false, ...extra });

export const DETAIL_OPTIONS: DetailOption[] = [
  o('Regular', 'selDemopDroUWWdfK', 'none', { selectable: true }),
  o('Make Up', 'selDemomRjkxhQuIO', 'badge', { badge: 'MAKEUP', selectable: true }),
  o('Makeup', 'selDemodOygGhXexp', 'badge', { badge: 'MAKEUP' }),
  o('mu - make-up', 'selDemoSOEckCwpVw', 'badge', { badge: 'MAKEUP' }),
  o('DEPRECATED - mu - make-up', 'selDemoZekLmxHFhb', 'badge', { badge: 'MAKEUP' }),
  o('Trial', 'selDemoczgqfltlmf', 'badge', { badge: 'TRIAL', selectable: true }),
  o('TRIAL', 'selDemoFhxarvVSsn', 'badge', { badge: 'TRIAL' }),
  o('t - trial', 'selDemoifuCYqARAF', 'badge', { badge: 'TRIAL' }),
  o('Drop In', 'selDemozIGYziXGcA', 'badge', { badge: 'DROPIN', selectable: true }),
  o('Drop-in', 'selDemoXAhYjNQTjB', 'badge', { badge: 'DROPIN' }),
  o('di - drop-in', 'selDemoajXvAuOjwL', 'badge', { badge: 'DROPIN' }),
  o('DEPRECATED - di - drop-in', 'selDemoEqmYyXQHQA', 'badge', { badge: 'DROPIN' }),
  o('Coach', 'selDemohmfshLlala', 'badge', { badge: 'COACH', staff: 'coach', selectable: true }),
  o('Coaching Staff', 'selDemowomRvBOHqz', 'badge', { badge: 'COACH', staff: 'coach', selectable: true }),
  o('Assistant', 'selDemognqnBsSMZW', 'badge', { badge: 'ASSISTANT', staff: 'assistant', selectable: true }),
  o('Assisting', 'selDemoRmLSFfhGsF', 'badge', { badge: 'ASSISTANT', staff: 'assistant', selectable: true }),
  o('Assistant - Paused', 'selDemoqiBQFvQbPP', 'badge', { badge: 'ASSISTANT', staff: 'assistant', selectable: true }),
  // t292 (read from the live base 19 Nov 2026): the real option ids. Junior Assistant is now pickable; Parent Enrollment
  // keeps selectable: false (offered only in the Coach view More row and Add student, by name).
  o('Junior Assistant', 'selDemomopAFeaGdj', 'badge', { badge: 'JRASSISTANT', staff: 'junior_assistant', selectable: true }),
  o('Parent Enrollment', 'selDemokdMorGHaln', 'none'),
  o('New To Class', 'selDemooryKZVSmHM', 'badge', { badge: 'NEW', selectable: true }),
  o('Observing', 'selDemoeloeQZIyAF', 'badge', { badge: 'OBSERVING', selectable: true }),
  o('See Coach Note', 'selDemoTbihNQRSPx', 'badge', { badge: 'SEENOTE', selectable: true }),
  o('Enrolled! - Paused', 'selDemoLsyYDrlbdz', 'badge', { badge: 'PAUSED', selectable: true }),
  o('Last Day of Special Enrollment', 'selDemobUNrxxZcMs', 'badge', { badge: 'LASTDAY', selectable: true }),
  o('Makeup or trial?', 'selDemoutdEcliXtQ', 'badge', { badge: 'CHECKTYPE', selectable: true }),
  o('Unknown (Makeup, Trial, Supposed To Be Their Regular?)', 'selDemotgMkwDVYtJ', 'badge', { badge: 'UNKNOWN', selectable: true }),
  o('Enrolled! - Cancelling Soon (ending membership)', 'selDemohULQrkzrSU', 'quiet', { selectable: true }),
  o('Enrolled! - Switching Soon (switching or reducing classes)', 'selDemoEftAIHXVne', 'quiet', { selectable: true }),
  o('Recently Withdrawn (Switched/Cancelled)', 'selDemoZkIOfNfsHT', 'hide'),
  o('Chose Not To Enroll', 'selDemogjvedbyVlr', 'hide'),
  o('Zapier Misfire', 'selDemoJCYnmNAFfo', 'hide'),
  // v1.6.1: written by the coach "Hide from roster" action. Option id is the TEST base's; names are what match.
  o('Hidden by Coach', 'selDemoInOhjkmaCk', 'hide'),
  o('DEPRECATED - un - unexpected', 'selDemoZFpDTLzWne', 'hide'),
  o('DEPRECATED - ea - explained or expected absence', 'selDemomuEadrSXla', 'hide'),
  o('DEPRECATED - -', 'selDemoqQSmcARAOi', 'hide'),
  o('— PLACEHOLDER —', 'selDemoXVYZQhtHnA', 'hide'),
  o('DEPRECATED: Enrolled!', 'selDemoccubzXIfKy', 'hide'),
];

const BY_NAME = new Map(DETAIL_OPTIONS.map((d) => [d.name, d]));

export const DETAIL = {
  REGULAR: 'Regular',
  MAKE_UP: 'Make Up',
  TRIAL: 'Trial',
  DROP_IN: 'Drop In',
  ASSISTING: 'Assisting',
  COACH: 'Coach',
  OBSERVING: 'Observing',
  NEW: 'New To Class',
  SEE_NOTE: 'See Coach Note',
  JUNIOR_ASSISTANT: 'Junior Assistant',
  ASSISTANT: 'Assistant',
  COACHING_STAFF: 'Coaching Staff',
  PARENT: 'Parent Enrollment',
} as const;

/** Short chip labels. Anything not here shows its option name. */
export const DETAIL_CHIP_LABEL: Record<string, string> = {
  [DETAIL.REGULAR]: 'Regular',
  [DETAIL.MAKE_UP]: 'Make-up',
  [DETAIL.TRIAL]: 'Trial',
  [DETAIL.DROP_IN]: 'Drop-in',
  [DETAIL.ASSISTING]: 'Assisting',
  [DETAIL.COACH]: 'Coach',
  [DETAIL.OBSERVING]: 'Observing',
  [DETAIL.NEW]: 'New',
  [DETAIL.SEE_NOTE]: 'See note',
  [DETAIL.JUNIOR_ASSISTANT]: 'Junior assistant',
  [DETAIL.COACHING_STAFF]: 'Coaching staff',
  [DETAIL.PARENT]: 'Parent enrollment',
  'Enrolled! - Paused': 'Paused',
  'Last Day of Special Enrollment': 'Last day',
};

export function chipLabel(name: string): string {
  return DETAIL_CHIP_LABEL[name] ?? name;
}

/**
 * Add-student types the server accepts (server/mapping.mjs WALKIN_DETAILS; src/api/contract.ts keeps the same list).
 * t292 (Gabe t293u): Assisting and Junior Assistant added. Coach stays out of Add student unless Gabe asks.
 */
export const ADD_ALLOWED_DETAILS: string[] = [
  'Make Up',
  'Trial',
  'Drop In',
  'Regular',
  'New To Class',
  'Observing',
  'See Coach Note',
  'Parent Enrollment',
  'Assisting',
  'Junior Assistant',
];

/** Add-student picker, primary chips then More. t292: only what the server allows. */
export const ADD_PICKER_PRIMARY: string[] = [
  DETAIL.REGULAR,
  DETAIL.MAKE_UP,
  DETAIL.TRIAL,
  DETAIL.DROP_IN,
  DETAIL.ASSISTING,
  DETAIL.OBSERVING,
  DETAIL.NEW,
  DETAIL.SEE_NOTE,
];

/** Compact chips on an unselected search result. */
export const ADD_COMPACT_TYPES: string[] = [DETAIL.MAKE_UP, DETAIL.TRIAL, DETAIL.DROP_IN];

export function lookupDetail(name: string | null | undefined): DetailOption | undefined {
  if (!name) return undefined;
  return BY_NAME.get(name);
}

export interface ResolvedTreatment {
  treatment: Treatment;
  badge?: BadgeStyle;
  staff: StaffGroup;
}

/**
 * How a roster row looks for a given attendance_detail value.
 * Empty → treated as Regular. An option we have never seen gets a neutral
 * badge with its own name, except
 * unknown DEPRECATED / placeholder names, which are hidden.
 */
export function resolveDetail(name: string | null | undefined): ResolvedTreatment {
  if (!name || !name.trim()) return { treatment: 'none', staff: null };
  const opt = lookupDetail(name);
  if (opt) {
    return {
      treatment: opt.treatment,
      badge: opt.badge ? BADGES[opt.badge] : undefined,
      staff: opt.staff ?? null,
    };
  }
  if (/deprecated|placeholder/i.test(name)) return { treatment: 'hide', staff: null };
  return {
    treatment: 'badge',
    badge: { label: name.toUpperCase().slice(0, 18), fg: '#4A5560', bg: '#E8EAED' },
    staff: null,
  };
}

export function isStaffDetail(name: string | null | undefined): boolean {
  return resolveDetail(name).staff !== null;
}

export function isHiddenDetail(name: string | null | undefined): boolean {
  return resolveDetail(name).treatment === 'hide';
}

/** Every live option a coach may pick: no aliases, legacy, deprecated, or hidden values. */
export const LIVE_DETAIL_OPTIONS: string[] = DETAIL_OPTIONS.filter((d) => d.selectable).map((d) => d.name);

/** Add-student "More": t292 the other types the server allows (Junior assistant, Parent enrollment). */
export const ADD_PICKER_MORE: string[] = ADD_ALLOWED_DETAILS.filter((n) => !ADD_PICKER_PRIMARY.includes(n)).sort((a, b) =>
  a === DETAIL.JUNIOR_ASSISTANT ? -1 : b === DETAIL.JUNIOR_ASSISTANT ? 1 : 0,
);

/** Coach view chips: Regular, Make Up, Trial, Drop In, Assisting, Coach, then More. */
export const COACH_VIEW_MAIN_DETAILS: string[] = [
  DETAIL.REGULAR,
  DETAIL.MAKE_UP,
  DETAIL.TRIAL,
  DETAIL.DROP_IN,
  DETAIL.ASSISTING,
  DETAIL.COACH,
];
/**
 * t292 (Gabe t292u): the Coach-mode Student details "More" row. Exactly these (never deprecated, placeholder, hidden,
 * withdrawn, Zapier Misfire or alias options). Main + More = the server allowlist for POST /api/attendance/:id/detail
 * (server/detailEdit.mjs DETAIL_EDIT_OPTIONS; a test keeps them equal).
 */
export const COACH_VIEW_MORE_DETAILS: string[] = [
  DETAIL.JUNIOR_ASSISTANT,
  DETAIL.ASSISTANT,
  DETAIL.COACHING_STAFF,
  DETAIL.NEW,
  DETAIL.OBSERVING,
  DETAIL.SEE_NOTE,
  DETAIL.PARENT,
];
export const DETAIL_EDIT_OPTIONS: string[] = [...COACH_VIEW_MAIN_DETAILS, ...COACH_VIEW_MORE_DETAILS];

/** Make-up, Trial and Drop-in cards (and their aliases) show the all-classes 60-day count. */
export function usesAnyClassCount(detail: string | null | undefined): boolean {
  const b = lookupDetail(detail ?? '')?.badge;
  return b === 'MAKEUP' || b === 'TRIAL' || b === 'DROPIN';
}

export function isRegular(detail: string | null | undefined): boolean {
  return !detail || detail === DETAIL.REGULAR;
}

const BY_LOWER = new Map(DETAIL_OPTIONS.map((d) => [d.name.toLowerCase(), d]));

/** True for Make Up and its aliases (Makeup, mu - make-up, …). v1.14: any letter case ("MU - make-up"). */
export function isMakeupDetail(detail: string | null | undefined): boolean {
  const d = (detail ?? '').trim();
  return (lookupDetail(d) ?? BY_LOWER.get(d.toLowerCase()))?.badge === 'MAKEUP';
}

/**
 * Default type when adding someone to today's roster:
 * known assistant (or coach, t292) → Assisting; active and enrolled in this
 * class → Regular; active elsewhere → Make Up; inactive → Drop In; new → Make Up.
 */
export function defaultAddDetail(p: {
  isNew?: boolean;
  active?: boolean;
  enrolledInThisClass?: boolean;
  knownRole?: 'assistant' | 'coach' | null;
}): string {
  if (p.isNew) return DETAIL.MAKE_UP;
  if (p.knownRole === 'assistant') return DETAIL.ASSISTING;
  // t292: Coach is not an Add student type (the server refuses it); a known coach is added as Assisting.
  if (p.knownRole === 'coach') return DETAIL.ASSISTING;
  if (p.active && p.enrolledInThisClass) return DETAIL.REGULAR;
  if (p.active) return DETAIL.MAKE_UP;
  return DETAIL.DROP_IN;
}
