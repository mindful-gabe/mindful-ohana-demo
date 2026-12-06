// Roster modes — live state. Timing rules are pure
// functions in src/domain/rosterModes.ts; settings in src/config/v15.ts.
import { switchHeld } from '../domain/switchTimes';
import { computed, effect, signal } from '@preact/signals';
import type { RosterRow } from '../api';
import { v15 } from '../config/v15';
import { addDays, formatClockTime, STUDIO_TZ } from '../domain/dates';
import {
  canTapPresent,
  classKey,
  classStartMs,
  currentCheckInWindow,
  gearActionFor,
  landingClassId,
  nextCheckInWindow,
  resolveRosterMode,
  showCoachTools,
  windowKey,
  nextClassAfter,
  type RosterMode,
} from '../domain/rosterModes';
import { clock } from '../lib/clock';
import { officeAdminSession } from './adminSession';
import { officeStatus } from './office';
import { reviewerSession } from './review';
import { classTimeMinutes } from '../domain/roster';
import { allCardsMarked, blanksToMarkAbsent } from '../domain/attendanceMark';
import { displayName } from '../domain/roles';
import {
  activeClass,
  activeClassId,
  activeRoster,
  classes,
  classesFor,
  elevation,
  maybeRefreshElevation,
  modeOf,
  gearMenu,
  pinPrompt,
  requestPin,
  route,
  selectedDate,
  setCheckInClassPicker,
  setMark,
  setPresentGuard,
  showToast,
  today,
  togglePresent,
} from './store';

const LOCKS_KEY = 'mima.v15.lockedClasses';

/** Ticks so the mode follows the clock (Student check-in opens on time). */
export const modeNow = signal(clock.now());
/** The check-in window that was open when a coach entered Coach mode. null = not in Coach mode. */
export const coachWindowKey = signal<string | null>(null);
/** Classes (date|classId) whose attendance was completed and locked on this iPad. */
export const lockedClassKeys = signal<ReadonlySet<string>>(loadLocks());

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function loadLocks(): ReadonlySet<string> {
  if (!v15.persistLocksOnThisIpad) return new Set();
  try {
    const raw = storage()?.getItem(LOCKS_KEY);
    const list = raw ? (JSON.parse(raw) as string[]) : [];
    // v1.6.1: locks on past and future dates are kept too (Gabe closes out other days).
    const oldest = addDays(today.value, -v15.keepLocksForDays);
    return new Set(list.filter((k) => typeof k === 'string' && /^\d{4}-\d{2}-\d{2}\|/.test(k) && k.slice(0, 10) >= oldest));
  } catch {
    return new Set();
  }
}

function saveLocks(set: ReadonlySet<string>) {
  if (!v15.persistLocksOnThisIpad) return;
  try {
    storage()?.setItem(LOCKS_KEY, JSON.stringify([...set]));
  } catch {
    /* private mode: locks stay in memory */
  }
}

/** Modes apply to today's roster only (config). Other dates keep the v1.4.9 rules. */
export const modesActive = computed(() => !v15.modesApplyToTodayOnly || selectedDate.value === today.value);

/** Today's classes, once today's roster has loaded. */
const todaysClasses = computed(() => {
  const cf = classesFor.value;
  if (cf && cf.date === today.value) return cf.list;
  return selectedDate.value === today.value ? classes.value : [];
});

/** v1.14.2: today's classes for the 40-minute reminder (src/state/overdue.ts). */
export const todayClassList = computed(() => todaysClasses.value);

export const currentWindow = computed(() =>
  currentCheckInWindow(today.value, todaysClasses.value, modeNow.value, v15.studentCheckInMinutesBeforeClass),
);
export const currentWindowKey = computed(() => windowKey(currentWindow.value, today.value));
export const nextWindow = computed(() =>
  nextCheckInWindow(today.value, todaysClasses.value, modeNow.value, v15.studentCheckInMinutesBeforeClass),
);

export const activeClassKey = computed(() => (activeClass.value ? classKey(selectedDate.value, activeClass.value.id) : ''));

// ---------- v1.6.1: Coach mode is a session ----------
// Gabe, 16 Nov 2026: the first gear tap (or Mark attendance completed / Coach unlock) asks for the
// coach PIN once. After that the iPad is in Coach mode: gears on any student open Coach view with no
// PIN. It returns to Student view after v15.coachModeIdleMinutes (5) with no taps, or when the coach
// taps the "Coach Mode" button at the top right. The "i" icon never needs a PIN.

