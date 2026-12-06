// Staff time tracking. Pure
// functions only: no IndexedDB, no timers, no Date.now(). Callers pass the time
// in, so tests can run a whole night (login window, clock in, auto clock-out,
// admin edit, CSV) in milliseconds.
//
// CSV columns follow the time entry record fields.
import type { TimeTrackingConfig } from '../config/gymConfig';
import { addDays, dateInTz, formatClockTime, STUDIO_TZ, toZonedIso, zonedTimeToMs } from './dates';

export type StaffRole = 'Head Coach' | 'Coach' | 'Assistant';
export type ClockOutMethod = 'manual' | 'auto_end_of_night' | 'admin_edit';
export type PayrollStatus = 'open' | 'exported' | 'paid';

/**
 * One line of an entry's edit history (v1.4). Staff set their own times (trusted, no
 * approval), so the record keeps what was changed, by whom, and when.
 */
export interface EditHistoryItem {
  /** When the change was made (ISO with offset). */
  at: string;
  /** "Coach Gabe" for a person's own change, "Admin" for the Admin PIN. */
  by: string;
  kind: 'self_clock_in' | 'self_clock_out' | 'self_correction' | 'admin_edit' | 'admin_added';
  field: 'clock_in_at' | 'clock_out_at' | 'entry';
  /** Value before (for self_clock_in / self_clock_out: the real tap time). */
  from: string | null;
  to: string | null;
  note: string | null;
}

/** Staff time entry. Times are ISO 8601 with the studio's offset ("2026-11-13T15:41:00-10:00"). */
export interface TimeEntry {
  entry_id: string;
  gym_id: string;
  /** Students record id of the staff member (staff live in Students). */
  staff_id: string;
  staff_name: string;
  role: StaffRole;
  /** Hawaii local date of the clock-in, YYYY-MM-DD. */
  date: string;
  /** The time that counts for pay. Staff can set it (v1.4): "arrived 2:15, tapped at 2:45". */
  clock_in_at: string;
  /** When the clock-in was really tapped on the iPad (null for an entry an admin added). */
  clock_in_tapped_at: string | null;
  clock_out_at: string | null;
  /** When the clock-out was really tapped (null while open, and for auto clock-outs). */
  clock_out_tapped_at: string | null;
  clock_out_method: ClockOutMethod | null;
  duration_minutes: number | null;
  /** Class record ids whose time overlaps the shift. */
  classes_covered: string[];
  device_id: string;
  /** Last time the app was seen open on this iPad while the entry was open (for the admin's review). */
  last_seen_at: string | null;
  needs_review: boolean;
  edited_by: string | null;
  edit_reason: string | null;
  /** Every time someone set a time that differs from the tap, or changed a time later (v1.4). */
  edit_history: EditHistoryItem[];
  /** Calendar month, "2026-11". */
  pay_period: string;
  payroll_status: PayrollStatus;
  created_at: string;
  updated_at: string;
}

/** CSV and payroll columns. */
export const TIME_ENTRY_COLUMNS = [
  'entry_id',
  'gym_id',
  'staff_id',
  'staff_name',
  'role',
  'date',
  'clock_in_at',
  'clock_in_tapped_at',
  'clock_out_at',
  'clock_out_tapped_at',
  'clock_out_method',
  'duration_minutes',
  'classes_covered',
  'device_id',
  'last_seen_at',
  'needs_review',
  'edited_by',
  'edit_reason',
  'edit_history',
  'pay_period',
  'payroll_status',
  'created_at',
  'updated_at',
] as const satisfies readonly (keyof TimeEntry)[];

/**
 * CSV columns: the record fields, plus `duration_hours` right after `duration_minutes`.
 * Staff are paid by the hour (Gabe, v1.4), so the export carries decimal hours as well.
 */
export const CSV_COLUMNS: readonly string[] = TIME_ENTRY_COLUMNS.flatMap((c) => (c === 'duration_minutes' ? [c, 'duration_hours'] : [c]));

