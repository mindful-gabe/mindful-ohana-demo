// v1.7.4 (Gabe, 16 Nov 2026): read-only data for the roster (friendly class names, 60-day counts)
// and for the Students' View / Coach view. Every read here is GET-only on the allowlisted tables
// (Current_Attendances, Students, Classes, Enrollments, Historical_Attendances). Nothing is written.
// Only the fields listed in mapping.mjs are requested, and attendance_code is never returned.
import {
  ENR,
  GUARDIAN_FIELDS,
  STU,
  applyClassInfo,
  applyStudentCounts,
  applyStudentFacts,
  classLabel,
  currentPresentCount,
  describeRate,
  formulaNameFragment,
  guardiansOf,
  isCurrentEnrollment,
  isRecId,
  linkIds,
  rateFor,
  recordToRow,
  recordsToRoster,
  rowKind,
  addDaysIso,
  startedAttending,
  earliestKnownStart,
  studentEvents,
} from './mapping.mjs';
import { buildAttendanceHistory } from './attendanceHistory.mjs';

const textOf = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x == null) return null;
  return typeof x === 'object' ? String(x.name ?? '') : String(x);
};

const WEEK = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/**
 * After the roster read: one Classes read (cached 10 min) for the friendly labels, and one Students
 * read per 25 students for presents_last_60_days_for_any_class. If either read fails the roster
 * still loads: labels fall back to the prettified simple name, counts stay null (never a fake 0).
 */
export async function enrichRoster(client, roster, log = () => {}, { historicalBudgetMs = ROSTER_HISTORICAL_BUDGET_MS } = {}) {
  const ids = [...new Set(roster.rows.map((r) => r.studentId).filter(isRecId))];
  // v1.14.72 (CALAHR perf 6: "Loading the roster..." over 15 s on TEST): the three reads are independent, so they now run
  // TOGETHER instead of one after another (class labels, the Students facts read, the Historical first-present dates). The
  // Historical part keeps its budget (now 1.5 s); anyone not finished keeps the enrollment date, exactly as before.
  const [info, facts, hist] = await Promise.all([
    client.classInfo(roster.classes.map((c) => c.id)).catch(() => {
      log('classes_read_failed');
      return new Map();
    }),
    ids.length
      ? (typeof client.studentFacts === 'function' ? client.studentFacts(ids).then((f) => ({ f })) : client.studentCounts(ids).then((c) => ({ c }))).catch(() => {
        log('students_read_failed');
        return null;
      })
      : null,
    ids.length ? collectHistoricalStarts(client, roster, log, historicalBudgetMs) : new Map(),
  ]);
  applyClassInfo(roster, info);
  if (facts?.f) applyStudentFacts(roster, facts.f);
  else if (facts?.c) applyStudentCounts(roster, facts.c);
  applyHistoricalResults(roster, hist);
  return roster;
}
/** v1.14.72: the Historical budget for the roster read (was 3 s; the chip falls back to the enrollment date). */
export const ROSTER_HISTORICAL_BUDGET_MS = 1500;

/**
 * v1.10.9: the roster chip uses the SAME earliest-date logic as the Students' View: the earliest Historical present
 * date wins over the enrollment dates already on the row. One cached, sorted, read-only request per student, run 4 at
 * a time inside a 3 s budget; anyone not finished keeps the enrollment-based date (and is cached for the next load).
 */
export async function applyHistoricalStarts(client, roster, log = () => {}, budgetMs = 3000) {
  if (typeof client.historicalStart !== 'function') return roster;
  return applyHistoricalResults(roster, await collectHistoricalStarts(client, roster, log, budgetMs));
}
/** v1.14.72: the Historical reads only (run 4 at a time inside the budget); returns studentId -> earliest present date. */
export async function collectHistoricalStarts(client, roster, log = () => {}, budgetMs = 3000) {
  if (typeof client.historicalStart !== 'function') return new Map();
  const people = new Map();
  for (const r of roster.rows) if (isRecId(r.studentId) && !people.has(r.studentId)) people.set(r.studentId, r.studentName);
  const results = new Map();
  const queue = [...people.entries()];
  const worker = async () => {
    while (queue.length) {
      const [id, name] = queue.shift();
      try {
        const d = await client.historicalStart(id, formulaNameFragment(name));
        if (d) results.set(id, d);
      } catch {
        log('historical_start_failed');
      }
    }
  };
  const all = Promise.all([worker(), worker(), worker(), worker()]);
  let timer;
  await Promise.race([all, new Promise((res) => { timer = setTimeout(res, budgetMs); })]);
  clearTimeout(timer);
  all.catch(() => {});
  return new Map(results);
}
/** v1.14.72: the earliest Historical present date wins over the enrollment date already on the row. */
export function applyHistoricalResults(roster, results) {
  for (const r of roster.rows) {
    const h = r.studentId ? results?.get(r.studentId) : null;
    if (h && (!r.startedOn || h < String(r.startedOn).slice(0, 10))) r.startedOn = h;
  }
  return roster;
}