/** Epoch ms when Coach mode ends (0 = not in Coach mode). Every tap pushes it out again. */
export const coachSessionUntil = signal(0);
/** Display name for the coach who opened the roster using a saved offline passcode. */
export const offlineSignedInCoachFirst = signal<string | null>(null);
const idleMs = () => v15.coachModeIdleMinutes * 60_000;
export const coachModeOn = computed(() => coachSessionUntil.value > modeNow.value);

let idleTimer: ReturnType<typeof setTimeout> | null = null;
function armIdleTimer() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  if (!coachSessionUntil.value || typeof setTimeout === 'undefined') return;
  const wait = Math.max(0, coachSessionUntil.value - clock.now()) + 50;
  idleTimer = setTimeout(() => refreshModeClock(), wait);
}

/**
 * v1.14.19 (Gabe 21 Nov item 3b): "The mobile (phone) app always opens in Coach Mode and never times out after 5 minutes."
 * state/phoneSignIn.ts turns this on for phones; iPads keep the 5-minute idle exit.
 */
let coachNeverTimesOut = false;
const NEVER_MS = 365 * 86_400_000;
export function setCoachNeverTimesOut(on: boolean) {
  coachNeverTimesOut = on;
  if (on && coachSessionUntil.value) coachSessionUntil.value = clock.now() + NEVER_MS;
}

export function startCoachSession(offlineFirst?: string) {
  offlineSignedInCoachFirst.value = offlineFirst ?? null;
  coachSessionUntil.value = clock.now() + (coachNeverTimesOut ? NEVER_MS : idleMs());
  modeNow.value = clock.now();
  armIdleTimer();
}

/** v1.14.103 (CALAHR item 16): after a reload, Coach Mode continues to the SAME end time it had (never longer). */
export function resumeCoachSessionUntil(until: number) {
  if (!(until > clock.now())) return;
  coachSessionUntil.value = until;
  modeNow.value = clock.now();
  armIdleTimer();
}

/** Any tap while in Coach mode keeps it open. */
export function touchCoachSession() {
  if (!coachSessionUntil.value) return;
  const now = clock.now();
  if (coachSessionUntil.value <= now) return endCoachSession('timeout');
  coachSessionUntil.value = now + (coachNeverTimesOut ? NEVER_MS : idleMs());
  armIdleTimer();
  void maybeRefreshElevation(now);
}

/** Lock / sign-out (Gemini 1.1): Coach Mode ends with no toast; the sessions themselves are cleared by lockCleanup.ts. */
export function clearCoachModeQuietly() {
  offlineSignedInCoachFirst.value = null;
  coachSessionUntil.value = 0;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  coachWindowKey.value = null;
  if (route.value.name === 'coach') route.value = { name: 'roster' };
}

/** Back to Student view (the top-right button, or the idle timeout). The coach PIN is forgotten too. */
export function endCoachSession(why: 'exit' | 'timeout' | 'completed' = 'exit') {
  const was = coachSessionUntil.value > 0;
  coachSessionUntil.value = 0;
  offlineSignedInCoachFirst.value = null;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  coachWindowKey.value = null;
  elevation.value = null;
  // v1.14.38 (review R6): nothing that opens Admin or Office outlives Coach Mode: the Office session ends, and on a shared iPad the
  // coach's personal session (30 min) too, so the next person can't use the shared Admin PIN as them. A phone is that coach's own.
  officeAdminSession.value = null;
  if (!coachNeverTimesOut && !isPhoneDevice()) reviewerSession.value = null;
  if (route.value.name === 'coach') route.value = { name: 'roster' };
  if (was && why === 'timeout') showToast('Coach mode ended (no taps for 5 minutes). Back to Student view.');
  else if (was && why === 'exit') showToast('Back to Student view.');
}

/** Ask for the coach PIN (fresh) unless Coach mode is already on; a correct PIN starts Coach mode. */
async function ensureCoachMode(lede: string): Promise<boolean> {
  if (coachModeOn.value) {
    touchCoachSession();
    return true;
  }
  const s = await requestPin(v15.coachModePinRole, lede, { fresh: true });
  if (!s) return false;
  startCoachSession();
  return true;
}

