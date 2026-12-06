// Nov 28, 2026: Past-date editing session state (MIMA_PAST_EDIT_SESSION).
// Lives in a new file so src/state/rosterMode.ts stays untouched.
// Flag OFF (default on LIVE): every reactive hook and action is a no-op; existing 5-minute past unlock is unchanged.
// Writes go ONLY through the existing attendance write path (setMark -> enqueue) and are refused when flag is off or LIVE.
import { computed, signal } from '@preact/signals';
import { displayClassLabel } from '../domain/className';
import { MARK_LABEL, markOf, type AttendanceMark } from '../domain/attendanceMark';
import { formatShortDay } from '../domain/dates';
import {
  diffPastEditChanges,
  PAST_EDIT_IDLE_MS,
  PAST_EDIT_KEEPALIVE_MS,
  rowLabelName,
  shouldShowIdleWarning,
  snapshotClassRows,
  summarizePastClassSync,
  type PastEditChange,
  type PastEditSnapshotEntry,
  type PastEditSyncSummary,
  type PastEditUndoEntry,
} from '../domain/pastEdit';
import { clock } from '../lib/clock';
import { isOnline, queue, retryErrors } from '../sync/syncEngine';
import { signedInCoachFirst } from './coachName';
import { appEnvironment } from './environment';
import { officeStatus } from './office';
import {
  activeClassKey,
  classLocked,
  coachModeOn,
  coachSessionUntil,
  isPastDate,
  modeNow,
  pastUnlockedNow,
  pastUnlocks,
  unlockAttendance,
} from './rosterMode';
import {
  activeClass,
  activeRows,
  addStudentOpen,
  loadState,
  markChangeAsk,
  rows,
  selectedDate,
  selectedMode,
  setMark,
  showToast,
} from './store';
import { closePicker } from './studentPicker';

export interface PastEditSession {
  key: string;
  date: string;
  classId: string;
  classLabel: string;
  coach: string;
  startedAt: number;
  lastActivityAt: number;
  idleDismissedAt: number | null;
  baseline: ReadonlyMap<string, PastEditSnapshotEntry>;
  /** All row IDs known to belong to this class (baseline + any added during session). */
  knownRowIds: ReadonlySet<string>;
  /** Last known display name per row ID (kept even if the coach navigates away while a save is failing). */
  rowNames: ReadonlyMap<string, string>;
  undoStack: PastEditUndoEntry[];
}

/** Server flag MIMA_PAST_EDIT_SESSION (TEST on by default; LIVE off unless explicitly enabled). Missing = off. */
export const pastEditSessionOn = computed(() => officeStatus.value?.pastEditSession === true);

export const pastEditSession = signal<PastEditSession | null>(null);
export const pastEditFinishOpen = signal(false);

let lastSeenMarks = new Map<string, AttendanceMark>();
let applyingUndo = false;
let prevCoachMode = false;

function extendPastUnlock(key: string, nowMs: number) {
  const cur = pastUnlocks.peek();
  const target = nowMs + PAST_EDIT_KEEPALIVE_MS;
  if ((cur.get(key) ?? 0) < target) {
    const next = new Map(cur);
    next.set(key, target);
    pastUnlocks.value = next;
  }
  // Keep Coach Mode alive for the duration of the open past-edit session so the 5-minute iPad
  // idle timer doesn't silently end the session mid-edit (explicit "Coach Mode · tap to exit" still locks).
  const curCoach = coachSessionUntil.peek();
  if (curCoach > 0 && curCoach < target) {
    coachSessionUntil.value = target;
  }
}

function lockPastClassKey(key: string) {
  const cur = pastUnlocks.peek();
  if (!cur.has(key)) return;
  const next = new Map(cur);
  next.delete(key);
  pastUnlocks.value = next;
  modeNow.value = clock.now();
}

function classRowsForSession(session: PastEditSession) {
  // Only diff live rows when we are viewing that exact date + class; otherwise return null.
  if (selectedDate.value !== session.date) return null;
  return rows.value.filter((r) => r.classId === session.classId);
}

/** Live net changes in the currently active past-edit session (on its class). */
export const pastEditChanges = computed<PastEditChange[]>(() => {
  const s = pastEditSession.value;
  if (!s || !pastEditSessionOn.value) return [];
  const current = classRowsForSession(s);
  if (!current) return [];
  return diffPastEditChanges(s.baseline, current);
});

