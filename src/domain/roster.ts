// Roster filtering, sorting, badges, counts.
import { resolveDetail, usesAnyClassCount, type BadgeStyle } from './attendanceDetail';
import { ROLE_BADGES, ROLE_ORDER, displayName, type RosterRole } from './roles';
import { gymConfig } from '../config/gymConfig';

export interface SortableRow {
  studentName: string;
  firstName?: string | null;
  attendanceDetail: string | null;
  present: boolean;
  role: RosterRole;
  /** v1.9.0: used for "highest rank first". */
  rank?: string | null;
  /** v1.9.0: rank ties go to whoever has attended longest. */
  startedOn?: string | null;
}

/** Hidden rows: Recently Withdrawn, Chose Not To Enroll, Zapier Misfire, Hidden by Coach, placeholder, DEPRECATED. */
export function isVisible(row: Pick<SortableRow, 'attendanceDetail'>): boolean {
  return resolveDetail(row.attendanceDetail).treatment !== 'hide';
}

export function isStaff(row: Pick<SortableRow, 'role'>): boolean {
  return row.role !== 'student';
}

function staffKey(row: SortableRow): string {
  return displayName(row.studentName, row.role).toLowerCase();
}

function firstNameKey(row: SortableRow): string {
  const f = (row.firstName ?? '').trim() || row.studentName.trim().split(/\s+/)[0] || '';
  return f.toLowerCase();
}

/** v1.9.0: names compared without a leading "Coach " and case. */
function plainName(name: string): string {
  return name.replace(/^\s*coach\s+/i, '').trim().toLowerCase();
}

/** The configured Head Coach (Gabe): ALWAYS the first card, whatever role today's row carries. */
/** v1.14: the config start date for a time-clock staff member (Gabe: August 2018), matched by name. */
export function configuredStaffStart(studentName: string | null | undefined): string | null {
  if (!studentName) return null;
  return gymConfig.timeTracking.timeClockStaff.find((s) => plainName(s.name) === plainName(studentName))?.startedOn ?? null;
}

function isConfiguredHeadCoach(row: SortableRow): boolean {
  const heads = gymConfig.timeTracking.timeClockStaff.filter((s) => s.role === 'Head Coach').map((s) => plainName(s.name));
  return heads.includes(plainName(row.studentName));
}

/** Staff order inside a role: the config's staff order (Gabe, Milo, Thea), then everyone else by name. */
function staffOrder(row: SortableRow): number {
  const i = gymConfig.timeTracking.timeClockStaff.findIndex((s) => plainName(s.name) === plainName(row.studentName));
  return i < 0 ? 999 : i;
}

/** v1.9.0: a Trial card (the TRIAL badge or a "Trial…" detail), sorted right after the staff. */
export function isTrialRow(row: Pick<SortableRow, 'attendanceDetail'>): boolean {
  const r = resolveDetail(row.attendanceDetail);
  if (r.badge?.label === 'TRIAL') return true;
  return /^\s*trial\b/i.test(row.attendanceDetail ?? '');
}

/**
 * 0 head coach, 1 coach, 2 assistant, 3 junior assistant, 4 trial, 5 everyone else.
 * v1.12.0 (Gabe t266u): after the coaches and assistants everyone was alphabetical.
 * v1.12.8 (Gabe t289u, 19 Nov 2026: "trials should be at the very top, just after coaches and assistants"):
 * trials are their own group again, right after the staff; inside each group the order is unchanged
 * (staff in config order, trials and everyone else alphabetical by first name).
 */
export function sortGroup(row: SortableRow): number {
  if (isConfiguredHeadCoach(row) && row.role !== 'student') return 0;
  if (row.role !== 'student') return ROLE_ORDER.indexOf(row.role);
  if (isConfiguredHeadCoach(row)) return 0; // Gabe on a student-type row still leads the grid
  if (isTrialRow(row)) return 4;
  return 5;
}

/**
 * v1.12.0 (Gabe t266u, 18 Nov 2026): Head Coach Gabe first, then Coaches, Assistants, Junior Assistants (config staff
 * order), then everyone else ALPHABETICAL by first name (then full name) — not by rank any more.
 * (v1.9.0-v1.11.3: trials after staff, then students by rank, tenure, name.)
 */
