// Fictional roster, staff and guardian data for the browser demo.
// Today's roster exercises attendance, trials, assistants and parent enrollments.
// The adapter generates other dates from this fixture's enrollments and settings.
import type { Attachment, ContactShare, EnrollmentSuggestion, StoreSale } from '../contract';
import { addDays, weekdayName, WEEKDAYS } from '../../domain/dates';
import { ENROLLMENT_STATUS } from '../../domain/notice';
import { WAITLISTED_STATUS, cycleStartOnOrBefore, rawWeekOfMonth, studentsWithSeveralActiveMemberships, sundayOnOrBefore, weekOfMonth } from '../../domain/membership';
import { avatarFromIndex, type AvatarSeed } from './avatars';
import { DEMO_STUDIO_FILES } from '../../config/gymConfig';

export interface MockGuardianLink {
  guardianId: string;
  relationship: string;
}

export interface MockStudent {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  soundsLike: string | null;
  prefers: string | null;
  photos: Attachment[];
  rank: string | null;
  enrolledYes: boolean;
  age: string | null;
  studentDetails: string | null;
  adminNotesToCoach: string | null;
  notesAboutStudent: string;
  guardians: MockGuardianLink[];
  historicalPresent: number;
  lastClassYear: number | null;
  /** presents_last_60_days_for_any_class */
  presents60AnyClass: number;
  /** v1.9.0: when they started attending (tenure on the card). Demo data only. */
  startedOn?: string | null;
  /** Stand-in for however the live base marks someone as staff without a class (open question). */
  knownRole: 'assistant' | 'coach' | null;
  isTest: boolean;
  /** 0–100. Chance a generated past class is marked present. Default 72. */
  presentChance?: number;
}

export interface MockGuardian {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
}

export interface MockClass {
  id: string;
  label: string;
  program: string;
  time: string;
  dayOfWeek: string;
  ageGroup: string;
}

export interface MockEnrollment {
  id: string;
  studentId: string;
  classId: string;
  status: string;
  defaultAttendanceDetail: string | null;
  firstDayOfClass: string | null;
  lastDayOfClass: string | null;
  notesAboutEnrollment: string | null;
  /** presents_last_60_days_for_this_enrollment */
  presents60: number;
  /** Inclusive pause ranges. Possible-class counts skip these days. */
  pauses?: { start: string; end: string }[];
  /** v1.5.0-dev: the membership this enrollment belongs to (proposed Enrollments.membership_linked). */
  membershipId?: string | null;
  /** v1.5.0-dev: a class switch is its own record that points at the enrollment it replaces. */
  switchedFromEnrollmentId?: string | null;
}

/** v1.5.0-dev: one active Week 1–4 membership per student (proposed Memberships table). */
export interface MockMembership {
  id: string;
  weekType: 1 | 2 | 3 | 4;
  /** Always a Sunday. */
  startDate: string;
  status: 'active' | 'ended';
  planName: string;
  priceCents: number | null;
  billingNote: string | null;
  externalBillingId: string | null;
  memberStudentIds: string[];
}

export interface MockAttendance {
  id: string;
  isTest: boolean;
  date: string;
  classId: string;
  studentId: string | null;
  studentNameText: string;
  attendanceDetail: string | null;
  present: boolean;
  /** v1.5.1-dev proposed absent_yes_no. */
  absent?: boolean;
  recordCoachNote: string | null;
  inClassCoachNotes: string;
  notesAboutEnrollment: string;
  adminReviewStatus: string | null;
  enrollmentId: string | null;
  recordCreatedBy: string | null;
  pauseEndDate: string | null;
  clientRequestId?: string;
}

/** Phase 1 stand-in for the Phase 2 Settings table. */
export interface MockSettings {
  studioPinHash: string;
  coachPinHash: string;
  adminPinHash: string;
  studioPinUpdatedAt: string | null;
  coachPinUpdatedAt: string | null;
  adminPinUpdatedAt: string | null;
  headCoachStudentIds: string[];
  /** Personal 4-digit coach PINs for clocking in/out, sha256(PIN_SALT + pin) by staff (Students) id. */
  staffPinHashes: Record<string, string>;
  staffPinUpdatedAt: Record<string, string>;
  /** Bump when TEST default PIN hashes change so a device that already opened the app reseeds PINs. */
  pinDefaultsVersion: number;
}

export interface MockState {
  version: number;
  gymId: string;
  seededFor: string;
  settings: MockSettings;
  students: Record<string, MockStudent>;
  guardians: Record<string, MockGuardian>;
  classes: Record<string, MockClass>;
  enrollments: Record<string, MockEnrollment>;
  /** v1.5.0-dev */
  memberships: Record<string, MockMembership>;
  attendance: Record<string, MockAttendance>;
  generatedDates: string[];
  requests: Record<string, string>;
  suggestions: EnrollmentSuggestion[];
  contactShares: ContactShare[];
  storeSales: StoreSale[];
  seq: number;
}

export const MOCK_STATE_VERSION = 15; // v1.5.0-dev: memberships, Waitlisted and switch records
export const PIN_SALT = 'mima-phase1-test:';

/** All TEST codes are 1234 for now (studio, Coach, Admin, and every personal clock-in PIN). sha256(PIN_SALT + pin). */
export const TEST_PIN = '1234';
export const TEST_PIN_HASH = 'f93fae7f410203f2ae2270b916215599ba7f62f53a5e18217c0928aa24a101dd';
/** Bump when the default TEST PIN hashes change so stored settings are reseeded on load. */
export const PIN_DEFAULTS_VERSION = 2;
const TEST_PIN_HASHES = {
  studio: TEST_PIN_HASH,
  coach: TEST_PIN_HASH,
  admin: TEST_PIN_HASH,
};
const TEST_STAFF_PIN_HASHES = {
  gabe: TEST_PIN_HASH,
  milo: TEST_PIN_HASH,
  thea: TEST_PIN_HASH,
};

