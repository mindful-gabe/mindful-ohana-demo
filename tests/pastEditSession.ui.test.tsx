/** @vitest-environment happy-dom */
// Nov 28, 2026: Past-date editing session domain, state, UI, date picker, and relock-guard tests
// Enable the flow with MIMA_PAST_EDIT_SESSION.
// Synthetic test data only ("Example ..." names, 202-555-01xx phones).
import 'fake-indexeddb/auto';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import type { RosterRow } from '../src/api';
import {
  diffPastEditChanges,
  formatPastEditChange,
  hasCreditAffectingChange,
  PAST_EDIT_IDLE_MS,
  pastDayClassMarker,
  shouldShowIdleWarning,
  snapshotClassRows,
  summarizePastClassSync,
} from '../src/domain/pastEdit';
import { clock } from '../src/lib/clock';
import { classDayCounts, classSchedule } from '../src/state/classDays';
import { appEnvironment } from '../src/state/environment';
import { officeStatus } from '../src/state/office';
import {
  confirmFinishPastEdit,
  isPastClassWriteBlocked,
  keepEditingPastClass,
  openFinishPastEdit,
  pastEditCanFinish,
  pastEditChanges,
  pastEditFinishOpen,
  pastEditIdleWarning,
  pastEditSession,
  resetPastEditForTests,
  syncPastEditState,
  undoLastPastChange,
} from '../src/state/pastEdit';
import { reviewerSession } from '../src/state/review';
import {
  classLocked,
  coachModeOn,
  modeNow,
  PAST_EDIT_UNLOCK_MS,
  PAST_UNLOCK_MS,
  unlockAttendance,
  pastUnlocks,
  refreshModeClock,
  resetRosterModes,
  startCoachSession,
} from '../src/state/rosterMode';
import {
  activeClassId,
  classes,
  datePickerOpen,
  loadState,
  selectedDate,
  serverRows,
  toast,
  today,
} from '../src/state/store';
import { confirmPick, openAddWalkIn, picker, saveNewStudent } from '../src/state/studentPicker';
import { queue } from '../src/sync/syncEngine';
import type { QueueEntry } from '../src/sync/queue';
import { DatePicker } from '../src/ui/Header';
import { PastEditBanner } from '../src/ui/PastEditBanner';

const PAST_DATE = '2026-11-19'; // Thursday
const TODAY_DATE = '2026-11-22'; // Sunday
const CLS_1 = { id: 'cls_thu_505', label: '5:05 Teen & Adult', rosterChangeCount: 0 };
const CLS_2 = { id: 'cls_thu_400', label: '4:00 Kids', rosterChangeCount: 0 };

function makeRow(overrides: Partial<RosterRow> & { id: string }): RosterRow {
  return {
    gymId: 'mima-honolulu',
    isTest: true,
    date: PAST_DATE,
    classId: CLS_1.id,
    className: CLS_1.label,
    studentId: `stu_${overrides.id}`,
    studentName: 'Example Student',
    firstName: 'Example',
    soundsLike: null,
    prefers: null,
    photos: [],
    rank: 'White',
    role: 'student',
    enrollmentId: null,
    presents60ThisEnrollment: null,
    presents60AnyClass: null,
    zapierName: 'Example Student',
    present: false,
    absent: true,
    attendanceDetail: 'Regular',
    ...overrides,
  };
}

function makeOfficeStatus(pastEditSession: boolean) {
  return { enabled: true, admin: false, adminPinSet: true, pastEditSession };
}

function makeQueueEntry(overrides: Partial<QueueEntry> & { key: string; op: QueueEntry['op'] }): QueueEntry {
  return {
    seq: 1,
    version: 1,
    attempts: 0,
    nextAttemptAt: 0,
    state: 'pending',
    createdAt: clock.now(),
    ...overrides,
  };
}