export function compareRows(a: SortableRow, b: SortableRow): number {
  const ga = sortGroup(a);
  const gb = sortGroup(b);
  if (ga !== gb) return ga - gb;
  if (ga < 4) return staffOrder(a) - staffOrder(b) || staffKey(a).localeCompare(staffKey(b));
  return (
    firstNameKey(a).localeCompare(firstNameKey(b)) ||
    a.studentName.toLowerCase().localeCompare(b.studentName.toLowerCase())
  );
}

/** v1.12.0 (Gabe t266u): the configured Head Coach (Gabe / Coach Gabe) is labelled "Head Coach" on his card. */
export function isHeadCoachRow(row: Pick<SortableRow, 'studentName'>): boolean {
  return isConfiguredHeadCoach(row as SortableRow);
}

/** One grid, staff first. */
export function sortedRoster<T extends SortableRow>(rows: T[]): T[] {
  return dedupeRows(rows.filter(isVisible)).sort(compareRows);
}

type DedupeRow = SortableRow & { id?: string; studentId?: string | null; classId?: string; date?: string; absent?: boolean };

/** Which card wins when one student has several visible rows for the same class and date. */
function rowStrength(r: DedupeRow): number {
  // Marked rows win; otherwise the first row stays (no swapping cards when one is un-marked).
  return r.present ? 2 : r.absent ? 1 : 0;
}

/**
 * v1.7.8: one card per student per class per date. When duplicate attendance rows exist
 * (e.g. the booking zap made three), keep the marked / Regular one (else the first) and hide the rest from
 * the grid and the counts. Nothing is deleted; the Coach view flags the duplicates.
 */
export function dedupeRows<T extends SortableRow>(rows: T[]): T[] {
  const best = new Map<string, T>();
  const order: string[] = [];
  const out: T[] = [];
  for (const r of rows) {
    const d = r as unknown as DedupeRow;
    // Staff cards are never merged (an assistant can also have a student row in the same class).
    if (!d.studentId || d.role !== 'student') {
      out.push(r);
      continue;
    }
    const key = `${d.studentId}|${d.classId ?? ''}|${d.date ?? ''}`;
    const cur = best.get(key);
    if (!cur) {
      best.set(key, r);
      order.push(key);
    } else if (rowStrength(d) > rowStrength(cur as unknown as DedupeRow)) {
      best.set(key, r);
    }
  }
  return [...out, ...order.map((k) => best.get(k)!)];
}

/** v1.7.8: the other visible rows for the same student, class and date (for the Coach view flag). */
export function duplicateRowsOf<T extends SortableRow & { id: string; studentId?: string | null; classId?: string; date?: string }>(row: T, all: T[]): T[] {
  if (!row.studentId) return [];
  if (row.role !== 'student') return [];
  return all.filter((r) => r.id !== row.id && r.role === 'student' && r.studentId === row.studentId && r.classId === row.classId && r.date === row.date && isVisible(r));
}

/** Header count: marked student cards / visible student cards (staff excluded). */
export function presentCount<T extends SortableRow>(rows: T[]): { present: number; total: number } {
  const students = sortedRoster(rows).filter((r) => r.role === 'student');
  return { present: students.filter((r) => r.present).length, total: students.length };
}

/**
 * Card badge. Staff get their role badge (HEAD COACH / COACH / ASSISTANT).
 * Students get the attendance_detail badge, except a staff-type detail on
 * someone shown as a student (role override), which gets no badge.
 */
export function cardBadge(row: Pick<SortableRow, 'role' | 'attendanceDetail'> & { studentName?: string }): BadgeStyle | null {
  // v1.12.0 (Gabe t266u): Gabe is "Head Coach" whatever role today's row carries (Coach, Assisting, or none).
  if (row.studentName && isConfiguredHeadCoach(row as SortableRow)) return ROLE_BADGES.head_coach;
  if (row.role !== 'student') return ROLE_BADGES[row.role];
  const r = resolveDetail(row.attendanceDetail);
  if (r.staff) return null;
  return r.treatment === 'badge' && r.badge ? r.badge : null;
}

export interface CountSource {
  role: RosterRole;
  attendanceDetail: string | null;
  presents60ThisEnrollment: number | null;
  presents60AnyClass: number | null;
}

/**
 * The 60-day number on a roster card. Always a number (0 included).
 * Regular students: this enrollment. Make-up / Trial / Drop-in and staff: all classes.
 * A row with no linked enrollment falls back to all classes.
 */