// ---------- v1.14.19 (Gabe 21 Nov item 3a/3c): past dates are completed and locked ----------
// Every past date is locked (view only; no "Mark completed"). Coach unlock (coach PIN) opens THAT class for 5 minutes only;
// then it locks again by itself.
export const PAST_UNLOCK_MS = 5 * 60_000;
/** v1.14.127: with MIMA_PAST_EDIT_SESSION on, an unlock has no 5-minute limit; this is only a same-day backstop (12 hours). */
export const PAST_EDIT_UNLOCK_MS = 12 * 60 * 60_000;
/** classKey (date|classId) -> epoch ms until which that past class is unlocked. */
export const pastUnlocks = signal<ReadonlyMap<string, number>>(new Map());
export const isPastDate = (date: string) => date < today.value;
/** Is this past class open right now (unlocked within the last 5 minutes)? */
export function pastUnlockedNow(key: string, nowMs: number = modeNow.value): boolean {
  return (pastUnlocks.value.get(key) ?? 0) > nowMs;
}
/** Is the class on this date locked? Past: unless unlocked in the last 5 minutes. Today/future: completed on this iPad. */
export function classLocked(date: string, classId: string, nowMs: number = modeNow.value): boolean {
  const key = classKey(date, classId);
  if (isPastDate(date)) return !pastUnlockedNow(key, nowMs);
  return lockedClassKeys.value.has(key);
}
let relockTimer: ReturnType<typeof setTimeout> | null = null;

/** The mode of the roster on screen; null when modes are off for this date. */
export const rosterMode = computed<RosterMode | null>(() => {
  if (!modesActive.value) return null;
  if (isPastDate(selectedDate.value)) {
    if (!activeClass.value || !pastUnlockedNow(activeClassKey.value)) return 'locked';
    return coachModeOn.value ? 'coach' : 'student';
  }
  if (lockedClassKeys.value.has(activeClassKey.value)) return 'locked';
  if (coachModeOn.value) return 'coach';
  return resolveRosterMode({
    classKey: activeClassKey.value,
    currentWindowKey: currentWindowKey.value,
    coachWindowKey: coachWindowKey.value,
    lockedClassKeys: lockedClassKeys.value,
  });
});

/** Add student, time clock, Hours, the bell and roster-change notices. */
export const coachToolsVisible = computed(() => showCoachTools(rosterMode.value, v15.hideCoachToolsOutsideCoachMode));

export function modeLabel(mode: RosterMode): string {
  return v15.modeLabels[mode];
}

/**
 * v1.6.0 (Gabe, 16 Nov 2026): there is no Coach mode any more. Coach view opens from the card
 * gear, which asks for the coach PIN first (openCoachView), so the view itself is not gated.
 */
export function canOpenCoachView(): boolean {
  return true;
}

// ---------- actions ----------

/** v1.6.0: the card "i" icon: the student/info view. No PIN. */
export function openInfoView(row: RosterRow) {
  gearMenu.value = null;
  route.value = { name: 'student', rowId: row.id };
}

/**
 * The card gear: Coach view for that student. v1.6.1: the coach PIN is asked once, then Coach mode
 * is on and later gears open Coach view straight away (until 5 idle minutes or "Coach Mode" exit).
 */
export async function openCoachView(row: RosterRow): Promise<boolean> {
  gearMenu.value = null;
  if (!(await ensureCoachMode('Coach view needs the coach PIN. Coach mode stays on until 5 minutes with no taps.'))) return false;
  route.value = { name: 'coach', rowId: row.id };
  return true;
}

/** Start Coach mode (coach PIN unless it is already on). */
export async function enterCoachMode(): Promise<boolean> {
  gearMenu.value = null;
  return ensureCoachMode('Coach mode needs the coach PIN.');
}

/**
 * v1.6.1 "Mark attendance completed" (Gabe, 16 Nov 2026):
 *   - from Student view it needs the coach PIN (which also starts Coach mode); in Coach mode, no PIN;
 *   - it NEVER marks blanks Absent unless the coach opts in, and it NEVER locks without a final confirm:
 *       step 1  [Mark the N unmarked Absent] [Leave them unmarked]  (Cancel is a full-size button)
 *       step 2  "Are you sure? This will lock the class"  [Yes, lock] [Cancel]
 *     Step-2 Yes, lock applies the step-1 choice (mark Absent or leave unmarked) and locks.
 *     Cancel on either step closes without completing.
 *   - future (planned) dates: the button is hidden and this flow does not run; no writes.
 */
