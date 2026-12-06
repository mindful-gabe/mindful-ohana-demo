// ---- core: identical copy in generate.js and cleanup.js (tests/rollingAutomation.test.ts checks they match) ----
// MiMA rolling 3-week attendance. Deterministic rules only: no AI, no randomness, no outside calls.
const DAY_MS = 86400000;
const HST_OFFSET_MS = -10 * 3600000; // Pacific/Honolulu, no daylight saving
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const F = {
  // Current_Attendances (same field ids in the LIVE and TEST bases; absent_yes_no differs, see ABSENT_FIELD)
  student: 'fldDemoNGvSZjUkeG', classLink: 'fldDemovHFTpZsbKZ', enrollment: 'fldDemokhjzjzRaPH', date: 'fldDemoGnUMhzyagw',
  detail: 'fldDemorSfWeITcDx', week: 'fldDemoOVjEmmxjmG', pauseEnd: 'fldDemoUgJECQnmHI',
  createdBy: 'fldDemoEhFWQwRpqt', present: 'fldDemoRJZCnyniBR', code: 'fldDemoDlyHcBZZkA', inClassNotes: 'fldDemoGjgsXRgsSf',
  recordCoachNote: 'fldDemokDapCdIMte', adminReviewStatus: 'fldDemoXafdymnevW', adminReviewNotes: 'fldDemoYfgWSgdrcq',
  copyAutomation: 'fldDemoiDROQEMqgQ', promotionEvent: 'fldDemowqDPePRvNW', promoted: 'fldDemoMMSFXEFtED',
  creationNote: 'fldDemovhGHaPsylq', // "Created by Zapier Booking Processor on M/D/YY" (walk-ins / bookings): protected
  // Enrollments
  eStudent: 'fldDemoTYEQJkdOCx', eClass: 'fldDemoeFWHxbNLBq', eFirstDay: 'fldDemomgEDiquecf', eLastDay: 'fldDemoJDzLfbHsfn',
  eDefaultDetail: 'fldDemoObdSmDCnBt', ePauseStarts: 'fldDemotrdkuiZBlE', ePauseEnds: 'fldDemoZTTxioMuvD', eStatus: 'fldDemoqJSITiVjfF',
  // Classes
  cDay: 'fldDemogACBpmIYPe',
};
const ATTENDANCE_CODE = 'fldDemoDlyHcBZZkA'; // READ ONLY. Never written by either script.
// The retired TEST base appDemoXfbXttQwuX (absent field fldDemoIDYovaNRnm) is gone: it is an unknown base now and stops.
const ABSENT_FIELD = { appDemohSDeqkOvhL: 'fldDemokyOGSvrdpy', appDemoQQnVtsJJwI: 'fldDemokyOGSvrdpy' };
const TABLES = { ca: 'tblDemoBtlcYXsjdg', enrollments: 'tblDemouxUHCNlnbX', classes: 'tblDemoSCRuFZWgTH' };
const GENERATOR_VIEW = 'Generate_Attendance_For_All_Days';
// v1.14.18 (Gabe, 22 Nov 2026): Sunday CLEANUP soft-delete. CLEANUP TAGS rows instead of deleting them; GENERATE and the iPad
// app treat a tagged row as if it did not exist. LIVE and the TEST duplicate (appDemoQQnVtsJJwI, 22 Nov 2026) have the same
// tag fields. A base that is not listed here STOPS both scripts (knownBase()); never "no tags".
const ROW_TAG = {
  appDemohSDeqkOvhL: { flag: 'fldDemoZHoykdiCNX', on: 'fldDemoWghZbGORvd', run: 'fldDemoVuAQgtIQHb' },
  appDemoQQnVtsJJwI: { flag: 'fldDemoZHoykdiCNX', on: 'fldDemoWghZbGORvd', run: 'fldDemoVuAQgtIQHb' },
};
/** The base's tag fields + formula + absent field, or a hard stop for any other base. */
function knownBase(id) {
  if (!ROW_TAG[id] || !PROTECT_FORMULA[id] || !ABSENT_FIELD[id]) throw new Error('Stopped: unknown base ' + id + ' (only LIVE appDemohSDeqkOvhL and TEST appDemoQQnVtsJJwI).');
  return { tag: ROW_TAG[id], formula: PROTECT_FORMULA[id], absentField: ABSENT_FIELD[id] };
}

