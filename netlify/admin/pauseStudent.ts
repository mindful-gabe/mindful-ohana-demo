// Admin/Office "Pause student" action and "Break asked for, no pause set" signal
//
// Flag: MIMA_PAUSE_STUDENT (TEST default ON unless MIMA_FLAG_DEFAULTS=0; LIVE default OFF).
// Production safety: writes and undo are ALWAYS refused outside the pinned TEST base
// (appDemoQQnVtsJJwI). Records are NEVER deleted. Rows already marked Present or Absent
// are NEVER hidden or overwritten. Zero sends (no Quo/Twilio/email). No PINs or contact
// details in logs.

// @ts-expect-error existing server module is plain JavaScript
import { API_HEADERS, createLockout, hstTodayString, loadSecureConfig, parsePinHash, verifyPin, verifySession } from '../../server/secure.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { COACH_PINS_KEY, coachSessionGuard, confirmAdmin, isDigitPin } from '../../server/coachPins.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { effectivePins } from '../../server/adminPins.mjs';
import { canOpenAdmin } from '../../server/adminAccess.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { createRateLimiter, createAirtableClient } from '../../server/airtable.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { PROFILES } from '../../server/config.mjs';
import { flagDefaultsOn, flagOn } from '../../server/flagDefaults.mjs';
import { ENROLL_FIELDS, countsEnrollmentSpot, enrollmentWriteScope } from '../../server/enrollmentRules.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { DETAIL_EDIT_OPTIONS } from '../../server/detailEdit.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, HIDE_DETAIL, PICK_RANK_FIELD, PICK_START_FIELDS, SF, addDaysIso, classCodeOf, classInfoOf, classLabel, fieldsFor, isCurrentEnrollment, isRecId, isTaggedRow, linkIds, rowKind, startedAttending, studentRankOf } from '../../server/mapping.mjs';
// @ts-expect-error existing server module is plain JavaScript
import { OFFICE_STU } from '../../server/office.mjs';
// @ts-expect-error existing schema module is plain JavaScript
import { ENROLLMENT_DATA_FIELDS } from './dataViewFields.mjs';
import { createAdminAirtable, STUDENT_LOOKUP_BATCH_LIMIT } from '../functions/admin-app';
import { allowlistedPhotos } from './adminPersonLine';
import { readCache } from './readCache';
import { enrollmentStatusGroup } from '../../src/admin/enrollmentStatus';
import { classWeekday } from '../../src/admin/adminClassSchedule';
import {
  PAUSE_BILLING_REMINDER,
  PAUSE_SIGNAL_HORIZON_DAYS,
  PAUSE_UNDO_WINDOW_MS,
  buildPauseDraftText,
  buildPauseSummary,
  defaultPauseRange,
  evaluatePauseCap,
  isIsoDate,
  matchesBreakKeyword,
  redactSnippet,
  validatePauseDates,
  type BreakSignalEnrollment,
  type BreakSignalItem,
  type BreakSignalsReport,
  type PauseApplyResponse,
  type PauseAttendanceRow,
  type PauseEnrollmentOption,
  type PausePreviewResponse,
  type PauseUndoResponse,
} from '../../src/admin/pauseStudentTypes';

const BASE_PREFIX = '/admin-api/pause-student';
const LOG_STORE_KEY = 'pause-student-log-v1';
const MAX_LOG_ENTRIES = 100;
const MAX_BODY_BYTES = 4096;
const STUDENT_LINK = 'fldDemoTYEQJkdOCx';
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

type RawRecord = { id: string; fields?: Record<string, unknown> };
type RawPage = { complete: boolean; records: RawRecord[] };

export interface PauseStudentReadClient {
  adminClasses(fields: string[]): Promise<RawPage>;
  adminEnrollments(fields: string[], scope?: 'all' | 'day'): Promise<RawPage>;
  adminStudents(fields: string[]): Promise<RawPage>;
  studentNames?(ids: string[], fields?: string[]): Promise<RawRecord[]>;
  studentRecord(id: string, fields: string[]): Promise<RawRecord | null>;
  rowsBetween(from: string, to: string, fields: string[]): Promise<RawPage>;
}

export interface PauseStudentWriteAdapter {
  patchEnrollment(id: string, fields: Record<string, unknown>, options?: { restore?: boolean }): Promise<unknown>;
  hideAttendance(id: string): Promise<unknown>;
  restoreAttendanceDetail(id: string, detail: string): Promise<unknown>;
}

export interface PauseStudentStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

export interface PauseAuditEntry {
  requestId: string;
  actor: string;
  createdAt: number;
  baseId: string;
  studentId: string;
  summary: string;
  enrollments: {
    id: string;
    before: { pauseStart: string | null; pauseEnd: string | null };
    after: { pauseStart: string; pauseEnd: string };
    changed: boolean;
  }[];
  rows: {
    id: string;
    date: string;
    className: string;
    beforeDetail: string | null;
    afterDetail: string;
  }[];
  alreadyHiddenCount: number;
  markedUntouchedCount: number;
  undoneAt: number | null;
  undoneBy: string | null;
}

const adminAppEnabled = (env: NodeJS.ProcessEnv) => flagOn(env, 'MIMA_ADMIN_APP', false);

/**
 * Local TEST-only default matching birthdaysEnabled / trialsWaitlistEnabled.
 * Explicit 0/off/false disables; explicit 1/on/true enables; unset is ON in TEST
 * (unless MIMA_FLAG_DEFAULTS=0) and OFF in production/unknown profiles.
 */