export interface CompleteConfirmState {
  classKey: string;
  label: string;
  blanks: number;
  /** v1.14.2 (Gabe t308u): the unmarked students' names, listed on the full-screen "LOOK UP!" check. */
  names: string[];
  /** v1.14.125 (Gabe 28 Nov): the same students with their photos, for the photo grid on the "LOOK UP!" check. */
  people?: { key: string; name: string; studentId: string | null; photos: RosterRow['photos'] }[];
  /** v1.14.2: when the check opened (clock ms). No answer but Cancel counts until 2 s later. */
  shownAt: number;
  step: 1 | 2;
  /** Set when leaving step 1: whether Yes, lock should mark blanks Absent. */
  markAbsent: boolean;
  dateLabel: string;
}
export const completeConfirm = signal<CompleteConfirmState | null>(null);

export async function askCompleteAttendance(): Promise<boolean> {
  const mode = rosterMode.value;
  if ((mode !== 'student' && mode !== 'coach') || !activeClassKey.value || !activeClass.value) return false;
  if (modeOf(selectedDate.value) === 'future') return false;
  const key = activeClassKey.value;
  // v1.7.7 (Gabe, 16 Nov 2026): every card already marked -> no "are you sure" steps.
  // Coach mode locks right away; Student view asks only for the coach PIN, then locks.
  if (allCardsMarked(activeRoster.value)) {
    if (!(await ensureCoachMode('Enter coach PIN to finish.'))) return false;
    if (activeClassKey.value !== key || rosterMode.value === 'locked') return false;
    if (modeOf(selectedDate.value) === 'future') return false;
    return completeAttendance({ markAbsent: false });
  }
  if (!(await ensureCoachMode('Marking attendance completed needs the coach PIN.'))) return false;
  if (activeClassKey.value !== key || rosterMode.value === 'locked') return false;
  const date = selectedDate.value;
  const blanks = blanksToMarkAbsent(activeRoster.value);
  completeConfirm.value = {
    classKey: key,
    label: activeClass.value.label,
    blanks: blanks.length,
    names: blanks.map((r) => displayName(r.studentName, r.role)),
    people: blanks.map((r) => ({ key: r.id, name: displayName(r.studentName, r.role), studentId: r.studentId ?? null, photos: r.photos ?? [] })),
    shownAt: clock.now(),
    step: 1,
    markAbsent: true,
    dateLabel: date,
  };
  return true;
}

/** v1.14.2 (Gabe t308u): the buttons appear, and "Yes" counts, only after a solid 2 seconds. */
export const COMPLETE_CONFIRM_WAIT_MS = 2000;

export type CompleteAnswer = 'yes' | 'no' | 'cancel';

/**
 * v1.14.2 (Gabe t308u): ONE full-screen check replaces the two steps. "Yes, I'm sure. Mark them absent" marks every unmarked
 * student Absent and locks the class; "Whoops, cancel" (or anything else) closes it and nothing changes. A "yes" in the first
 * 2 seconds is ignored (the buttons aren't on screen yet). Back-compat: true = 'yes', false / 'no' = 'cancel'.
 */
export function answerCompleteConfirm(answer: CompleteAnswer | boolean): boolean {
  const a: CompleteAnswer = answer === true ? 'yes' : answer === false ? 'cancel' : answer;
  const pending = completeConfirm.value;
  if (!pending) return false;
  touchCoachSession();
  if (a !== 'yes' || pending.classKey !== activeClassKey.value) {
    completeConfirm.value = null;
    return false;
  }
  if (clock.now() - pending.shownAt < COMPLETE_CONFIRM_WAIT_MS) return false; // too early: keep it open
  completeConfirm.value = null;
  if (modeOf(selectedDate.value) === 'future') return false;
  return completeAttendance({ markAbsent: true });
}

/**
 * Lock this class's roster (view only) until a coach unlocks it. v1.6.1: blanks become Absent only
 * with markAbsent (the two-step opt-in); otherwise unmarked students stay unmarked.
 */
/** v1.8.0: called once when a class is marked complete (the Messages module files trial follow-up texts). */
export type ClassCompleted = { rows: RosterRow[]; classLabel: string; classCode?: string | null; date: string; coachToken: string | null; lastOfDay?: boolean };
let classCompletedHook: ((c: ClassCompleted) => void) | null = null;
export function onClassCompleted(fn: ((c: ClassCompleted) => void) | null) {
  classCompletedHook = fn;
}