/** Live pending / failed sync state for writes belonging to the active past-edit session. */
export const pastEditSync = computed<PastEditSyncSummary>(() => {
  const s = pastEditSession.value;
  if (!s || !pastEditSessionOn.value) {
    return { pendingCount: 0, retryingCount: 0, nextRetryAt: null, failed: [], offline: !isOnline.value, allSaved: true };
  }
  const current = classRowsForSession(s);
  const ids = new Set(s.knownRowIds);
  const names = new Map(s.rowNames);
  if (current) {
    for (const r of current) {
      ids.add(r.id);
      names.set(r.id, rowLabelName(r));
    }
  }
  return summarizePastClassSync(ids, names, queue.value, isOnline.value);
});

/** v1.14.139 (Gabe: "Lock must never be blocked"): Done editing · Lock class is always allowed. Pending AND failed writes stay in the
 *  offline queue on this iPad (auto-retry with backoff; failed ones keep their Retry in the sync banner); locking only stops new edits. */
export const pastEditCanFinish = computed(() => true);

function lockedWithFailedToast(date: string, classLabel: string, failed: number): string {
  const word = failed === 1 ? "1 change didn't save" : `${failed} changes didn't save`;
  return `Locked ${formatShortDay(date)} · ${classLabel}. ${word} yet: it stays on this iPad; tap the red sync chip to retry.`;
}

/** Quiet 10-minute idle reminder ("Still editing? Finish or keep going"). */
export const pastEditIdleWarning = computed(() => {
  const s = pastEditSession.value;
  if (!s || !pastEditSessionOn.value) return false;
  if (activeClassKey.value !== s.key) return false;
  return shouldShowIdleWarning(s.lastActivityAt, modeNow.value, s.idleDismissedAt, PAST_EDIT_IDLE_MS);
});

/** True when the session belongs to a different date/class than the one currently on screen (kept for failed writes that need retry). */
export const pastEditAwayWithUnsaved = computed(() => {
  const s = pastEditSession.value;
  if (!s || !pastEditSessionOn.value) return false;
  return activeClassKey.value !== s.key && pastEditSync.value.failed.length > 0;
});

function beginSessionForActiveClass() {
  const cls = activeClass.peek();
  const date = selectedDate.peek();
  const key = activeClassKey.peek();
  if (!cls || !key || !isPastDate(date) || loadState.peek() !== 'ready') return;
  const classRows = activeRows.peek();
  const baseline = snapshotClassRows(classRows);
  const nowMs = clock.now();
  const knownRowIds = new Set<string>(baseline.keys());
  const rowNames = new Map<string, string>();
  lastSeenMarks = new Map();
  for (const [id, entry] of baseline) {
    rowNames.set(id, entry.studentName);
    lastSeenMarks.set(id, entry.mark);
  }
  pastEditSession.value = {
    key,
    date,
    classId: cls.id,
    classLabel: displayClassLabel(cls.label),
    coach: signedInCoachFirst.peek() || 'Coach',
    startedAt: nowMs,
    lastActivityAt: nowMs,
    idleDismissedAt: null,
    baseline,
    knownRowIds,
    rowNames,
    undoStack: [],
  };
  pastEditFinishOpen.value = false;
  extendPastUnlock(key, nowMs);
  prevCoachMode = coachModeOn.peek();
}

function lockedWithPendingToast(date: string, classLabel: string, pendingCount: number, offline: boolean): string {
  const pendingWord = pendingCount === 1 ? '1 change is' : `${pendingCount} changes are`;
  const when = offline ? 'when wifi is back' : 'automatically';
  return `Locked ${formatShortDay(date)} · ${classLabel}. ${pendingWord} saved on this iPad and will sync ${when}.`;
}

/**
 * Called reactively while PastEditBanner is mounted (and callable in tests) to keep the
 * past-edit session synchronized with rosterMode's pastUnlocks, navigation, and row edits.
 */