/** Decimal hours to 2 places (no payroll rounding rule is applied; that is still open). */
export function hoursFromMinutes(minutes: number | null): number | null {
  return minutes == null ? null : Math.round((minutes / 60) * 100) / 100;
}

export const AUTO_METHODS: ClockOutMethod[] = ['auto_end_of_night'];

/** One of the gym's `timeClockStaff` (config), resolved to a Students record for a date. */
export interface StaffMember {
  staffId: string;
  /** Config key ("gabe"). */
  key: string;
  /** "Gabe". */
  name: string;
  firstName: string;
  /** What the icon and gate say: "Coach Gabe", "Thea". */
  label: string;
  role: StaffRole;
  photoUrl: string | null;
  /** On one of that day's class rosters (from their enrollments). */
  scheduled: boolean;
  classIds: string[];
}

export interface ScheduledClass {
  classId: string;
  label: string;
  startAt: string;
  endAt: string;
}

/** The time-clock staff for a date, and that date's classes (login window, auto clock-out, classes_covered). */
export interface CoachSchedule {
  gymId: string;
  date: string;
  staff: StaffMember[];
  classes: ScheduledClass[];
}

const ms = (iso: string) => Date.parse(iso);
const MIN = 60_000;

/** Calendar month, 1st to last day. */
export function payPeriod(date: string): string {
  return date.slice(0, 7);
}

export function durationMinutes(clockInAt: string, clockOutAt: string): number {
  return Math.max(0, Math.round((ms(clockOutAt) - ms(clockInAt)) / MIN));
}