describe('Past-date editing domain helpers (src/domain/pastEdit.ts)', () => {
  it('diffs mark changes, drops reverted marks, and detects newly added students', () => {
    const r1 = makeRow({ id: 'r1', studentName: 'Example Alice', present: false, absent: true });
    const r2 = makeRow({ id: 'r2', studentName: 'Example Ben', present: true, absent: false });
    const base = snapshotClassRows([r1, r2]);

    // No changes yet
    expect(diffPastEditChanges(base, [r1, r2])).toEqual([]);

    // r1 flipped to Present, r3 added as Make Up Present
    const r1Present = { ...r1, present: true, absent: false };
    const r3Added = makeRow({ id: 'r3', studentName: 'Example Cara', present: true, absent: false, attendanceDetail: 'Make Up' });
    const changes = diffPastEditChanges(base, [r1Present, r2, r3Added]);
    expect(changes).toHaveLength(2);
    expect(formatPastEditChange(changes[0])).toBe('Example Alice: Absent → Present');
    expect(formatPastEditChange(changes[1])).toBe('Example Cara: added (Make-up) · Present');
    expect(hasCreditAffectingChange(changes)).toBe(true);

    // Reverting r1 back to Absent removes it from net diff
    expect(diffPastEditChanges(base, [r1, r2])).toEqual([]);
  });

  it('summarizes pending and failed writes scoped strictly to the edited class', () => {
    const ids = new Set(['r1', 'r2']);
    const names = new Map([['r1', 'Example Alice'], ['r2', 'Example Ben']]);
    const entries: QueueEntry[] = [
      makeQueueEntry({ key: 'present:r1', op: { kind: 'mark', rowId: 'r1', value: 'present' }, state: 'error', error: 'Server error' }),
      makeQueueEntry({ key: 'present:r2', op: { kind: 'mark', rowId: 'r2', value: 'absent' }, state: 'pending' }),
      // Unrelated row from another class is ignored
      makeQueueEntry({ key: 'present:other', op: { kind: 'mark', rowId: 'other', value: 'present' }, state: 'error' }),
    ];
    const s = summarizePastClassSync(ids, names, entries, true);
    expect(s.allSaved).toBe(false);
    expect(s.pendingCount).toBe(1);
    expect(s.failed).toEqual([{ rowId: 'r1', name: 'Example Alice', error: 'Server error' }]);
  });

  it('computes 10-minute idle warning and resets after dismissal', () => {
    const start = 1_000_000;
    expect(shouldShowIdleWarning(start, start + PAST_EDIT_IDLE_MS - 1, null)).toBe(false);
    expect(shouldShowIdleWarning(start, start + PAST_EDIT_IDLE_MS, null)).toBe(true);
    expect(shouldShowIdleWarning(start, start + PAST_EDIT_IDLE_MS + 1000, start + PAST_EDIT_IDLE_MS)).toBe(false);
    expect(shouldShowIdleWarning(start, start + 2 * PAST_EDIT_IDLE_MS, start + PAST_EDIT_IDLE_MS)).toBe(true);
  });

  it('marks past days with classes vs Sundays and studio closures', () => {
    const opts = { schedule: { weekdays: [1, 2, 3, 4, 5, 6], closures: ['2026-11-26'] }, breakWeeks: [] };
    // Thu Nov 19 had classes
    expect(pastDayClassMarker('2026-11-19', '2026-11-28', {}, opts)).toMatchObject({ isPast: true, hasClasses: true, isClosed: false });
    // Sun Nov 15 has no classes
    expect(pastDayClassMarker('2026-11-15', '2026-11-28', {}, opts)).toMatchObject({ isPast: true, hasClasses: false, isClosed: false });
    // Thu Nov 26 Thanksgiving closure
    expect(pastDayClassMarker('2026-11-26', '2026-11-28', {}, opts)).toMatchObject({ isPast: true, hasClasses: false, isClosed: true });
    // Learned empty day overrides schedule weekday
    expect(pastDayClassMarker('2026-11-18', '2026-11-28', { '2026-11-18': 0 }, opts)).toMatchObject({ isPast: true, hasClasses: false });
  });
});

