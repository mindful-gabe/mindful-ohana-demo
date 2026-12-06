// GENERATED from airtable/rolling/src by scripts/build-airtable-rolling.mjs. Paste this whole file into the Airtable script step.
// MiMA "Rolling attendance: GENERATE" (Airtable automation, Sunday ~7:15 PM HST, 15 min after CLEANUP). Built OFF.
// For every enrollment in the Enrollments view "Generate_Attendance_For_All_Days", create one Current_Attendances row for
// every class day in the next 3 weeks (the coming Monday through the Sunday 3 weeks later), skipping:
//   - closures (built-in holidays incl. Thanksgiving + the ONE CLOSED_DATES list in the rules block),
//   - days before the enrollment's first day or after its last day,
//   - any date that already has a row for that student + class (a protected row, or any row the cleanup kept).
//   - pause windows: after pause_starts_after and strictly before pause_ends; see inPause().
// v1.14.18: a row CLEANUP tagged for deletion (tagged_for_deletion) counts as NOT there, so a fresh row may be created for
// that slot. The tagged row itself is left alone (not untagged, not unlinked, not deleted).
// Writes ONLY: student_linked, class_linked, enrollment_linked, attendance_date, attendance_detail (the enrollment's default
// detail), WEEK, pause_end_date, record_created_by. NEVER attendance_code, present_yes_no or notes_about_enrollment.
// Never deletes anything.
// DRY_RUN = true (default): reads only and reports the counts. Live creation requires manually enabling the
// automation in Airtable and setting DRY_RUN to false.
const DRY_RUN = true;
const WEEKS = 3;
const MAX_CREATES = 900; // safety stop: ~460 rows per 3 weeks today
const CREATED_BY = 'Rolling attendance GENERATE (Airtable automation) rolling 3-week generator';

// ---- rules: shared generator rules. The app's generator
// (server/rollingAttendance.mjs) imports this file; scripts/build-airtable-rolling.mjs pastes it into both Airtable scripts
// with `export ` removed, so the app, GENERATE and CLEANUP cannot drift apart. Deterministic: no AI, no outside calls. ----

/** Extra closed days (winter break etc.), comma separated YYYY-MM-DD, on top of the built-in holidays. The ONE copy:
 * GENERATE, CLEANUP and the app all read this. */
const CLOSED_DATES = '';
/** Enrollment default details that create no rows at all (and whose old future rows CLEANUP may tag). */
const SKIPPED_ENROLLMENT_DETAILS = ['Chose Not To Enroll', 'Recently Withdrawn (Switched/Cancelled)'];
/** Enrollment default details that exist on BOTH sides (Enrollments -> Current_Attendances), so typecast stays off. */
const GENERATED_DETAILS = ['Regular', 'Coach', 'Assistant', 'Coaching Staff', 'Assisting', 'Junior Assistant', 'Parent Enrollment', 'Trial',
  'Enrolled! - Paused', 'Enrolled! - Cancelling Soon (ending membership)', 'Enrolled! - Switching Soon (moving to another class)',
  'Enrolled! - Reducing Soon (reducing classes, staying a member)'];
/** copy_attendance_automation on a row: "NA - No Classes Today / This Week" closes that class on that date. */
const NA_NO_CLASSES = /^NA - No Classes/;

const ruleNthWeekday = (y, m, wd, n) => {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return new Date(Date.UTC(y, m - 1, 1 + ((wd - first + 7) % 7) + (n - 1) * 7)).toISOString().slice(0, 10);
};
const ruleLastWeekday = (y, m, wd) => {
  const last = new Date(Date.UTC(y, m, 0));
  return new Date(Date.UTC(y, m - 1, last.getUTCDate() - ((last.getUTCDay() - wd + 7) % 7))).toISOString().slice(0, 10);
};
/** Same days as the iPad's src/domain/closures.ts holidayClosures. */
function builtInClosures(year) {
  return [
    { date: `${year}-01-01`, title: "New Year's Day" },
    { date: ruleLastWeekday(year, 5, 1), title: 'Memorial Day' },
    { date: `${year}-07-04`, title: 'Independence Day' },
    { date: ruleNthWeekday(year, 9, 1, 1), title: 'Labor Day' },
    { date: ruleNthWeekday(year, 11, 4, 4), title: 'Thanksgiving' },
    { date: `${year}-12-25`, title: 'Christmas Day' },
  ];
}
/** The CLOSED_DATES text as a list of valid YYYY-MM-DD dates. */
function closedDatesList(csv = CLOSED_DATES) {
  return String(csv || '').split(',').map((s) => s.trim()).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s));
}
/**
 * Skip a date after pause_starts_after (the last class before the pause) and strictly
 * before pause_ends (the first class back); pause_starts_after with no pause_ends = open-ended, skip every later date;
 * only pause_ends set and status "Enrolled! - Paused" = skip dates before pause_ends.
 */