/** Apply the current TEST PIN defaults in place (keeps other settings). */
export function applyTestPinDefaults(settings: MockSettings): void {
  settings.studioPinHash = TEST_PIN_HASHES.studio;
  settings.coachPinHash = TEST_PIN_HASHES.coach;
  settings.adminPinHash = TEST_PIN_HASHES.admin;
  settings.studioPinUpdatedAt = null;
  settings.coachPinUpdatedAt = null;
  settings.adminPinUpdatedAt = null;
  settings.staffPinUpdatedAt = {};
  settings.pinDefaultsVersion = PIN_DEFAULTS_VERSION;
  if (!settings.staffPinHashes) settings.staffPinHashes = {};
  for (const id of Object.keys(settings.staffPinHashes)) settings.staffPinHashes[id] = TEST_PIN_HASH;
}

// ---------------------------------------------------------------------------

interface Spec {
  first: string;
  last: string;
  /** Today's attendance_detail. */
  detail: string;
  rank: string | null;
  /** This-enrollment 60-day count (Regular cards). */
  this60: number;
  /** All-classes 60-day count. */
  any60: number;
  present: boolean;
  photo: number | null;
  /** v1.5.1-dev: marked Absent today. */
  absent?: boolean;
  hair?: AvatarSeed['hairStyle'];
  wide?: boolean;
  soundsLike?: string;
  prefers?: string;
  age?: number;
  /** regular = enrolled in today's class; others are today-only rows with no enrollment link. */
  kind?: 'regular' | 'staff' | 'makeup' | 'dropin' | 'trial' | 'hidden' | 'live';
  /** Enrollment default_attendance_detail (staff role, paused, …). */
  enrollDefault?: string;
  /** Enrollment status for staff (default Enrolled!). v1.3: roles come from the status. */
  enrollStatus?: string;
}

const S = (
  first: string,
  last: string,
  detail: string,
  rank: string | null,
  this60: number,
  any60: number,
  present: boolean,
  photo: number | null,
  extra: Partial<Spec> = {},
): Spec => ({ first, last, detail, rank, this60, any60, present, photo, kind: 'regular', ...extra });

// 4:00 Samurai Squad has 3 staff + 18 students, 8 present.
const SAMURAI_TODAY: Spec[] = [
  S('Gabe', '', 'Coach', 'Purple Belt, 0 Stripes', 0, 66, true, 40, { kind: 'staff', enrollDefault: 'Coach', hair: 'curly' }),
  S('Milo', 'Hartwell', 'Coach', 'Blue Belt, 2 Stripes', 0, 62, true, 41, { kind: 'staff', enrollDefault: 'Coach', hair: 'short' }),
  S('Thea', 'Brook', 'Assistant', 'Gray-White Belt, 4 Gray Stripes', 0, 28, false, 42, { kind: 'staff', enrollDefault: 'Assistant', enrollStatus: 'Assistant', hair: 'long' }),
  S('Akoni', 'Reyes', 'Make Up', 'White Belt, 2 Gray Stripes', 0, 4, false, 1, { kind: 'makeup', hair: 'curly', wide: true, age: 9 }),
  S('Bella', 'Nakamura', 'Regular', 'Gray Belt, 3 White Stripes', 3, 3, true, 2, { hair: 'bun', age: 8 }),
  S('Cora', 'Whitfield', 'Regular', 'White Belt, 1 White Stripe', 4, 4, true, 3, { hair: 'long', age: 9 }),
  S('Dylan', 'Kahale', 'Regular', 'Gray Belt, 2 White Stripes', 4, 6, true, 4, { hair: 'short', age: 10 }),
  S('Emi', 'Sato', 'Regular', 'White Belt, 3 Gray Stripes', 6, 6, false, 5, { hair: 'buzz', soundsLike: 'EH-mee', age: 8 }),
  S('Finn', 'Castillo', 'Drop In', 'Gray-White Belt, 0 Stripes', 0, 6, false, 6, { kind: 'dropin', hair: 'short', wide: true, age: 7 }),
  S('Gus', 'Ferreira', 'Regular', 'White Belt, 3 Yellow Stripes', 10, 10, false, null, { age: 8 }),
  S('Hana', 'Stonebridge', 'Regular', 'Gray-White Belt, 4 Red Stripes', 14, 14, true, 8, { hair: 'curly', age: 9 }),
  S('Iolana', 'Park', 'Regular', 'Gray Belt, 4 White Stripes', 8, 9, false, 9, { hair: 'long', age: 10, absent: true }),
  S('Jonah', 'Keawe', 'Regular', 'White Belt, 2 Yellow Stripes', 10, 10, false, null, { age: 7 }),
  S('Otis', 'Tanaka', 'Regular', 'White Belt, 4 Red Stripes', 13, 13, true, 11, { hair: 'short', age: 9 }),
  S('Lani', 'Cruz', 'Regular', 'White Belt, 2 Red Stripes', 4, 4, true, 12, { hair: 'long', age: 11 }),
  S('Maya', 'Okamura', 'Trial', 'White Belt, 0 Stripes', 0, 5, false, 13, { kind: 'trial', hair: 'bun', age: 8 }),
  S('Fern', 'Pereira', 'Regular', 'White Belt, 1 Yellow Stripe', 3, 3, false, null, { prefers: 'Faye', age: 11 }),
  S('Owen', 'Duarte', 'Regular', 'White Belt, 2 White Stripes', 9, 9, false, null, { age: 7, absent: true }),
  S('Pua', 'Yamada', 'Regular', 'White Belt, 1 Red Stripe', 5, 5, true, 16, { hair: 'long', age: 10 }),
  S('Quinn', 'Alvarez', 'Regular', 'Gray-Black Belt, 2 Yellow Stripes', 19, 24, true, 17, { hair: 'short', age: 11 }),
  S('Rio', 'Santos', 'Regular', 'Gray Belt, 0 Stripes', 12, 12, false, 18, { hair: 'buzz', soundsLike: 'REE-oh', age: 8 }),
  S('Theo', 'Lindgren', 'Recently Withdrawn (Switched/Cancelled)', 'White Belt, 1 Yellow Stripe', 0, 0, false, 19, { kind: 'hidden' }),
];

