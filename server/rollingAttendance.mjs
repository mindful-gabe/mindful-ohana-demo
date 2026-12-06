// v1.14.5:
// generate Current_Attendances rows IN ADVANCE for the next three class weeks, from Enrollments.
//
// What it does
//   * PLAN (dry run, the default, read only): reads the Enrollments view "Generate_Attendance_For_All_Days" (the same view the
//     weekly Airtable generator uses), the Classes' day of week, and every existing Current_Attendances row in the window.
//     Window = the coming Monday through the Sunday three weeks later (21 days). One row per enrollment per class day, never
//     before the enrollment's first day or after its last day, never on a closure (built-in holidays + the studio calendar when
//     MIMA_CLOSURES_ICS_URL is set). Dedupe key = student + class + date: a row that already exists (any detail, any mark) wins,
//     so running twice creates nothing the second time.
//   * CREATE (only with MIMA_ROLLING_GENERATE=1 on the site AND the run id of a dry run, re-checked at execution): creates the
//     planned rows, 10 per request, throttled by the shared Airtable limiter. Fields written: student_linked, class_linked,
//     enrollment_linked, attendance_date, attendance_detail (the enrollment's default detail), the WEEK label, pause_end_date,
//     notes_about_enrollment and record_created_by. NEVER attendance_code (the Airtable generator sets a default code; this one
//     leaves it blank, which the app already shows as "not marked"). No other table is written.
//   * CLEANUP: the dry run reports candidates without modifying them. Candidate selection uses present_yes_no and notes.
// The app never counts these future rows: the roster shows a future day as "planned" (unmarked, not markable), and the % rules
// and Attendance history only look at rows dated today or earlier (tests/v1145rolling.test.ts).

// The generator rules (skipped details, generated details, "NA - No Classes", closures,
// CLOSED_DATES, pauses, the duplicate-enrollment rule) live in ONE file shared with the Airtable GENERATE/CLEANUP scripts.
import {
  CLOSED_DATES, GENERATED_DETAILS, NA_NO_CLASSES, SKIPPED_ENROLLMENT_DETAILS, builtInClosures, closedDatesList, enrollmentOrder, inPause,
} from '../airtable/rolling/src/rules.js';
export { builtInClosures, inPause };

export const ROLLING_WEEKS = 3;
export const GENERATOR_VIEW = 'Generate_Attendance_For_All_Days';
export const CREATED_BY = 'iPad app rolling 3-week generator (v1.14.5)';
export const DELETE_CAP = { share: 0.25, max: 600 };

const DAY = 86_400_000;
const WEEK_DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dnum = (d) => Math.round(Date.parse(`${d}T00:00:00Z`) / DAY);
export const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
const weekdayOf = (d) => new Date(`${d}T00:00:00Z`).getUTCDay();

/** Enrollment (Enrollments table) fields the generator reads. */
export const GEN_ENR = Object.freeze({
  student: 'fldDemoTYEQJkdOCx',
  classLink: 'fldDemoeFWHxbNLBq',
  status: 'fldDemoqJSITiVjfF',
  firstDay: 'fldDemomgEDiquecf',
  lastDay: 'fldDemoJDzLfbHsfn',
  defaultDetail: 'fldDemoObdSmDCnBt',
  pauseStarts: 'fldDemotrdkuiZBlE', // pause_starts_after (last day of class before the pause); P-iPad-292
  pauseEnds: 'fldDemoZTTxioMuvD', // pause_ends (first day of class after the pause)
});
/** Current_Attendances fields: the ONLY ones the generator may write (attendance_code is not among them, by design). */
export const GEN_CA = Object.freeze({
  student: 'fldDemoNGvSZjUkeG',
  classLink: 'fldDemovHFTpZsbKZ',
  enrollment: 'fldDemokhjzjzRaPH',
  date: 'fldDemoGnUMhzyagw',
  detail: 'fldDemorSfWeITcDx',
  week: 'fldDemoOVjEmmxjmG',
  pauseEnd: 'fldDemoUgJECQnmHI',
  // notes_about_enrollment (fldDemoZCBbKMZFjk) is NOT written.
  createdBy: 'fldDemoEhFWQwRpqt',
});
export const ATTENDANCE_CODE_FIELD = 'fldDemoDlyHcBZZkA';
/** Read-only fields for the delete-candidate report. attendance_code is deliberately NOT read. */
export const GEN_CA_READ = Object.freeze({
  ...GEN_CA,
  enrollmentNotes: 'fldDemoZCBbKMZFjk', // READ only (Sunday-clear report); never written since P-iPad-292
  present: 'fldDemoRJZCnyniBR',
  inClassNotes: 'fldDemoGjgsXRgsSf',
  recordCoachNote: 'fldDemokDapCdIMte',
  adminReviewStatus: 'fldDemoXafdymnevW',
  adminReviewNotes: 'fldDemoYfgWSgdrcq',
  copyAutomation: 'fldDemoiDROQEMqgQ',
  promotionEvent: 'fldDemowqDPePRvNW',
  lastModified: 'fldDemoFmyXjGOIsJ',
});
/** attendance_detail values the generator makes rows for (shared rules; "Recently Withdrawn" makes none since 22 Nov 2026). */
export const DETAILS_OK = Object.freeze(new Set(GENERATED_DETAILS));
const WEEK_LABEL = ['WEEK 1', 'WEEK 2', 'WEEK 3'];

