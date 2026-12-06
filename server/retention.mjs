// v1.9.1: retention + progression, READ ONLY. Active students, their current enrollments (pause dates),
// and compact attendance events in 30-day windows (the iPad asks for one window at a time, so every function call
// stays short). Never attendance_code, never phones (guardians are read one student at a time when a coach drafts
// a check-in), never writes.
import { flagOn } from './flagDefaults.mjs';
import { addDaysIso, detailKind, ENROLLED_FIELD, ENROLLED_FORMULA, isEnrolledValue, isCurrentEnrollment, rowKind, startedAttending, STU } from './mapping.mjs';
import { hstDateOf } from './office.mjs';

/** Students fields the retention list reads. */
export const RET_STU = Object.freeze({
  name: 'fldDemoanOklPBrtX',
  first: 'fldDemoGBkxrkzESK',
  last: 'fldDemoDfDwqWDFou',
  type: 'fldDemoOpchgloHXk',
  gender: 'fldDemoLJnijOUpbs',
  rank: 'fldDemoLYmoHsCiGR', // long_rank_name_belt_color_first (lookup of current_rank)
  presents60Any: STU.presents60Any,
  lastPromotion: 'fldDemovLBRBXUIwJ', // last promotion date (Current_Attendances looks it up as fldDemoPTxSMvOcLb)
  firstDayCurrent: STU.firstDayCurrent,
  firstDayPrevious: STU.firstDayPrevious,
  firstDayLegacy: STU.firstDayLegacy,
  age: 'fldDemoWdXjjjACku',
  enrolled: ENROLLED_FIELD, // enrolled? (v1.14.44; shared with the pickers / Office / Do Today, Gabe 30 Nov)
  photo: 'fldDemotSFyTotrZn', // main_photo (v1.14.129: Check-ins and Messages show the student's photo, like the roster)
});
/** Enrollments fields (current enrollments + pause dates). */
export const RET_ENR = Object.freeze({
  student: 'fldDemoTYEQJkdOCx',
  classLink: 'fldDemoeFWHxbNLBq',
  status: 'fldDemoqJSITiVjfF',
  firstDay: 'fldDemomgEDiquecf',
  lastDay: 'fldDemoJDzLfbHsfn',
  pauseStart: 'fldDemotrdkuiZBlE', // pause_starts_after
  pauseEnd: 'fldDemoZTTxioMuvD', // pause_ends
});

// v1.14.44 (CALAHR 23 Nov F: one definition per count): retention lists ENROLLED students (Students.enrolled? = "yes"), the same
// "Enrolled students" Billing and the Students list use. Before, the "active student" type tag (124 on TEST) disagreed with
// enrolled? (105) because some tags were never cleared.
export const RET_STUDENTS_FORMULA = ENROLLED_FORMULA;
export const RET_ENROLLMENTS_FORMULA = `FIND("Enrolled!", {status}&"")`;
/** Number of 30-day windows (0 = the last 30 days). 0-1 carry every regular row; 2-5 only Present rows (promotions). */
export const RET_WINDOWS = 6;

/** Window w as HST dates [from, to] (inclusive) and the Airtable formula (with a day of margin each side). */
export function retentionWindow(today, w) {
  const to = addDaysIso(today, -30 * w);
  const from = addDaysIso(today, -30 * w - 29);
  const range = `AND(IS_AFTER({attendance_date}, DATEADD(TODAY(), ${-30 * w - 31}, 'days')), IS_BEFORE({attendance_date}, DATEADD(TODAY(), ${-30 * w + 2}, 'days')))`;
  const formula = w >= 2 ? `AND(${range}, {present_yes_no})` : range;
  return { from, to, presentOnly: w >= 2, formula };
}

const str = (v) => (typeof v === 'string' ? v.trim() : Array.isArray(v) ? v.map((x) => (typeof x === 'string' ? x : x?.name ?? '')).filter(Boolean).join(', ').trim() : typeof v === 'number' ? String(v) : '');
const ids = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => typeof x === 'string' && /^rec[A-Za-z0-9]{14}$/.test(x)) : []);
const date = (v) => hstDateOf(Array.isArray(v) ? str(v[0]) : str(v));