export function pauseStudentEnabled(env: NodeJS.ProcessEnv, profile: string): boolean {
  const value = String(env.MIMA_PAUSE_STUDENT ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && flagDefaultsOn(env);
}

/**
 * Write and Undo operations are strictly TEST-base only (never LIVE appDemohSDeqkOvhL
 * or retired TEST appDemoXfbXttQwuX), even if MIMA_PAUSE_STUDENT=1 is set on LIVE.
 */
export function pauseStudentWriteAllowed(
  env: NodeJS.ProcessEnv,
  cfg: { enrollWrites?: boolean; profile: string; baseId: string },
): boolean {
  return (
    pauseStudentEnabled(env, cfg.profile) &&
    cfg.profile === 'test' &&
    cfg.baseId === PROFILES.test.baseId &&
    enrollmentWriteScope(cfg)
  );
}

const textOf = (raw: unknown): string => Array.isArray(raw)
  ? raw.map(textOf).filter(Boolean).join(', ')
  : raw && typeof raw === 'object' && 'name' in raw
    ? textOf((raw as { name: unknown }).name)
    : typeof raw === 'string'
      ? raw.trim()
      : '';

const dateOf = (raw: unknown): string | null => {
  const value = textOf(raw).slice(0, 10);
  return isIsoDate(value) ? value : null;
};

const idsOf = (raw: unknown): string[] => [...new Set<string>(linkIds(raw).filter(isRecId))];

function isScheduledClassRecord(record: RawRecord): boolean {
  const info = classInfoOf(record);
  const code = classCodeOf(info.name, info.simpleName) as string | null;
  return code !== 'ID_99' && !/^(?:#?14|ID_14)\s*[-–]\s*credit\b/i.test(info.name.trim());
}

function classMetaMap(classes: readonly RawRecord[]): Map<string, { name: string; day: string }> {
  const map = new Map<string, { name: string; day: string }>();
  for (const record of classes) {
    if (!isScheduledClassRecord(record)) continue;
    const info = classInfoOf(record);
    const code = classCodeOf(info.name, info.simpleName) as string | null;
    const name = classLabel(info.name, info.simpleName) as string;
    const day = classWeekday({
      name,
      code,
      status: info.active,
      dayOfWeek: textOf(record.fields?.[CLS.day]),
    }) ?? '';
    map.set(record.id, { name, day });
  }
  return map;
}

function studentNameOf(fields: Record<string, unknown> = {}): string {
  return textOf(fields[SF.name]) ||
    [textOf(fields[SF.first]), textOf(fields[SF.last])].filter(Boolean).join(' ') ||
    'Unnamed student';
}

function isPausableEnrollment(fields: Record<string, unknown>, today: string): boolean {
  const rawStatus = textOf(fields[ENR.status]);
  const group = enrollmentStatusGroup(rawStatus);
  if (!['Active', 'Paused (spot held)', 'Leaving'].includes(group)) return false;
  const first = dateOf(fields[ENR.firstDay]);
  const last = dateOf(fields[ENR.lastDay]);
  if (first && first > today) return false;
  if (last && last < today) return false;
  return true;
}

function hasPauseCoveringWindow(fields: Record<string, unknown>, today: string, horizonEnd: string): boolean {
  const rawStatus = textOf(fields[ENR.status]);
  const pauseStart = dateOf(fields[ENROLLMENT_DATA_FIELDS.pauseStart]);
  const pauseEnd = dateOf(fields[ENROLLMENT_DATA_FIELDS.pauseEnd]);
  if (pauseEnd && pauseEnd >= today) {
    if (!pauseStart || pauseStart <= horizonEnd) return true;
  }
  if (enrollmentStatusGroup(rawStatus) === 'Paused (spot held)' && (!pauseEnd || pauseEnd >= today)) {
    return true;
  }
  return false;
}

/**
 * Consecutive marked-Absent regular sessions since the student's latest Present regular session.
 * Untaken classes (!present && !absent) are ignored.
 */
function consecutiveMarkedAbsences(
  rows: readonly { date: string; classId: string; enrollmentId: string; present: boolean; absent: boolean; detail: string }[],
  today: string,
): number {
  const bySession = new Map<string, { date: string; present: boolean; absent: boolean }>();
  for (const row of rows) {
    if (!row.date || row.date > today) continue;
    if (rowKind(row) !== 'regular') continue;
    if (!row.present && !row.absent) continue; // untaken session: ignore
    const key = `${row.classId}:${row.date}`;
    const prev = bySession.get(key);
    bySession.set(key, {
      date: row.date,
      present: row.present || !!prev?.present,
      absent: (row.absent || !!prev?.absent) && !(row.present || !!prev?.present),
    });
  }
  const sorted = [...bySession.values()].sort((a, b) => b.date.localeCompare(a.date));
  let streak = 0;
  for (const session of sorted) {
    if (session.present) break;
    if (session.absent) streak++;
  }
  return streak;
}

function isActiveBreakEnrollment(fields: Record<string, unknown>, today: string): boolean {
  const status = textOf(fields[ENR.status]);
  const normalized = status.replace(/^enrolled(?!\!)/i, 'Enrolled!');
  const group = enrollmentStatusGroup(status);
  const first = dateOf(fields[ENR.firstDay]);
  const last = dateOf(fields[ENR.lastDay]);
  return (group === 'Active' || group === 'Leaving' || countsEnrollmentSpot(status)) &&
    !/paused|spot not held/i.test(status) &&
    (!first || first <= today) &&
    isCurrentEnrollment(normalized, last, today);
}

/**
 * Part 2 Signal A (read-only): active students with a break/pause request and no pause set
 * covering today or the next 4 weeks.
 */
export function buildBreakSignals({
  today,
  classes,
  enrollments,
  students,
  currentRows,
  absentField,
  taggedField,
}: {
  today: string;
  classes: readonly RawRecord[];
  enrollments: readonly RawRecord[];
  students: readonly RawRecord[];
  currentRows: readonly RawRecord[];
  absentField: string;
  taggedField?: string;
}): BreakSignalsReport {
  const horizonEnd = addDaysIso(today, PAUSE_SIGNAL_HORIZON_DAYS) as string;
  const classMap = classMetaMap(classes);
  const fields = fieldsFor(absentField);

  const studentEnrollments = new Map<string, BreakSignalEnrollment[]>();
  const studentHasPause = new Set<string>();
  const studentEnrollmentNotes = new Map<string, string[]>();

  for (const rec of enrollments) {
    const f = rec.fields ?? {};
    const studentIds = idsOf(f[STUDENT_LINK]);
    if (!studentIds.length) continue;

    if (hasPauseCoveringWindow(f, today, horizonEnd)) {
      for (const sid of studentIds) studentHasPause.add(sid);
    }

    if (!isActiveBreakEnrollment(f, today)) continue;

    const classId = idsOf(f[ENR.classLink])[0] ?? null;
    const meta = classId ? classMap.get(classId) : undefined;
    if (classId && !meta) continue; // skip credit/non-scheduled buckets
    const note = textOf(f[ENROLLMENT_DATA_FIELDS.notes]);

    for (const sid of studentIds) {
      const list = studentEnrollments.get(sid) ?? [];
      list.push({
        id: rec.id,
        classId,
        className: meta?.name ?? 'Unknown class',
        day: meta?.day ?? '',
      });
      studentEnrollments.set(sid, list);
      if (note) {
        studentEnrollmentNotes.set(sid, [...(studentEnrollmentNotes.get(sid) ?? []), note]);
      }
    }
  }

  const rowsByStudent = new Map<string, { date: string; classId: string; enrollmentId: string; present: boolean; absent: boolean; detail: string }[]>();
  for (const rec of currentRows) {
    if (isTaggedRow(rec, taggedField)) continue;
    const f = rec.fields ?? {};
    const date = dateOf(f[fields.date]);
    if (!date || date > today) continue;
    const classId = idsOf(f[fields.classLink])[0] ?? '';
    const enrollmentId = idsOf(f[fields.enrollment])[0] ?? '';
    const detail = textOf(f[fields.detail]);
    const present = f[fields.present] === true;
    const absent = f[fields.absent] === true;
    for (const sid of idsOf(f[fields.student])) {
      if (!studentEnrollments.has(sid) || studentHasPause.has(sid)) continue;
      const list = rowsByStudent.get(sid) ?? [];
      list.push({ date, classId, enrollmentId, present, absent, detail });
      rowsByStudent.set(sid, list);
    }
  }

  const items: BreakSignalItem[] = [];
  for (const rec of students) {
    const activeEnrollments = studentEnrollments.get(rec.id);
    if (!activeEnrollments?.length || studentHasPause.has(rec.id)) continue;

    const f = rec.fields ?? {};
    const actionNeeded = textOf(f[OFFICE_STU.actionNeeded]);
    const actionNeededBy = dateOf(f[OFFICE_STU.actionNeededBy]);
    const commNote = textOf(f[OFFICE_STU.commNote]);
    const enrollNotes = (studentEnrollmentNotes.get(rec.id) ?? []).join(' · ');
    const missedInRow = consecutiveMarkedAbsences(rowsByStudent.get(rec.id) ?? [], today);

    const person = {
      photos: allowlistedPhotos(rec, SF.photo),
      rank: studentRankOf(f, { fallbackToText: true }),
      startedOn: startedAttending(f, []),
    };

    if (matchesBreakKeyword(actionNeeded)) {
      items.push({
        studentId: rec.id,
        studentName: studentNameOf(f),
        ...person,
        reason: 'action_needed',
        reasonLabel: 'Break in Do today action',
        snippet: redactSnippet(actionNeeded),
        actionNeededBy,
        missedInRow,
        activeEnrollments,
      });
      continue;
    }

    const noteSource = matchesBreakKeyword(commNote) ? commNote : matchesBreakKeyword(enrollNotes) ? enrollNotes : '';
    if (missedInRow >= 2 && noteSource) {
      items.push({
        studentId: rec.id,
        studentName: studentNameOf(f),
        ...person,
        reason: 'missed_and_note',
        reasonLabel: `${missedInRow} missed in a row + break note`,
        snippet: redactSnippet(noteSource),
        actionNeededBy,
        missedInRow,
        activeEnrollments,
      });
    }
  }

  items.sort((a, b) => {
    if (a.reason !== b.reason) return a.reason === 'action_needed' ? -1 : 1;
    if (a.actionNeededBy && b.actionNeededBy && a.actionNeededBy !== b.actionNeededBy) {
      return a.actionNeededBy.localeCompare(b.actionNeededBy);
    }
    if (a.actionNeededBy !== b.actionNeededBy) return a.actionNeededBy ? -1 : 1;
    if (a.missedInRow !== b.missedInRow) return b.missedInRow - a.missedInRow;
    return a.studentName.localeCompare(b.studentName) || a.studentId.localeCompare(b.studentId);
  });

  return {
    asOf: today,
    horizonDays: PAUSE_SIGNAL_HORIZON_DAYS,
    items,
    counts: {
      total: items.length,
      actionNeeded: items.filter((item) => item.reason === 'action_needed').length,
      missedAndNote: items.filter((item) => item.reason === 'missed_and_note').length,
    },
  };
}

/**
 * Part 1 preview builder (pure & read-only): computes enrollments, default or requested dates,
 * unmarked future rows to hide, already-hidden rows, marked rows untouched, over-cap check,
 * summary sentence, billing reminder, and copy-only draft text.
 */
export function buildPausePreview({
  today,
  student,
  enrollments,
  classes,
  attendanceRows,
  selectedEnrollmentIds,
  after,
  until,
  canWrite,
  absentField,
  taggedField,
}: {
  today: string;
  student: RawRecord;
  enrollments: readonly RawRecord[];
  classes: readonly RawRecord[];
  attendanceRows: readonly RawRecord[];
  selectedEnrollmentIds?: readonly string[];
  after?: string | null;
  until?: string | null;
  canWrite: boolean;
  absentField: string;
  taggedField?: string;
}): { ok: true; preview: PausePreviewResponse } | { ok: false; status: number; error: string; message: string } {
  const classMap = classMetaMap(classes);
  const fields = fieldsFor(absentField);
  const studentName = studentNameOf(student.fields ?? {});

  const eligible: PauseEnrollmentOption[] = [];
  for (const rec of enrollments) {
    const f = rec.fields ?? {};
    if (!idsOf(f[STUDENT_LINK]).includes(student.id)) continue;
    if (!isPausableEnrollment(f, today)) continue;
    const classId = idsOf(f[ENR.classLink])[0] ?? null;
    const meta = classId ? classMap.get(classId) : undefined;
    if (classId && !meta) continue;
    eligible.push({
      id: rec.id,
      classId,
      className: meta?.name ?? 'Unknown class',
      day: meta?.day ?? '',
      status: textOf(f[ENR.status]),
      pauseStart: dateOf(f[ENROLLMENT_DATA_FIELDS.pauseStart]),
      pauseEnd: dateOf(f[ENROLLMENT_DATA_FIELDS.pauseEnd]),
      selected: false,
    });
  }

  eligible.sort((a, b) => a.className.localeCompare(b.className) || a.id.localeCompare(b.id));

  if (!eligible.length) {
    return { ok: false, status: 409, error: 'no_active_enrollments', message: 'This student has no active enrollments to pause.' };
  }

  const eligibleIds = new Set(eligible.map((item) => item.id));
  const chosenIds = selectedEnrollmentIds && selectedEnrollmentIds.length > 0
    ? [...new Set(selectedEnrollmentIds)]
    : eligible.map((item) => item.id);

  if (chosenIds.some((id) => !eligibleIds.has(id))) {
    return { ok: false, status: 400, error: 'invalid_enrollments', message: 'Selected enrollment does not belong to this student or is not active.' };
  }

  const chosenSet = new Set(chosenIds);
  const options = eligible.map((item) => ({ ...item, selected: chosenSet.has(item.id) }));
  const selectedOptions = options.filter((item) => item.selected);
  const selectedClassIds = new Set(selectedOptions.map((item) => item.classId).filter((id): id is string => !!id));

  const defaults = defaultPauseRange(today, selectedOptions.map((item) => item.day));
  const pauseStartsAfter = after || defaults.after;
  const pauseEnds = until || defaults.until;

  const validated = validatePauseDates(pauseStartsAfter, pauseEnds, today);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.code, message: validated.message };
  }

  const rowsToHide: PauseAttendanceRow[] = [];
  const alreadyHiddenRows: PauseAttendanceRow[] = [];
  const markedRowsUntouched: PauseAttendanceRow[] = [];

  for (const rec of attendanceRows) {
    if (isTaggedRow(rec, taggedField)) continue;
    const f = rec.fields ?? {};
    const date = dateOf(f[fields.date]);
    if (!date || date <= pauseStartsAfter || date >= pauseEnds) continue;
    if (!idsOf(f[fields.student]).includes(student.id)) continue;

    const enrollmentId = idsOf(f[fields.enrollment])[0] ?? null;
    const classId = idsOf(f[fields.classLink])[0] ?? null;
    const matchesEnrollment = enrollmentId
      ? chosenSet.has(enrollmentId)
      : !!(classId && selectedClassIds.has(classId));
    if (!matchesEnrollment) continue;

    const present = f[fields.present] === true;
    const absent = f[fields.absent] === true;
    const detail = textOf(f[fields.detail]) || null;
    const className = (classId ? classMap.get(classId)?.name : undefined)
      ?? selectedOptions.find((opt) => opt.id === enrollmentId)?.className
      ?? 'Class';

    const row: PauseAttendanceRow = {
      id: rec.id,
      date,
      classId,
      className,
      enrollmentId,
      detail,
      mark: present ? 'present' : absent ? 'absent' : 'unmarked',
      alreadyHidden: detail === HIDE_DETAIL,
    };

    if (present || absent) {
      markedRowsUntouched.push(row);
    } else if (date >= today) {
      if (detail === HIDE_DETAIL) alreadyHiddenRows.push(row);
      else rowsToHide.push(row);
    }
  }

  const byDate = (a: PauseAttendanceRow, b: PauseAttendanceRow) =>
    a.date.localeCompare(b.date) || a.className.localeCompare(b.className) || a.id.localeCompare(b.id);
  rowsToHide.sort(byDate);
  alreadyHiddenRows.sort(byDate);
  markedRowsUntouched.sort(byDate);

  const { overCap, capReasons } = evaluatePauseCap(rowsToHide.length, validated.spanDays);
  const summary = buildPauseSummary({
    studentName,
    classNames: selectedOptions.map((item) => item.className),
    rowsToHide,
    pauseEnds,
  });

  return {
    ok: true,
    preview: {
      asOf: today,
      studentId: student.id,
      studentName,
      pauseStartsAfter,
      pauseEnds,
      spanDays: validated.spanDays,
      enrollments: options,
      selectedEnrollmentIds: chosenIds,
      rowsToHide,
      alreadyHiddenRows,
      markedRowsUntouched,
      overCap,
      capReasons,
      summary,
      billingReminder: PAUSE_BILLING_REMINDER,
      draftText: buildPauseDraftText({ studentName, pauseStartsAfter, pauseEnds }),
      canWrite,
    },
  };
}