export function completeAttendance(opts: { markAbsent?: boolean } = {}): boolean {
  const mode = rosterMode.value;
  if ((mode !== 'student' && mode !== 'coach') || !activeClassKey.value) return false;
  if (modeOf(selectedDate.value) === 'future') return false;
  // v1.8.0: snapshot the class being completed (before any auto-advance) for the trial follow-up texts.
  const doneRows = [...activeRoster.value];
  const doneLabel = activeClass.value?.label ?? '';
  const doneCode = activeClass.value?.code ?? null;
  const doneDate = selectedDate.value;
  const doneToken = elevation.value?.token ?? null;
  const blanks = opts.markAbsent && modeOf(selectedDate.value) !== 'future' ? blanksToMarkAbsent(activeRoster.value) : [];
  for (const r of blanks) setMark(r.id, 'absent');
  const unmarked = opts.markAbsent ? 0 : blanksToMarkAbsent(activeRoster.value).length;
  const next = new Set(lockedClassKeys.value);
  next.add(activeClassKey.value);
  lockedClassKeys.value = next;
  saveLocks(next);
  completedHook?.(); // v1.14.2: stop the 40-minute beeps at once
  coachWindowKey.value = null;
  gearMenu.value = null;
  // v1.8.5: stay on the locked class; move on when the next class's check-in opens (10 min before).
  // If that window is already open, move now. (v1.5.3's immediate jump stays behind the autoAdvanceAfterComplete flag.)
  let advancedTo: { id: string; label: string } | null = null;
  let movesAt: number | null = null;
  const done = activeClass.value;
  if (done && selectedDate.value === today.value) {
    const nextId = nextClassAfter(today.value, todaysClasses.value, done.id);
    const nextCls = nextId ? todaysClasses.value.find((c) => c.id === nextId) : null;
    const w = currentWindow.value;
    // An open check-in window for a LATER, unlocked class (e.g. 3:10 completed while 5:05 is open) -> go there now.
    const openCls = w && w.classId !== done.id && !lockedClassKeys.value.has(classKey(today.value, w.classId)) && classTimeMinutes(todaysClasses.value.find((c) => c.id === w.classId)?.label ?? '') > classTimeMinutes(done.label) ? todaysClasses.value.find((c) => c.id === w.classId) ?? null : null;
    if (nextCls && v15.autoAdvanceAfterComplete) {
      activeClassId.value = nextCls.id;
      advancedTo = { id: nextCls.id, label: nextCls.label };
    } else if (openCls) {
      activeClassId.value = openCls.id;
      advancedTo = { id: openCls.id, label: openCls.label };
    } else if (nextCls) {
      const nw = nextWindow.value;
      movesAt = nw && nw.classId === nextCls.id ? nw.opensAtMs : null;
    }
  }
  try {
    classCompletedHook?.({ rows: doneRows, classLabel: doneLabel, classCode: doneCode, date: doneDate, coachToken: doneToken, lastOfDay: !!done && doneDate === today.value && !nextClassAfter(today.value, todaysClasses.value, done.id) });
  } catch {
    // never block the lock
  }
  // v1.6.2 (Gabe, 16 Nov): finishing a class (either path) ends Coach mode right away -> Student view.
  endCoachSession('completed');
  showToast(
    `Attendance completed${blanks.length ? ` · ${blanks.length} marked Absent` : unmarked ? ` · ${unmarked} left unmarked` : ''}.` +
      (advancedTo
        ? ` Next: ${advancedTo.label}.`
        : movesAt
          ? ` Locked. Moves to the next class at ${new Date(movesAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ })}.`
          : ' Locked.'),
  );
  return true;
}

/** v1.5.1-dev: after the unlock PIN, the coach picks Coach Check-in or Student Check-in. */
export const unlockChoice = signal<{ classKey: string } | null>(null);

/**
 * Coach unlock on the docked Locked panel. v1.6.0: coach PIN, then the roster is open again
 * (there is no Coach mode to choose any more).
 */