export function retentionStudentOf(rec) {
  const f = rec.fields || {};
  const n = f[RET_STU.presents60Any];
  return {
    id: rec.id,
    name: str(f[RET_STU.name]) || [str(f[RET_STU.first]), str(f[RET_STU.last])].filter(Boolean).join(' ') || 'Unnamed',
    firstName: str(f[RET_STU.first]) || null,
    gender: str(f[RET_STU.gender]) || null,
    rank: str(f[RET_STU.rank]) || null,
    age: /^\d/.test(str(f[RET_STU.age])) ? str(f[RET_STU.age]) : null, // v1.9.2: live formula gives "NaNyrs" with no birthday
    presents60: typeof n === 'number' && Number.isFinite(n) ? n : null,
    lastPromotion: date(f[RET_STU.lastPromotion]),
    startedOn: startedAttending(f, []),
    // v1.14.129: the photo (id + url + filename only, like the roster)
    photos: (Array.isArray(f[RET_STU.photo]) ? f[RET_STU.photo] : []).filter((a) => a && a.url).slice(-1).map((a) => ({ id: String(a.id ?? a.url), url: String(a.url), filename: a.filename ? String(a.filename) : undefined })),
    // Gemini review of v1.14.44 (5.1): only `enrolled?` = yes counts (Airtable leaves a blank field out; a stale tag no longer counts).
    active: isEnrolledValue(f[RET_STU.enrolled]),
  };
}

export function retentionEnrollmentOf(rec, today) {
  const f = rec.fields || {};
  const status = str(f[RET_ENR.status]);
  const lastDay = date(f[RET_ENR.lastDay]);
  return {
    id: rec.id,
    studentId: ids(f[RET_ENR.student])[0] ?? null,
    classId: ids(f[RET_ENR.classLink])[0] ?? null,
    status,
    paused: /paused/i.test(status),
    firstDay: date(f[RET_ENR.firstDay]),
    lastDay,
    pauseStart: date(f[RET_ENR.pauseStart]),
    pauseEnd: date(f[RET_ENR.pauseEnd]),
    current: isCurrentEnrollment(status, lastDay, today),
  };
}

/**
 * Current_Attendances rows -> { studentId: [[date, kind, present, absent], ...] } inside the window. kind: 'r'
 * regular (a possible class), 'm' make-up / trial / drop-in, 'p' a paused row (hidden and staff rows are left out). Same student,
 * class and date count once.
 */
export function compactEvents(records, f, win) {
  const out = {};
  const seen = new Set();
  for (const r of records || []) {
    const x = r.fields || {};
    const sid = ids(x[f.student])[0];
    const d = x[f.date] ? String(x[f.date]).slice(0, 10) : '';
    if (!sid || !d || d < win.from || d > win.to) continue;
    const present = x[f.present] === true;
    if (win.presentOnly && !present) continue;
    const e = { detail: str(x[f.detail]), enrollmentId: ids(x[f.enrollment])[0] ?? null };
    const k = rowKind(e);
    const kind = k === 'regular' ? 'r' : k === 'makeup' ? 'm' : detailKind(e.detail) === 'paused' ? 'p' : 'x';
    if (kind === 'x') continue;
    const cls = ids(x[f.classLink])[0] ?? '';
    const key = `${sid}:${cls}:${d}`;
    if (seen.has(key)) {
      if (present) for (const ev of out[sid]) if (ev[0] === d && ev[4] === cls) (ev[2] = 1), (ev[3] = 0);
      continue;
    }
    seen.add(key);
    (out[sid] ||= []).push([d, kind, present ? 1 : 0, !present && x[f.absent] === true ? 1 : 0, cls]);
  }
  for (const list of Object.values(out)) list.sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}

/** On by config: TEST profile on unless MIMA_RETENTION=0; production only with MIMA_RETENTION=1. */
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function retentionEnabled(env, profile) {
  return flagOn(env, 'MIMA_RETENTION', profile !== 'production');
}