// attendance_detail values that make a row PROTECTED (Gabe: trial, drop-in, make-up). "New To Class" is kept too (default,
// flagged for Gabe): Enrollments cannot reproduce it, and coaches use it to spot a first class.
const PROTECTED_DETAILS = new Set([
  'Trial', 'TRIAL', 't - trial', 'Onboarding/Trial', 'Makeup or trial?', 'Unknown (Makeup, Trial, Supposed To Be Their Regular?)',
  'Drop In', 'Drop-in', 'di - drop-in', 'DEPRECATED - di - drop-in',
  'Make Up', 'Makeup', 'mu - make-up', 'DEPRECATED - mu - make-up',
  'New To Class', 'Observing', 'Last Day of Special Enrollment', 'See Coach Note', 'Hidden by Coach',
]);
// attendance_code values a fresh, untouched row can have. Anything else = somebody set it (Present, a "record:" or
// absence reason ...) = PROTECTED. Reading the code is fine; writing it is never done.
const UNTOUCHED_CODES = new Set(['', '— Select —', '— select —', '— select —*', "Absent (or Class Hasn't Happened Yet)"]);
const ABSENCE_REVIEW = new Set(['Semi-Concerning Absence', 'Low-Concern Absence']);

const hstToday = (nowMs) => new Date(nowMs + HST_OFFSET_MS).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * DAY_MS).toISOString().slice(0, 10);
const weekdayOf = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
/** The coming Monday (never today) through the Sunday three weeks later. Sunday -> tomorrow. */
function rollingWindow(today, weeks) {
  const wd = weekdayOf(today);
  const from = addDays(today, ((8 - wd) % 7) || 7);
  return { from, to: addDays(from, weeks * 7 - 1) };
}
const str = (v) => {
  if (v == null) return '';
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(', ');
  if (typeof v === 'object') return String(v.name ?? v.id ?? '');
  return String(v);
};
const ids = (v) => (Array.isArray(v) ? v.map((x) => (x && typeof x === 'object' ? x.id : x)).filter((x) => typeof x === 'string') : []);
const isoDay = (v) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : '');

/**
 * Determines why a row is protected from cleanup.
 * get(fieldId) -> raw cell value. Returns '' when not protected, else the reason.
 */
function protectedReason(get, absentField) {
  if (get(F.present) === true) return 'present mark';
  if (absentField && get(absentField) === true) return 'absent mark';
  const code = str(get(ATTENDANCE_CODE)).trim();
  if (!UNTOUCHED_CODES.has(code)) return 'attendance code set (' + code + ')';
  const detail = str(get(F.detail)).trim();
  if (PROTECTED_DETAILS.has(detail)) return 'detail ' + detail;
  if (str(get(F.inClassNotes)).trim()) return 'coach note';
  if (str(get(F.recordCoachNote)).trim()) return 'record coach note';
  const review = str(get(F.adminReviewStatus)).trim();
  if (ABSENCE_REVIEW.has(review)) return 'reported absence';
  if (review) return 'admin review';
  if (str(get(F.adminReviewNotes)).trim()) return 'admin note';
  if (str(get(F.promotionEvent)).trim() || get(F.promoted) === true) return 'promotion';
  if (str(get(F.copyAutomation)).trim()) return 'copy automation';
  // A booking / walk-in row (creation note) and a row with no enrollment link are not the
  // generator's to re-make, so they are kept. Only a "Recently Withdrawn" row without an enrollment may be tagged.
  if (str(get(F.creationNote)).trim()) return 'creation note';
  if (!ids(get(F.enrollment)).length && detail !== 'Recently Withdrawn (Switched/Cancelled)') return 'no enrollment link';
  return '';
}
// Soft-delete revision 2: the P5 formula field protected_keep_on_sunday_clear (same field ID on LIVE and the TEST duplicate).
// CLEANUP keeps a row when EITHER the formula or protectedReason() says keep.
const PROTECT_FORMULA = { appDemohSDeqkOvhL: 'fldDemoLNqCAbFPfl', appDemoQQnVtsJJwI: 'fldDemoLNqCAbFPfl' };

/** Built-in holidays for the window's year(s) + the ONE CLOSED_DATES list (rules). */
function closedDays(win) {
  return new Set([...builtInClosures(+win.from.slice(0, 4)), ...builtInClosures(+win.to.slice(0, 4))].map((c) => c.date).concat(closedDatesList(CLOSED_DATES)));
}