export function syncPastEditState() {
  if (!pastEditSessionOn.value) {
    if (pastEditSession.peek()) {
      pastEditSession.value = null;
      pastEditFinishOpen.value = false;
      lastSeenMarks = new Map();
    }
    return;
  }

  const curKey = activeClassKey.value;
  const curDate = selectedDate.value;
  const curReady = loadState.value === 'ready';
  const curUnlocked = curKey ? pastUnlockedNow(curKey, modeNow.value) : false;
  const coachOn = coachModeOn.value;
  const session = pastEditSession.peek();

  // 1. No active session yet -> start one as soon as a past class is unlocked and loaded.
  if (!session) {
    prevCoachMode = coachOn;
    if (selectedMode.value === 'past' && curReady && curKey && curUnlocked) {
      beginSessionForActiveClass();
    }
    return;
  }

  // 2. If the user navigated away from the edited class or Coach Mode ended:
  const leftClass = curKey !== session.key || curDate !== session.date;
  const coachEnded = prevCoachMode && !coachOn;
  prevCoachMode = coachOn;

  if (leftClass || coachEnded) {
    const sync = pastEditSync.value;
    // Always re-lock the past class immediately so no accidental edits can happen while away or in Student view.
    lockPastClassKey(session.key);
    pastEditFinishOpen.value = false;
    if (sync.failed.length === 0) {
      pastEditSession.value = null;
      lastSeenMarks = new Map();
      if (sync.pendingCount > 0) {
        showToast(lockedWithPendingToast(session.date, session.classLabel, sync.pendingCount, sync.offline), 'info', 4500);
      } else {
        showToast(`Locked ${formatShortDay(session.date)} · ${session.classLabel}.`);
      }
      // If the coach switched straight into another already-unlocked past class, start its session.
      if (selectedMode.value === 'past' && curReady && curKey && pastUnlockedNow(curKey, modeNow.value)) {
        beginSessionForActiveClass();
      }
    }
    return;
  }

  // 3. Previously had unsaved writes while away, and now all writes finished saving -> clear session cleanly.
  if (!pastUnlockedNow(session.key, modeNow.value)) {
    const sync = pastEditSync.value;
    if (sync.allSaved) {
      pastEditSession.value = null;
      pastEditFinishOpen.value = false;
      lastSeenMarks = new Map();
      return;
    }
  }

  // 4. Still on the edited past class: detect new mark changes / added students and keep unlock alive.
  if (curReady) {
    const currentRows = activeRows.value;
    let changed = false;
    let nextUndo = session.undoStack;
    let nextIds: Set<string> | null = null;
    let nextNames: Map<string, string> | null = null;

    for (const r of currentRows) {
      const curr = markOf(r);
      const prev = lastSeenMarks.get(r.id);
      const name = rowLabelName(r);
      if (prev === undefined) {
        lastSeenMarks.set(r.id, curr);
        if (!session.knownRowIds.has(r.id)) {
          nextIds ??= new Set(session.knownRowIds);
          nextIds.add(r.id);
          nextNames ??= new Map(session.rowNames);
          nextNames.set(r.id, name);
          changed = true;
        }
      } else if (prev !== curr) {
        lastSeenMarks.set(r.id, curr);
        if (!applyingUndo) {
          nextUndo = [...nextUndo, { rowId: r.id, studentName: name, from: prev, to: curr }];
          changed = true;
        }
      }
    }

    const nowMs = clock.now();
    const unlockExp = pastUnlocks.peek().get(session.key) ?? 0;
    if (changed) {
      pastEditSession.value = {
        ...session,
        coach: signedInCoachFirst.peek() || session.coach,
        lastActivityAt: nowMs,
        idleDismissedAt: null,
        knownRowIds: nextIds ?? session.knownRowIds,
        rowNames: nextNames ?? session.rowNames,
        undoStack: nextUndo,
      };
      extendPastUnlock(session.key, nowMs);
    } else if (unlockExp > 0 && unlockExp - nowMs < 3 * 60_000) {
      // No hidden 5-minute surprise relock while editing: keep the unlock alive until Finish/Lock or leaving.
      extendPastUnlock(session.key, nowMs);
    }
  }
}

/** Step (c)2: unlock this past class (coach PIN) and start the explicit editing session. */
export async function startPastEdit(): Promise<boolean> {
  const ok = await unlockAttendance();
  if (!ok) return false;
  if (pastEditSessionOn.peek()) beginSessionForActiveClass();
  return true;
}

/** Step (c)3: dismiss the 10-minute idle reminder and keep editing. */
export function keepEditingPastClass() {
  const s = pastEditSession.peek();
  if (!s) return;
  const nowMs = clock.now();
  pastEditSession.value = { ...s, lastActivityAt: nowMs, idleDismissedAt: nowMs };
  extendPastUnlock(s.key, nowMs);
}

/**
 * Step (c)4: undo the most recent mark change made during this past-edit session.
 * Writes go strictly through the existing attendance write path (setMark -> enqueue).
 * Refused if flag is off, class is locked, or environment is LIVE.
 */