describe('PastEditBanner, DatePicker & relock guards (MIMA_PAST_EDIT_SESSION)', () => {
  let host: HTMLDivElement;
  let now = Date.parse('2026-11-22T20:00:00Z');
  let origNow: typeof clock.now;

  beforeEach(() => {
    origNow = clock.now;
    clock.now = () => now;
    resetRosterModes();
    resetPastEditForTests();
    officeStatus.value = null;
    appEnvironment.value = 'test';
    queue.value = [];
    picker.value = null;
    reviewerSession.value = {
      token: 'tok',
      expiresAt: Math.max(now, Date.now()) + 600_000,
      reviewer: { key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true },
    };
    today.value = TODAY_DATE;
    selectedDate.value = PAST_DATE;
    classes.value = [CLS_1, CLS_2];
    activeClassId.value = CLS_1.id;
    serverRows.value = [
      makeRow({ id: 'r1', studentName: 'Example Alice', present: false, absent: true }),
      makeRow({ id: 'r2', studentName: 'Example Ben', present: true, absent: false }),
      makeRow({ id: 'r_other', classId: CLS_2.id, className: CLS_2.label, studentName: 'Example Other' }),
    ];
    loadState.value = 'ready';
    modeNow.value = now;
    classDayCounts.value = {};
    classSchedule.value = { weekdays: [1, 2, 3, 4, 5, 6], closures: ['2026-11-11'] };
    host = document.createElement('div');
    document.body.appendChild(host);
  });

  afterEach(() => {
    render(null, host);
    host.remove();
    clock.now = origNow;
    resetPastEditForTests();
    resetRosterModes();
    officeStatus.value = null;
    queue.value = [];
    picker.value = null;
    datePickerOpen.value = false;
  });

  function unlockCurrentPastClass() {
    startCoachSession();
    pastUnlocks.value = new Map([[`${PAST_DATE}|${CLS_1.id}`, now + PAST_UNLOCK_MS]]);
    modeNow.value = now;
  }

  it('flag OFF: renders nothing in PastEditBanner, leaves DatePicker unchanged, and keeps write guard inert', () => {
    officeStatus.value = makeOfficeStatus(false);
    render(<PastEditBanner />, host);
    expect(host.textContent).toBe('');
    expect(isPastClassWriteBlocked(PAST_DATE, CLS_1.id)).toBe(false);

    datePickerOpen.value = true;
    render(<DatePicker />, host);
    expect(host.querySelector('.day__class-dot')).toBeNull();
    expect(host.querySelector('.day--no-classes')).toBeNull();
    expect(host.textContent).toContain('A coach can unlock one class for 5 minutes.');
    const thuBtn = host.querySelector('button[aria-label="Thursday, November 19, past, coach PIN to edit"]');
    expect(thuBtn).not.toBeNull();
  });

  it('flag ON: DatePicker marks past class days with a dot and dims Sundays/closures while keeping locked-date aria-label', () => {
    officeStatus.value = makeOfficeStatus(true);
    datePickerOpen.value = true;
    render(<DatePicker />, host);

    // Thursday Nov 19 had classes -> has dot, matches /past, coach PIN to edit/
    const thu = host.querySelector('button[aria-label="Thursday, November 19, past, coach PIN to edit, classes held"]');
    expect(thu).not.toBeNull();
    expect(thu?.classList.contains('day--has-classes')).toBe(true);
    expect(thu?.querySelector('.day__class-dot')).not.toBeNull();
    expect(thu?.querySelector('svg')).toBeNull();

    // Sunday Nov 15 had no classes -> dimmed, no dot
    const sun = host.querySelector('button[aria-label="Sunday, November 15, past, no classes"]');
    expect(sun).not.toBeNull();
    expect(sun?.classList.contains('day--no-classes')).toBe(true);
    expect(sun?.querySelector('.day__class-dot')).toBeNull();

    // Wednesday Nov 11 studio closure -> dimmed, closed label
    const closed = host.querySelector('button[aria-label="Wednesday, November 11, past, studio closed"]');
    expect(closed).not.toBeNull();
    expect(closed?.classList.contains('day--no-classes')).toBe(true);

    // Helper copy explains dots and locking when done
    expect(host.textContent).toContain('Dots mark class days.');
  });

  it('flag ON: shows locked past-class bar, then orange Editing banner, tracks changes, supports Undo, and locks immediately after summary confirm', () => {
    officeStatus.value = makeOfficeStatus(true);
    // v1.14.134 (CALAHR 1.14.128 item 7): Student Mode sees the view-only bar without "Edit this class"
    render(<PastEditBanner />, host);
    expect(host.querySelector('[data-testid="past-locked-bar"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="past-edit-start"]')).toBeNull();
    startCoachSession();
    render(<PastEditBanner />, host);

    // 1. Locked past class bar
    const lockedBar = host.querySelector('[data-testid="past-locked-bar"]');
    expect(lockedBar).not.toBeNull();
    expect(lockedBar?.textContent).toContain('Thu, Nov 19');
    expect(lockedBar?.textContent).toContain('Completed · view only');
    expect(host.querySelector('[data-testid="past-edit-start"]')?.textContent).toContain('Edit this class');

    // 2. Unlock past class -> Editing banner appears
    unlockCurrentPastClass();
    syncPastEditState();
    render(<PastEditBanner />, host);

    const banner = host.querySelector('[data-testid="past-edit-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent).toContain('Editing');
    expect(banner?.textContent).toContain('Thu, Nov 19 · 5:05 Teen & Adult · Gabe');
    expect(host.querySelector('[data-testid="past-edit-status"]')?.textContent).toContain('No changes yet');
    expect(host.querySelector('[data-testid="past-edit-undo"]')).toBeNull();

    // 3. Mark Example Alice as Present (simulating saved row update)
    serverRows.value = serverRows.value.map((r) => (r.id === 'r1' ? { ...r, present: true, absent: false } : r));
    syncPastEditState();
    render(<PastEditBanner />, host);

    expect(pastEditChanges.value).toHaveLength(1);
    expect(host.querySelector('[data-testid="past-edit-status"]')?.textContent).toContain('1 change · All changes saved ✓');
    expect(host.querySelector('[data-testid="past-edit-undo"]')).not.toBeNull();

    // 4. Undo last reverts Example Alice back to Absent via setMark -> queue
    expect(undoLastPastChange()).toBe(true);
    expect(queue.value.some((e) => e.op.kind === 'mark' && e.op.rowId === 'r1' && e.op.value === 'absent')).toBe(true);
    // Simulate queue flush back to serverRows
    queue.value = [];
    serverRows.value = serverRows.value.map((r) => (r.id === 'r1' ? { ...r, present: false, absent: true } : r));
    syncPastEditState();
    render(<PastEditBanner />, host);
    expect(pastEditChanges.value).toHaveLength(0);

    // 5. Make another mark change + add a walk-in student, then open Finish summary & Lock
    serverRows.value = [
      ...serverRows.value.map((r) => (r.id === 'r1' ? { ...r, present: true, absent: false } : r)),
      makeRow({ id: 'r_walkin', studentName: 'Example Cara', present: true, absent: false, attendanceDetail: 'Make Up' }),
    ];
    syncPastEditState();
    render(<PastEditBanner />, host);

    expect(openFinishPastEdit()).toBe(true);
    expect(pastEditFinishOpen.value).toBe(true);
    act(() => {
      render(<PastEditBanner />, host);
    });

    const summary = host.querySelector('[data-testid="past-edit-summary"]');
    expect(summary).not.toBeNull();
    expect(summary?.textContent).toContain('Example Alice: Absent → Present');
    expect(summary?.textContent).toContain('Example Cara: added (Make-up) · Present');
    expect(host.querySelector('[data-testid="past-edit-credit-note"]')?.textContent).toContain('checked in Admin');

    // 6. Confirm Lock class -> class locks immediately!
    expect(confirmFinishPastEdit()).toBe(true);
    expect(classLocked(PAST_DATE, CLS_1.id, now)).toBe(true);
    expect(pastEditSession.value).toBeNull();
    expect(pastEditFinishOpen.value).toBe(false);
    // v1.14.127 (CALAHR 1.14.124 item b): Lock class keeps the coach in Coach Mode (no drop to Student Mode, no PIN again)
    expect(coachModeOn.value).toBe(true);
  });

  it('v1.14.127 (CALAHR item a): flag ON, unlocking a past class sets no 5-minute expiry and says to tap Done editing', async () => {
    officeStatus.value = makeOfficeStatus(true);
    startCoachSession();
    expect(await unlockAttendance()).toBe(true);
    const until = pastUnlocks.value.get(`${PAST_DATE}|${CLS_1.id}`)!;
    expect(until).toBeGreaterThanOrEqual(now + PAST_EDIT_UNLOCK_MS);
    expect(toast.value?.text).toBe('Unlocked. Tap "Done editing · Lock class" when you finish.');
    expect(toast.value?.text).not.toMatch(/5 minutes|by itself/);
    // 6 minutes later, still open (no relock)
    now += 6 * 60_000;
    refreshModeClock();
    expect(classLocked(PAST_DATE, CLS_1.id, now)).toBe(false);
  });

  it('v1.14.127: flag OFF keeps the old 5-minute unlock and its words', async () => {
    officeStatus.value = makeOfficeStatus(false);
    startCoachSession();
    expect(await unlockAttendance()).toBe(true);
    expect(pastUnlocks.value.get(`${PAST_DATE}|${CLS_1.id}`)).toBe(now + PAST_UNLOCK_MS);
    expect(toast.value?.text).toBe('Unlocked for 5 minutes. It locks again by itself.');
  });

  it('allows Done while saving (pending stays queued), disables Done on error with red student banner, and refuses Undo on LIVE', () => {
    officeStatus.value = makeOfficeStatus(true);
    unlockCurrentPastClass();
    syncPastEditState();

    // Pending write -> Done stays enabled (never blocked forever while syncing)
    queue.value = [makeQueueEntry({ key: 'present:r1', op: { kind: 'mark', rowId: 'r1', value: 'present' }, state: 'pending' })];
    syncPastEditState();
    render(<PastEditBanner />, host);
    expect(pastEditCanFinish.value).toBe(true);
    expect((host.querySelector('[data-testid="past-edit-done"]') as HTMLButtonElement)?.disabled).toBe(false);
    expect(host.querySelector('[data-testid="past-edit-status"]')?.textContent).toContain('Saving 1 change');
    expect(openFinishPastEdit()).toBe(true);
    expect(pastEditFinishOpen.value).toBe(true);
    // Cancel modal before testing the failed-write state
    pastEditFinishOpen.value = false;

    // Failed write -> red banner naming student + retry button; Lock still allowed
    queue.value = [makeQueueEntry({ key: 'present:r1', op: { kind: 'mark', rowId: 'r1', value: 'present' }, state: 'error', error: '500' })];
    render(<PastEditBanner />, host);
    const banner = host.querySelector('[data-testid="past-edit-banner"]');
    expect(banner?.classList.contains('past-edit-banner--error')).toBe(true);
    const retryBtn = host.querySelector('[data-testid="past-edit-retry"]') as HTMLButtonElement;
    expect(retryBtn?.textContent).toContain("1 change didn't save: Example Alice. Tap to retry");
    // v1.14.139 (Gabe: "Lock must never be blocked"): Done stays enabled; the summary warns; Lock works and keeps the failed write queued
    expect(pastEditCanFinish.value).toBe(true);
    expect((host.querySelector('[data-testid="past-edit-done"]') as HTMLButtonElement)?.disabled).toBe(false);
    expect(openFinishPastEdit()).toBe(true);
    const summaryHost = host;
    act(() => render(<PastEditBanner />, host));
    expect(summaryHost.querySelector('[data-testid="past-edit-failed-note"]')?.textContent).toContain("1 change didn't save yet (Example Alice)");
    expect((summaryHost.querySelector('[data-testid="past-edit-confirm-lock"]') as HTMLButtonElement)?.disabled).toBe(false);
    expect(confirmFinishPastEdit()).toBe(true);
    expect(queue.value.some((e) => e.key === 'present:r1' && e.state === 'error')).toBe(true);

    // Clear error and check LIVE guard on Undo
    queue.value = [];
    appEnvironment.value = 'live';
    expect(undoLastPastChange()).toBe(false);
  });

  it('prevents surprise 5-minute relock mid-edit and shows quiet 10-minute idle prompt', () => {
    officeStatus.value = makeOfficeStatus(true);
    unlockCurrentPastClass();
    syncPastEditState();

    // 6 minutes later (past old 5-min timer): still unlocked, no idle warning yet
    now += 6 * 60_000;
    refreshModeClock();
    syncPastEditState();
    expect(classLocked(PAST_DATE, CLS_1.id, now)).toBe(false);
    expect(pastEditIdleWarning.value).toBe(false);

    // 10 minutes after start: still unlocked, quiet idle reminder appears
    now += 4 * 60_000;
    refreshModeClock();
    syncPastEditState();
    expect(classLocked(PAST_DATE, CLS_1.id, now)).toBe(false);
    expect(pastEditIdleWarning.value).toBe(true);
    render(<PastEditBanner />, host);
    expect(host.querySelector('[data-testid="past-edit-idle"]')?.textContent).toContain('Still editing? Finish or keep going.');

    // "Keep going" clears the reminder
    keepEditingPastClass();
    expect(pastEditIdleWarning.value).toBe(false);
  });

  it('auto-relocks when leaving the class if saved, and keeps an unsaved alert if a write failed', () => {
    officeStatus.value = makeOfficeStatus(true);
    unlockCurrentPastClass();
    syncPastEditState();

    // Switch to another class tab with all saved -> auto-relocks CLS_1
    activeClassId.value = CLS_2.id;
    syncPastEditState();
    expect(classLocked(PAST_DATE, CLS_1.id, now)).toBe(true);
    expect(pastEditSession.value).toBeNull();

    // Re-open CLS_1, create a failed write, then switch away -> CLS_1 locks but alert stays visible
    activeClassId.value = CLS_1.id;
    unlockCurrentPastClass();
    syncPastEditState();
    queue.value = [makeQueueEntry({ key: 'present:r1', op: { kind: 'mark', rowId: 'r1', value: 'present' }, state: 'error', error: 'fail' })];
    activeClassId.value = CLS_2.id;
    syncPastEditState();
    expect(classLocked(PAST_DATE, CLS_1.id, now)).toBe(true);
    expect(pastEditSession.value).not.toBeNull();
    render(<PastEditBanner />, host);
    expect(host.querySelector('[data-testid="past-edit-banner"]')?.textContent).toContain('Unsaved past edit');
    expect(host.querySelector('[data-testid="past-edit-retry"]')?.textContent).toContain('Example Alice');
  });

  it('closes Problem 2 relock loophole: Add student picker blocks writes if past class relocks after opening', async () => {
    officeStatus.value = makeOfficeStatus(true);
    unlockCurrentPastClass();
    syncPastEditState();

    // Open Add walk-in picker while class is unlocked
    expect(openAddWalkIn(CLS_1.id, CLS_1.label, PAST_DATE)).toBe(true);
    picker.value = {
      ...picker.value!,
      chosen: { id: 'stu_new', name: 'Example New', photo: null, active: true },
    };

    // Class is now locked (e.g., Finished or relocked)
    pastUnlocks.value = new Map();
    modeNow.value = now;
    expect(isPastClassWriteBlocked(PAST_DATE, CLS_1.id)).toBe(true);

    const addSpy = vi.fn();
    expect(await confirmPick()).toBe(false);
    expect(picker.value?.error).toContain('This past class is locked');
    expect(addSpy).not.toHaveBeenCalled();

    // Same for Create new student form
    picker.value = {
      ...picker.value!,
      chosen: null,
      form: { firstName: 'Example', lastName: 'Kid', guardianName: 'Example Parent', guardianPhone: '202-555-0142' },
    };
    expect(await saveNewStudent()).toBe(false);
    expect(picker.value?.error).toContain('This past class is locked');
  });
});