// 3:10 Mini Ninjas — 1 coach + 11 students.
const MINI_TODAY: Spec[] = [
  S('Milo', 'Hartwell', 'Coach', 'Blue Belt, 2 Stripes', 0, 62, true, 41, { kind: 'staff', enrollDefault: 'Coach', hair: 'short' }),
  S('Ari', 'Kaluna', 'Regular', 'White Belt, 2 White Stripes', 8, 8, true, 21, { hair: 'curly', age: 6 }),
  S('Bodhi', 'Lee', 'New To Class', 'White Belt, 0 Stripes', 2, 2, false, 22, { hair: 'buzz', age: 5 }),
  S('Cami', 'Torres', 'Regular', 'White Belt, 4 Yellow Stripes', 10, 10, true, 23, { hair: 'long', age: 7 }),
  S('Dex', 'Hoapili', 'Observing', null, 0, 0, false, 24, { hair: 'short', age: 5 }),
  S('Ellie', 'Fenwick', 'Regular', 'White Belt, 3 Yellow Stripes', 9, 9, true, 25, { hair: 'bun', prefers: 'Elle', age: 6 }),
  S('Fynn', 'Okada', 'See Coach Note', 'White Belt, 1 Yellow Stripe', 6, 6, false, 26, { hair: 'short', age: 6 }),
  S('Gemma', 'Ruiz', 'Enrolled! - Cancelling Soon (ending membership)', 'White Belt, 1 Red Stripe', 12, 12, false, 27, { hair: 'long', age: 7 }),
  S('Hoku', 'Silva', 'Regular', 'White Belt, 3 White Stripes', 7, 7, true, 28, { hair: 'curly', age: 7 }),
  S('Isla', 'Kim', 'Makeup', 'White Belt, 1 Yellow Stripe', 0, 4, false, 29, { kind: 'makeup', hair: 'bun', age: 5 }),
  S('Jax', 'Foxglove', 'Regular', 'White Belt, 0 Stripes', 3, 3, false, null, { age: 4 }),
  S('Kiko', 'Nunes', 'DEPRECATED - di - drop-in', 'White Belt, 0 Stripes', 0, 1, false, 31, { kind: 'dropin', hair: 'buzz', age: 6 }),
  S('Liam', 'Ortega', 'Recently Withdrawn (Switched/Cancelled)', 'White Belt, 0 Stripes', 0, 0, false, 32, { kind: 'hidden' }),
  S('Zed', 'Misfire', 'Zapier Misfire', null, 0, 0, false, null, { kind: 'hidden' }),
];

// 5:05 Teen and Adult — Head Coach + 7.
const TEEN_TODAY: Spec[] = [
  S('Gabe', '', 'Coach', 'Purple Belt, 0 Stripes', 0, 66, false, 40, { kind: 'staff', enrollDefault: 'Coach', hair: 'curly' }),
  S('Alana', 'Ward', 'Regular', 'Blue Belt, 2 Stripes', 16, 16, true, 51, { hair: 'long', age: 16 }),
  S('Ben', 'Marsh', 'Enrolled! - Paused', 'Purple Belt, 1 Stripe', 2, 2, false, 52, { hair: 'short', age: 34, enrollDefault: 'Enrolled! - Paused' }),
  S('Chris', 'Moniz', 'Regular', 'White Belt, 3 Stripes', 11, 11, true, 53, { hair: 'buzz', age: 14 }),
  S('Dana', 'Meadow', 'Last Day of Special Enrollment', 'White Belt, 1 Stripe', 6, 6, false, 54, { hair: 'bun', age: 13 }),
  S('Eli', 'Fontaine', 'Makeup or trial?', 'White Belt, 0 Stripes', 0, 1, false, null, { kind: 'trial', age: 15 }),
  S('Gina', 'Matsuda', 'Unknown (Makeup, Trial, Supposed To Be Their Regular?)', 'Blue Belt, 0 Stripes', 0, 3, false, 56, { kind: 'makeup', hair: 'long', age: 29 }),
  S('Hal', 'Brennan', 'Regular', 'Brown Belt, 1 Stripe', 9, 9, false, 57, { hair: 'short', age: 41, kind: 'live' }),
];

// Pools for the other days' classes (generated rosters).
const MINI_POOL = ['Aiden Kato', 'Bree Lum', 'Cody Pak', 'Daisy Ho', 'Eli Kanahele', 'Fern Abe', 'Gio Rossi', 'Hiro Ueda', 'Ivy Lau', 'Jude Kim', 'Kalea Tom', 'Leo Mau'];
const SAMURAI_POOL = ['Mila Chang', 'Nate Kapule', 'Oli Grant', 'Paige Wong', 'Rafa Westmere', 'Sina Tui', 'Tate Hall', 'Uma Rao', 'Vai Lealaiauloto', 'Wes Ikeda', 'Xena Liu', 'Yuki Mori'];
const TEEN_POOL = ['Ana Ruiz', 'Brock Brook', 'Cara Doi', 'Dev Patel', 'Erin Ho', 'Fai Toa', 'Gil Baptiste', 'Hope Nakai'];
const KID_RANKS = [
  'White Belt, 1 Yellow Stripe', 'White Belt, 3 Yellow Stripes', 'White Belt, 2 White Stripes', 'White Belt, 1 Red Stripe',
  'White Belt, 4 Gray Stripes', 'Gray-White Belt, 1 White Stripe', 'Gray-White Belt, 2 Red Stripes', 'Gray Belt, 1 Red Stripe',
  'Gray Belt, 3 Gray Stripes', 'Gray-Black Belt, 0 Stripes', 'White Belt, 0 Stripes', 'White Belt, 4 Yellow Stripes',
];
const ADULT_RANKS = ['White Belt, 2 Stripes', 'Blue Belt, 0 Stripes', 'Blue Belt, 3 Stripes', 'White Belt, 4 Stripes', 'Purple Belt, 2 Stripes', 'Blue Belt, 1 Stripe', 'Brown Belt, 0 Stripes', 'White Belt, 1 Stripe'];
const PARENTS = ['Malia', 'Ivo', 'Leah', 'Kaipo', 'Rachel', 'Noa', 'Tiare', 'Sam', 'Jen', 'Olin', 'Nani', 'Pono'];
const HAIRS: AvatarSeed['hairStyle'][] = ['short', 'long', 'bun', 'curly', 'buzz'];