export async function unlockAttendance(): Promise<boolean> {
  if (rosterMode.value !== 'locked') return false;
  const key = activeClassKey.value;
  if (!key) return false;
  if (!(await ensureCoachMode('Unlocking a completed roster needs the coach PIN.'))) return false;
  if (activeClassKey.value !== key) return false;
  if (isPastDate(key.slice(0, 10))) {
    // v1.14.19 (Gabe item 3c): a past class opens for 5 minutes only, then locks again by itself.
    // v1.14.127 (CALAHR 1.14.124 item a): with the editing session on (MIMA_PAST_EDIT_SESSION), there is no 5-minute relock: the
    // class stays open until "Done editing · Lock class", leaving the class, or Coach Mode ending. No timer is set.
    const session = officeStatus.peek()?.pastEditSession === true;
    const until = clock.now() + (session ? PAST_EDIT_UNLOCK_MS : PAST_UNLOCK_MS);
    pastUnlocks.value = new Map([...pastUnlocks.value].filter(([, t]) => t > clock.now())).set(key, until);
    modeNow.value = clock.now();
    if (relockTimer) clearTimeout(relockTimer);
    relockTimer = null;
    if (!session && typeof setTimeout !== 'undefined') relockTimer = setTimeout(() => refreshModeClock(), PAST_UNLOCK_MS + 50);
    showToast(session ? 'Unlocked. Tap "Done editing · Lock class" when you finish.' : 'Unlocked for 5 minutes. It locks again by itself.');
    return true;
  }
  const next = new Set(lockedClassKeys.value);
  next.delete(key);
  lockedClassKeys.value = next;
  saveLocks(next);
  coachWindowKey.value = null;
  showToast('Unlocked.');
  return true;
}
/** Old name kept for callers/tests. */
export const unlockToCoachMode = unlockAttendance;

/** The two-button choice after the unlock PIN. Cancel keeps the roster locked. */
export function chooseAfterUnlock(choice: 'coach' | 'student' | 'cancel'): boolean {
  const pending = unlockChoice.value;
  unlockChoice.value = null;
  if (!pending || choice === 'cancel') return false;
  const next = new Set(lockedClassKeys.value);
  next.delete(pending.classKey);
  lockedClassKeys.value = next;
  saveLocks(next);
  coachWindowKey.value = choice === 'coach' ? currentWindowKey.value : null;
  showToast(choice === 'coach' ? 'Unlocked. Coach Check-in.' : 'Unlocked. Student Check-in.');
  return true;
}

/** v1.5.1-dev: every sign-in (and every app open) lands in Student check-in. */
export function enterStudentCheckInOnSignIn() {
  if (!v15.signInOpensStudentCheckIn) return;
  coachWindowKey.value = null;
  unlockChoice.value = null;
  gearMenu.value = null;
  if (v15.signInClearsLocks) {
    lockedClassKeys.value = new Set();
    saveLocks(new Set());
  }
  route.value = { name: 'roster' };
}

/**
 * v1.12.9 (Gabe t290u, 19 Nov 2026): "start mobile view in coach mode for the mobile phone view".
 * A phone (the DEVICE screen's short side <= 600 px; every iPad is >= 744 px, so iPads, including a narrow Slide Over
 * window, are unchanged) asks for the coach PIN as soon as the app opens. Same fresh coach PIN as "Tap to enter coach
 * mode"; nothing is bypassed. A correct PIN opens Coach mode; Cancel leaves the phone in Student mode.
 * If Coach mode is already on, nothing is asked.
 */
export function isPhoneDevice(scr: { width: number; height: number } | undefined = typeof screen === 'undefined' ? undefined : screen): boolean {
  if (!scr || !scr.width || !scr.height) return false;
  return Math.min(scr.width, scr.height) <= 600;
}
/** v1.14.13: set by state/phoneSignIn.ts: sign back in silently as the coach this phone remembers. */
let phoneLaunchResume: (() => Promise<boolean>) | null = null;
export function setPhoneLaunchResume(fn: (() => Promise<boolean>) | null) {
  phoneLaunchResume = fn;
}
export async function enterCoachModeOnPhoneLaunch(scr?: { width: number; height: number }): Promise<boolean> {
  if (!isPhoneDevice(scr ?? (typeof screen === 'undefined' ? undefined : screen))) return false;
  if (coachModeOn.value) return true;
  if (pinPrompt.value) return false; // never stack two PIN pads
  // v1.14.13 (Gabe: "tired of entering codes"): a phone that remembers its coach opens in Coach mode as that coach with no
  // PIN; a phone that does not yet opens in Student mode (view + attendance) and asks once, at the first coach-only action.
  if (phoneLaunchResume) return phoneLaunchResume();
  // Without the phone sign-in (tests / non-phone callers): the old v1.12.9 prompt.
  return ensureCoachMode('This phone opens in Coach mode. Enter the coach PIN (Cancel stays in Student mode).');
}

