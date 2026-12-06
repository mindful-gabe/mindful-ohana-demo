// Read-only Admin view for Rolling 3-week attendance .
// Gated behind MIMA_ROLLING_ATTENDANCE (TEST on, LIVE off). Strictly GET-only: zero Airtable writes, zero deletes, zero sends.
// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, hstTodayString, loadSecureConfig } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLASSES_TABLE, CLS, SF, STUDENTS_TABLE, classCodeOf, classInfoOf, classLabel, isRecId, linkIds } from '../../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { createRateLimiter, createAirtableClient } from '../../server/airtable.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { closuresIcsUrl, createClosureRoutes } from '../../server/closures.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { GEN_CA, GEN_CA_READ, GEN_ENR, addDays, planRolling, rollingWindow } from '../../server/rollingAttendance.mjs';
// @ts-expect-error existing shared rules module is plain JavaScript
import { CLOSED_DATES, NA_NO_CLASSES, builtInClosures, closedDatesList } from '../../airtable/rolling/src/rules.js';
// @ts-expect-error existing schema module is plain JavaScript
import { CLASS_DATA_FIELDS } from './dataViewFields.mjs';
import { createAdminHandler } from '../functions/admin-app';
import { readCache } from './readCache';
import { countsTowardSpots, enrollmentStatusGroup } from '../../src/admin/enrollmentStatus';
import { classTimeOfDay, classWeekday, compareScheduledClasses } from '../../src/admin/adminClassSchedule';
import type {
  RollingAttendanceReport,
  RollingClassSession,
  RollingClassSummary,
  RollingCleanupRow,
  RollingClosure,
  RollingCreateRow,
  RollingPausedItem,
  RollingProblemItem,
  RollingProtectedRow,
  RollingSessionRow,
  RollingWeekLabel,
} from '../../src/admin/rollingAttendanceTypes';

type RawRecord = { id: string; createdTime?: string; fields?: Record<string, unknown> };
type RawPage = { complete: boolean; records: RawRecord[]; tagged?: number };