// ---------------- closures: builtInClosures comes from the shared rules (re-exported above) ----------------

// ---------------- the pure planner ----------------
const textOf = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x == null) return null;
  return typeof x === 'object' ? String(x.name ?? x.id ?? '') : String(x);
};
const idsOf = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => typeof x === 'string' && /^rec[A-Za-z0-9]{14}$/.test(x)) : []);
const isoDay = (v) => {
  const s = textOf(v);
  return s && /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : null;
};

/** The coming Monday (never today) through the Sunday three weeks later. */
export function rollingWindow(today, weeks = ROLLING_WEEKS) {
  const wd = weekdayOf(today);
  const toMonday = ((8 - wd) % 7) || 7; // Monday -> next Monday; Sunday -> tomorrow
  const from = addDays(today, toMonday);
  return { from, to: addDays(from, weeks * 7 - 1), weeks };
}

/**
 * enrollments: raw Enrollments records (GEN_ENR fields); classDays: Map classId -> 'Monday'…; existing: raw Current_Attendances
 * records in the window (GEN_CA_READ fields); closures: [{ date, title }]. Returns { window, creates, skipped, closed, problems }.
 */
export function planRolling({ enrollments, classDays, existing, closures, today, weeks = ROLLING_WEEKS }) {
  const window = rollingWindow(today, weeks);
  const closed = new Map((closures || []).filter((c) => c.date >= window.from && c.date <= window.to).map((c) => [c.date, c.title]));
  const have = new Set();
  const naDays = new Set(); // shared rule: "NA - No Classes Today / This Week" on a class + date closes that class that day
  for (const r of existing || []) {
    const f = r.fields || {};
    const d = isoDay(f[GEN_CA.date]);
    for (const s of idsOf(f[GEN_CA.student])) for (const c of idsOf(f[GEN_CA.classLink])) if (d) have.add(`${s}|${c}|${d}`);
    if (d && NA_NO_CLASSES.test(textOf(f[GEN_CA_READ.copyAutomation]) || '')) for (const c of idsOf(f[GEN_CA.classLink])) naDays.add(`${c}|${d}`);
  }
  const creates = [];
  const skipped = { exists: 0, closed: 0, beforeFirstDay: 0, afterLastDay: 0, paused: 0 };
  const paused = [];
  const problems = [];
  const planned = new Set();
  // Shared duplicate rule: lowest enrollment record id first, so a slot two enrollments ask for goes to the same one as in
  // the Airtable scripts.
  for (const e of [...(enrollments || [])].sort(enrollmentOrder)) {
    const f = e.fields || {};
    const students = idsOf(f[GEN_ENR.student]);
    const classes = idsOf(f[GEN_ENR.classLink]);
    const detail = textOf(f[GEN_ENR.defaultDetail]) || 'Regular';
    if (SKIPPED_ENROLLMENT_DETAILS.includes(detail)) continue; // shared rule (incl. Recently Withdrawn)
    if (students.length !== 1 || classes.length !== 1) {
      problems.push({ enrollmentId: e.id, why: 'needs exactly one student and one class' });
      continue;
    }
    if (!DETAILS_OK.has(detail)) {
      problems.push({ enrollmentId: e.id, why: `default detail "${detail}" has no matching attendance_detail` });
      continue;
    }
    const day = classDays.get(classes[0]);
    const wd = WEEK_DAYS.indexOf(String(day || ''));
    if (wd < 0) {
      problems.push({ enrollmentId: e.id, why: 'class has no day of week' });
      continue;
    }
    const first = isoDay(f[GEN_ENR.firstDay]);
    const last = isoDay(f[GEN_ENR.lastDay]);
    const pauseStarts = isoDay(f[GEN_ENR.pauseStarts]);
    const pauseEnds = isoDay(f[GEN_ENR.pauseEnds]);
    const status = textOf(f[GEN_ENR.status]) || '';
    const pausedSkips = [];
    for (let i = 0; i < weeks * 7; i++) {
      const date = addDays(window.from, i);
      if (weekdayOf(date) !== wd) continue;
      if (first && date < first) {
        skipped.beforeFirstDay++;
        continue;
      }
      if (last && date > last) {
        skipped.afterLastDay++;
        continue;
      }
      if (closed.has(date) || naDays.has(`${classes[0]}|${date}`)) {
        skipped.closed++;
        continue;
      }
      if (inPause(date, { pauseStarts, pauseEnds, status })) {
        skipped.paused++;
        pausedSkips.push(date);
        continue;
      }
      const key = `${students[0]}|${classes[0]}|${date}`;
      if (have.has(key) || planned.has(key)) {
        skipped.exists++;
        continue;
      }
      planned.add(key);
      creates.push({
        key,
        studentId: students[0],
        classId: classes[0],
        enrollmentId: e.id,
        date,
        detail,
        week: WEEK_LABEL[Math.floor((dnum(date) - dnum(window.from)) / 7)],
        pauseEnd: pauseEnds,
      });
    }
    if (pausedSkips.length || pauseStarts || pauseEnds) paused.push({ enrollmentId: e.id, studentId: students[0], classId: classes[0], status, pauseStarts, pauseEnds, skippedDates: pausedSkips });
  }
  creates.sort((a, b) => a.date.localeCompare(b.date) || a.classId.localeCompare(b.classId) || a.studentId.localeCompare(b.studentId));
  return { window, creates, skipped, paused, closed: [...closed].map(([date, title]) => ({ date, title })), problems };
}