export function rosterCount(r: CountSource): { value: number; scope: 'thisEnrollment' | 'anyClass' } {
  if (r.role !== 'student' || usesAnyClassCount(r.attendanceDetail) || r.presents60ThisEnrollment === null) {
    return { value: r.presents60AnyClass ?? 0, scope: 'anyClass' };
  }
  return { value: r.presents60ThisEnrollment ?? 0, scope: 'thisEnrollment' };
}

/**
 * v1.7.4: the 60-day number the card SHOWS. Same choice of count as rosterCount, but a count the
 * proxy could not read stays null (the card shows a greyed "—"), never a made-up 0.
 */
export function rosterCountShown(r: CountSource): { value: number | null; scope: 'thisEnrollment' | 'anyClass' } {
  const c = rosterCount(r);
  if (c.scope === 'anyClass') return { value: r.presents60AnyClass, scope: 'anyClass' };
  return { value: r.presents60ThisEnrollment, scope: 'thisEnrollment' };
}

/**
 * v1.8.1: outside Coach mode (Student view) every student card shows the total classes
 * attended in the last 60 days across ALL classes (presents_last_60_days_for_any_class, make-ups included),
 * always, 0 included. A count the proxy could not read stays a greyed "—". Coach mode keeps rosterCountShown.
 */
export function studentViewCount(r: CountSource): { value: number | null; scope: 'thisEnrollment' | 'anyClass' } {
  if (r.role !== 'student') return rosterCountShown(r);
  return { value: r.presents60AnyClass, scope: 'anyClass' };
}

/** Sort key for tabs, from a label like "3:10 Mini Ninjas". 1–7 o'clock is read as PM. */
export function classTimeMinutes(label: string): number {
  // "4:00 Samurai Squad", "4:00 pm", or (v1.5.3, Airtable class simple names) "#01_Mon_3pm" / "Mon 4:30pm".
  // v1.10.2 (old-iPad incident 18 Nov 2026): NO regex lookbehind here. Safari before 16.4 can't compile (?<!…), the
  // bundler turned it into new RegExp(...), and old iPads threw "SyntaxError" the first time a label had no colon
  // ("…_3pm"), which killed the whole roster. (?:^|\D) is the same rule ("not right after a digit") for every Safari.
  const m = /(\d{1,2}):(\d{2})\s*(am|pm)?/i.exec(label) ?? /(?:^|\D)(\d{1,2})()\s*(am|pm)(?![a-z])/i.exec(label);
  if (!m) return 24 * 60;
  let h = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  const ap = m[3]?.toLowerCase();
  if (ap === 'pm' && h < 12) h += 12;
  else if (ap === 'am' && h === 12) h = 0;
  else if (!ap && h >= 1 && h <= 7) h += 12;
  return h * 60 + min;
}

/**
 * Which class tab the roster opens on: today's next
 * upcoming class by the current time. The class in progress counts until it ends; after
 * the last class, the last class of the day; no classes → null (the caller keeps what it
 * had). `startMs(label)` turns a class label into that day's start time.
 */
export function upcomingClassId(
  classes: { id: string; label: string; ageGroup?: string | null }[],
  nowMs: number,
  startMsOf: (label: string) => number,
  defaultClassMinutes: number,
): string | null {
  if (!classes.length) return null;
  const timed = classes
    .map((c, i) => {
      const start = startMsOf(c.label);
      const minutes = Number(/(\d+)\s*minute/i.exec(c.ageGroup ?? '')?.[1] ?? defaultClassMinutes);
      return { id: c.id, i, start, end: start + minutes * 60_000 };
    })
    .sort((a, b) => a.start - b.start || a.i - b.i);
  return (timed.find((c) => c.end > nowMs) ?? timed[timed.length - 1]).id;
}

/**
 * v1.14.136 (CALAHR on TEST 1.14.128, item 4: Gabe's details said "Attending for 9 months (since Feb 2026)" while his card said
 * "Member since 2018"): the ONE start date for "Member since", used by the roster card and every details view. Staff and the head
 * coach use the configured staff start (Gabe: Aug 2018); everyone else the roster's start date; the details' own read is only a
 * fallback when the roster has none.
 */
export function tenureStartFor(row: { role: string; studentName: string; startedOn?: string | null }, fallback?: string | null): string | null {
  const configured = row.role !== 'student' || isHeadCoachRow(row) ? configuredStaffStart(row.studentName) : null;
  return configured ?? (row.startedOn ? String(row.startedOn).slice(0, 10) : null) ?? (fallback ? String(fallback).slice(0, 10) : null);
}
