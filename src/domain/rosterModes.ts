// Roster modes: Student check-in, Coach, and
// Attendance completed (locked). Pure functions so the timing rules can be unit
// tested; the signals that hold the live state are in src/state/rosterMode.ts.
//
// Rules:
//  - Student check-in opens automatically N minutes (config, 15) before each class
//    start, Hawaii time. At that moment Coach mode ends; the app never switches
//    INTO Coach mode by itself (not at :15 past, not on any clock or OS trigger).
//  - Coach mode is entered from the roster with the coach / studio PIN and covers
//    the whole roster until the next check-in window opens (or the coach locks it).
//  - Attendance Completed locks that class's roster (read-only). A coach can unlock
//    it with the PIN, which puts the roster back in Coach mode.
import { classTimeMinutes } from './roster';
import { addDays, dateInTz, formatClockTime, formatShortDay, zonedTimeToMs } from './dates';

export type RosterMode = 'student' | 'coach' | 'locked';

export interface ModeClass {
  id: string;
  label: string;
}

/** Class start in ms (Hawaii time) from its roster label ("4:00 Samurai Squad"). */
export function classStartMs(date: string, label: string): number {
  const m = classTimeMinutes(label);
  const hh = String(Math.floor(m / 60) % 24).padStart(2, '0');
  const mm = String(m % 60).padStart(2, '0');
  return zonedTimeToMs(date, `${hh}:${mm}`);
}

/** When Student check-in opens for a class: start − minutesBefore. */
export function checkInOpensAtMs(date: string, label: string, minutesBefore: number): number {
  return classStartMs(date, label) - minutesBefore * 60_000;
}

export interface CheckInWindow {
  classId: string;
  opensAtMs: number;
  /** Stable key for "the window that is open now": date + class + open time. */
  key: string;
}

/** All of a date's check-in windows, in time order. */
export function checkInWindows(date: string, classes: ModeClass[], minutesBefore: number): CheckInWindow[] {
  return classes
    .map((c) => {
      const opensAtMs = checkInOpensAtMs(date, c.label, minutesBefore);
      return { classId: c.id, opensAtMs, key: `${date}|${c.id}|${opensAtMs}` };
    })
    .sort((a, b) => a.opensAtMs - b.opensAtMs);
}

/**
 * The window that opened most recently (opensAt ≤ now), or null before the day's
 * first window. Coach mode lasts only while this stays the same window.
 */
export function currentCheckInWindow(date: string, classes: ModeClass[], nowMs: number, minutesBefore: number): CheckInWindow | null {
  let cur: CheckInWindow | null = null;
  for (const w of checkInWindows(date, classes, minutesBefore)) {
    if (w.opensAtMs <= nowMs) cur = w;
  }
  return cur;
}

/** The next window to open after now (for "Check-in opens at 3:55"), or null. */
export function nextCheckInWindow(date: string, classes: ModeClass[], nowMs: number, minutesBefore: number): CheckInWindow | null {
  return checkInWindows(date, classes, minutesBefore).find((w) => w.opensAtMs > nowMs) ?? null;
}

/**
 * v1.5.2-dev: which class an open / sign-in lands on. The current check-in window's class
 * (even when it is locked), else the next one whose check-in is still to come
 * (locked ones skipped); with no next class today it stays on the locked roster.
 * null = no windows today (the caller falls back to v1.4.9's time pick).
 */
export function landingClassId(
  date: string,
  classes: ModeClass[],
  nowMs: number,
  minutesBefore: number,
  locked: ReadonlySet<string>,
): string | null {
  const windows = checkInWindows(date, classes, minutesBefore);
  if (!windows.length) return null;
  const cur = currentCheckInWindow(date, classes, nowMs, minutesBefore);
  // v1.8.5: a completed class stays on screen until the next class's check-in opens, so the
  // current window's class is the landing class even when it is locked.
  if (cur) return cur.classId;
  const start = windows.findIndex((w) => w.opensAtMs > nowMs);
  if (start < 0) return windows[windows.length - 1].classId;
  for (let i = start; i < windows.length; i++) {
    if (!locked.has(classKey(date, windows[i].classId))) return windows[i].classId;
  }
  return windows[start].classId; // everything from here on is completed: show the locked roster
}

