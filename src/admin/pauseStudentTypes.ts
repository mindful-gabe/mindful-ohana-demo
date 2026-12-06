// Shared types and browser-safe pure helpers for Admin/Office "Pause student"
// and "Break asked for, no pause set" .
// Zero sends, zero deletes, no PII in logs.

import type { Attachment } from '../api';

export const PAUSE_MAX_HIDE_ROWS = 12;
export const PAUSE_MAX_SPAN_DAYS = 56; // 8 weeks
export const PAUSE_DEFAULT_DAYS = 14; // 2 weeks
export const PAUSE_SIGNAL_HORIZON_DAYS = 28; // 4 weeks
export const PAUSE_DISMISS_DAYS = 14;
export const PAUSE_UNDO_WINDOW_MS = 10 * 60_000; // 10 minutes
export const PAUSE_BILLING_REMINDER = 'Billing: move or skip the charge in Spark if needed.';
export const PAUSE_DISMISS_STORAGE_KEY = 'mima_pause_signal_dismiss_v1';

export const BREAK_KEYWORD_RE = /\b(?:pause|break|vacation|trip|hold|out of town|stop(?:ping)? for)\b/i;

export interface PauseStudentStatusResponse {
  enabled: boolean;
  canWrite: boolean;
}

export type BreakSignalReason = 'action_needed' | 'missed_and_note';

export interface BreakSignalEnrollment {
  id: string;
  classId: string | null;
  className: string;
  day: string;
}

export interface BreakSignalItem {
  studentId: string;
  studentName: string;
  photos?: Attachment[];
  rank?: string | null;
  startedOn?: string | null;
  reason: BreakSignalReason;
  reasonLabel: string;
  snippet: string;
  actionNeededBy: string | null;
  missedInRow: number;
  activeEnrollments: BreakSignalEnrollment[];
}

export interface BreakSignalsReport {
  asOf: string;
  horizonDays: number;
  items: BreakSignalItem[];
  counts: {
    total: number;
    actionNeeded: number;
    missedAndNote: number;
  };
}

export interface PauseEnrollmentOption {
  id: string;
  classId: string | null;
  className: string;
  day: string;
  status: string;
  pauseStart: string | null;
  pauseEnd: string | null;
  selected: boolean;
}

export interface PauseAttendanceRow {
  id: string;
  date: string;
  classId: string | null;
  className: string;
  enrollmentId: string | null;
  detail: string | null;
  mark: 'unmarked' | 'present' | 'absent';
  alreadyHidden: boolean;
}

export interface PausePreviewResponse {
  asOf: string;
  studentId: string;
  studentName: string;
  pauseStartsAfter: string;
  pauseEnds: string;
  spanDays: number;
  enrollments: PauseEnrollmentOption[];
  selectedEnrollmentIds: string[];
  rowsToHide: PauseAttendanceRow[];
  alreadyHiddenRows: PauseAttendanceRow[];
  markedRowsUntouched: PauseAttendanceRow[];
  overCap: boolean;
  capReasons: string[];
  summary: string;
  billingReminder: string;
  draftText: string;
  canWrite: boolean;
}

export interface PauseApplyRequest {
  studentId: string;
  enrollmentIds: string[];
  pauseStartsAfter: string;
  pauseEnds: string;
  pin: string;
  requestId: string;
  confirmOverCap?: boolean;
}

export interface PauseApplyResponse {
  ok: true;
  requestId: string;
  idempotentReplay: boolean;
  updatedEnrollments: number;
  skippedEnrollments: number;
  hiddenRows: number;
  alreadyHiddenRows: number;
  markedRowsUntouched: number;
  summary: string;
  billingReminder: string;
  undoExpiresAt: number;
}

export interface PauseUndoResponse {
  ok: true;
  requestId: string;
  restoredEnrollments: number;
  restoredRows: number;
  skippedRows: number;
}

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const ms = Date.parse(`${value}T00:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === value;
}

export function addDaysIsoLocal(iso: string, days: number): string {
  const ms = Date.parse(`${iso}T12:00:00Z`) + days * 86_400_000;
  return new Date(ms).toISOString().slice(0, 10);
}

export function daysBetweenIso(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86_400_000);
}

const WEEKDAY_INDEX: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

export function formatShortPauseDate(iso: string): string {
  if (!isIsoDate(iso)) return iso;
  const dt = new Date(`${iso}T12:00:00Z`);
  return `${SHORT_DAYS[dt.getUTCDay()]} ${SHORT_MONTHS[dt.getUTCMonth()]} ${dt.getUTCDate()}`;
}

export function matchesBreakKeyword(text: string | null | undefined): boolean {
  if (!text) return false;
  return BREAK_KEYWORD_RE.test(text);
}

export function redactSnippet(text: string | null | undefined, maxLen = 140): string {
  if (!text) return '';
  const cleaned = text
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g, '[phone]')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1).trimEnd()}…`;
}

/**
 * Default pause dates per:
 * - "Last class before the break" defaults to the most recent class weekday <= today (falls back to today).
 * - "First class back" defaults to 2 weeks after that date (bumped forward if somehow < today).
 */