/** Same as enrichRoster, for one row (the Change student / walk-in replies). */
export async function enrichRow(client, row, rawClassName = null) {
  const roster = { classes: [{ id: row.classId, label: rawClassName || 'Class', dayOfWeek: null, ageGroup: null, rosterChangeCount: 0 }], rows: [row] };
  await enrichRoster(client, roster);
  return row;
}

/**
 * GET /api/attendance/:id/student and /coach. The student comes from the attendance row's own
 * student_linked (never from the client). `forCoach` adds the guardian cards (first name and
 * relationship only) and the this-class numbers; it never adds phones or notes.
 */
export async function buildStudentView(client, cfg, rowId, { forCoach = false, today, log = () => {}, allRows = false }) {
  const FIELDS = client.fields;
  const rec = await client.attendanceRow(rowId);
  const rawClass = textOf(rec.fields?.[FIELDS.className]);
  const row = recordToRow(rec, { gymId: cfg.gymId, date: '', isTestBase: cfg.isTestBase, fields: FIELDS });
  const studentId = isRecId(row.studentId) ? row.studentId : null;
  const unavailable = [];

  // Labels for this row's class (and, below, the enrollments' classes) from one cached Classes read.
  let info = new Map();
  const classIds = [row.classId];
  let student = null;
  if (studentId) {
    const fieldIds = [STU.name, STU.age, STU.presents60Any, STU.firstDayCurrent, STU.firstDayPrevious, STU.firstDayLegacy, STU.enrollments];
    // v1.12.0 (Gabe t266u): the Students' View shows the parents too: guardian NAME + RELATIONSHIP lookups only (never a
    // phone, email or guardian record). Phones stay behind the coach PIN (GET /api/attendance/:id/guardians).
    for (const g of GUARDIAN_FIELDS) fieldIds.push(g.name, g.relationship);
    try {
      student = await client.studentRecord(studentId, fieldIds);
      if (!student) unavailable.push('student');
    } catch {
      unavailable.push('student');
      log('student_read_failed');
    }
  }
  const sf = student?.fields || {};
  const presents60 = typeof sf[STU.presents60Any] === 'number' ? sf[STU.presents60Any] : null;
  row.presents60AnyClass = presents60;
  if (!row.age) {
    const m = /^\s*(\d{1,3})\s*yrs\s*$/.exec(textOf(sf[STU.age]) ?? '');
    if (m) row.age = String(Number(m[1]));
  }

  // Enrollments (My classes): current ones only.
  let enrollments = [];
  if (student) {
    try {
      const recs = await client.enrollmentRecords(linkIds(sf[STU.enrollments]));
      enrollments = recs
        .map((e) => ({
          id: e.id,
          classId: linkIds(e.fields?.[ENR.classLink])[0] ?? null,
          status: textOf(e.fields?.[ENR.status]),
          firstDay: textOf(e.fields?.[ENR.firstDay])?.slice(0, 10) ?? null,
          lastDay: textOf(e.fields?.[ENR.lastDay])?.slice(0, 10) ?? null,
        }))
        .filter((e) => e.classId && isCurrentEnrollment(e.status, e.lastDay, today));
      classIds.push(...enrollments.map((e) => e.classId));
    } catch {
      unavailable.push('enrollments');
      log('enrollments_read_failed');
    }
  }
  // The student's Current_Attendances rows: name filter, then keep only rows with this exact student ID.
  const fragment = student ? formulaNameFragment(textOf(sf[STU.name])) : null;
  let events = [];
  let eventsComplete = false;
  if (studentId) {
    try {
      // v1.14.4: allRows = every row (the "Show older classes" read); the % rules still only look at their own windows.
      const { records, complete } = allRows && typeof client.studentRowsAll === 'function' ? await client.studentRowsAll(fragment) : await client.studentRows(fragment);
      if (complete) events = studentEvents(records, studentId, FIELDS);
      else unavailable.push('attendance'); // never a partial number shown as real
      eventsComplete = complete && !!fragment;
    } catch {
      unavailable.push('attendance');
      log('attendance_read_failed');
    }
  }

  // Friendly names for the row's class, the enrollments' classes and every class in the 60-day window
  // (the info pop-up names the class of each missed class and make-up). One Classes read, cached 10 min.
  // v1.14.3: the attendance history names every past class the student has a row in (same single cached read).
  for (const e of events) if (e.classId && e.date <= today) classIds.push(e.classId);
  try {
    info = await client.classInfo(classIds);
  } catch {
    log('classes_read_failed');
  }
  const labelOf = (classId, raw = null) => classLabel(info.get(classId)?.name, info.get(classId)?.simpleName || raw);
  row.className = labelOf(row.classId, rawClass);
  const rate = (opts) => describeRate(rateFor(events, { today, ...opts }), (id) => labelOf(id));

  // Lifetime: Current present rows + Historical present-like rows. Unknown (null) if either part is not complete.
  let totalClassesApprox = null;
  let histEarliest = null; // v1.10.8: earliest Historical present date (tenure)
  if (studentId && eventsComplete && !unavailable.includes('attendance')) {
    try {
      const hist = await client.historicalCount(studentId, fragment);
      try {
        histEarliest = (await client.historicalEarliest?.(studentId, fragment)) ?? null; // same cached read
      } catch {
        histEarliest = null;
      }
      if (hist !== null) totalClassesApprox = currentPresentCount(events) + hist;
      else unavailable.push('lifetime');
    } catch {
      unavailable.push('lifetime');
      log('historical_read_failed');
    }
  } else if (studentId) unavailable.push('lifetime');

  const started = student || events.length ? earliestKnownStart(sf, events, histEarliest) : null;
  const thisEnrollment = enrollments.find((e) => e.classId === row.classId) ?? null;
  const myClasses = enrollments
    .map((e) => {
      const label = labelOf(e.classId);
      return {
        classId: e.classId,
        className: label,
        label,
        dayOfWeek: info.get(e.classId)?.day || '',
        time: '',
        enrollmentType: '',
        firstDayOfClass: e.firstDay,
        attendanceRate: rate({ classId: e.classId, since: e.firstDay, from: e.firstDay }),
      };
    })
    .sort((a, b) => {
      const da = WEEK.indexOf(a.dayOfWeek);
      const db = WEEK.indexOf(b.dayOfWeek);
      return (da < 0 ? 9 : da) - (db < 0 ? 9 : db) || a.label.localeCompare(b.label, undefined, { numeric: true });
    });

  // v1.14.3 (Gabe t319u/t320u): Attendance history pills (each enrolled class / Other / All). Same rows, same % rule.
  const overallAttendance = rate({ since: started });
  let attendanceHistory = null;
  if (studentId && eventsComplete && !unavailable.includes('attendance')) {
    const byClass = new Map();
    for (const e of enrollments) {
      const c = byClass.get(e.classId) || { classId: e.classId, label: labelOf(e.classId), enrollmentIds: [], rate: myClasses.find((m) => m.classId === e.classId)?.attendanceRate ?? null };
      c.enrollmentIds.push(e.id);
      byClass.set(e.classId, c);
    }
    const order = myClasses.map((m) => m.classId);
    const classes = [...byClass.values()].sort((a, b) => order.indexOf(a.classId) - order.indexOf(b.classId));
    attendanceHistory = buildAttendanceHistory({ events: events.map((e) => ({ ...e, kind: rowKind(e) })), classes, overall: overallAttendance, today, labelOf: (id) => labelOf(id), fullFrom: allRows ? null : addDaysIso(today, -60) });
    // (studentRowsFormula reads the last 61 days plus every Present row: earlier absences are not read, so say so.)
  }

  const view = {
    row,
    startedAttending: started,
    totalClassesApprox,
    presents60AnyClass: presents60,
    enrollments: myClasses,
    overallAttendance,
    attendanceHistory,
    thisClassAttendance: rate({ classId: row.classId, since: thisEnrollment?.firstDay ?? null }),
    unavailable: [...new Set(unavailable)],
    guardians: student ? guardiansOf(sf) : [],
  };
  if (!forCoach) return view;
  return {
    ...view,
    thisClass: { label: row.className, presents60: row.presents60ThisEnrollment, startedOn: thisEnrollment?.firstDay ?? null },
    guardians: student ? guardiansOf(sf) : [],
    className: row.className,
    attendanceDateFriendly: row.date,
    age: row.age,
    // Not read in v1.7.4 (shown greyed in the app): coach notes, admin notes, enrollment notes,
    // pauses, student details, record created by, admin review. No phones.
    enrollment: null,
    adminNotesToCoach: null,
    inClassCoachNotes: '',
    recordCoachNote: null,
    notesAboutEnrollment: '',
    pauseEndDate: null,
    pauses: [],
    studentDetails: null,
    recordCreatedBy: null,
    adminReviewStatus: null,
  };
}