export function undoLastPastChange(): boolean {
  if (!pastEditSessionOn.peek()) return false;
  if (appEnvironment.peek() === 'live') return false;
  const s = pastEditSession.peek();
  if (!s || s.undoStack.length === 0) return false;
  if (classLocked(s.date, s.classId, clock.now())) {
    showToast('This past class is locked. Unlock it again to make changes.', 'warn');
    return false;
  }
  const last = s.undoStack[s.undoStack.length - 1];
  applyingUndo = true;
  let queued = false;
  try {
    queued = setMark(last.rowId, last.from);
    if (queued) lastSeenMarks.set(last.rowId, last.from);
  } finally {
    applyingUndo = false;
  }
  if (!queued) {
    showToast('Could not undo that change.', 'warn');
    return false;
  }
  const nowMs = clock.now();
  pastEditSession.value = {
    ...s,
    lastActivityAt: nowMs,
    idleDismissedAt: null,
    undoStack: s.undoStack.slice(0, -1),
  };
  extendPastUnlock(s.key, nowMs);
  showToast(`Undid ${last.studentName} → ${MARK_LABEL[last.from]}.`);
  return true;
}

/** Step (c)6: retry failed write(s) and scroll to + highlight the failed student card. */
export function retryPastEditFailure(rowId?: string) {
  const targetId = rowId ?? pastEditSync.peek().failed[0]?.rowId;
  retryErrors(targetId);
  if (targetId && typeof document !== 'undefined') {
    const el = document.querySelector(`[data-row="${CSS?.escape ? CSS.escape(targetId) : targetId}"]`) as HTMLElement | null;
    if (el) {
      el.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      el.classList.remove('card--past-retry-flash');
      void el.offsetWidth;
      el.classList.add('card--past-retry-flash');
      setTimeout(() => el.classList.remove('card--past-retry-flash'), 1800);
    }
  }
}

/** Open the finish summary modal (allowed even while changes are still syncing in the queue; only failed writes pause it). */
export function openFinishPastEdit(): boolean {
  if (!pastEditSessionOn.peek() || !pastEditSession.peek()) return false;
  pastEditFinishOpen.value = true;
  return true;
}

export function cancelFinishPastEdit() {
  pastEditFinishOpen.value = false;
}

/**
 * Step (c)7: lock the past class immediately, close any open add-student / mark-change sheet,
 * and keep Coach Mode open. Pending changes stay safely in the queue and sync later.
 */
export function confirmFinishPastEdit(): boolean {
  const s = pastEditSession.peek();
  if (!s || !pastEditSessionOn.peek()) return false;
  const changeCount = pastEditChanges.peek().length;
  const sync = pastEditSync.peek();
  lockPastClassKey(s.key);
  pastEditFinishOpen.value = false;
  pastEditSession.value = null;
  lastSeenMarks = new Map();
  // Close any open edit sheets so nothing can linger after locking.
  addStudentOpen.value = false;
  markChangeAsk.value = null;
  closePicker();
  // v1.14.127 (CALAHR 1.14.124 item b): locking a past class keeps the coach in Coach Mode (it used to drop the iPad to Student
  // Mode and ask for the PIN again).
  if (sync.failed.length > 0) {
    showToast(lockedWithFailedToast(s.date, s.classLabel, sync.failed.length), 'warn', 6000);
  } else if (sync.pendingCount > 0) {
    showToast(lockedWithPendingToast(s.date, s.classLabel, sync.pendingCount, sync.offline), 'info', 4500);
  } else {
    const countText = changeCount > 0 ? ` · ${changeCount} ${changeCount === 1 ? 'change' : 'changes'} saved` : '';
    showToast(`Locked ${formatShortDay(s.date)} · ${s.classLabel}${countText}.`);
  }
  return true;
}

/**
 * Problem 2 guard: when MIMA_PAST_EDIT_SESSION is on, block Add Student writes at submit time
 * if the past class has locked since the sheet opened. Flag off = no change.
 */
export function isPastClassWriteBlocked(date: string, classId: string): boolean {
  if (!pastEditSessionOn.peek()) return false;
  if (!isPastDate(date)) return false;
  return classLocked(date, classId, clock.now());
}

/** Tests only: reset module state cleanly. */
export function resetPastEditForTests() {
  pastEditSession.value = null;
  pastEditFinishOpen.value = false;
  lastSeenMarks = new Map();
  applyingUndo = false;
  prevCoachMode = false;
}