export interface RollingAttendanceClient {
  adminClasses(fields: string[]): Promise<RawPage>;
  generatorEnrollments(): Promise<RawPage>;
  rowsBetween(from: string, to: string, fields: string[]): Promise<RawPage>;
  studentNames(ids: string[], fields: string[]): Promise<RawRecord[]>;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const WEEK_LABELS: readonly RollingWeekLabel[] = ['WEEK 1', 'WEEK 2', 'WEEK 3'];
const DAY_MS = 86_400_000;

// Revision 2 CLEANUP caps (airtable/rolling/src/cleanup.main.js)
const MAX_TAGS = 60;
const MAX_TAG_SHARE = 0.15;
const MIN_TAG_CAP = 10;
const MAX_PLAN_PROBLEMS = 3;

// Extra read-only Current_Attendances fields used by core.js protectedReason() (never attendance_code).
const EXTRA_CA_FIELDS = {
  promoted: 'fldDemoMMSFXEFtED',
  creationNote: 'fldDemovhGHaPsylq',
  protectFormula: 'fldDemoLNqCAbFPfl',
} as const;

// Same PROTECTED_DETAILS set as airtable/rolling/src/core.js
const PROTECTED_DETAILS = new Set([
  'Trial', 'TRIAL', 't - trial', 'Onboarding/Trial', 'Makeup or trial?', 'Unknown (Makeup, Trial, Supposed To Be Their Regular?)',
  'Drop In', 'Drop-in', 'di - drop-in', 'DEPRECATED - di - drop-in',
  'Make Up', 'Makeup', 'mu - make-up', 'DEPRECATED - mu - make-up',
  'New To Class', 'Observing', 'Last Day of Special Enrollment', 'See Coach Note', 'Hidden by Coach',
]);

const ABSENCE_REVIEW = new Set(['Semi-Concerning Absence', 'Low-Concern Absence']);

const SPECIAL_DETAILS = new Set([
  'Trial', 'TRIAL', 't - trial', 'Onboarding/Trial', 'Makeup or trial?',
  'Drop In', 'Drop-in', 'di - drop-in', 'DEPRECATED - di - drop-in',
  'Make Up', 'Makeup', 'mu - make-up', 'DEPRECATED - mu - make-up',
  'New To Class', 'Observing',
]);

const STAFF_DETAILS = new Set([
  'Coach', 'Assistant', 'Coaching Staff', 'Assisting', 'Junior Assistant', 'Parent Enrollment',
]);

const LEAVING_DETAIL_RE = /\b(?:cancell?ing|switching|reducing)\s+soon\b/i;

/** Local TEST-only default (same pattern as birthdaysEnabled); never defaults ON in LIVE. */
export function rollingAttendanceEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_ROLLING_ATTENDANCE ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

const text = (raw: unknown): string => Array.isArray(raw) ? raw.map(text).filter(Boolean).join(', ')
  : raw && typeof raw === 'object' && 'name' in raw ? text((raw as { name: unknown }).name)
  : typeof raw === 'string' ? raw.trim() : '';

const ids = (raw: unknown): string[] => [...new Set<string>(linkIds(raw).filter(isRecId))];

const isoDay = (raw: unknown): string | null => {
  const v = text(raw);
  return /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;
};

const safeInt = (raw: unknown): number | null => (typeof raw === 'number' && Number.isSafeInteger(raw) ? raw : null);

function weekdayName(date: string): string {
  const wd = new Date(`${date}T00:00:00Z`).getUTCDay();
  return WEEKDAYS[wd] ?? '';
}

function weekLabelFor(date: string, windowFrom: string): RollingWeekLabel {
  const diff = Math.floor((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${windowFrom}T00:00:00Z`)) / (7 * DAY_MS));
  return WEEK_LABELS[Math.min(2, Math.max(0, diff))] ?? 'WEEK 1';
}

function isLeavingDetail(detail: string): boolean {
  return LEAVING_DETAIL_RE.test(detail);
}

function isStaffDetail(detail: string): boolean {
  return STAFF_DETAILS.has(detail.trim());
}

function isSpecialDetail(detail: string): boolean {
  return SPECIAL_DETAILS.has(detail.trim());
}

function countsSessionRowTowardSpots(detail: string): boolean {
  const d = detail.trim();
  if (!d) return true;
  if (isStaffDetail(d)) return false;
  if (isLeavingDetail(d)) return false;
  if (/^hidden by coach$/i.test(d) || /^recently withdrawn/i.test(d) || /^zapier misfire$/i.test(d) || /^observing$/i.test(d)) return false;
  return true;
}

/** Matches airtable/rolling/src/core.js protectedReason() without reading or writing attendance_code. */
export function protectedReasonForRow(
  fields: Record<string, unknown>,
  absentField: string,
  problemEnrollments: ReadonlySet<string> = new Set(),
): string {
  if (fields[GEN_CA_READ.present] === true) return 'present mark';
  if (absentField && fields[absentField] === true) return 'absent mark';
  const detail = text(fields[GEN_CA_READ.detail]);
  if (PROTECTED_DETAILS.has(detail)) return `detail ${detail}`;
  if (text(fields[GEN_CA_READ.inClassNotes])) return 'coach note';
  if (text(fields[GEN_CA_READ.recordCoachNote])) return 'record coach note';
  const review = text(fields[GEN_CA_READ.adminReviewStatus]);
  if (ABSENCE_REVIEW.has(review)) return 'reported absence';
  if (review) return 'admin review';
  if (text(fields[GEN_CA_READ.adminReviewNotes])) return 'admin note';
  if (text(fields[GEN_CA_READ.promotionEvent]) || fields[EXTRA_CA_FIELDS.promoted] === true) return 'promotion';
  if (text(fields[GEN_CA_READ.copyAutomation])) return 'copy automation';
  if (text(fields[EXTRA_CA_FIELDS.creationNote])) return 'creation note';
  const enrIds = ids(fields[GEN_CA_READ.enrollment]);
  if (!enrIds.length && detail !== 'Recently Withdrawn (Switched/Cancelled)') return 'no enrollment link';
  if (enrIds.some((id) => problemEnrollments.has(id))) return 'enrollment has a planning problem';
  const formulaVal = fields[EXTRA_CA_FIELDS.protectFormula];
  if (formulaVal === 1 || formulaVal === true || formulaVal === '1') return 'protected formula';
  return '';
}

function formatClassTime(minutes: number): string {
  if (minutes >= 1440) return '';
  return `${Math.floor(minutes / 60) % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${minutes >= 720 ? 'PM' : 'AM'}`;
}

export function buildRollingAttendanceReport({
  today,
  classes,
  enrollments,
  existingRows,
  students,
  closures = [],
  absentField = 'fldDemokyOGSvrdpy',
  calendarConfigured = false,
  generateFlagOn = false,
  taggedIgnored = 0,
}: {
  today: string;
  classes: RawRecord[];
  enrollments: RawRecord[];
  existingRows: RawRecord[];
  students: RawRecord[];
  closures?: { date: string; title: string }[];
  absentField?: string;
  calendarConfigured?: boolean;
  generateFlagOn?: boolean;
  taggedIgnored?: number;
}): RollingAttendanceReport {
  const window = rollingWindow(today);
  const years = [...new Set([window.from.slice(0, 4), window.to.slice(0, 4)])].map(Number);
  const allClosures = [
    ...years.flatMap((y) => builtInClosures(y) as { date: string; title: string }[]),
    ...(closedDatesList(CLOSED_DATES) as string[]).map((date) => ({ date, title: 'Closed (CLOSED_DATES)' })),
    ...closures,
  ];

  // Build class metadata + schedule map
  type ClassMeta = {
    id: string;
    name: string;
    code: string | null;
    day: string;
    time: string;
    status: string;
    dayOfWeek: string;
    capacity: number | null;
  };
  const classMap = new Map<string, ClassMeta>();
  const classDays = new Map<string, string | null>();
  for (const record of classes) {
    const info = classInfoOf(record);
    const code = classCodeOf(info.name, info.simpleName) as string | null;
    if (code === 'ID_99' || /^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(info.name.trim())) continue;
    const rawDay = text(record.fields?.[CLS.day]);
    const scheduled = {
      name: classLabel(info.name, info.simpleName) as string,
      code,
      status: info.active || 'Status not recorded',
      dayOfWeek: rawDay,
    };
    const minutes = classTimeOfDay(scheduled);
    const day = classWeekday(scheduled) ?? rawDay;
    classMap.set(record.id, {
      ...scheduled,
      id: record.id,
      day,
      time: formatClassTime(minutes),
      capacity: safeInt(record.fields?.[CLASS_DATA_FIELDS.capacity]),
    });
    classDays.set(record.id, day || null);
  }

  // Student name lookup (explicit projection: only display name, never DOB or contact info)
  const studentNames = new Map<string, string>();
  for (const record of students) {
    const f = record.fields ?? {};
    const name = text(f[SF.name]) || [text(f[SF.first]), text(f[SF.last])].filter(Boolean).join(' ') || 'Unnamed student';
    studentNames.set(record.id, name);
  }
  const nameOf = (studentId: string | null): string => (studentId ? studentNames.get(studentId) ?? 'Unnamed student' : 'Unlinked student');
  const classNameOf = (classId: string | null): string => (classId ? classMap.get(classId)?.name ?? 'Unknown class' : 'No class linked');

  // Filter existing rows strictly to the 3-week window (and > today)
  const windowRows = existingRows.filter((r) => {
    const d = isoDay(r.fields?.[GEN_CA.date]);
    return !!d && d >= window.from && d <= window.to && d > today;
  });

  // Collect per-class NA - No Classes closures
  const naClosures: RollingClosure[] = [];
  const naClosureSeen = new Set<string>();
  for (const r of windowRows) {
    const f = r.fields ?? {};
    const d = isoDay(f[GEN_CA.date]);
    const copyNote = text(f[GEN_CA_READ.copyAutomation]);
    if (d && NA_NO_CLASSES.test(copyNote)) {
      for (const cId of ids(f[GEN_CA.classLink])) {
        const key = `${cId}|${d}`;
        if (naClosureSeen.has(key)) continue;
        naClosureSeen.add(key);
        naClosures.push({ date: d, title: copyNote, scope: 'class', classId: cId, className: classNameOf(cId) });
      }
    }
  }

  // Run the shared planner (100% parity with server/rollingAttendance.mjs and airtable/rolling/src/rules.js)
  const plan = planRolling({
    enrollments,
    classDays,
    existing: windowRows,
    closures: allClosures,
    today,
  }) as {
    window: { from: string; to: string; weeks: number };
    creates: { key: string; studentId: string; classId: string; enrollmentId: string; date: string; detail: string; week: RollingWeekLabel; pauseEnd: string | null }[];
    skipped: { exists: number; closed: number; beforeFirstDay: number; afterLastDay: number; paused: number };
    paused: { enrollmentId: string; studentId: string; classId: string; status: string; pauseStarts: string | null; pauseEnds: string | null; skippedDates: string[] }[];
    closed: { date: string; title: string }[];
    problems: { enrollmentId: string; why: string }[];
  };

  // Also compute ideal plan (ignoring existing rows) so CLEANUP Revision 2 KEEP_UNCHANGED knows exact expected slots
  const idealPlan = planRolling({
    enrollments,
    classDays,
    existing: windowRows.filter((r) => NA_NO_CLASSES.test(text(r.fields?.[GEN_CA_READ.copyAutomation]))),
    closures: allClosures,
    today,
  }) as typeof plan;
  const idealSlotByKey = new Map(idealPlan.creates.map((slot) => [slot.key, slot]));

  const problemEnrollmentIds = new Set(plan.problems.map((p) => p.enrollmentId));

  // Classify every existing row in the window using CLEANUP Revision 2 rules (protected vs keptUnchanged vs wouldTag)
  const protectedRows: RollingProtectedRow[] = [];
  const cleanupCandidates: RollingCleanupRow[] = [];
  const keptSummary: Record<string, number> = {};
  const tagReasonSummary: Record<string, number> = {};
  const claimedSlots = new Set<string>();
  const keptRowIds = new Set<string>();
  const protectedRowReasonById = new Map<string, string>();
  const unprotectedRows: { row: RawRecord; date: string }[] = [];
  let keptUnchanged = 0;

  for (const row of windowRows) {
    const f = row.fields ?? {};
    const date = isoDay(f[GEN_CA.date])!;
    const reason = protectedReasonForRow(f, absentField, problemEnrollmentIds);
    if (reason) {
      const bucket = reason.replace(/ \(.*\)$/, '');
      keptSummary[bucket] = (keptSummary[bucket] ?? 0) + 1;
      keptRowIds.add(row.id);
      protectedRowReasonById.set(row.id, reason);
      const stIds = ids(f[GEN_CA.student]);
      const clIds = ids(f[GEN_CA.classLink]);
      for (const s of stIds) for (const c of clIds) claimedSlots.add(`${s}|${c}|${date}`);
      const studentId = stIds[0] ?? null;
      const classId = clIds[0] ?? null;
      protectedRows.push({
        rowId: row.id,
        studentId,
        studentName: nameOf(studentId),
        classId,
        className: classNameOf(classId),
        date,
        day: weekdayName(date),
        week: weekLabelFor(date, window.from),
        detail: text(f[GEN_CA.detail]) || '(blank)',
        reason,
      });
    } else {
      unprotectedRows.push({ row, date });
    }
  }

  for (const { row, date } of unprotectedRows) {
    const f = row.fields ?? {};
    const stIds = ids(f[GEN_CA.student]);
    const clIds = ids(f[GEN_CA.classLink]);
    const enrIds = ids(f[GEN_CA.enrollment]);
    const detail = text(f[GEN_CA.detail]);
    const pauseEnd = isoDay(f[GEN_CA.pauseEnd]) ?? '';
    const key = stIds.length === 1 && clIds.length === 1 ? `${stIds[0]}|${clIds[0]}|${date}` : '';
    const slot = key ? idealSlotByKey.get(key) : null;
    let why = '';
    if (!slot) why = key ? 'not in plan' : 'not one student + one class';
    else if (claimedSlots.has(key)) why = 'duplicate of a kept row';
    else if (enrIds.length !== 1 || enrIds[0] !== slot.enrollmentId) why = 'changed: enrollment';
    else if (detail !== slot.detail) why = 'changed: detail';
    else if (pauseEnd !== (slot.pauseEnd ?? '')) why = 'changed: pause end';
    else {
      keptUnchanged++;
      keptRowIds.add(row.id);
      claimedSlots.add(key);
      continue;
    }
    tagReasonSummary[why] = (tagReasonSummary[why] ?? 0) + 1;
    const studentId = stIds[0] ?? null;
    const classId = clIds[0] ?? null;
    cleanupCandidates.push({
      rowId: row.id,
      studentId,
      studentName: nameOf(studentId),
      classId,
      className: classNameOf(classId),
      date,
      day: weekdayName(date),
      week: weekLabelFor(date, window.from),
      detail: detail || '(blank)',
      reason: why,
    });
  }

  protectedRows.sort((a, b) => a.date.localeCompare(b.date) || a.className.localeCompare(b.className) || a.studentName.localeCompare(b.studentName));
  cleanupCandidates.sort((a, b) => a.date.localeCompare(b.date) || a.className.localeCompare(b.className) || a.studentName.localeCompare(b.studentName));

  // Planned creates with resolved names
  const creates: RollingCreateRow[] = plan.creates.map((c) => ({
    key: c.key,
    studentId: c.studentId,
    studentName: nameOf(c.studentId),
    classId: c.classId,
    className: classNameOf(c.classId),
    date: c.date,
    day: weekdayName(c.date),
    week: c.week,
    detail: c.detail,
    enrollmentId: c.enrollmentId,
    pauseEnd: c.pauseEnd ?? null,
  })).sort((a, b) => a.date.localeCompare(b.date) || a.className.localeCompare(b.className) || a.studentName.localeCompare(b.studentName));

  // Build studio + per-class closures list
  const closedByDate = new Map<string, string>(plan.closed.map((c) => [c.date, c.title]));
  const naByClassDate = new Map<string, string>(naClosures.map((c) => [`${c.classId}|${c.date}`, c.title]));
  const closed: RollingClosure[] = [
    ...plan.closed.map((c): RollingClosure => ({ date: c.date, title: c.title, scope: 'studio' })),
    ...naClosures,
  ].sort((a, b) => a.date.localeCompare(b.date) || (a.className ?? '').localeCompare(b.className ?? ''));

  // Build per-class enrollment spot summaries (SOP #8: Cancelling/Switching/Reducing Soon and Staff do not count toward fullness)
  const classSummaryMap = new Map<string, RollingClassSummary>();
  const ensureClassSummary = (classId: string): RollingClassSummary => {
    let entry = classSummaryMap.get(classId);
    if (!entry) {
      const meta = classMap.get(classId);
      entry = {
        id: classId,
        name: meta?.name ?? 'Unknown class',
        code: meta?.code ?? null,
        day: meta?.day ?? '',
        time: meta?.time ?? '',
        status: meta?.status ?? 'Status not recorded',
        dayOfWeek: meta?.dayOfWeek ?? '',
        capacity: meta?.capacity ?? null,
        activeSpotCount: 0,
        leavingCount: 0,
        pausedCount: 0,
        staffCount: 0,
        openSpots: meta?.capacity ?? null,
        overCapacityBy: 0,
        existingCount: 0,
        createCount: 0,
        protectedCount: 0,
        wouldTagCount: 0,
        pausedSkipCount: 0,
        closedSkipCount: 0,
      };
      classSummaryMap.set(classId, entry);
    }
    return entry;
  };

  // Seed with every class referenced by enrollments, existing rows, or active schedule
  for (const enr of enrollments) {
    const f = enr.fields ?? {};
    const clIds = ids(f[GEN_ENR.classLink]);
    const stIds = ids(f[GEN_ENR.student]);
    if (clIds.length !== 1 || stIds.length !== 1) continue;
    const cls = ensureClassSummary(clIds[0]);
    const status = text(f[GEN_ENR.status]);
    const lastDay = isoDay(f[GEN_ENR.lastDay]);
    if (lastDay && lastDay < window.from) continue;
    if (countsTowardSpots(status)) cls.activeSpotCount++;
    const group = enrollmentStatusGroup(status);
    if (group === 'Leaving') cls.leavingCount++;
    else if (group === 'Paused (spot held)') cls.pausedCount++;
    else if (group === 'Staff') cls.staffCount++;
  }

  for (const row of windowRows) {
    const clId = ids(row.fields?.[GEN_CA.classLink])[0];
    if (!clId) continue;
    const cls = ensureClassSummary(clId);
    cls.existingCount++;
  }
  for (const row of protectedRows) {
    if (row.classId) ensureClassSummary(row.classId).protectedCount++;
  }
  for (const row of cleanupCandidates) {
    if (row.classId) ensureClassSummary(row.classId).wouldTagCount++;
  }
  for (const c of creates) {
    ensureClassSummary(c.classId).createCount++;
  }
  for (const p of plan.paused) {
    ensureClassSummary(p.classId).pausedSkipCount += p.skippedDates.length;
  }

  // Count per-class closed skips across the 3-week window
  for (const cls of classSummaryMap.values()) {
    if (cls.capacity !== null) {
      cls.openSpots = cls.capacity - cls.activeSpotCount;
      cls.overCapacityBy = cls.activeSpotCount > cls.capacity ? cls.activeSpotCount - cls.capacity : 0;
    }
  }

  // Build per-(date, class) sessions across the 3-week window
  const sessionMap = new Map<string, RollingClassSession>();
  const ensureSession = (date: string, classId: string): RollingClassSession => {
    const key = `${date}|${classId}`;
    let s = sessionMap.get(key);
    if (!s) {
      const meta = classMap.get(classId);
      const closedTitle = closedByDate.get(date) ?? naByClassDate.get(`${classId}|${date}`) ?? null;
      s = {
        key,
        date,
        day: weekdayName(date),
        week: weekLabelFor(date, window.from),
        classId,
        className: meta?.name ?? 'Unknown class',
        time: meta?.time ?? '',
        closedTitle,
        capacity: meta?.capacity ?? null,
        expectedCount: 0,
        spotCount: 0,
        leavingCount: 0,
        staffCount: 0,
        specialCount: 0,
        openSpots: meta?.capacity ?? null,
        overCapacityBy: 0,
        existingCount: 0,
        createCount: 0,
        protectedCount: 0,
        rows: [],
      };
      sessionMap.set(key, s);
    }
    return s;
  };

  // Seed closed sessions for scheduled classes on closed dates so closures are visible in the per-class schedule
  for (const cls of classSummaryMap.values()) {
    const wd = WEEKDAYS.indexOf(cls.day as (typeof WEEKDAYS)[number]);
    if (wd < 0) continue;
    for (let i = 0; i < window.weeks * 7; i++) {
      const d = addDays(window.from, i) as string;
      if (new Date(`${d}T00:00:00Z`).getUTCDay() !== wd) continue;
      const closedTitle = closedByDate.get(d) ?? naByClassDate.get(`${cls.id}|${d}`) ?? null;
      if (closedTitle) {
        cls.closedSkipCount++;
        ensureSession(d, cls.id);
      }
    }
  }

  // Add kept existing rows (protected + keptUnchanged) to sessions
  for (const row of windowRows) {
    if (!keptRowIds.has(row.id)) continue;
    const f = row.fields ?? {};
    const date = isoDay(f[GEN_CA.date])!;
    const classId = ids(f[GEN_CA.classLink])[0];
    const studentId = ids(f[GEN_CA.student])[0];
    if (!classId || !studentId) continue;
    const s = ensureSession(date, classId);
    const detail = text(f[GEN_CA.detail]) || 'Regular';
    const prot = protectedRowReasonById.get(row.id) ?? null;
    const item: RollingSessionRow = {
      rowId: row.id,
      studentId,
      studentName: nameOf(studentId),
      detail,
      source: 'existing',
      protectedReason: prot,
      pauseEnd: isoDay(f[GEN_CA.pauseEnd]),
    };
    s.rows.push(item);
    s.existingCount++;
    if (prot) s.protectedCount++;
  }

  // Add planned creates to sessions
  for (const c of creates) {
    const s = ensureSession(c.date, c.classId);
    s.rows.push({
      rowId: null,
      studentId: c.studentId,
      studentName: c.studentName,
      detail: c.detail,
      source: 'create',
      protectedReason: null,
      pauseEnd: c.pauseEnd,
    });
    s.createCount++;
  }

  // Finalize session spot counts and row sort
  const sessions = [...sessionMap.values()].map((s) => {
    s.rows.sort((a, b) => a.studentName.localeCompare(b.studentName) || a.detail.localeCompare(b.detail));
    s.expectedCount = s.rows.length;
    let spotCount = 0;
    let leavingCount = 0;
    let staffCount = 0;
    let specialCount = 0;
    for (const r of s.rows) {
      if (countsSessionRowTowardSpots(r.detail)) spotCount++;
      if (isLeavingDetail(r.detail)) leavingCount++;
      if (isStaffDetail(r.detail)) staffCount++;
      if (isSpecialDetail(r.detail)) specialCount++;
    }
    s.spotCount = spotCount;
    s.leavingCount = leavingCount;
    s.staffCount = staffCount;
    s.specialCount = specialCount;
    if (s.capacity !== null) {
      s.openSpots = s.capacity - spotCount;
      s.overCapacityBy = spotCount > s.capacity ? spotCount - s.capacity : 0;
    }
    return s;
  }).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time) || a.className.localeCompare(b.className));

  // Paused enrollments list
  const paused: RollingPausedItem[] = plan.paused.map((p) => ({
    enrollmentId: p.enrollmentId,
    studentId: p.studentId,
    studentName: nameOf(p.studentId),
    classId: p.classId,
    className: classNameOf(p.classId),
    day: classMap.get(p.classId)?.day ?? '',
    status: p.status || 'Enrolled! - Paused',
    pauseStarts: p.pauseStarts ?? null,
    pauseEnds: p.pauseEnds ?? null,
    skippedDates: p.skippedDates,
  })).sort((a, b) => (a.pauseEnds ?? '9999-99-99').localeCompare(b.pauseEnds ?? '9999-99-99') || a.studentName.localeCompare(b.studentName));

  // Problem enrollments list
  const enrollmentById = new Map(enrollments.map((e) => [e.id, e]));
  const problems: RollingProblemItem[] = plan.problems.map((p) => {
    const f = enrollmentById.get(p.enrollmentId)?.fields ?? {};
    const stId = ids(f[GEN_ENR.student])[0] ?? null;
    const clId = ids(f[GEN_ENR.classLink])[0] ?? null;
    return {
      enrollmentId: p.enrollmentId,
      studentId: stId,
      studentName: stId ? nameOf(stId) : null,
      classId: clId,
      className: clId ? classNameOf(clId) : null,
      why: p.why,
    };
  });

  const sortedClasses = [...classSummaryMap.values()].sort(compareScheduledClasses);

  // Warnings
  const inWindowTotal = windowRows.length + taggedIgnored;
  const tagCap = Math.min(MAX_TAGS, Math.max(MIN_TAG_CAP, Math.ceil(MAX_TAG_SHARE * inWindowTotal)));
  const overTagCap = cleanupCandidates.length > tagCap;
  const warnings: string[] = [];
  if (!calendarConfigured) {
    warnings.push('Studio calendar (MIMA_CLOSURES_ICS_URL) is not configured: only built-in holidays and CLOSED_DATES are skipped.');
  }
  if (idealPlan.creates.length === 0) {
    warnings.push('No planned rows were produced for this window. Check the Generate_Attendance_For_All_Days view, class days, and closures.');
  }
  if (problems.length > MAX_PLAN_PROBLEMS) {
    warnings.push(`${problems.length} enrollments have planning problems (above the ${MAX_PLAN_PROBLEMS}-problem safety limit). Fix them before any live cleanup run.`);
  }
  if (overTagCap) {
    warnings.push(`Cleanup dry run found ${cleanupCandidates.length} stale rows, above the tag cap of ${tagCap}. A live cleanup run would stop for human review.`);
  }

  return {
    asOf: today,
    window: plan.window,
    readOnly: true,
    calendarConfigured,
    generateFlagOn,
    warnings,
    closed,
    counts: {
      enrollments: enrollments.length,
      existingInWindow: windowRows.length,
      taggedIgnored,
      expectedTotal: keptRowIds.size + creates.length,
      create: creates.length,
      keptProtected: protectedRows.length,
      keptUnchanged,
      wouldTag: cleanupCandidates.length,
      tagCap,
      overTagCap,
      skippedExists: plan.skipped.exists,
      skippedClosed: plan.skipped.closed,
      skippedPaused: plan.skipped.paused,
      skippedBeforeFirstDay: plan.skipped.beforeFirstDay,
      skippedAfterLastDay: plan.skipped.afterLastDay,
      pausedEnrollments: paused.length,
      problems: problems.length,
    },
    classes: sortedClasses,
    sessions,
    creates,
    protectedRows,
    cleanupCandidates,
    keptSummary,
    tagReasonSummary,
    paused,
    problems,
  };
}

export function createRollingAttendanceClient(
  cfg: ReturnType<typeof loadSecureConfig>,
  fetchImpl: typeof fetch,
  limiter?: (fn: () => Promise<unknown>) => Promise<unknown>,
): RollingAttendanceClient {
  const schedule = limiter ?? createRateLimiter(cfg.rps);
  const client = createAirtableClient(cfg, {
    fetchImpl: (url: URL | RequestInfo, init: RequestInit) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(5_000) }),
    limiter: schedule,
    allowAdminReads: true,
  });
  const { listAll, readByIds } = client.adminRead;
  return {
    adminClasses: (fields) => listAll(CLASSES_TABLE, '', fields, { maxPages: 20 }),
    generatorEnrollments: () => client.generatorEnrollments(),
    rowsBetween: (from, to, fields) => client.rowsBetween(from, to, fields),
    studentNames: (studentIds, fields) => readByIds(STUDENTS_TABLE, studentIds, fields),
  };
}

export function createRollingAttendanceReader(
  client: RollingAttendanceClient,
  {
    absentField,
    generateFlagOn = false,
    closuresList = null,
    now = Date.now,
  }: {
    absentField: string;
    generateFlagOn?: boolean;
    closuresList?: ((from: string, to: string) => Promise<{ date: string; title: string }[] | null>) | null;
    now?: () => number;
  },
) {
  const cache = readCache<RollingAttendanceReport>(60_000, 1, now);
  const readFields = [
    ...Object.values<string>(GEN_CA_READ),
    absentField,
    EXTRA_CA_FIELDS.promoted,
    EXTRA_CA_FIELDS.creationNote,
  ];
  const classFields = [...Object.values<string>(CLS), CLASS_DATA_FIELDS.capacity];
  const studentFields = [SF.name, SF.first, SF.last];

  return (today: string) => cache(today, async () => {
    const win = rollingWindow(today);
    const [classesPage, enrPage, rowsPage, calClosures] = await Promise.all([
      client.adminClasses(classFields),
      client.generatorEnrollments(),
      client.rowsBetween(win.from, win.to, readFields),
      closuresList ? closuresList(win.from, win.to).catch(() => null) : Promise.resolve(null),
    ]);
    if (!classesPage.complete || !enrPage.complete || !rowsPage.complete) {
      throw new Error('Incomplete rolling attendance read');
    }
    const studentIdSet = new Set<string>();
    for (const e of enrPage.records) for (const s of ids(e.fields?.[GEN_ENR.student])) studentIdSet.add(s);
    for (const r of rowsPage.records) for (const s of ids(r.fields?.[GEN_CA.student])) studentIdSet.add(s);
    const studentRecords = studentIdSet.size ? await client.studentNames([...studentIdSet], studentFields) : [];

    return buildRollingAttendanceReport({
      today,
      classes: classesPage.records,
      enrollments: enrPage.records,
      existingRows: rowsPage.records,
      students: studentRecords,
      closures: calClosures ?? [],
      absentField,
      calendarConfigured: calClosures !== null,
      generateFlagOn,
      taggedIgnored: rowsPage.tagged ?? 0,
    });
  });
}

export function createRollingAttendanceHandler({
  env,
  store,
  fetchImpl = fetch,
  now = Date.now,
  client,
}: {
  env: NodeJS.ProcessEnv;
  store: { get(key: string): Promise<unknown> };
  fetchImpl?: typeof fetch;
  now?: () => number;
  client?: RollingAttendanceClient;
}) {
  const cfg = loadSecureConfig(env);
  const authorize = createAdminHandler({ env, store, fetchImpl, now });
  const icsUrl = closuresIcsUrl(env);
  const closuresRoute = icsUrl ? createClosureRoutes(cfg, { fetchImpl, now, url: icsUrl }) : null;
  const read = createRollingAttendanceReader(client ?? createRollingAttendanceClient(cfg, fetchImpl), {
    absentField: cfg.fields.absent,
    generateFlagOn: !!cfg.rollingGenerate,
    closuresList: closuresRoute ? (from, to) => closuresRoute.list(from, to) : null,
    now,
  });
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const statusOnly = url.pathname === '/admin-api/rolling-attendance/status';
    if (!statusOnly && url.pathname !== '/admin-api/rolling-attendance') return denied(404);
    if (req.method !== 'GET') return denied(405);
    if (url.search) return denied(400);
    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') return denied(403);
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);
    const enabled = rollingAttendanceEnabled(env, cfg.profile);
    if (!statusOnly && !enabled) return denied(404);
    try {
      const accessUrl = new URL(url);
      accessUrl.pathname = '/admin-api/access';
      const access = await authorize(new Request(accessUrl, { method: 'GET', headers: req.headers }));
      if (!access.ok) return access;
      if (!(await access.json() as { authorized: boolean }).authorized) return denied(403);
      if (statusOnly) return json(200, { enabled });
      return json(200, await read(hstTodayString(now(), cfg.timezone)));
    } catch {
      return denied(503);
    }
  };
}