export function defaultPauseRange(
  today: string,
  weekdays: readonly (string | null | undefined)[],
): { after: string; until: string } {
  const todayIdx = new Date(`${today}T12:00:00Z`).getUTCDay();
  let bestDelta = Infinity;
  for (const raw of weekdays) {
    const key = String(raw ?? '').trim().slice(0, 3).toLowerCase();
    const idx = WEEKDAY_INDEX[key];
    if (idx === undefined) continue;
    const delta = (todayIdx - idx + 7) % 7;
    if (delta < bestDelta) bestDelta = delta;
  }
  const after = Number.isFinite(bestDelta) ? addDaysIsoLocal(today, -bestDelta) : today;
  let until = addDaysIsoLocal(after, PAUSE_DEFAULT_DAYS);
  if (until < today) until = addDaysIsoLocal(today, PAUSE_DEFAULT_DAYS);
  return { after, until };
}

export function validatePauseDates(
  after: string,
  until: string,
  today: string,
): { ok: true; spanDays: number } | { ok: false; code: 'bad_dates' | 'pause_in_past'; message: string } {
  if (!isIsoDate(after) || !isIsoDate(until)) {
    return { ok: false, code: 'bad_dates', message: 'Enter valid dates for both the last class before the break and first class back.' };
  }
  if (until <= after) {
    return { ok: false, code: 'bad_dates', message: 'First class back must be after the last class before the break.' };
  }
  if (until < today) {
    return { ok: false, code: 'pause_in_past', message: 'A pause cannot end in the past.' };
  }
  return { ok: true, spanDays: daysBetweenIso(after, until) };
}

export function evaluatePauseCap(
  rowsToHideCount: number,
  spanDays: number,
): { overCap: boolean; capReasons: string[] } {
  const capReasons: string[] = [];
  if (rowsToHideCount > PAUSE_MAX_HIDE_ROWS) {
    capReasons.push(`Hides ${rowsToHideCount} rows (over the ${PAUSE_MAX_HIDE_ROWS}-row limit).`);
  }
  if (spanDays > PAUSE_MAX_SPAN_DAYS) {
    const weeks = Math.round((spanDays / 7) * 10) / 10;
    capReasons.push(`Spans ${weeks} weeks (over the 8-week limit).`);
  }
  return { overCap: capReasons.length > 0, capReasons };
}

function joinNatural(items: readonly string[]): string {
  if (!items.length) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}

export function buildPauseSummary({
  studentName,
  classNames,
  rowsToHide,
  pauseEnds,
}: {
  studentName: string;
  classNames: readonly string[];
  rowsToHide: readonly Pick<PauseAttendanceRow, 'date'>[];
  pauseEnds: string;
}): string {
  const classesPart = classNames.length ? `, ${joinNatural(classNames)}` : '';
  const rowCount = rowsToHide.length;
  const datesList = rowsToHide.slice(0, 6).map((row) => formatShortPauseDate(row.date));
  const extra = rowCount > 6 ? ` (+${rowCount - 6} more)` : '';
  const hidePart = rowCount > 0
    ? `Hides ${rowCount} ${rowCount === 1 ? 'row' : 'rows'}: ${datesList.join(', ')}${extra}.`
    : 'Hides 0 future unmarked rows.';
  return `${studentName}${classesPart}. ${hidePart} Back ${formatShortPauseDate(pauseEnds)}.`;
}

export function buildPauseDraftText({
  studentName,
  pauseStartsAfter,
  pauseEnds,
}: {
  studentName: string;
  pauseStartsAfter: string;
  pauseEnds: string;
}): string {
  const firstName = studentName.trim().split(/\s+/)[0] || 'your student';
  return `Aloha! We have paused ${firstName}'s classes after ${formatShortPauseDate(pauseStartsAfter)} and expect ${firstName} back on ${formatShortPauseDate(pauseEnds)}. Please let us know if anything changes! — Mindful Martial Arts`;
}

export function readDismissedSignals(
  today: string,
  storage: Pick<Storage, 'getItem'> | null = typeof window !== 'undefined' ? window.localStorage : null,
): Record<string, string> {
  if (!storage) return {};
  try {
    const raw = storage.getItem(PAUSE_DISMISS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const active: Record<string, string> = {};
    for (const [id, until] of Object.entries(parsed as Record<string, unknown>)) {
      if (isIsoDate(until) && until >= today) active[id] = until;
    }
    return active;
  } catch {
    return {};
  }
}

export function dismissSignalStudent(
  studentId: string,
  today: string,
  storage: Pick<Storage, 'getItem' | 'setItem'> | null = typeof window !== 'undefined' ? window.localStorage : null,
): Record<string, string> {
  const next = { ...readDismissedSignals(today, storage), [studentId]: addDaysIsoLocal(today, PAUSE_DISMISS_DAYS) };
  if (storage) {
    try {
      storage.setItem(PAUSE_DISMISS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore storage quota errors */
    }
  }
  return next;
}

export function filterActiveSignals(
  items: readonly BreakSignalItem[],
  dismissed: Record<string, string>,
  today: string,
): BreakSignalItem[] {
  return items.filter((item) => {
    const until = dismissed[item.studentId];
    return !(until && until >= today);
  });
}