/**
 * v1.10.9 (Gabe t261u, 18 Nov 2026): the card % must change the moment a coach taps Present (or un-marks).
 * The proxy works out both rates for each of the card's own three marks (present / absent / blank) on this
 * class and date, using the very same rateFor rule, so the iPad can show the right number from its own
 * pending mark without waiting for the write to reach Airtable. If the card's row is not among the rows read
 * (it is added just now), it is added with that mark, so the result is still exact. Read only.
 */
export function ratesByMark(events, row, both) {
  const out = {};
  for (const mark of ['present', 'absent', 'blank']) {
    const patch = { present: mark === 'present', absent: mark === 'absent' };
    let found = false;
    const evs = (events || []).map((e) => {
      if (e.id !== row.id) return e;
      found = true;
      return { ...e, ...patch };
    });
    if (!found) evs.push({ id: row.id, date: row.date, classId: row.classId, detail: row.attendanceDetail ?? null, enrollmentId: row.enrollmentId ?? null, ...patch });
    out[mark] = both(evs);
  }
  return out;
}

/** Only the three numbers a roster card needs. */
const slimRate = (r) => ({ percent: r.percent, attended: r.attended, possible: r.possible });

/**
 * v1.7.7 (Gabe, 16 Nov 2026): GET /api/rates?date=&classId= (coach session). Both 60-day rates
 * ("this class / all classes") for every card of one class on one date, from one roster read and one
 * window read per 20 students. Read only. A student whose rows could not all be read gets null
 * (the card shows "—"), never a partial number.
 */