/** Leave Coach mode by hand (the top-right "Coach Mode" button): back to Student view. */
export function exitCoachMode() {
  // v1.14.19 (Gabe 9:09 PM): "The mobile app is always in Coach Mode." A phone stays in it; iPads exit as before.
  if (coachNeverTimesOut && coachSessionUntil.value) {
    showToast('This phone always stays in Coach Mode.');
    return;
  }
  endCoachSession('exit');
}

/** Photo tap with the mode rules applied. */
export function presentTapAllowed(row: RosterRow): boolean {
  if (!modesActive.value) return true;
  if (modeOf(row.date) === 'future') return true; // v1.14.19 (Gabe 9:09 PM): coach PIN + "Are you sure?" (store.ensureCanEdit)
  if (row.date !== today.value) {
    // v1.14.19 (Gabe item 3a/3c): past dates are locked unless a coach unlocked that class in the last 5 minutes.
    if (classLocked(row.date, row.classId)) {
      showToast('Attendance completed. This roster is view only.', 'warn');
      return false;
    }
    return true;
  }
  const mode = rosterMode.value ?? 'student';
  const ok = canTapPresent(mode, { windowOpen: !!currentWindow.value, allowBeforeWindow: v15.allowStudentTapsBeforeWindow });
  if (!ok) {
    if (mode === 'locked') showToast('Attendance completed. This roster is view only.', 'warn');
    else if (nextWindow.value) showToast(`Student check-in opens at ${formatClockTime(nextWindow.value.opensAtMs)}.`, 'warn');
  }
  return ok;
}

export function tapPresent(rowId: string) {
  return togglePresent(rowId); // the store calls presentTapAllowed through setPresentGuard
}

/** Pre-1.6.0 gear behavior (menu / Coach view / Students' View). No longer wired to the card. */
export function onGear(row: RosterRow, rect: { left: number; top: number; right: number; bottom: number }) {
  const mode = rosterMode.value;
  if (mode === null) {
    gearMenu.value = gearMenu.value?.rowId === row.id ? null : { rowId: row.id, rect };
    return;
  }
  const action = gearActionFor(mode);
  if (action === 'coach-view') {
    gearMenu.value = null;
    route.value = { name: 'coach', rowId: row.id };
  } else if (action === 'students-view-readonly') {
    gearMenu.value = null;
    route.value = { name: 'student', rowId: row.id };
  } else {
    gearMenu.value = gearMenu.value?.rowId === row.id ? null : { rowId: row.id, rect };
  }
}

/** Students' View is read-only on a locked roster. */
export const studentViewReadOnly = computed(() => rosterMode.value === 'locked');

// ---------- clock wiring ----------

let lastWindow: { key: string; opensAtMs: number } | null = null;

/** When a new check-in window opens: Coach mode ends (by key) and the roster moves to that class. */
/**
 * v1.14.2 (Gabe t309u): while the class on screen is unfinished and in its minute 40-44 beep window, stay on it (the
 * 40-minute reminder moves to the next class at minute 45). Earlier windows (back-to-back classes) switch as before.
 */
function holdForOverdue(): boolean {
  const cls = activeClass.value;
  if (!cls || selectedDate.value !== today.value) return false;
  if (lockedClassKeys.value.has(classKey(today.value, cls.id))) return false;
  const minute = Math.floor((modeNow.value - classStartMs(today.value, cls.label)) / 60_000);
  return minute >= 40 && minute < 45;
}

/** v1.14.7 (Gabe 3:25 PM): an automatic switch away from the class on screen waits for its hold time (3:55 / 4:55 PM by default). */
export function switchHeldNow(classId: string | null = activeClassId.value, nowMs: number = modeNow.value): boolean {
  if (!classId || selectedDate.value !== today.value) return false;
  // the day's classes in START order (the 1st class gets the 1st default time, and so on)
  const ordered = [...todaysClasses.value].sort((a, b) => classStartMs(today.value, a.label) - classStartMs(today.value, b.label));
  return switchHeld(today.value, ordered, classId, nowMs, v15.rosterSwitchTimes);
}
/** A switch that had to wait: done on the first tick at or after the hold time, if the coach hasn't moved the roster since. */
let pendingSwitch: { from: string; to: string } | null = null;
function runPendingSwitch() {
  const p = pendingSwitch;
  if (!p) return;
  if (selectedDate.value !== today.value || activeClassId.value !== p.from) {
    pendingSwitch = null;
    return;
  }
  if (switchHeldNow(p.from) || holdForOverdue() || route.value.name !== 'roster') return;
  pendingSwitch = null;
  activeClassId.value = p.to;
}