async function readJsonBody(req: Request): Promise<{ ok: true; body: Record<string, unknown> } | { ok: false; status: number; error: string }> {
  const text = await req.text();
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) return { ok: false, status: 413, error: 'body_too_large' };
  if (!text.trim()) return { ok: true, body: {} };
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, status: 400, error: 'bad_request' };
    }
    return { ok: true, body: parsed as Record<string, unknown> };
  } catch {
    return { ok: false, status: 400, error: 'bad_request' };
  }
}

function requestIp(req: Request): string {
  const forwarded = req.headers.get('x-nf-client-connection-ip') ?? req.headers.get('x-forwarded-for') ?? '';
  return forwarded.split(',')[0]?.trim() || 'admin-local';
}

export interface PauseStudentHandlerOptions {
  env: NodeJS.ProcessEnv;
  store: PauseStudentStore;
  fetchImpl?: typeof fetch;
  now?: () => number;
  readClient?: PauseStudentReadClient;
  writeAdapter?: PauseStudentWriteAdapter;
  onMutated?: () => void;
}

export function createPauseStudentHandler({
  env,
  store,
  fetchImpl = fetch,
  now = Date.now,
  readClient: providedReadClient,
  writeAdapter: providedWriteAdapter,
  onMutated,
}: PauseStudentHandlerOptions) {
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: API_HEADERS });
  const denied = (status: number) => json(status, { error: 'admin_request_failed' });

  if (!adminAppEnabled(env)) return async () => denied(404);

  const cfg = loadSecureConfig(env);
  const limiter = createRateLimiter(cfg.rps);
  const readClient: PauseStudentReadClient = providedReadClient ?? createAdminAirtable(cfg, fetchImpl, limiter);
  const rawAirtable = providedWriteAdapter
    ? null
    : createAirtableClient(cfg, {
        fetchImpl: (url: URL | RequestInfo, init: RequestInit) => fetchImpl(url, { ...init, signal: AbortSignal.timeout(8_000) }),
        limiter,
      });
  const writeAdapter: PauseStudentWriteAdapter = providedWriteAdapter ?? {
    patchEnrollment: (id, fields, opts) => rawAirtable!.patchEnrollment(id, fields, opts),
    hideAttendance: (id) => rawAirtable!.hideAttendance(id),
    restoreAttendanceDetail: (id, detail) => rawAirtable!.setAttendanceDetail(id, detail),
  };

  const lockout = createLockout(store, cfg.secret, { now });
  const fields = fieldsFor(cfg.fields.absent);
  const signalsCache = readCache<BreakSignalsReport>(60_000, 1, now);
  let signalsCacheVersion = 0;

  const full = (page: RawPage, label: string): RawRecord[] => {
    if (!page.complete) throw new Error(`Incomplete ${label} read`);
    return page.records;
  };

  const confirmPin = async (pin: string, actor: string): Promise<boolean> => {
    if (!isDigitPin(pin)) return false;
    const verdict = await confirmAdmin(cfg, { store, verifyPin, parsePinHash, effectivePins, canOpenAdmin }, pin, actor);
    return verdict === 'ok';
  };

  async function authorize(req: Request, time: number): Promise<
    | { ok: true; identity: { key: string; title: string; first?: string } }
    | { ok: false; response: Response }
  > {
    const verify = (token: string | null) => verifySession(token, cfg.secret, { now: time, gymId: cfg.gymId, tz: cfg.timezone });
    const device = verify(/^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ?? null);
    if (device?.r !== 'device') return { ok: false, response: denied(401) };
    const coach = verify(req.headers.get('x-coach-token'));
    if (!coach || !['coach', 'admin'].includes(coach.r)) return { ok: false, response: denied(403) };

    const settings = await store.get(COACH_PINS_KEY);
    const guard = coachSessionGuard(cfg, { get: async (key: string) => (key === COACH_PINS_KEY ? settings : store.get(key)) }, parsePinHash);
    const coachRevocation = await guard.revocation(coach);
    if (coachRevocation) {
      return { ok: false, response: coachRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403) };
    }
    const personal = verify(req.headers.get('x-reviewer-token'));
    const personalRevocation = personal?.r === 'reviewer' ? await guard.revocation(personal) : null;
    if (personalRevocation) {
      return { ok: false, response: personalRevocation === 'signed_out' ? json(401, { error: 'signed_out' }) : denied(403) };
    }
    const { list, pins } = await guard.effective();
    const eligible = list.filter((entry: { key: string; title: string; mustChange?: boolean }) =>
      canOpenAdmin(entry, env) && !entry.mustChange && pins[entry.key] && (!coach.s || coach.s === entry.key));
    if (coach.s && !eligible.length) return { ok: false, response: denied(403) };
    const identity = personal?.r === 'reviewer'
      ? eligible.find((entry: { key: string }) => entry.key === personal.s)
      : undefined;
    if (!identity) return { ok: false, response: denied(403) };
    return { ok: true, identity };
  }

  async function readAuditLog(): Promise<PauseAuditEntry[]> {
    const raw = await store.get(LOG_STORE_KEY);
    return Array.isArray(raw) ? (raw as PauseAuditEntry[]) : [];
  }

  async function writeAuditLog(entries: PauseAuditEntry[]): Promise<void> {
    await store.set(LOG_STORE_KEY, entries.slice(-MAX_LOG_ENTRIES));
  }

  async function loadPreviewData(
    studentId: string,
    selectedEnrollmentIds: string[] | undefined,
    after: string | null,
    until: string | null,
    today: string,
    canWrite: boolean,
  ) {
    const [student, classes, enrollments] = await Promise.all([
      readClient.studentRecord(studentId, [SF.name, SF.first, SF.last]),
      readClient.adminClasses(Object.values<string>(CLS)).then((page) => full(page, 'classes')),
      readClient.adminEnrollments(
        [STUDENT_LINK, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay, ENROLLMENT_DATA_FIELDS.pauseStart, ENROLLMENT_DATA_FIELDS.pauseEnd],
        'all',
      ).then((page) => full(page, 'enrollments')),
    ]);
    if (!student) {
      return { ok: false as const, status: 404, error: 'student_not_found', message: 'Student record not found.' };
    }

    // First pass without attendance rows to validate dates and compute exact attendance date window.
    const preliminary = buildPausePreview({
      today,
      student,
      enrollments,
      classes,
      attendanceRows: [],
      selectedEnrollmentIds,
      after,
      until,
      canWrite,
      absentField: cfg.fields.absent,
      taggedField: cfg.fields.tagged,
    });
    if (!preliminary.ok) return preliminary;

    const from = addDaysIso(preliminary.preview.pauseStartsAfter, 1) as string;
    const to = addDaysIso(preliminary.preview.pauseEnds, -1) as string;
    let attendanceRows: RawRecord[] = [];
    if (from <= to) {
      const caFields = [
        fields.date,
        fields.student,
        fields.classLink,
        fields.enrollment,
        fields.detail,
        fields.present,
        fields.absent,
        ...(cfg.fields.tagged ? [cfg.fields.tagged] : []),
      ];
      attendanceRows = await readClient.rowsBetween(from, to, caFields).then((page) => full(page, 'attendance'));
    }

    return buildPausePreview({
      today,
      student,
      enrollments,
      classes,
      attendanceRows,
      selectedEnrollmentIds: preliminary.preview.selectedEnrollmentIds,
      after: preliminary.preview.pauseStartsAfter,
      until: preliminary.preview.pauseEnds,
      canWrite,
      absentField: cfg.fields.absent,
      taggedField: cfg.fields.tagged,
    });
  }

  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    if (url.pathname !== BASE_PREFIX && !url.pathname.startsWith(`${BASE_PREFIX}/`)) return denied(404);
    const subpath = url.pathname.slice(BASE_PREFIX.length) || '/';

    if ((!cfg.allowHttp && url.protocol !== 'https:') || req.headers.get('sec-fetch-site') === 'cross-site') {
      return denied(403);
    }
    const origin = req.headers.get('origin');
    if (origin && origin !== url.origin && !cfg.allowedOrigins.includes(origin)) return denied(403);

    const isStatus = subpath === '/status';
    const isSignals = subpath === '/signals';
    const isPreview = subpath === '/preview';
    const isApply = subpath === '/' || subpath === '/apply';
    const isUndo = subpath === '/undo';
    if (!isStatus && !isSignals && !isPreview && !isApply && !isUndo) return denied(404);

    if (isStatus || isSignals || isPreview) {
      if (req.method !== 'GET') return denied(405);
      if ((isStatus || isSignals) && url.search) return denied(400);
    } else {
      if (req.method !== 'POST') return denied(405);
      if (url.search) return denied(400);
    }

    const enabled = pauseStudentEnabled(env, cfg.profile);
    const canWrite = pauseStudentWriteAllowed(env, cfg);

    if (!isStatus && !enabled) return denied(404);
    if ((isApply || isUndo) && !canWrite) {
      return json(403, { error: 'pause_writes_test_only', message: 'Pause writes are allowed on the TEST base only.' });
    }

    try {
      const time = now();
      const auth = await authorize(req, time);
      if (!auth.ok) return auth.response;

      if (isStatus) return json(200, { enabled, canWrite });

      const today = hstTodayString(time, cfg.timezone) as string;

      if (isSignals) {
        const report = await signalsCache(`${today}:${signalsCacheVersion}`, async () => {
          const from = addDaysIso(today, -30) as string;
          const caFields = [
            fields.date,
            fields.student,
            fields.classLink,
            fields.enrollment,
            fields.detail,
            fields.present,
            fields.absent,
            ...(cfg.fields.tagged ? [cfg.fields.tagged] : []),
          ];
          const studentFields = [
            SF.name,
            SF.first,
            SF.last,
            PICK_RANK_FIELD,
            SF.rank,
            SF.photo,
            ...PICK_START_FIELDS,
            OFFICE_STU.actionNeeded,
            OFFICE_STU.actionNeededBy,
            OFFICE_STU.commNote,
          ];
          const enrollmentsRead = readClient.adminEnrollments(
            [STUDENT_LINK, ENR.classLink, ENR.status, ENR.firstDay, ENR.lastDay, ENROLLMENT_DATA_FIELDS.pauseStart, ENROLLMENT_DATA_FIELDS.pauseEnd, ENROLLMENT_DATA_FIELDS.notes],
            'all',
          ).then((page) => full(page, 'enrollments'));
          const scanStudents = () => readClient.adminStudents(studentFields).then((page) => full(page, 'students'));
          const readStudentsById = readClient.studentNames?.bind(readClient);
          const studentsRead = readStudentsById ? enrollmentsRead.then((enrollments) => {
            // Schedule class eligibility is checked when the report joins the class records.
            const ids = [...new Set(enrollments.flatMap(({ fields = {} }) =>
              isActiveBreakEnrollment(fields, today) ? idsOf(fields[STUDENT_LINK]) : [],
            ))];
            if (ids.length > STUDENT_LOOKUP_BATCH_LIMIT) return scanStudents();
            return ids.length ? readStudentsById(ids, studentFields) : [];
          }) : scanStudents();
          const [classes, enrollments, currentRows, students] = await Promise.all([
            readClient.adminClasses(Object.values<string>(CLS)).then((page) => full(page, 'classes')),
            enrollmentsRead,
            readClient.rowsBetween(from, today, caFields).then((page) => full(page, 'attendance')),
            studentsRead,
          ]);
          return buildBreakSignals({
            today,
            classes,
            enrollments,
            students,
            currentRows,
            absentField: cfg.fields.absent,
            taggedField: cfg.fields.tagged,
          });
        });
        return json(200, report);
      }

      if (isPreview) {
        const allowedParams = new Set(['student', 'after', 'until', 'enrollments']);
        for (const key of url.searchParams.keys()) {
          if (!allowedParams.has(key)) return json(400, { error: 'bad_request' });
        }
        const studentId = url.searchParams.get('student') ?? '';
        if (!isRecId(studentId)) return json(400, { error: 'bad_student_id' });
        const afterParam = url.searchParams.get('after');
        const untilParam = url.searchParams.get('until');
        if (afterParam !== null && afterParam !== '' && !isIsoDate(afterParam)) {
          return json(400, { error: 'bad_dates', message: 'Invalid pause start date.' });
        }
        if (untilParam !== null && untilParam !== '' && !isIsoDate(untilParam)) {
          return json(400, { error: 'bad_dates', message: 'Invalid pause end date.' });
        }
        const enrollmentsParam = url.searchParams.get('enrollments');
        let selectedIds: string[] | undefined;
        if (enrollmentsParam !== null && enrollmentsParam.trim() !== '') {
          selectedIds = enrollmentsParam.split(',').map((item) => item.trim()).filter(Boolean);
          if (!selectedIds.length || selectedIds.some((id) => !isRecId(id))) {
            return json(400, { error: 'invalid_enrollments' });
          }
        }
        const result = await loadPreviewData(
          studentId,
          selectedIds,
          afterParam || null,
          untilParam || null,
          today,
          canWrite,
        );
        if (!result.ok) return json(result.status, { error: result.error, message: result.message });
        return json(200, result.preview);
      }

      // POST routes (apply / undo) — TEST base only, fresh personal PIN required
      const parsed = await readJsonBody(req);
      if (!parsed.ok) return json(parsed.status, { error: parsed.error });
      const body = parsed.body;
      const ip = requestIp(req);
      if ((await lockout.locked(ip)) || (await lockout.accountWait(auth.identity.key))) {
        return json(429, { error: 'locked_out' });
      }

      if (isApply) {
        const allowedKeys = ['studentId', 'enrollmentIds', 'pauseStartsAfter', 'pauseEnds', 'pin', 'requestId', 'confirmOverCap'];
        if (Object.keys(body).some((key) => !allowedKeys.includes(key))) return json(400, { error: 'bad_request' });
        const studentId = typeof body.studentId === 'string' ? body.studentId : '';
        const requestId = typeof body.requestId === 'string' ? body.requestId : '';
        const pauseStartsAfter = typeof body.pauseStartsAfter === 'string' ? body.pauseStartsAfter : '';
        const pauseEnds = typeof body.pauseEnds === 'string' ? body.pauseEnds : '';
        const enrollmentIds = Array.isArray(body.enrollmentIds) ? body.enrollmentIds.filter((id): id is string => typeof id === 'string') : [];
        const pin = typeof body.pin === 'string' ? body.pin : '';
        const confirmOverCap = body.confirmOverCap === true;

        if (!isRecId(studentId) || !REQUEST_ID_RE.test(requestId) || !enrollmentIds.length || enrollmentIds.some((id) => !isRecId(id))) {
          return json(400, { error: 'bad_request' });
        }
        if (!(await confirmPin(pin, auth.identity.key))) {
          await lockout.fail(ip);
          await lockout.accountFail(auth.identity.key);
          return json(403, { error: 'pin_confirm_required', message: 'Personal PIN did not match.' });
        }
        await lockout.success(ip);
        await lockout.accountSuccess(auth.identity.key);

        const log = await readAuditLog();
        const existing = log.find((entry) => entry.requestId === requestId);
        if (existing) {
          const replay: PauseApplyResponse = {
            ok: true,
            requestId: existing.requestId,
            idempotentReplay: true,
            updatedEnrollments: existing.enrollments.filter((e) => e.changed).length,
            skippedEnrollments: existing.enrollments.filter((e) => !e.changed).length,
            hiddenRows: existing.rows.length,
            alreadyHiddenRows: existing.alreadyHiddenCount,
            markedRowsUntouched: existing.markedUntouchedCount,
            summary: existing.summary,
            billingReminder: PAUSE_BILLING_REMINDER,
            undoExpiresAt: existing.createdAt + PAUSE_UNDO_WINDOW_MS,
          };
          return json(200, replay);
        }

        const result = await loadPreviewData(studentId, enrollmentIds, pauseStartsAfter, pauseEnds, today, true);
        if (!result.ok) return json(result.status, { error: result.error, message: result.message });
        const { preview } = result;

        if (preview.overCap && !confirmOverCap) {
          return json(409, {
            error: 'over_cap_confirm_required',
            message: 'This pause exceeds the normal limit. Please confirm before saving.',
            capReasons: preview.capReasons,
            preview,
          });
        }

        const selectedEnrollments = preview.enrollments.filter((item) => item.selected);
        const enrollmentLog: PauseAuditEntry['enrollments'] = [];
        for (const item of selectedEnrollments) {
          const changed = item.pauseStart !== pauseStartsAfter || item.pauseEnd !== pauseEnds;
          if (changed) {
            await writeAdapter.patchEnrollment(item.id, {
              [ENROLL_FIELDS.pauseStart]: pauseStartsAfter,
              [ENROLL_FIELDS.pauseEnd]: pauseEnds,
            });
          }
          enrollmentLog.push({
            id: item.id,
            before: { pauseStart: item.pauseStart, pauseEnd: item.pauseEnd },
            after: { pauseStart: pauseStartsAfter, pauseEnd: pauseEnds },
            changed,
          });
        }

        const rowLog: PauseAuditEntry['rows'] = [];
        for (const row of preview.rowsToHide) {
          await writeAdapter.hideAttendance(row.id);
          rowLog.push({
            id: row.id,
            date: row.date,
            className: row.className,
            beforeDetail: row.detail,
            afterDetail: HIDE_DETAIL,
          });
        }

        const entry: PauseAuditEntry = {
          requestId,
          actor: auth.identity.key,
          createdAt: time,
          baseId: cfg.baseId,
          studentId,
          summary: preview.summary,
          enrollments: enrollmentLog,
          rows: rowLog,
          alreadyHiddenCount: preview.alreadyHiddenRows.length,
          markedUntouchedCount: preview.markedRowsUntouched.length,
          undoneAt: null,
          undoneBy: null,
        };
        await writeAuditLog([...log, entry]);
        signalsCacheVersion++;
        onMutated?.();

        const response: PauseApplyResponse = {
          ok: true,
          requestId,
          idempotentReplay: false,
          updatedEnrollments: enrollmentLog.filter((item) => item.changed).length,
          skippedEnrollments: enrollmentLog.filter((item) => !item.changed).length,
          hiddenRows: rowLog.length,
          alreadyHiddenRows: preview.alreadyHiddenRows.length,
          markedRowsUntouched: preview.markedRowsUntouched.length,
          summary: preview.summary,
          billingReminder: PAUSE_BILLING_REMINDER,
          undoExpiresAt: time + PAUSE_UNDO_WINDOW_MS,
        };
        return json(200, response);
      }

      // POST /undo
      const allowedUndoKeys = ['requestId', 'pin'];
      if (Object.keys(body).some((key) => !allowedUndoKeys.includes(key))) return json(400, { error: 'bad_request' });
      const requestId = typeof body.requestId === 'string' ? body.requestId : '';
      const pin = typeof body.pin === 'string' ? body.pin : '';
      if (!REQUEST_ID_RE.test(requestId)) return json(400, { error: 'bad_request' });
      if (!(await confirmPin(pin, auth.identity.key))) {
        await lockout.fail(ip);
        await lockout.accountFail(auth.identity.key);
        return json(403, { error: 'pin_confirm_required', message: 'Personal PIN did not match.' });
      }
      await lockout.success(ip);
      await lockout.accountSuccess(auth.identity.key);

      const log = await readAuditLog();
      const idx = log.findIndex((item) => item.requestId === requestId);
      if (idx < 0) return json(404, { error: 'not_found', message: 'Pause write entry not found.' });
      const entry = log[idx];
      if (entry.undoneAt !== null) return json(409, { error: 'already_undone', message: 'This pause was already undone.' });
      if (time - entry.createdAt > PAUSE_UNDO_WINDOW_MS) {
        return json(409, { error: 'undo_expired', message: 'Undo window (10 minutes) has expired.' });
      }

      let restoredEnrollments = 0;
      for (const item of entry.enrollments) {
        if (!item.changed) continue;
        await writeAdapter.patchEnrollment(
          item.id,
          {
            [ENROLL_FIELDS.pauseStart]: item.before.pauseStart,
            [ENROLL_FIELDS.pauseEnd]: item.before.pauseEnd,
          },
          { restore: true },
        );
        restoredEnrollments++;
      }

      let restoredRows = 0;
      let skippedRows = 0;
      for (const row of entry.rows) {
        if (row.beforeDetail && DETAIL_EDIT_OPTIONS.includes(row.beforeDetail)) {
          await writeAdapter.restoreAttendanceDetail(row.id, row.beforeDetail);
          restoredRows++;
        } else {
          skippedRows++;
        }
      }

      const updated = log.slice();
      updated[idx] = { ...entry, undoneAt: time, undoneBy: auth.identity.key };
      await writeAuditLog(updated);
      signalsCacheVersion++;
      onMutated?.();

      const response: PauseUndoResponse = {
        ok: true,
        requestId,
        restoredEnrollments,
        restoredRows,
        skippedRows,
      };
      return json(200, response);
    } catch {
      return denied(503);
    }
  };
}