/**
 * THE plan, shared by GENERATE and CLEANUP: every slot (student | class | date) the enrollments in the generator view ask
 * for in the window, after closures, "NA - No Classes" days, first/last day and pauses. Existing rows are NOT applied here
 * (GENERATE skips slots that already have a row; CLEANUP keeps a row that matches its slot exactly).
 * Rules come from the shared rules block (same as the app). Duplicate rule: enrollments are planned lowest record id first,
 * and a slot two enrollments ask for goes to the first one, so GENERATE and CLEANUP always pick the same enrollment.
 * problemEnrollments = ids of enrollments the plan could not use (CLEANUP keeps their rows).
 */
async function planWindow(win, closed, naDays) {
  const enrTable = base.getTable(TABLES.enrollments);
  const classes = base.getTable(TABLES.classes);
  const detailChoices = new Set(((base.getTable(TABLES.ca).getField(F.detail).options || {}).choices || []).map((c) => c.name));
  const dayOf = new Map();
  for (const c of (await classes.selectRecordsAsync({ fields: [F.cDay] })).records) dayOf.set(c.id, str(c.getCellValue(F.cDay)));
  const enr = (await enrTable.getView(GENERATOR_VIEW).selectRecordsAsync({ fields: [F.eStudent, F.eClass, F.eFirstDay, F.eLastDay, F.eDefaultDetail, F.ePauseStarts, F.ePauseEnds, F.eStatus] })).records
    .slice().sort(enrollmentOrder);
  const slots = [];
  const taken = new Set();
  const skipped = { closed: 0, beforeFirstDay: 0, afterLastDay: 0, paused: 0, problems: 0, duplicateEnrollment: 0 };
  const paused = [];
  const problems = [];
  const problemEnrollments = new Set();
  const problem = (e, why) => { skipped.problems++; problems.push(e.id + ': ' + why); problemEnrollments.add(e.id); };
  const days = Math.round((Date.parse(win.to) - Date.parse(win.from)) / DAY_MS) + 1;
  for (const e of enr) {
    const st = ids(e.getCellValue(F.eStudent));
    const cl = ids(e.getCellValue(F.eClass));
    const detail = str(e.getCellValue(F.eDefaultDetail)) || 'Regular';
    if (SKIPPED_ENROLLMENT_DETAILS.includes(detail)) continue;
    if (st.length !== 1 || cl.length !== 1) { problem(e, 'needs one student and one class'); continue; }
    if (!GENERATED_DETAILS.includes(detail) || !detailChoices.has(detail)) { problem(e, 'default detail "' + detail + '"'); continue; }
    const wd = WEEKDAYS.indexOf(dayOf.get(cl[0]) || '');
    if (wd < 0) { problem(e, 'class has no day_of_week'); continue; }
    const first = isoDay(e.getCellValue(F.eFirstDay));
    const last = isoDay(e.getCellValue(F.eLastDay));
    const pauseStarts = isoDay(e.getCellValue(F.ePauseStarts));
    const pauseEnds = isoDay(e.getCellValue(F.ePauseEnds));
    const status = str(e.getCellValue(F.eStatus));
    const pausedDates = [];
    for (let i = 0; i < days; i++) {
      const date = addDays(win.from, i);
      if (weekdayOf(date) !== wd) continue;
      if (first && date < first) { skipped.beforeFirstDay++; continue; }
      if (last && date > last) { skipped.afterLastDay++; continue; }
      if (closed.has(date) || naDays.has(cl[0] + '|' + date)) { skipped.closed++; continue; }
      if (inPause(date, { pauseStarts, pauseEnds, status })) { skipped.paused++; pausedDates.push(date); continue; }
      const key = st[0] + '|' + cl[0] + '|' + date;
      if (taken.has(key)) { skipped.duplicateEnrollment++; continue; }
      taken.add(key);
      slots.push({ key, studentId: st[0], classId: cl[0], enrollmentId: e.id, date, detail, pauseEnd: pauseEnds, week: 1 + Math.floor(i / 7) });
    }
    if (pauseStarts || pauseEnds) paused.push(e.id + ' ' + status + ' after ' + (pauseStarts || '-') + ' until ' + (pauseEnds || '-') + ': skipped ' + (pausedDates.join(', ') || 'none'));
  }
  return { enrollments: enr.length, slots, skipped, paused, problems, problemEnrollments };
}
// ---- end core ----