export async function buildClassRates(client, cfg, date, classId, { today, log = () => {} }) {
  const FIELDS = client.fields;
  const records = await client.listByDate(date);
  const roster = recordsToRoster(records, { gymId: cfg.gymId, date, isTestBase: cfg.isTestBase, fields: FIELDS });
  const rows = roster.rows.filter((r) => r.classId === classId && isRecId(r.studentId));
  const fragments = rows.map((r) => formulaNameFragment(r.studentName)).filter(Boolean);
  let events = [];
  let complete = false;
  if (fragments.length) {
    try {
      const out = await client.rosterWindowRows(fragments);
      events = out.records;
      complete = out.complete;
    } catch {
      log('rates_read_failed');
    }
  }
  const rates = {};
  for (const r of rows) {
    if (!complete || !formulaNameFragment(r.studentName)) {
      rates[r.id] = null;
      continue;
    }
    const mine = studentEvents(events, r.studentId, FIELDS);
    const staff = r.role !== 'student';
    const both = (evs) => ({
      thisClass: slimRate(rateFor(evs, { today, classId: r.classId, staff })),
      allClasses: slimRate(rateFor(evs, { today, staff })),
    });
    rates[r.id] = { ...both(mine), byMark: ratesByMark(mine, r, both) };
  }
  return { date, classId, rates };
}