/** "2 h 14 min", "45 min". */
export function formatDuration(minutes: number | null): string {
  if (minutes == null) return '';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * Class ids whose time overlaps the shift [in, out) by at least `minOverlapMinutes`
 * (gym config; default 1 = any overlap). Stops a clock-out at 5:06 from "covering" a 5:05 class.
 */
export function classesCovered(inMs: number, outMs: number, classes: ScheduledClass[], minOverlapMinutes = 1): string[] {
  const need = Math.max(1, minOverlapMinutes) * MIN;
  return classes
    .filter((c) => Math.min(ms(c.endAt), outMs) - Math.max(ms(c.startAt), inMs) >= need)
    .map((c) => c.classId);
}

/** When the day's last class ends, or null when the date has no classes. */
export function lastClassEndMs(schedule: Pick<CoachSchedule, 'classes'> | null | undefined): number | null {
  if (!schedule || !schedule.classes.length) return null;
  return Math.max(...schedule.classes.map((c) => ms(c.endAt)));
}

/** Midnight at the end of a local date. */
export function endOfDayMs(date: string, tz: string = STUDIO_TZ): number {
  return zonedTimeToMs(addDays(date, 1), '00:00', tz);
}

const sameMinute = (a: number, b: number) => Math.floor(a / MIN) === Math.floor(b / MIN);

/**
 * Sanity limits for a time a staff member sets for themselves (v1.4): no future times,
 * same day only, clock-out after clock-in. Anything else goes to an admin.
 */
export function checkSelfTime(args: { kind: 'in' | 'out'; atMs: number; nowMs: number; clockInMs?: number; tz?: string }): void {
  const tz = args.tz ?? STUDIO_TZ;
  if (args.atMs > args.nowMs) throw new TimeEditError('That time is in the future.');
  if (dateInTz(args.atMs, tz) !== dateInTz(args.nowMs, tz)) throw new TimeEditError('Only today’s times can be set here. Ask an admin to fix other days.');
  if (args.kind === 'out' && args.clockInMs != null && args.atMs <= args.clockInMs) throw new TimeEditError('Clock-out must be after clock-in.');
}

function historyItem(kind: EditHistoryItem['kind'], field: EditHistoryItem['field'], by: string, atMs: number, fromMs: number | null, toMs: number | null, note: string | null, tz: string): EditHistoryItem {
  return { at: toZonedIso(atMs, tz), by, kind, field, from: fromMs == null ? null : toZonedIso(fromMs, tz), to: toMs == null ? null : toZonedIso(toMs, tz), note };
}

/**
 * Clock in. `nowMs` is the real tap; `atMs` is the time the person set on the time control
 * (defaults to now). If they differ, clock_in_at takes the entered time, clock_in_tapped_at
 * keeps the tap, and the difference goes into the edit history. Throws TimeEditError when
 * the entered time breaks the sanity limits.
 */
export function clockIn(args: {
  entryId: string;
  gymId: string;
  staff: Pick<StaffMember, 'staffId' | 'name' | 'role'>;
  deviceId: string;
  nowMs: number;
  atMs?: number;
  /** Who is clocking in, for the history ("Coach Gabe"). Defaults to the staff name. */
  by?: string;
  tz?: string;
}): TimeEntry {
  const tz = args.tz ?? STUDIO_TZ;
  const adjusted = args.atMs != null && !sameMinute(args.atMs, args.nowMs);
  const inMs = adjusted ? args.atMs! : args.nowMs;
  if (adjusted) checkSelfTime({ kind: 'in', atMs: inMs, nowMs: args.nowMs, tz });
  const tapped = toZonedIso(args.nowMs, tz);
  const date = dateInTz(inMs, tz);
  return {
    entry_id: args.entryId,
    gym_id: args.gymId,
    staff_id: args.staff.staffId,
    staff_name: args.staff.name,
    role: args.staff.role,
    date,
    clock_in_at: toZonedIso(inMs, tz),
    clock_in_tapped_at: tapped,
    clock_out_at: null,
    clock_out_tapped_at: null,
    clock_out_method: null,
    duration_minutes: null,
    classes_covered: [],
    device_id: args.deviceId,
    last_seen_at: tapped,
    needs_review: false,
    edited_by: null,
    edit_reason: null,
    edit_history: adjusted ? [historyItem('self_clock_in', 'clock_in_at', args.by ?? args.staff.name, args.nowMs, args.nowMs, inMs, null, tz)] : [],
    pay_period: payPeriod(date),
    payroll_status: 'open',
    created_at: tapped,
    updated_at: tapped,
  };
}

/** Close an open entry. Auto clock-outs are flagged needs_review so the admin checks them before payroll. */
export function closeEntry(
  entry: TimeEntry,
  atMs: number,
  method: ClockOutMethod,
  nowMs: number,
  classes: ScheduledClass[],
  opts: { tz?: string; minOverlapMinutes?: number } = {},
): TimeEntry {
  const tz = opts.tz ?? STUDIO_TZ;
  const inMs = ms(entry.clock_in_at);
  const outMs = Math.max(atMs, inMs);
  const out = toZonedIso(outMs, tz);
  return {
    ...entry,
    clock_out_at: out,
    // A manual clock-out is a real tap at `nowMs`; an auto clock-out has no tap.
    clock_out_tapped_at: method === 'manual' ? toZonedIso(nowMs, tz) : null,
    clock_out_method: method,
    duration_minutes: durationMinutes(entry.clock_in_at, out),
    classes_covered: classesCovered(inMs, outMs, classes, opts.minOverlapMinutes),
    needs_review: entry.needs_review || AUTO_METHODS.includes(method),
    updated_at: toZonedIso(nowMs, tz),
  };
}

/**
 * A person clocks out. `nowMs` is the real tap; `atMs` is the time they set (defaults to
 * now). If they differ, the entered time counts, the tap is kept, and the difference is
 * logged. Throws TimeEditError when the entered time breaks the sanity limits.
 */
export function clockOutSelf(
  entry: TimeEntry,
  args: { nowMs: number; atMs?: number; by?: string },
  classes: ScheduledClass[],
  opts: { tz?: string; minOverlapMinutes?: number } = {},
): TimeEntry {
  const tz = opts.tz ?? STUDIO_TZ;
  const adjusted = args.atMs != null && !sameMinute(args.atMs, args.nowMs);
  const outMs = adjusted ? args.atMs! : args.nowMs;
  // A plain clock-out "now" is always allowed; only an adjusted time is checked.
  if (adjusted) checkSelfTime({ kind: 'out', atMs: outMs, nowMs: args.nowMs, clockInMs: ms(entry.clock_in_at), tz });
  const closed = closeEntry(entry, outMs, 'manual', args.nowMs, classes, opts);
  if (!adjusted) return closed;
  return {
    ...closed,
    edit_history: [...(entry.edit_history ?? []), historyItem('self_clock_out', 'clock_out_at', args.by ?? entry.staff_name, args.nowMs, args.nowMs, outMs, null, tz)],
  };
}

/**
 * A person corrects their own entry later, with their personal PIN (v1.4). Trusted, no
 * approval. Allowed on their own open or same-day entry only, within the sanity limits;
 * anything else goes to an admin. The tap times never change. An open entry stays open
 * (clockOutMs null); a closed one can have both times corrected.
 */
export function selfCorrectEntry(
  entry: TimeEntry,
  edit: { clockInMs: number; clockOutMs: number | null; by?: string },
  nowMs: number,
  /** That date's classes; null = unknown here, so keep the entry's classes_covered. */
  classes: ScheduledClass[] | null,
  cfg: Partial<Pick<TimeTrackingConfig, 'minClassOverlapMinutes'>> = {},
  tz: string = STUDIO_TZ,
): TimeEntry {
  if (entry.date !== dateInTz(nowMs, tz)) throw new TimeEditError('Only today’s entry can be corrected here. Ask an admin to fix other days.');
  if (!entry.clock_out_at && edit.clockOutMs != null) throw new TimeEditError('This entry is still open. Clock out to set the end time.');
  if (entry.clock_out_at && edit.clockOutMs == null) throw new TimeEditError('Enter a clock-out time.');
  const by = edit.by ?? entry.staff_name;
  const oldIn = ms(entry.clock_in_at);
  const oldOut = entry.clock_out_at ? ms(entry.clock_out_at) : null;
  const inChanged = !sameMinute(edit.clockInMs, oldIn);
  const outChanged = edit.clockOutMs != null && oldOut != null && !sameMinute(edit.clockOutMs, oldOut);
  if (!inChanged && !outChanged) return entry;
  const inMs = inChanged ? edit.clockInMs : oldIn;
  const outMs = outChanged ? edit.clockOutMs! : oldOut;
  checkSelfTime({ kind: 'in', atMs: inMs, nowMs, tz });
  if (outMs != null) checkSelfTime({ kind: 'out', atMs: outMs, nowMs, clockInMs: inMs, tz });
  const history = [...(entry.edit_history ?? [])];
  if (inChanged) history.push(historyItem('self_correction', 'clock_in_at', by, nowMs, oldIn, inMs, null, tz));
  if (outChanged) history.push(historyItem('self_correction', 'clock_out_at', by, nowMs, oldOut, outMs, null, tz));
  const clockInIso = toZonedIso(inMs, tz);
  const clockOutIso = outMs != null ? toZonedIso(outMs, tz) : null;
  return {
    ...entry,
    clock_in_at: clockInIso,
    clock_out_at: clockOutIso,
    // The person set the end time themselves, so it is no longer an auto / admin time.
    clock_out_method: outChanged ? 'manual' : entry.clock_out_method,
    duration_minutes: clockOutIso ? durationMinutes(clockInIso, clockOutIso) : null,
    classes_covered: outMs == null ? [] : classes ? classesCovered(inMs, outMs, classes, cfg.minClassOverlapMinutes) : entry.classes_covered,
    edit_history: history,
    updated_at: toZonedIso(nowMs, tz),
  };
}

/** Heartbeat: the app is open, so record last_seen_at on an open entry (not an edit, so updated_at stays). */
export function touchLastSeen(entry: TimeEntry, nowMs: number, tz: string = STUDIO_TZ): TimeEntry {
  return entry.clock_out_at ? entry : { ...entry, last_seen_at: toZonedIso(nowMs, tz) };
}

// ---------- who is in ----------

/**
 * in       = has an open entry
 * out      = clocked out on purpose (manual or admin edit): not missing
 * auto_out = closed by the auto clock-out: missing again if they come back that day
 * never    = no entry today
 */
export type StaffClockStatus = 'in' | 'out' | 'auto_out' | 'never';

export interface StaffState {
  staff: StaffMember;
  status: StaffClockStatus;
  /** The open entry, else the latest entry today. */
  entry: TimeEntry | null;
}

export function staffStates(schedule: CoachSchedule | null, entries: TimeEntry[]): StaffState[] {
  if (!schedule) return [];
  return schedule.staff.map((staff) => {
    const mine = entries
      .filter((e) => e.staff_id === staff.staffId && e.date === schedule.date)
      .sort((a, b) => ms(a.clock_in_at) - ms(b.clock_in_at));
    const open = mine.find((e) => !e.clock_out_at) ?? null;
    if (open) return { staff, status: 'in', entry: open };
    const last = mine[mine.length - 1] ?? null;
    if (!last) return { staff, status: 'never', entry: null };
    const auto = last.clock_out_method != null && AUTO_METHODS.includes(last.clock_out_method);
    return { staff, status: auto ? 'auto_out' : 'out', entry: last };
  });
}

// ---------- the login window and the gate ----------

/** A stretch of time when the login screen may show: the N minutes before each class start, merged. */
export interface LoginWindow {
  /** Stable id (the window's start, ISO), used to remember an X dismissal. */
  id: string;
  startMs: number;
  endMs: number;
}

/**
 * The login screen only shows in the `windowMinutes` (default 120) before a
 * class starts. Overlapping windows (3:10, 4:00, 5:05 classes) merge into one, so dismissing it
 * once keeps it away until the next separate window (e.g. a morning class and an evening class).
 */
export function loginWindows(classes: ScheduledClass[], windowMinutes: number, tz: string = STUDIO_TZ): LoginWindow[] {
  const spans = classes
    .map((c) => ({ s: ms(c.startAt) - windowMinutes * MIN, e: ms(c.startAt) }))
    .sort((a, b) => a.s - b.s);
  const merged: { s: number; e: number }[] = [];
  for (const sp of spans) {
    const last = merged[merged.length - 1];
    if (last && sp.s <= last.e) last.e = Math.max(last.e, sp.e);
    else merged.push({ ...sp });
  }
  return merged.map((m) => ({ id: toZonedIso(m.s, tz), startMs: m.s, endMs: m.e }));
}

export function windowAt(windows: LoginWindow[], nowMs: number): LoginWindow | null {
  return windows.find((w) => nowMs >= w.startMs && nowMs < w.endMs) ?? null;
}

/** "Near class time": from `windowMinutes` before a class starts until it ends. Missing staff icons pulse then. */
export function nearClassTime(classes: ScheduledClass[], nowMs: number, windowMinutes: number): boolean {
  return classes.some((c) => nowMs >= ms(c.startAt) - windowMinutes * MIN && nowMs < ms(c.endAt));
}

export interface GateState {
  /** Staff on today's classes who have not clocked in (or were auto clocked out). */
  missing: StaffMember[];
  inCount: number;
  /** The login window we are in right now, if any. */
  window: LoginWindow | null;
  /** Someone tapped X during this window. */
  dismissed: boolean;
  /** The full-screen "Coach login suggested" screen is up. */
  show: boolean;
  /** Missing staff icons pulse. */
  nearClassTime: boolean;
}

export function gateState(
  states: StaffState[],
  opts: { nowMs: number; classes: ScheduledClass[]; windowMinutes: number; dismissedWindowIds: string[] },
): GateState {
  const missing = states.filter((s) => s.staff.scheduled && (s.status === 'never' || s.status === 'auto_out')).map((s) => s.staff);
  const inCount = states.filter((s) => s.status === 'in').length;
  const window = windowAt(loginWindows(opts.classes, opts.windowMinutes), opts.nowMs);
  const dismissed = !!window && opts.dismissedWindowIds.includes(window.id);
  return {
    missing,
    inCount,
    window,
    dismissed,
    show: !!window && !dismissed && missing.length > 0,
    nearClassTime: nearClassTime(opts.classes, opts.nowMs, opts.windowMinutes),
  };
}

/**
 * v1.5.1-dev: sign-in -> Clock In Suggested -> Student check-in. Right after a sign-in the
 * screen is shown first (even outside the pre-class window or after an earlier X), as long as
 * someone scheduled today is not clocked in. It closes when dismissed or when everyone is in.
 */
export function clockInScreenShows(g: Pick<GateState, 'show' | 'missing'>, signInPending: boolean): boolean {
  return g.show || (signInPending && g.missing.length > 0);
}

// ---------- auto clock-out ----------

export interface AutoClose {
  entryId: string;
  atMs: number;
  method: 'auto_end_of_night';
}

/**
 * An entry still open `afterMinutes` (120) after the day's last class ends is
 * closed at last class end + `atPlusMinutes` (15), method auto_end_of_night, needs_review.
 * Checked on a timer and on launch, so a closed iPad is caught when it reopens.
 *
 * `lastClassEndFor(date)`: ms, or null when that date has no classes, or undefined when the
 * schedule isn't known yet (the entry is skipped until it is).
 * Hours are never invented: if the close time would be before the clock-in (a clock-in after
 * classes, or a day with no classes, which closes at midnight), the entry closes at its own
 * clock-in time (0 minutes) and the admin fixes it.
 */
export function planAutoClose(args: {
  entries: TimeEntry[];
  nowMs: number;
  lastClassEndFor: (date: string) => number | null | undefined;
  cfg: Pick<TimeTrackingConfig, 'autoClockOutAfterLastClassMinutes' | 'autoClockOutAtLastClassEndPlusMinutes'>;
  tz?: string;
}): AutoClose[] {
  const out: AutoClose[] = [];
  for (const e of args.entries) {
    if (e.clock_out_at) continue;
    const lastEnd = args.lastClassEndFor(e.date);
    if (lastEnd === undefined) continue;
    const inMs = ms(e.clock_in_at);
    const trigger = lastEnd != null ? lastEnd + args.cfg.autoClockOutAfterLastClassMinutes * MIN : endOfDayMs(e.date, args.tz);
    const at = lastEnd != null ? lastEnd + args.cfg.autoClockOutAtLastClassEndPlusMinutes * MIN : inMs;
    if (args.nowMs < trigger) continue;
    out.push({ entryId: e.entry_id, atMs: Math.max(at, inMs), method: 'auto_end_of_night' });
  }
  return out;
}

// ---------- admin edit ----------

export class TimeEditError extends Error {}

/** "3:40 pm–6:20 pm, auto_end_of_night": what an entry said before an admin changed it. */
export function describeTimes(entry: Pick<TimeEntry, 'clock_in_at' | 'clock_out_at' | 'clock_out_method'>, tz: string = STUDIO_TZ): string {
  const t = (iso: string) => formatClockTime(ms(iso), tz);
  const span = entry.clock_out_at ? `${t(entry.clock_in_at)}–${t(entry.clock_out_at)}` : `${t(entry.clock_in_at)}–open`;
  return entry.clock_out_method ? `${span}, ${entry.clock_out_method}` : span;
}

/**
 * Admin fix before payroll. A reason is required. Changing a time sets the method to
 * admin_edit; confirming an auto time unchanged keeps the method. Either way the admin
 * has reviewed it, so needs_review clears.
 * Audit trail (best judgment, within the §16 fields): when times change, the old times
 * are kept at the end of edit_reason, e.g. "Left at 6:10 [was 3:40 pm–6:20 pm, auto_end_of_night]".
 */
export function adminEditEntry(
  entry: TimeEntry,
  edit: { clockInMs: number; clockOutMs: number | null; reason: string; editor: string },
  nowMs: number,
  /** That date's classes; null = unknown here, so keep the entry's classes_covered. */
  classes: ScheduledClass[] | null,
  cfg: Partial<Pick<TimeTrackingConfig, 'minClassOverlapMinutes'>> = {},
  tz: string = STUDIO_TZ,
): TimeEntry {
  const reason = edit.reason.trim();
  if (!reason) throw new TimeEditError('A reason is required to change a time entry.');
  if (edit.clockOutMs != null && edit.clockOutMs <= edit.clockInMs) throw new TimeEditError('Clock-out must be after clock-in.');
  const clockIn = toZonedIso(edit.clockInMs, tz);
  const clockOut = edit.clockOutMs != null ? toZonedIso(edit.clockOutMs, tz) : null;
  const date = dateInTz(edit.clockInMs, tz);
  const timesChanged = clockIn !== entry.clock_in_at || clockOut !== entry.clock_out_at;
  const was = timesChanged ? ` [was ${describeTimes(entry, tz)}]` : '';
  const history = [...(entry.edit_history ?? [])];
  const oldOutMs = entry.clock_out_at ? ms(entry.clock_out_at) : null;
  if (clockIn !== entry.clock_in_at) history.push(historyItem('admin_edit', 'clock_in_at', edit.editor, nowMs, ms(entry.clock_in_at), edit.clockInMs, reason, tz));
  if (clockOut !== entry.clock_out_at) history.push(historyItem('admin_edit', 'clock_out_at', edit.editor, nowMs, oldOutMs, edit.clockOutMs, reason, tz));
  if (!timesChanged) history.push(historyItem('admin_edit', 'entry', edit.editor, nowMs, null, null, `${reason} (times confirmed, not changed)`, tz));
  return {
    ...entry,
    date,
    clock_in_at: clockIn,
    clock_out_at: clockOut,
    clock_out_method: clockOut ? (timesChanged || !entry.clock_out_method ? 'admin_edit' : entry.clock_out_method) : null,
    duration_minutes: clockOut ? durationMinutes(clockIn, clockOut) : null,
    classes_covered: !clockOut
      ? []
      : classes
        ? classesCovered(edit.clockInMs, edit.clockOutMs!, classes, cfg.minClassOverlapMinutes)
        : entry.classes_covered,
    needs_review: false,
    edited_by: edit.editor,
    edit_reason: reason + was,
    edit_history: history,
    pay_period: payPeriod(date),
    updated_at: toZonedIso(nowMs, tz),
  };
}

/**
 * Admin adds an entry for someone who forgot to clock in. Both times and a reason are required; method admin_edit, no review needed,
 * last_seen_at empty (the iPad never saw this shift).
 */
export function adminCreateEntry(
  args: {
    entryId: string;
    gymId: string;
    staff: Pick<StaffMember, 'staffId' | 'name' | 'role'>;
    clockInMs: number;
    clockOutMs: number;
    reason: string;
    editor: string;
    deviceId: string;
    nowMs: number;
    /** That date's classes; null = unknown (classes_covered left empty). */
    classes: ScheduledClass[] | null;
  },
  cfg: Partial<Pick<TimeTrackingConfig, 'minClassOverlapMinutes'>> = {},
  tz: string = STUDIO_TZ,
): TimeEntry {
  const reason = args.reason.trim();
  if (!reason) throw new TimeEditError('A reason is required to add a time entry.');
  if (!(args.clockOutMs > args.clockInMs)) throw new TimeEditError('Clock-out must be after clock-in.');
  if (args.clockOutMs > args.nowMs) throw new TimeEditError('Clock-out can’t be in the future.');
  const base = clockIn({ entryId: args.entryId, gymId: args.gymId, staff: args.staff, deviceId: args.deviceId, nowMs: args.clockInMs, tz });
  const now = toZonedIso(args.nowMs, tz);
  const out = toZonedIso(args.clockOutMs, tz);
  return {
    ...base,
    // Nobody tapped: the admin typed both times.
    clock_in_tapped_at: null,
    clock_out_tapped_at: null,
    edit_history: [historyItem('admin_added', 'entry', args.editor, args.nowMs, null, null, reason, tz)],
    clock_out_at: out,
    clock_out_method: 'admin_edit',
    duration_minutes: durationMinutes(base.clock_in_at, out),
    classes_covered: args.classes ? classesCovered(args.clockInMs, args.clockOutMs, args.classes, cfg.minClassOverlapMinutes) : [],
    last_seen_at: null,
    needs_review: false,
    edited_by: args.editor,
    edit_reason: `${reason} [added by admin]`,
    created_at: now,
    updated_at: now,
  };
}

// ---------- CSV ----------

const hm = (iso: string | null, tz: string) => (iso ? formatClockTime(ms(iso), tz) : '—');

/** "Coach Gabe set clock-in to 2:15 pm (tapped 2:45 pm, 30 min earlier)". */
export function describeHistoryItem(h: EditHistoryItem, tz: string = STUDIO_TZ): string {
  const what = h.field === 'clock_in_at' ? 'clock-in' : 'clock-out';
  const diff = h.from && h.to ? Math.round((ms(h.to) - ms(h.from)) / MIN) : 0;
  const delta = diff ? `${formatDuration(Math.abs(diff))} ${diff < 0 ? 'earlier' : 'later'}` : '';
  switch (h.kind) {
    case 'self_clock_in':
    case 'self_clock_out':
      return `${h.by} set ${what} to ${hm(h.to, tz)} (tapped ${hm(h.from, tz)}, ${delta})`;
    case 'self_correction':
      return `${h.by} corrected ${what} from ${hm(h.from, tz)} to ${hm(h.to, tz)} at ${hm(h.at, tz)}`;
    case 'admin_added':
      return `${h.by} added this entry at ${hm(h.at, tz)}: ${h.note ?? ''}`.trim();
    default:
      return h.field === 'entry'
        ? `${h.by} reviewed at ${hm(h.at, tz)}: ${h.note ?? ''}`.trim()
        : `${h.by} changed ${what} from ${hm(h.from, tz)} to ${hm(h.to, tz)} at ${hm(h.at, tz)}: ${h.note ?? ''}`.trim();
  }
}

function csvCell(v: unknown, booleans: [string, string]): string {
  let s: string;
  if (v == null) s = '';
  else if (Array.isArray(v)) s = v.map((x) => (typeof x === 'string' ? x : describeHistoryItem(x as EditHistoryItem))).join(typeof v[0] === 'string' ? ';' : ' | ');
  else if (typeof v === 'boolean') s = v ? booleans[0] : booleans[1];
  else s = String(v);
  // Spreadsheet formula injection guard (a reason typed as "=HYPERLINK(...)").
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * RFC 4180 CSV (CRLF line ends). The header contains the time entry field names and `duration_hours`
 * (decimal hours; pay is by the hour). classes_covered is ";"-joined; edit_history is
 * one readable line per change, joined with " | ".
 */
export function timeEntriesToCsv(entries: TimeEntry[], booleans: [string, string] = ['TRUE', 'FALSE']): string {
  const lines = [CSV_COLUMNS.join(',')];
  for (const e of entries) {
    lines.push(
      CSV_COLUMNS.map((c) =>
        c === 'duration_hours' ? csvCell(hoursFromMinutes(e.duration_minutes)?.toFixed(2) ?? null, booleans) : csvCell(e[c as keyof TimeEntry], booleans),
      ).join(','),
    );
  }
  return lines.join('\r\n') + '\r\n';
}

/** Newest first; merges two lists by entry_id keeping the later updated_at (then the later last_seen_at). */
export function mergeEntries(a: TimeEntry[], b: TimeEntry[]): TimeEntry[] {
  const m = new Map<string, TimeEntry>();
  const seen = (e: TimeEntry) => (e.last_seen_at ? ms(e.last_seen_at) : 0);
  for (const e of [...a, ...b]) {
    const cur = m.get(e.entry_id);
    if (!cur || ms(e.updated_at) > ms(cur.updated_at) || (ms(e.updated_at) === ms(cur.updated_at) && seen(e) >= seen(cur))) m.set(e.entry_id, e);
  }
  return [...m.values()].sort((x, y) => ms(y.clock_in_at) - ms(x.clock_in_at));
}