/** Marker for "before the first window of the day". */
export const BEFORE_FIRST_WINDOW = 'before-first-window';

export function windowKey(w: CheckInWindow | null, date: string): string {
  return w ? w.key : `${date}|${BEFORE_FIRST_WINDOW}`;
}

export interface ModeInputs {
  /** The class whose roster is on screen. */
  classKey: string;
  /** The check-in window that is open now (windowKey()). */
  currentWindowKey: string;
  /** The window that was open when a coach entered Coach mode (null = not in Coach mode). */
  coachWindowKey: string | null;
  /** Classes whose attendance was completed (locked) on this iPad. */
  lockedClassKeys: ReadonlySet<string>;
}

/**
 * The mode of the roster on screen. Locked wins (that class is completed);
 * otherwise Coach while the coach's window is still the current one; else Student.
 */
export function resolveRosterMode(i: ModeInputs): RosterMode {
  if (i.lockedClassKeys.has(i.classKey)) return 'locked';
  if (i.coachWindowKey && i.coachWindowKey === i.currentWindowKey) return 'coach';
  return 'student';
}

/** Key for one class on one date (locks are per class, per date). */
export function classKey(date: string, classId: string): string {
  return `${date}|${classId}`;
}

/** Present taps are allowed in Student and Coach modes; never when locked. */
export function canTapPresent(mode: RosterMode, opts: { windowOpen: boolean; allowBeforeWindow: boolean }): boolean {
  if (mode === 'locked') return false;
  if (mode === 'coach') return true;
  return opts.windowOpen || opts.allowBeforeWindow;
}

/** What the card gear does in each mode. */
export type GearAction = 'menu-student-or-coach' | 'coach-view' | 'students-view-readonly';

export function gearActionFor(mode: RosterMode): GearAction {
  if (mode === 'coach') return 'coach-view';
  if (mode === 'locked') return 'students-view-readonly';
  return 'menu-student-or-coach';
}

/** Coach-only roster tools (Add student, time clock, Hours, bell, roster-change notices). */
export function showCoachTools(mode: RosterMode | null, hideOutsideCoach: boolean): boolean {
  if (mode === null) return true; // modes are off (not today's roster): v1.4.9 behavior
  return !hideOutsideCoach || mode === 'coach';
}

// ---------- v1.5.3-dev: auto-advance after Attendance Completed, and the midnight unlock ----------

/**
 * When a completed class unlocks by itself: 12:00 AM the same night (Pacific/Honolulu),
 * i.e. the start of the next calendar day. It stays locked for the rest of that day and is
 * editable again the next day through the normal past-class editing (coach PIN).
 */
export function lockUnlocksAtMs(date: string): number {
  return zonedTimeToMs(addDays(date, 1), '00:00');
}

/** "12:00 AM tonight" (the unlock moment, studio time). Adds the day if it is not tonight. */
export function formatUnlockAt(date: string, nowMs: number): string {
  const at = lockUnlocksAtMs(date);
  const time = formatClockTime(at).replace(/ (am|pm)$/, (m) => m.toUpperCase());
  const unlockDay = dateInTz(at);
  const tonight = addDays(dateInTz(nowMs), 1) === unlockDay;
  return tonight ? `${time} tonight` : `${time} ${formatShortDay(unlockDay)}`;
}

/** Locks whose unlock time has passed are dropped (keys are "date|classId"). */
export function pruneExpiredLocks(keys: ReadonlySet<string>, nowMs: number): ReadonlySet<string> {
  const out = new Set<string>();
  for (const k of keys) {
    const date = k.split('|')[0];
    if (/^\d{4}-\d{2}-\d{2}$/.test(date) && lockUnlocksAtMs(date) > nowMs) out.add(k);
  }
  return out;
}

/** The next class slot that day after `classId` (by start time), or null if it was the last. */
export function nextClassAfter(date: string, classes: ModeClass[], classId: string): string | null {
  const sorted = [...classes].sort((a, b) => classStartMs(date, a.label) - classStartMs(date, b.label));
  const i = sorted.findIndex((c) => c.id === classId);
  return i >= 0 && i + 1 < sorted.length ? sorted[i + 1].id : null;
}