// inPause: the shared rule from airtable/rolling/src/rules.js (re-exported at the top).

/** The exact Airtable fields for one planned row. Throws if anything outside GEN_CA would be written. */
export function fieldsForCreate(c) {
  const out = {
    [GEN_CA.student]: [c.studentId],
    [GEN_CA.classLink]: [c.classId],
    [GEN_CA.enrollment]: [c.enrollmentId],
    [GEN_CA.date]: c.date,
    [GEN_CA.detail]: c.detail,
    [GEN_CA.week]: c.week,
    [GEN_CA.createdBy]: CREATED_BY,
    ...(c.pauseEnd ? { [GEN_CA.pauseEnd]: c.pauseEnd } : {}),
  };
  const allowed = new Set(Object.values(GEN_CA));
  for (const k of Object.keys(out)) if (!allowed.has(k) || k === ATTENDANCE_CODE_FIELD) throw new Error(`field_not_allowed:${k}`);
  return out;
}

/**
 * DRY RUN ONLY: which future rows the Sunday clear WOULD remove (enrollment-derived, unmarked, untouched, no notes).
 * Nothing is deleted anywhere; there is no delete function. When unsure, keep.
 */
export function deleteCandidates(existing, today, { createdMs = (r) => Date.parse(r.createdTime || '') } = {}) {
  const { from } = rollingWindow(today);
  const out = [];
  const kept = {};
  const keep = (why) => (kept[why] = (kept[why] || 0) + 1);
  for (const r of existing || []) {
    const f = r.fields || {};
    const date = isoDay(f[GEN_CA_READ.date]);
    if (!date || date < from) continue;
    const detail = textOf(f[GEN_CA_READ.detail]) || '';
    if (f[GEN_CA_READ.present] === true) { keep('present'); continue; }
    if (detail && detail !== 'Regular') { keep('special detail'); continue; }
    if (!idsOf(f[GEN_CA_READ.enrollment]).length) { keep('no enrollment'); continue; }
    if ([GEN_CA_READ.inClassNotes, GEN_CA_READ.recordCoachNote, GEN_CA_READ.adminReviewStatus, GEN_CA_READ.adminReviewNotes, GEN_CA_READ.enrollmentNotes].some((k) => textOf(f[k]))) { keep('has a note or review'); continue; }
    if (textOf(f[GEN_CA_READ.copyAutomation]) || textOf(f[GEN_CA_READ.promotionEvent])) { keep('automation / promotion'); continue; }
    const by = String(textOf(f[GEN_CA_READ.createdBy]) || '');
    if (!/generateAttendance|rolling 3-week generator/i.test(by)) { keep('not made by a generator'); continue; }
    const mod = Date.parse(textOf(f[GEN_CA_READ.lastModified]) || '');
    const made = createdMs(r);
    if (Number.isFinite(mod) && Number.isFinite(made) && mod - made > 2 * 60_000) { keep('edited after creation'); continue; }
    out.push({ id: r.id, date });
  }
  return { candidates: out, kept };
}