function onWindowChange() {
  const w = currentWindow.value;
  const cf = classesFor.value;
  if (!cf || cf.date !== today.value) return;
  if (!w) {
    lastWindow = null;
    return;
  }
  if (lastWindow && lastWindow.key !== w.key && w.opensAtMs > lastWindow.opensAtMs) {
    if (coachWindowKey.value && coachWindowKey.value !== w.key) coachWindowKey.value = null;
    if (v15.switchTabWhenCheckInOpens && selectedDate.value === today.value && route.value.name === 'roster') {
      if (!holdForOverdue() && !switchHeldNow()) activeClassId.value = w.classId;
      else if (activeClassId.value && activeClassId.value !== w.classId) pendingSwitch = { from: activeClassId.value, to: w.classId };
    }
  }
  lastWindow = { key: w.key, opensAtMs: w.opensAtMs };
}

/** Test hook and timer body: re-read the clock. */
/** v1.14.2: the 40-minute reminder runs on this same clock (src/state/overdue.ts sets it; no import cycle). */
let tickHook: ((nowMs: number) => void) | null = null;
export function onModeTick(fn: ((nowMs: number) => void) | null) {
  tickHook = fn;
}
let completedHook: (() => void) | null = null;
export function onAttendanceCompleted(fn: (() => void) | null) {
  completedHook = fn;
}

export function refreshModeClock() {
  modeNow.value = clock.now();
  try {
    tickHook?.(modeNow.value);
  } catch {
    /* a reminder must never break the roster */
  }
  if (coachSessionUntil.value && coachSessionUntil.value <= modeNow.value) endCoachSession('timeout');
  // v1.14.19: a past class unlocked 5 minutes ago locks again (rosterMode reads modeNow, so the screen follows).
  const unlocks = pastUnlocks.value;
  if ([...unlocks.values()].some((t) => t <= modeNow.value)) {
    const was = activeClassKey.value && unlocks.has(activeClassKey.value);
    pastUnlocks.value = new Map([...unlocks].filter(([, t]) => t > modeNow.value));
    if (was && !pastUnlocks.value.has(activeClassKey.value)) showToast('Locked again (the 5-minute unlock ended).');
  }
  runPendingSwitch(); // v1.14.7: a held switch happens at its hold time
  // v1.6.0 (Gabe): no automatic unlock. A completed class stays locked until Coach unlock.
}

let timer: ReturnType<typeof setInterval> | null = null;
let activityBound = false;
let disposeEffect: (() => void) | null = null;

export function startRosterModes() {
  setPresentGuard(presentTapAllowed);
  // v1.5.1-dev: an open lands on the class whose Student check-in window is open (else v1.4.9's pick).
  setCheckInClassPicker((list, date) =>
    v15.signInOpensStudentCheckIn
      ? landingClassId(date, list, clock.now(), v15.studentCheckInMinutesBeforeClass, lockedClassKeys.value)
      : null,
  );
  if (!disposeEffect) disposeEffect = effect(onWindowChange);
  if (!timer && typeof setInterval !== 'undefined') timer = setInterval(refreshModeClock, 15_000);
  if (!activityBound && typeof document !== 'undefined') {
    activityBound = true;
    const touch = () => touchCoachSession();
    document.addEventListener('pointerdown', touch, { capture: true, passive: true });
    document.addEventListener('keydown', touch, { capture: true });
  }
  refreshModeClock();
}

/** Tests: clear all mode state. */
export function resetRosterModes() {
  coachWindowKey.value = null;
  coachSessionUntil.value = 0;
  offlineSignedInCoachFirst.value = null;
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = null;
  completeConfirm.value = null;
  unlockChoice.value = null;
  pastUnlocks.value = new Map();
  coachNeverTimesOut = false;
  lockedClassKeys.value = new Set();
  saveLocks(new Set());
  lastWindow = null;
  if (timer) clearInterval(timer);
  timer = null;
  disposeEffect?.();
  disposeEffect = null;
  refreshModeClock();
}
