// GENERATED from airtable/rolling/src by scripts/build-airtable-rolling.mjs. Paste this whole file into the Airtable script step.
// MiMA "Rolling attendance: CLEANUP" (Airtable automation, Sunday ~7:00 PM HST, 15 min before GENERATE). Built OFF.
// v1.14.18 (Gabe, 22 Nov 2026): SOFT DELETE. CLEANUP never deletes anything. It looks at every Current_Attendances row in the
// next 3 weeks (the coming Monday through the Sunday 3 weeks later; never today or the past), keeps the protected ones, and
// TAGS every other row: tagged_for_deletion = true, tagged_for_deletion_on = today (HST), tagged_by_run = this run's id.
// A tagged row is treated as non-existent by GENERATE (it may create a fresh row for that slot) and by the iPad app.
// It never untags a row, never unlinks a row from its enrollment, and never touches attendance_code (read only).
// Protected = present/absent mark, any attendance code a person set, trial / drop-in / make-up / New To Class and the other
// special details, any coach or admin note, a reported absence (admin review), promotion marks, copy automation.
// Cleanup rules:
//   R1 KEEP_UNCHANGED (default true): an unprotected row that GENERATE would make again exactly (same student, class, date,
//      enrollment, attendance_detail and pause_end_date; WEEK and record_created_by are not compared) is KEPT, not tagged.
//      Only stale rows are tagged: no longer in the plan (withdrawn, ended, paused, closed day, class moved), changed (the
//      enrollment's detail or pause end changed), or a duplicate of a slot that already has a row. Same end state as
//      "tag all + re-create", without ~460 tagged rows piling up every Sunday, and a failed GENERATE can't blank a roster.
//      KEEP_UNCHANGED = false gives the original "tag every unprotected row" behaviour.
//   R2 the P5 formula field protected_keep_on_sunday_clear is read too (LIVE): keep when EITHER it or the script says keep;
//      disagreements appear in the run report.
//   R3 live tagging checks the three tag fields' types first, writes only those three fields, and re-reads each batch right
//      before writing it (a row marked or noted since the first read is skipped).
//   R4 one CLOSED_DATES list (in the shared rules block), so CLEANUP and GENERATE always agree on closed days.
// Additional guards:
//   2 an unknown base STOPS the script (LIVE + the TEST duplicate only); never "no tag fields, carry on".
//   3 guards: the run STOPS (dry run too) when the plan is empty or has more than MAX_PLAN_PROBLEMS problem enrollments;
//     rows of an enrollment the plan could not use are KEPT; live tagging stops above the tag cap (MAX_TAGS = 60, or 15% of
//     the window's rows when that is smaller, never below 10).
//   4 booking / walk-in rows (creation note) and rows with no enrollment link are protected (unless Recently Withdrawn).
//   should-fix: one duplicate-enrollment rule and one rules block shared with the app's generator (see rules).
// DRY_RUN = true (default): reads only, reports the counts,
// writes NOTHING.
const DRY_RUN = true;
const LIVE_TAGS_OK = ''; // must be exactly 'Live tagging approved <date>' before any row is tagged
const WEEKS = 3;
const MAX_TAGS = 60; // NO-GO fix 3: hard stop above 60 tags in one run (revision 2 expects a handful a week)
const MAX_TAG_SHARE = 0.15; // ...or above 15% of the window's rows when that is smaller (never below MIN_TAG_CAP)
const MIN_TAG_CAP = 10;
const MAX_PLAN_PROBLEMS = 3; // NO-GO fix 3: more problem enrollments than this = something is wrong upstream; stop
const KEEP_UNCHANGED = true; // R1: keep rows GENERATE would re-create unchanged (only stale rows are tagged)
const TAGGED_TOTAL_WARN = 1500; // R1: say so when the table holds this many tagged rows (removal needs a separate GO)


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
  const runId = 'clean-' + win.from + '-' + new Date(nowMs).toISOString().slice(0, 16);
  const { tag, formula, absentField } = knownBase(base.id); // NO-GO fix 2: unknown base = stop, before any read
  const ca = base.getTable(TABLES.ca);
  const read = [F.student, F.classLink, F.enrollment, F.date, F.detail, F.pauseEnd, F.present, ATTENDANCE_CODE, F.inClassNotes, F.recordCoachNote,
    F.adminReviewStatus, F.adminReviewNotes, F.promotionEvent, F.promoted, F.copyAutomation, F.creationNote, absentField, tag.flag, formula];
  /** '' = not protected, else why it is kept. R2: the formula field can only ADD protection. */
  const keepWhy = (r, disagree) => {
    const why = protectedReason((f) => r.getCellValue(f), absentField);
    const fv = r.getCellValue(formula);
    const formulaKeeps = fv === 1 || fv === true || fv === '1';
    if (formulaKeeps && !why) { if (disagree) disagree.push(r.id + ': formula keeps, script would tag'); return 'protected formula'; }
    if (!formulaKeeps && why && disagree) disagree.push(r.id + ': script keeps (' + why + '), formula would not');
    return why;
  };
  const rows = (await ca.selectRecordsAsync({ fields: read })).records;
  const inWin = [];
  const naDays = new Set();
  let taggedTotal = 0;
  let alreadyTagged = 0;
  for (const r of rows) {
    const isTagged = r.getCellValue(tag.flag) === true;
    if (isTagged) taggedTotal++;
    const d = isoDay(r.getCellValue(F.date));
    if (!d || d < win.from || d > win.to || d <= today) continue;
    if (isTagged) { alreadyTagged++; continue; } // already tagged: left as is (never untagged)
    inWin.push({ r, d });
    if (NA_NO_CLASSES.test(str(r.getCellValue(F.copyAutomation)))) for (const c of ids(r.getCellValue(F.classLink))) naDays.add(c + '|' + d);
  }
  const inWindow = inWin.length + alreadyTagged;
  const closedDates = [...closedDays(win)].filter((d) => d >= win.from && d <= win.to).sort();
  // NO-GO fix 3: the plan is always built (it decides what is stale AND which enrollments have problems).
  const plan = await planWindow(win, closedDays(win), naDays);
  const stopIf = (cond, why) => {
    if (!cond) return;
    console.log(JSON.stringify({ runId, dryRun: DRY_RUN, window: win.from + '..' + win.to, inWindow, planSlots: plan.slots.length, planProblems: plan.problems.length, stopped: why }));
    if (plan.problems.length) console.log('Plan problems: ' + plan.problems.slice(0, 40).join(' | '));
    throw new Error('Stopped (nothing tagged): ' + why);
  };
  stopIf(!plan.slots.length, 'the plan is empty (' + plan.enrollments + ' enrollments in the generator view). Check the view, the classes and the closures.');
  stopIf(plan.problems.length > MAX_PLAN_PROBLEMS, plan.problems.length + ' enrollments have planning problems (more than ' + MAX_PLAN_PROBLEMS + '). Fix them first.');
  const disagree = [];
  const kept = {};
  const keep = (why) => { const k = why.replace(/ \(.*\)$/, ''); kept[k] = (kept[k] || 0) + 1; };
  const unprotected = [];
  const claimed = new Set(); // slots that already have a kept row (GENERATE would skip them)
  const slotKeys = (r, d) => { const out = []; for (const s of ids(r.getCellValue(F.student))) for (const c of ids(r.getCellValue(F.classLink))) out.push(s + '|' + c + '|' + d); return out; };
  for (const x of inWin) {
    let why = keepWhy(x.r, disagree);
    const en = ids(x.r.getCellValue(F.enrollment));
    if (!why && en.some((id) => plan.problemEnrollments.has(id))) why = 'enrollment has a planning problem'; // NO-GO fix 3
    if (why) { keep(why); for (const key of slotKeys(x.r, x.d)) claimed.add(key); continue; }
    unprotected.push(x);
  }
  const slotOf = new Map(plan.slots.map((s) => [s.key, s]));
  const toTag = [];
  const tagWhy = {};
  let keptUnchanged = 0;
  for (const { r, d } of unprotected) {
    let why = 'tag all unprotected (KEEP_UNCHANGED off)';
    if (KEEP_UNCHANGED) {
      const st = ids(r.getCellValue(F.student));
      const cl = ids(r.getCellValue(F.classLink));
      const key = st.length === 1 && cl.length === 1 ? st[0] + '|' + cl[0] + '|' + d : '';
      const slot = key ? slotOf.get(key) : null;
      const en = ids(r.getCellValue(F.enrollment));
      if (!slot) why = key ? 'not in plan' : 'not one student + one class';
      else if (claimed.has(key)) why = 'duplicate of a kept row';
      else if (en.length !== 1 || en[0] !== slot.enrollmentId) why = 'changed: enrollment';
      else if (str(r.getCellValue(F.detail)) !== slot.detail) why = 'changed: detail';
      else if (isoDay(r.getCellValue(F.pauseEnd)) !== (slot.pauseEnd || '')) why = 'changed: pause end';
      else { keptUnchanged++; claimed.add(key); continue; }
    }
    tagWhy[why] = (tagWhy[why] || 0) + 1;
    toTag.push({ id: r.id, date: d, detail: str(r.getCellValue(F.detail)) || '(blank)', why });
  }
  const byDetail = {};
  for (const x of toTag) byDetail[x.detail] = (byDetail[x.detail] || 0) + 1;
  const tagCap = Math.min(MAX_TAGS, Math.max(MIN_TAG_CAP, Math.ceil(MAX_TAG_SHARE * inWindow)));
  const report = { runId, dryRun: DRY_RUN, keepUnchanged: KEEP_UNCHANGED, window: win.from + '..' + win.to, inWindow, alreadyTagged,
    wouldTag: toTag.length, tagCap, overCap: toTag.length > tagCap, keptProtected: inWindow - alreadyTagged - toTag.length - keptUnchanged, keptUnchanged, kept, tagWhy,
    tagByDetail: byDetail, formulaDisagrees: disagree.length, taggedTotal, closedDates, planSlots: plan.slots.length, planProblems: plan.problems.length,
    duplicateEnrollmentSlots: plan.skipped.duplicateEnrollment };
  console.log(JSON.stringify(report));
  if (plan.problems.length) console.log('Plan problems (their rows are kept): ' + plan.problems.join(' | '));
  if (disagree.length) console.log('Formula vs script (kept either way): ' + disagree.slice(0, 20).join(' | '));
  if (toTag.length) console.log('Would tag: ' + toTag.slice(0, 40).map((x) => x.id + ' ' + x.date + ' ' + x.why).join(' | '));
  if (report.overCap) console.log('WARNING: ' + toTag.length + ' rows is more than the tag cap ' + tagCap + '; a live run would stop before tagging anything.');
  if (taggedTotal >= TAGGED_TOTAL_WARN) console.log('WARNING: ' + taggedTotal + ' tagged rows in the table. Removal requires separate approval.');
  output.set('runId', runId);
  output.set('dryRun', DRY_RUN);
  output.set('window', report.window);
  output.set('inWindow', inWindow);
  output.set('alreadyTagged', alreadyTagged);
  output.set('wouldTag', toTag.length);
  output.set('keptProtected', report.keptProtected);
  output.set('keptUnchanged', keptUnchanged);
  output.set('taggedTotal', taggedTotal);
  if (DRY_RUN) { output.set('tagged', 0); return { ...report, tagged: 0 }; }

  // ---------- live path (only reachable after DRY_RUN = false AND the OK string is filled in) ----------
  if (!/^Live tagging approved \d{4}-\d{2}-\d{2}$/.test(LIVE_TAGS_OK)) throw new Error('Stopped: live tagging needs LIVE_TAGS_OK.');
  if (toTag.length > tagCap) throw new Error('Stopped: ' + toTag.length + ' rows is more than the tag cap ' + tagCap + ' (MAX_TAGS ' + MAX_TAGS + ', ' + Math.round(MAX_TAG_SHARE * 100) + '% of ' + inWindow + '). Ask Gabe.');
  // R3: the three fields must be what we think they are before anything is written.
  const want = [[tag.flag, ['checkbox']], [tag.on, ['date']], [tag.run, ['singleLineText', 'multilineText']]];
  for (const [id, types] of want) {
    const t = ca.getField(id).type;
    if (!types.includes(t)) throw new Error('Stopped: field ' + id + ' is ' + t + ', expected ' + types.join(' or ') + '.');
  }
  const allowed = new Set([tag.flag, tag.on, tag.run]);
  let tagged = 0;
  let skippedOnRecheck = 0;
  for (let i = 0; i < toTag.length; i += 50) {
    const batch = toTag.slice(i, i + 50);
    // R3: re-read this batch right before writing; skip anything protected or tagged since the first read.
    const fresh = new Map((await ca.selectRecordsAsync({ fields: read, recordIds: batch.map((x) => x.id) })).records.map((r) => [r.id, r]));
    const ok = batch.filter((x) => { const r = fresh.get(x.id); return r && r.getCellValue(tag.flag) !== true && !keepWhy(r, null); });
    skippedOnRecheck += batch.length - ok.length;
    if (!ok.length) continue;
    const updates = ok.map((x) => ({ id: x.id, fields: { [tag.flag]: true, [tag.on]: today, [tag.run]: runId } }));
    // ONLY the three tag fields. No delete, no unlink, never attendance_code.
    for (const u of updates) for (const k of Object.keys(u.fields)) if (!allowed.has(k) || k === ATTENDANCE_CODE) throw new Error('field not allowed: ' + k);
    await ca.updateRecordsAsync(updates);
    tagged += ok.length;
  }
  output.set('tagged', tagged);
  output.set('skippedOnRecheck', skippedOnRecheck);
  return { ...report, tagged, skippedOnRecheck };
}
await main(Date.now());