/** Small deterministic hash for ids and generated Present marks. */
export function hash(s: string): number {
  let h = 2165550161;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function photo(i: number | null, hair?: AvatarSeed['hairStyle'], wide?: boolean): Attachment[] {
  if (i === null) return [];
  return [{ id: `attTEST${String(i).padStart(3, '0')}`, url: avatarFromIndex(i, hair, wide ? 'wide' : 'square'), filename: `test-avatar-${i}.svg` }];
}

export function classId(program: 'Mini' | 'Samu' | 'Teen', dayIndex: number): string {
  return `recTESTcls${program}${dayIndex}`;
}
export const TUE_505_MINI = 'recTESTclsMn505';

/** Enrollment active on a date (by first/last day). */
export function enrollmentActiveOn(e: MockEnrollment, date: string): boolean {
  if (e.firstDayOfClass && e.firstDayOfClass > date) return false;
  if (e.lastDayOfClass && e.lastDayOfClass < date) return false;
  return !/waitlist|chose not/i.test(e.status);
}

/**
 * Create a date's rows from enrollments, the way the roster-generation automations
 * would. Past dates get plausible Present marks; today and future start unmarked.
 */
export function ensureDate(state: MockState, date: string): void {
  if (state.generatedDates.includes(date)) return;
  const day = weekdayName(date);
  const today = state.seededFor;
  for (const cls of Object.values(state.classes)) {
    if (cls.dayOfWeek !== day) continue;
    for (const e of Object.values(state.enrollments)) {
      if (e.classId !== cls.id || !enrollmentActiveOn(e, date)) continue;
      const st = state.students[e.studentId];
      if (!st) continue;
      const id = `recTESTatt${date.replace(/-/g, '').slice(2)}${hash(cls.id + st.id).toString(36)}`;
      if (state.attendance[id]) continue;
      state.attendance[id] = {
        id,
        isTest: st.isTest,
        date,
        classId: cls.id,
        studentId: st.id,
        studentNameText: st.fullName,
        attendanceDetail: e.defaultAttendanceDetail ?? 'Regular',
        present: date < today ? hash(date + st.id) % 100 < 72 : false,
        // v1.5.1-dev: past classes were completed, so their unmarked rows are Absent.
        absent: date < today ? hash(date + st.id) % 100 >= 72 : false,
        recordCoachNote: null,
        inClassCoachNotes: '',
        notesAboutEnrollment: '',
        adminReviewStatus: null,
        enrollmentId: e.id,
        recordCreatedBy: 'Airtable automation (roster generation)',
        pauseEndDate: null,
      };
    }
  }
  state.generatedDates.push(date);
}

/** v1.9.0: demo start date, stable per name: 1 day to ~4 years before today. */
export function demoStartDate(today: string, key: string): string {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const spans = [3, 20, 75, 160, 300, 420, 610, 800, 1100, 1450];
  const days = spans[h % spans.length] + (h % 17);
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

export function buildFixtures(today: string, gymId = 'mima'): MockState {
  const todayIdx = WEEKDAYS.indexOf(weekdayName(today));
  const year = Number(today.slice(0, 4));
  const otherDay = (n: number) => {
    // nth weekday index that isn't today
    const order = [1, 3, 2, 4, 5, 6, 0].filter((d) => d !== todayIdx);
    return order[n % order.length];
  };

  const state: MockState = {
    version: MOCK_STATE_VERSION,
    gymId,
    seededFor: today,
    settings: {
      studioPinHash: TEST_PIN_HASHES.studio,
      coachPinHash: TEST_PIN_HASHES.coach,
      adminPinHash: TEST_PIN_HASHES.admin,
      studioPinUpdatedAt: null,
      coachPinUpdatedAt: null,
      adminPinUpdatedAt: null,
      headCoachStudentIds: [],
      staffPinHashes: {},
      staffPinUpdatedAt: {},
      pinDefaultsVersion: PIN_DEFAULTS_VERSION,
    },
    students: {},
    guardians: {},
    classes: {},
    enrollments: {},
    memberships: {},
    attendance: {},
    generatedDates: [],
    requests: {},
    suggestions: [],
    contactShares: [],
    storeSales: [],
    seq: 1000,
  };

  // ---- classes ----
  for (let d = 0; d < 7; d++) {
    const day = WEEKDAYS[d];
    state.classes[classId('Mini', d)] = { id: classId('Mini', d), label: '3:10 Mini Ninjas', program: 'Mini Ninjas', time: '3:10', dayOfWeek: day, ageGroup: 'Mini Ninjas (ages 4-7) 45 Minute Class' };
    state.classes[classId('Samu', d)] = { id: classId('Samu', d), label: '4:00 Samurai Squad', program: 'Samurai Squad', time: '4:00', dayOfWeek: day, ageGroup: 'Samurai Squad (ages 7-12) 55 Minute Class' };
    state.classes[classId('Teen', d)] = { id: classId('Teen', d), label: '5:05 Teen and Adult', program: 'Teen and Adult', time: '5:05', dayOfWeek: day, ageGroup: 'Mindful Warriors (ages 12-17+) 60 Minute Class' };
  }
  state.classes[TUE_505_MINI] = { id: TUE_505_MINI, label: '5:05 Mini Ninjas', program: 'Mini Ninjas', time: '5:05', dayOfWeek: 'Tuesday', ageGroup: 'Mini Ninjas (ages 4-7) 45 Minute Class' };

  // ---- people ----
  let g = 0;
  const addGuardian = (first: string, last: string, rel: string, studentId: string, phone?: string) => {
    g += 1;
    const id = `recTESTgdn${String(g).padStart(3, '0')}`;
    state.guardians[id] = { id, firstName: first, lastName: last, phone: phone ?? `+1808555${String(100 + (g % 100)).padStart(4, '0')}` };
    state.students[studentId].guardians.push({ guardianId: id, relationship: rel });
    return id;
  };

  const person = (spec: Pick<Spec, 'first' | 'last' | 'rank' | 'any60' | 'photo' | 'hair' | 'wide' | 'soundsLike' | 'prefers' | 'age'> & { live?: boolean }) => {
    const id = `recTESTstu${slug(spec.first)}${slug(spec.last)}`.slice(0, 26);
    if (state.students[id]) return state.students[id];
    const st: MockStudent = {
      id,
      firstName: spec.first,
      lastName: spec.last,
      fullName: `${spec.first} ${spec.last}`,
      soundsLike: spec.soundsLike ?? null,
      prefers: spec.prefers ?? null,
      photos: photo(spec.photo, spec.hair, spec.wide),
      rank: spec.rank,
      enrolledYes: true,
      age: spec.age ? String(spec.age) : null,
      studentDetails: null,
      adminNotesToCoach: null,
      notesAboutStudent: '',
      guardians: [],
      historicalPresent: spec.any60 * 3 + (spec.first.length % 7),
      lastClassYear: year,
      presents60AnyClass: spec.any60,
      // v1.9.0: a plausible, stable start date (a few weeks to ~4 years ago) for the tenure chip.
      startedOn: demoStartDate(today, spec.first + spec.last),
      knownRole: null,
      isTest: !spec.live,
    };
    state.students[id] = st;
    if (spec.age && spec.age < 18) {
      const n = Object.keys(state.students).length;
      addGuardian(PARENTS[n % PARENTS.length], spec.last, n % 2 ? 'Mom' : 'Dad', id);
    }
    return st;
  };

  let e = 0;
  const enroll = (studentId: string, cls: string, status: string, opts: Partial<MockEnrollment> = {}) => {
    e += 1;
    const id = `recTESTenr${String(e).padStart(3, '0')}`;
    state.enrollments[id] = {
      id,
      studentId,
      classId: cls,
      status,
      defaultAttendanceDetail: opts.defaultAttendanceDetail ?? 'Regular',
      firstDayOfClass: opts.firstDayOfClass ?? addDays(today, -120 - (e % 9) * 30),
      lastDayOfClass: opts.lastDayOfClass ?? null,
      notesAboutEnrollment: opts.notesAboutEnrollment ?? null,
      presents60: opts.presents60 ?? 0,
    };
    return state.enrollments[id];
  };

  // ---- today's curated classes ----
  const todayRows: { cls: string; spec: Spec }[] = [];
  const curate = (cls: string, list: Spec[]) => {
    for (const spec of list) {
      const st = person({ ...spec, live: spec.kind === 'live' });
      if (spec.kind === 'regular' || spec.kind === 'live') {
        const status = /cancelling soon/i.test(spec.detail)
          ? ENROLLMENT_STATUS.CANCELLING_SOON
          : spec.enrollDefault === 'Enrolled! - Paused'
            ? 'Enrolled! - Paused'
            : 'Enrolled!';
        enroll(st.id, cls, status, { presents60: spec.this60, defaultAttendanceDetail: spec.enrollDefault ?? 'Regular' });
      } else if (spec.kind === 'staff') {
        enroll(st.id, cls, spec.enrollStatus ?? 'Enrolled!', { defaultAttendanceDetail: spec.enrollDefault ?? 'Coach', firstDayOfClass: '2023-01-09' });
      } else if (spec.kind === 'makeup') {
        // Their regular class is on another day; today is a make-up with no enrollment link.
        enroll(st.id, cls.replace(/\d$/, String(otherDay(0))), 'Enrolled!', { presents60: Math.max(0, spec.any60 - 1) });
      } else if (spec.kind === 'dropin') {
        st.enrolledYes = false;
        st.lastClassYear = year - 1;
      } else if (spec.kind === 'trial') {
        st.enrolledYes = false;
        st.lastClassYear = null;
      }
      todayRows.push({ cls, spec });
    }
  };
  curate(classId('Mini', todayIdx), MINI_TODAY);
  curate(classId('Samu', todayIdx), SAMURAI_TODAY);
  curate(classId('Teen', todayIdx), TEEN_TODAY);

  const byName = (first: string, last: string) => Object.values(state.students).find((s) => s.firstName === first && s.lastName === last)!;
  const gabe = byName('Gabe', '');
  const milo = byName('Milo', 'Hartwell');
  const thea = byName('Thea', 'Brook');
  gabe.knownRole = 'coach';
  milo.knownRole = 'coach';
  // Live Students.student carries the "Coach " prefix; the card hides it when the badge says COACH.
  gabe.fullName = 'Coach Gabe';
  milo.fullName = 'Coach Milo Hartwell';
  thea.knownRole = 'assistant';
  // Head Coach is the one gym setting; everyone else's role comes from their enrollment status.
  // Thea Brook (fixture staff) has enrollment status "Assistant".
  state.settings.headCoachStudentIds = [gabe.id];
  state.settings.staffPinHashes = {
    [gabe.id]: TEST_STAFF_PIN_HASHES.gabe,
    [milo.id]: TEST_STAFF_PIN_HASHES.milo,
    [thea.id]: TEST_STAFF_PIN_HASHES.thea,
  };

  // ---- other days: coaches + pools ----
  for (let d = 0; d < 7; d++) {
    if (d === todayIdx) continue;
    enroll(milo.id, classId('Mini', d), 'Enrolled!', { defaultAttendanceDetail: 'Coach', firstDayOfClass: '2023-01-09' });
    enroll(gabe.id, classId('Samu', d), 'Enrolled!', { defaultAttendanceDetail: 'Coach', firstDayOfClass: '2023-01-09' });
    enroll(milo.id, classId('Samu', d), 'Enrolled!', { defaultAttendanceDetail: 'Coach', firstDayOfClass: '2023-01-09' });
    enroll(gabe.id, classId('Teen', d), 'Enrolled!', { defaultAttendanceDetail: 'Coach', firstDayOfClass: '2023-01-09' });
    // Thea assists 4:00 Samurai Squad Monday–Friday (off on weekends, so her clock-in icon shows "off today").
    if (d >= 1 && d <= 5) enroll(thea.id, classId('Samu', d), 'Assistant', { defaultAttendanceDetail: 'Assistant', firstDayOfClass: '2024-01-08' });
  }
  const pool = (names: string[], program: 'Mini' | 'Samu' | 'Teen', ranks: string[], ageBase: number, photoBase: number) => {
    names.forEach((full, i) => {
      const [first, ...rest] = full.split(' ');
      const st = person({
        first,
        last: rest.join(' '),
        rank: ranks[i % ranks.length],
        any60: (hash(full) % 14) + 1,
        photo: i % 4 === 3 ? null : photoBase + i,
        hair: HAIRS[i % HAIRS.length],
        age: ageBase + (i % 4),
      });
      for (const k of [i, i + 3]) {
        const d = otherDay(k);
        enroll(st.id, classId(program, d), 'Enrolled!', { presents60: (hash(full + d) % 9) + 1 });
      }
    });
  };
  pool(MINI_POOL, 'Mini', KID_RANKS, 4, 60);
  pool(SAMURAI_POOL, 'Samu', KID_RANKS, 7, 75);
  pool(TEEN_POOL, 'Teen', ADULT_RANKS, 14, 90);

  // ---- Tuesday 5:05 Mini Ninjas: two Junior Assistants (same last-name pattern; the Kyle and Aly case) ----
  const olin = person({ first: 'Olin', last: 'Lee Ortiz', rank: 'Gray Belt, 2 White Stripes', any60: 7, photo: 100, hair: 'short', age: 15 });
  const ana = person({ first: 'Ana', last: 'Lee Ortiz', rank: 'Gray-White Belt, 3 Red Stripes', any60: 7, photo: 101, hair: 'bun', age: 13 });
  enroll(olin.id, TUE_505_MINI, 'Junior Assistant', { defaultAttendanceDetail: 'Assisting', firstDayOfClass: '2026-09-01' });
  enroll(ana.id, TUE_505_MINI, 'Junior Assistant', { defaultAttendanceDetail: 'Assisting', firstDayOfClass: '2026-09-01' });
  enroll(milo.id, TUE_505_MINI, 'Enrolled!', { defaultAttendanceDetail: 'Coach', firstDayOfClass: '2023-01-09' });
  MINI_POOL.slice(0, 5).forEach((full) => {
    const [first, ...rest] = full.split(' ');
    enroll(byName(first, rest.join(' ')).id, TUE_505_MINI, 'Enrolled!', { presents60: 4 });
  });

  // ---- Wednesday 3:10 Mini Ninjas: a Junior Assistant (the Ivo case), and Hazel Quill, a parent ----
  const keola = person({ first: 'Keola', last: 'Fong', rank: 'Blue Belt, 1 Stripe', any60: 9, photo: 102, hair: 'short', age: 15 });
  enroll(keola.id, classId('Mini', 3), 'Junior Assistant', { defaultAttendanceDetail: 'Assisting', firstDayOfClass: '2026-08-19' });
  const parentStudent = person({ first: 'Hazel', last: 'Quill', rank: 'White Belt, 1 Stripe', any60: 6, photo: 103, hair: 'long', age: 38 });
  // Nora's mom: enrollment status "Parent Enrollment" = a regular student, no badge, counted.
  enroll(parentStudent.id, classId('Mini', 3), 'Parent Enrollment', { defaultAttendanceDetail: 'Regular', firstDayOfClass: '2026-08-19', presents60: 6 });

  // ---- Assistant whose class is unknown (added on the fly; can Suggest as enrollment) ----
  const rina = person({ first: 'Rina', last: 'Azevedo', rank: 'Blue Belt, 0 Stripes', any60: 0, photo: null, age: 24 });
  rina.enrolledYes = false;
  rina.lastClassYear = null;
  rina.knownRole = 'assistant';

  // ---- Search-only students ----
  const searchOnly = (first: string, last: string, active: boolean, classes: string[], rank: string, lastYear: number | null, p: number | null) => {
    const st = person({ first, last, rank, any60: active ? 6 : 0, photo: p, age: 9 });
    st.enrolledYes = active;
    st.lastClassYear = lastYear;
    for (const c of classes) {
      enroll(st.id, c, active ? 'Enrolled!' : 'Previously Enrolled', active ? { presents60: 5 } : { lastDayOfClass: `${lastYear}-05-28`, firstDayOfClass: `${(lastYear ?? year) - 1}-09-01` });
    }
    return st;
  };
  searchOnly('Sarah', 'Mahoe', true, [classId('Mini', 1), classId('Mini', 3)], 'White Belt, 2 Yellow Stripes', year, null);
  searchOnly('Sarah', 'Tamura', true, [classId('Teen', 2), classId('Teen', 4)], 'White Belt, 1 Stripe', year, null);
  searchOnly('Sarah', 'Lindqvist', false, [classId('Samu', otherDay(2))], 'Gray-White Belt, 0 Stripes', 2025, null);
  searchOnly('Tai', 'Meadow', true, [classId('Samu', todayIdx)], 'Gray Belt, 1 Red Stripe', year, 61);
  searchOnly('Mason', 'Ikeda', false, [classId('Mini', otherDay(1))], 'White Belt, 0 Stripes', 2024, null);

  // ---- Generate today's rows from enrollments, then apply today's curated details ----
  ensureDate(state, today);
  const findRow = (cls: string, studentId: string) =>
    Object.values(state.attendance).find((r) => r.classId === cls && r.studentId === studentId && r.date === today);
  // Tai is enrolled here but missing from today's roster (the add-student "Regular" case).
  for (const r of Object.values(state.attendance)) {
    if (r.studentId === byName('Tai', 'Meadow').id && r.date === today) delete state.attendance[r.id];
  }
  let a = 0;
  for (const { cls, spec } of todayRows) {
    const st = byName(spec.first, spec.last);
    let row = findRow(cls, st.id);
    if (!row) {
      a += 1;
      const id = `recTESTatt${today.replace(/-/g, '').slice(2)}x${String(a).padStart(3, '0')}`;
      row = state.attendance[id] = {
        id,
        isTest: st.isTest,
        date: today,
        classId: cls,
        studentId: spec.first === 'Zed' ? null : st.id,
        studentNameText: st.fullName,
        attendanceDetail: spec.detail,
        present: spec.present,
        recordCoachNote: null,
        inClassCoachNotes: '',
        notesAboutEnrollment: '',
        adminReviewStatus: null,
        enrollmentId: null,
        recordCreatedBy: 'Airtable automation (roster generation)',
        pauseEndDate: null,
      };
    }
    row.attendanceDetail = spec.detail;
    row.present = spec.present;
    row.absent = !spec.present && !!spec.absent;
  }

  // ---- Roster-change scenarios on 4:00 Samurai Squad ----
  const samToday = classId('Samu', todayIdx);
  const enOf = (studentId: string, cls: string) =>
    Object.values(state.enrollments).find((x) => x.studentId === studentId && x.classId === cls)!;
  const dayA = otherDay(0);

  const quinn = byName('Quinn', 'Alvarez');
  const qEn = enOf(quinn.id, samToday);
  qEn.status = ENROLLMENT_STATUS.SWITCHING_SOON;
  qEn.lastDayOfClass = addDays(today, 7);
  qEn.notesAboutEnrollment = `Reducing to ${WEEKDAYS[dayA]}s only.`;
  enroll(quinn.id, classId('Samu', dayA), 'Enrolled!', { presents60: 5 });
  addGuardian('Grace', 'Alvarez', 'Grandma', quinn.id);
  addGuardian('Marco', 'Alvarez', 'Dad', quinn.id);

  const pua = byName('Pua', 'Yamada');
  const pEn = enOf(pua.id, samToday);
  pEn.status = ENROLLMENT_STATUS.SWITCHING_SOON;
  pEn.lastDayOfClass = addDays(today, 7);
  pEn.firstDayOfClass = '2025-03-03';
  const lastShort = new Date(`${addDays(today, 7)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  pEn.notesAboutEnrollment = `Switching to 5:05 Teen and Adult after ${lastShort}.`;
  pua.historicalPresent = 39;
  pua.adminNotesToCoach = 'Please watch her new gi fit this week.';
  pua.studentDetails = 'Likes to help set up mats before class.';
  pua.guardians = [];
  state.guardians.recTESTgdnPua01 = { id: 'recTESTgdnPua01', firstName: 'Malia', lastName: 'Yamada', phone: '+18085550142' };
  state.guardians.recTESTgdnPua02 = { id: 'recTESTgdnPua02', firstName: 'Kristen', lastName: 'Ota', phone: '+18085550187' };
  pua.guardians.push({ guardianId: 'recTESTgdnPua01', relationship: 'Mom' }, { guardianId: 'recTESTgdnPua02', relationship: 'Guardian' });

  // Emi's generated history is sparse so Coach view can show a red <50% rate.
  byName('Emi', 'Sato').presentChance = 22;
  const pRow = findRow(samToday, pua.id)!;
  pRow.inClassCoachNotes = "Great Effort - They're Doing Great\n---\nStrong focus today. Ready for the next stripe conversation with Mom.";
  pRow.notesAboutEnrollment = pEn.notesAboutEnrollment;

  const faye = byName('Fern', 'Pereira');
  const nEn = enOf(faye.id, samToday);
  nEn.status = ENROLLMENT_STATUS.CANCELLING_SOON;
  nEn.lastDayOfClass = addDays(today, 14);

  const hana = byName('Hana', 'Stonebridge');
  hana.historicalPresent = 89;
  enroll(hana.id, classId('Mini', dayA), 'Previously Enrolled', { firstDayOfClass: '2024-06-05', lastDayOfClass: '2024-12-19' });
  enOf(hana.id, samToday).firstDayOfClass = '2025-01-06';

  // Mini Ninjas: Gemma leaving in 5 days; Liam left 9 days ago.
  const miniToday = classId('Mini', todayIdx);
  enOf(byName('Gemma', 'Ruiz').id, miniToday).lastDayOfClass = addDays(today, 5);
  enroll(byName('Liam', 'Ortega').id, miniToday, 'Previously Enrolled', { lastDayOfClass: addDays(today, -9) });
  findRow(miniToday, byName('Fynn', 'Okada').id)!.inClassCoachNotes = 'Working on staying on his own mat spot during games.';
  byName('Bodhi', 'Lee').adminNotesToCoach = 'First week. Parent may stay and watch.';
  byName('Ellie', 'Fenwick').studentDetails = 'Has a younger brother on the waitlist.';
  findRow(classId('Teen', todayIdx), byName('Ben', 'Marsh').id)!.pauseEndDate = addDays(today, 21);
  enOf(byName('Ben', 'Marsh').id, classId('Teen', todayIdx)).pauses = [{ start: addDays(today, -14), end: addDays(today, 21) }];

  // ---- v1.5.0-dev: Week 1–4 memberships ----
  // Pua and her sibling Noa share one Week 2 membership. Pua's Samurai Squad switch to
  // 5:05 Teen and Adult is its own enrollment record, and Noa holds a separate
  // Waitlisted record. Everyone else with a class enrollment gets one membership.
  const dayB = otherDay(1);
  enroll(pua.id, classId('Samu', dayA), 'Enrolled!', { presents60: 8, firstDayOfClass: '2025-03-03' });
  const puaPaused = enroll(pua.id, classId('Samu', dayB), 'Enrolled! - Paused', { presents60: 7, firstDayOfClass: '2026-01-12' });
  puaPaused.pauses = [{ start: addDays(today, -14), end: addDays(today, 21) }];
  const puaSwitch = enroll(pua.id, classId('Teen', todayIdx), 'Enrolled!', {
    firstDayOfClass: addDays(today, 14),
    notesAboutEnrollment: 'Switch from 4:00 Samurai Squad (TEST).',
  });
  puaSwitch.switchedFromEnrollmentId = pEn.id;
  const noa = person({ first: 'Noa', last: 'Yamada', rank: 'White Belt, 2 White Stripes', any60: 11, photo: 104, hair: 'short', age: 8 });
  noa.guardians = [
    { guardianId: 'recTESTgdnPua01', relationship: 'Mom' },
    { guardianId: 'recTESTgdnPua02', relationship: 'Guardian' },
  ];
  enroll(noa.id, classId('Samu', otherDay(2)), 'Enrolled!', { presents60: 11, firstDayOfClass: '2025-04-14' });
  enroll(noa.id, classId('Samu', otherDay(3)), 'Enrolled!', { presents60: 10, firstDayOfClass: '2025-04-14' });
  enroll(noa.id, classId('Samu', todayIdx), WAITLISTED_STATUS, {
    firstDayOfClass: addDays(sundayOnOrBefore(today), 14),
    notesAboutEnrollment: 'Waitlist spot to join Pua on this day (TEST).',
  });
  state.memberships.recTESTmemYamada = {
    id: 'recTESTmemYamada',
    weekType: 2,
    startDate: cycleStartOnOrBefore(2, today),
    status: 'active',
    planName: 'Samurai Squad 2x/week · sibling',
    priceCents: 14000,
    billingNote: null,
    externalBillingId: 'TEST-15283947',
    memberStudentIds: [pua.id, noa.id],
  };
  assignMemberships(state);
  const doubled = studentsWithSeveralActiveMemberships(Object.values(state.memberships));
  if (doubled.length) throw new Error(`TEST fixtures: more than one active membership for ${doubled.join(', ')}`);

  return relabelForStudio(state, gymId);
}

/**
 * Platform phase 3: a demo studio (src/config/gyms/<id>.studio.json "demo") re-labels the shared fixtures: staff
 * names, class names and rank names, so the Sample Dojo build shows its own (fictional) people, classes and belts.
 * MiMA is returned untouched.
 */
export function relabelForStudio<T>(state: T, gymId: string): T {
  const demo = (DEMO_STUDIO_FILES[gymId] as { demo?: { replace?: [string, string][]; exact?: Record<string, string> } } | undefined)?.demo;
  if (!demo) return state;
  const pairs = demo.replace ?? [];
  const exact = demo.exact ?? {};
  const fix = (v: unknown): unknown => {
    if (typeof v === 'string') {
      if (Object.prototype.hasOwnProperty.call(exact, v)) return exact[v];
      let out = v;
      for (const [a, b] of pairs) if (out.includes(a)) out = out.split(a).join(b);
      return out;
    }
    if (Array.isArray(v)) return v.map(fix);
    if (v && typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) o[k] = fix(x);
      return o;
    }
    return v;
  };
  return fix(state) as T;
}

/** Enrollments that belong under a membership (not staff roles, not previous). */
export function isMembershipEnrollment(e: MockEnrollment): boolean {
  if (/previously enrolled|chose not/i.test(e.status)) return false;
  if (/^(assistant|junior assistant)$/i.test(e.status)) return false;
  if (/^(coach|coaching staff|assistant|assisting)/i.test(e.defaultAttendanceDetail ?? '')) return false;
  return /^enrolled!|parent enrollment|waitlist/i.test(e.status);
}

/** One active membership per student: link existing ones, and create one for anyone with classes and none yet. */
function assignMemberships(state: MockState): void {
  const memberOf = new Map<string, string>();
  for (const m of Object.values(state.memberships)) {
    if (m.status === 'active') for (const sid of m.memberStudentIds) memberOf.set(sid, m.id);
  }
  const byStudent = new Map<string, MockEnrollment[]>();
  for (const e of Object.values(state.enrollments)) {
    if (!isMembershipEnrollment(e)) continue;
    const l = byStudent.get(e.studentId) ?? [];
    l.push(e);
    byStudent.set(e.studentId, l);
  }
  for (const [sid, list] of byStudent) {
    let mid = memberOf.get(sid);
    if (!mid) {
      const firsts = list.map((e) => e.firstDayOfClass).filter((d): d is string => !!d).sort();
      let start = sundayOnOrBefore(firsts[0] ?? state.seededFor);
      if (rawWeekOfMonth(start) > 4) start = addDays(start, 7); // a 5th Sunday: start the next week-1 Sunday
      const regular = list.filter((e) => !/waitlist/i.test(e.status)).length;
      const program = state.classes[list[0].classId]?.program ?? 'Classes';
      mid = `recTESTmem${sid.slice(10, 22)}`;
      state.memberships[mid] = {
        id: mid,
        weekType: weekOfMonth(start, 'extends-week-4'),
        startDate: start,
        status: 'active',
        planName: `${program} ${regular}x/week`,
        priceCents: regular >= 2 ? 14000 : 9900,
        billingNote: null,
        externalBillingId: `TEST-${String(hash(sid) % 100000000).padStart(8, '0')}`,
        memberStudentIds: [sid],
      };
      memberOf.set(sid, mid);
    }
    for (const e of list) e.membershipId = mid;
  }
}