function inPause(date, { pauseStarts = null, pauseEnds = null, status = '' } = {}) {
  if (pauseStarts) return date > pauseStarts && (!pauseEnds || date < pauseEnds);
  if (pauseEnds && String(status || '').trim() === 'Enrolled! - Paused') return date < pauseEnds;
  return false;
}
/** Duplicate rule: when two enrollments plan the same student + class + date, the enrollment with the LOWEST record id
 * wins, everywhere (enrollments are planned in this order). */
function enrollmentOrder(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
// ---- end rules ----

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

async function main(nowMs) {
  const today = hstToday(nowMs);
  const win = rollingWindow(today, WEEKS);
  const runId = 'gen-' + win.from + '-' + new Date(nowMs).toISOString().slice(0, 16);
  const { tag } = knownBase(base.id); // NO-GO fix 2: an unknown base stops here (dry run too)
  const closed = closedDays(win);
  const ca = base.getTable(TABLES.ca);

  // Existing rows in the window: their student|class|date keys win (nothing is ever created on top of them).
  const have = new Set();
  const naDays = new Set(); // "NA - No Classes Today / This Week" on a class + date = treat as closed for that class
  let existing = 0;
  let taggedIgnored = 0;
  for (const r of (await ca.selectRecordsAsync({ fields: [F.student, F.classLink, F.date, F.copyAutomation, ...(tag ? [tag.flag] : [])] })).records) {
    const d = isoDay(r.getCellValue(F.date));
    if (!d || d < win.from || d > win.to) continue;
    if (tag && r.getCellValue(tag.flag) === true) { taggedIgnored++; continue; } // tagged by CLEANUP = not there
    existing++;
    const cls = ids(r.getCellValue(F.classLink));
    for (const s of ids(r.getCellValue(F.student))) for (const c of cls) have.add(s + '|' + c + '|' + d);
    if (NA_NO_CLASSES.test(str(r.getCellValue(F.copyAutomation)))) for (const c of cls) naDays.add(c + '|' + d);
  }

  const plan = await planWindow(win, closed, naDays);
  const creates = [];
  const skipped = { exists: 0, ...plan.skipped };
  for (const s of plan.slots) { // slots are unique (one enrollment per slot, lowest record id: the shared duplicate rule)
    if (have.has(s.key)) { skipped.exists++; continue; }
    const fields = {
      [F.student]: [{ id: s.studentId }], [F.classLink]: [{ id: s.classId }], [F.enrollment]: [{ id: s.enrollmentId }], [F.date]: s.date,
      [F.detail]: { name: s.detail }, [F.week]: { name: 'WEEK ' + s.week }, [F.createdBy]: CREATED_BY + ' ' + runId,
    };
    if (s.pauseEnd) fields[F.pauseEnd] = s.pauseEnd;
    creates.push(fields);
  }
  const paused = plan.paused;
  const problems = plan.problems;
  const allowed = new Set([F.student, F.classLink, F.enrollment, F.date, F.detail, F.week, F.pauseEnd, F.createdBy]);
  for (const c of creates) for (const k of Object.keys(c)) if (!allowed.has(k) || k === ATTENDANCE_CODE || k === F.present) throw new Error('field not allowed: ' + k);

  const report = { runId, dryRun: DRY_RUN, window: win.from + '..' + win.to, enrollments: plan.enrollments, existingInWindow: existing, taggedIgnored,
    toCreate: creates.length, ...skipped, closedDates: [...closed].filter((d) => d >= win.from && d <= win.to).sort() };
  console.log(JSON.stringify(report));
  if (!closedDatesList(CLOSED_DATES).length) console.log('WARNING: closures not configured (no studio calendar, CLOSED_DATES empty): only the built-in holidays are skipped. Closed in this window: ' + (report.closedDates.join(', ') || 'none'));
  if (paused.length) console.log('Paused enrollments: ' + paused.join(' | '));
  if (problems.length) console.log('Problems (not created): ' + problems.slice(0, 40).join(' | '));
  let created = 0;
  if (!DRY_RUN) {
    if (creates.length > MAX_CREATES) throw new Error('Stopped: ' + creates.length + ' rows is more than MAX_CREATES ' + MAX_CREATES + '. Ask Gabe.');
    for (let i = 0; i < creates.length; i += 50) {
      const made = await ca.createRecordsAsync(creates.slice(i, i + 50).map((fields) => ({ fields })));
      created += made.length;
    }
  }
  output.set('runId', runId);
  output.set('dryRun', DRY_RUN);
  output.set('window', report.window);
  output.set('toCreate', creates.length);
  output.set('created', created);
  output.set('skippedExisting', skipped.exists);
  output.set('skippedClosed', skipped.closed);
  output.set('problems', skipped.problems);
  output.set('skippedPaused', skipped.paused);
  return { ...report, created };
}
await main(Date.now());