// ---------------- the Airtable wrapper (reads + the one create) ----------------
/**
 * client: server/airtable.mjs client (generatorEnrollments, rowsBetween, classInfo, createAttendanceRows).
 * mode 'dry' (default) never writes. mode 'create' needs enabled=true and confirm === the dry run's runId.
 */
export async function runRolling(client, { today, closures = [], mode = 'dry', enabled = false, confirm = null, acceptBuiltInClosures = false, calendarConfigured = false, log = () => {} }) {
  const window = rollingWindow(today);
  const [enr, rows] = await Promise.all([client.generatorEnrollments(), client.rowsBetween(window.from, window.to, Object.values(GEN_CA_READ))]);
  if (!enr.complete || !rows.complete) return { ok: false, error: 'incomplete_read', window };
  const classIds = [...new Set(enr.records.flatMap((e) => idsOf(e.fields?.[GEN_ENR.classLink])))];
  const info = await client.classInfo(classIds);
  const classDays = new Map([...info].map(([id, i]) => [id, i?.day || null]));
  const years = [...new Set([window.from.slice(0, 4), window.to.slice(0, 4)])].map(Number);
  const allClosures = [...years.flatMap(builtInClosures), ...closedDatesList(CLOSED_DATES).map((date) => ({ date, title: 'Closed (CLOSED_DATES)' })), ...closures];
  const plan = planRolling({ enrollments: enr.records, classDays, existing: rows.records, closures: allClosures, today });
  const del = deleteCandidates(rows.records, today);
  const runId = runIdOf(plan);
  const warnings = [];
  if (!calendarConfigured) warnings.push('Studio calendar (MIMA_CLOSURES_ICS_URL) is not set: only the built-in holidays are skipped.');
  const report = {
    ok: true, mode, runId, window: plan.window, enabled,
    counts: { enrollments: enr.records.length, existingInWindow: rows.records.length, create: plan.creates.length, ...plan.skipped, problems: plan.problems.length, deleteCandidates: del.candidates.length },
    closed: plan.closed, problems: plan.problems.slice(0, 50), warnings, paused: plan.paused,
    creates: plan.creates.map(({ studentId, classId, date, detail, week }) => ({ studentId, classId, date, detail, week })),
    // v1.14.18: the Sunday CLEANUP TAGS rows (soft delete), it never deletes them; tagged rows are already left out above.
    deleteDryRun: { note: 'DRY RUN ONLY. The Sunday cleanup can tag these rows after approval.', candidates: del.candidates.length, kept: del.kept, taggedIgnored: rows.tagged ?? 0 },
  };
  if (mode !== 'create') return report;
  if (!enabled) return { ...report, ok: false, error: 'generate_off' };
  if (!confirm || confirm !== runId) return { ...report, ok: false, error: 'confirm_mismatch' };
  if (!calendarConfigured && !acceptBuiltInClosures) return { ...report, ok: false, error: 'closures_not_confirmed' };
  const created = await client.createAttendanceRows(plan.creates.map(fieldsForCreate));
  log(`rolling create ${created.length}/${plan.creates.length} ${plan.window.from}..${plan.window.to}`);
  return { ...report, created: created.length };
}

/** A stable id for "this exact set of planned creates" (a changed plan needs a fresh dry run). */
export function runIdOf(plan) {
  let h = 2165550161;
  for (const c of [`${plan.window.from}|${plan.window.to}`, ...plan.creates.map((x) => x.key)]) for (let i = 0; i < c.length; i++) h = Math.imul(h ^ c.charCodeAt(i), 16777619) >>> 0;
  return `rl_${plan.window.from}_${plan.creates.length}_${h.toString(36)}`;
}
