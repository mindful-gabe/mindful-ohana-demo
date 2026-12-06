/** @vitest-environment happy-dom */
// v1.5.0-dev: roster modes, Week 1–4 memberships, Check in on Student
// (why absent?), Suggest as Enrollment, and the coach approval queue (drafts only).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { api, type RosterRow } from '../src/api';
import { MockProxyAdapter } from '../src/api/mock/mockAdapter';
import { buildFixtures } from '../src/api/mock/fixtures';
import { v15 } from '../src/config/v15';
import { lookupDetail } from '../src/domain/attendanceDetail';
import {
  CHECK_IN_WHY_ABSENT_LABEL,
  checkInDraftText,
  endsWithTeamSignoff,
  isAbsentRecord,
  trialInviteDraftText,
} from '../src/domain/checkInAndInvite';
import { todayInStudioTz, zonedTimeToMs } from '../src/domain/dates';
import { TEAM_SIGNOFF } from '../src/domain/makeupInvestigation';
import {
  coveredWeekOrder,
  cycleStartOnOrBefore,
  cycleWeekIndex,
  enrollmentDateFacts,
  formatMembershipStart,
  formatWeekType,
  isCycleStart,
  isSunday,
  membershipStartFor,
  membershipStartProblems,
  nextCycleStart,
  rawWeekOfMonth,
  studentsWithSeveralActiveMemberships,
  sundayOnOrBefore,
  weekOfMonth,
  WAITLISTED_STATUS,
} from '../src/domain/membership';
import {
  canTapPresent,
  checkInOpensAtMs,
  classStartMs,
  currentCheckInWindow,
  gearActionFor,
  nextCheckInWindow,
  resolveRosterMode,
  showCoachTools,
  windowKey,
} from '../src/domain/rosterModes';
import { setClock } from '../src/lib/clock';
import {
  addDraft,
  approveDraft,
  inboxBadgeCount,
  inboxItems,
  pendingApprovals,
  resetInbox,
  sendMessage,
  skipDraft,
} from '../src/state/inbox';
import {
  activeClassId,
  classes,
  classesFor,
  pinPrompt,
  serverRows,
  submitPrompt,
  today,
  elevation,
} from '../src/state/store';
import {
  coachToolsVisible,
  coachWindowKey,
  completeAttendance,
  enterCoachMode,
  presentTapAllowed,
  refreshModeClock,
  resetRosterModes,
  rosterMode,
  startRosterModes,
  unlockToCoachMode,
  unlockChoice,
  chooseAfterUnlock,
} from '../src/state/rosterMode';
import { setTestTool } from '../src/testTools';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

const D = '2026-11-15'; // a Sunday (Hawaii)
const TABS = [
  { id: 'mini', label: '3:10 Mini Ninjas' },
  { id: 'samu', label: '4:00 Samurai Squad' },
  { id: 'teen', label: '5:05 Teen and Adult' },
];
const at = (date: string, hhmm: string) => zonedTimeToMs(date, hhmm);

// ---------------------------------------------------------------------------
describe('roster mode timing', () => {
  it('opens Student check-in exactly 15 minutes before each class, Hawaii time', () => {
    expect(v15.studentCheckInMinutesBeforeClass).toBe(10); // v1.8.5: 10, not 15
    expect(classStartMs(D, '4:00 Samurai Squad')).toBe(at(D, '16:00'));
    expect(checkInOpensAtMs(D, '4:00 Samurai Squad', 15)).toBe(at(D, '15:45'));
    expect(checkInOpensAtMs(D, '3:10 Mini Ninjas', 15)).toBe(at(D, '14:55'));
    // 4:00 pm Hawaii is 02:00 UTC the next day.
    expect(new Date(classStartMs(D, '4:00 Samurai Squad')).toISOString()).toBe('2026-11-16T02:00:00.000Z');
  });

  it('finds the current and next window', () => {
    expect(currentCheckInWindow(D, TABS, at(D, '14:54'), 15)).toBeNull();
    expect(nextCheckInWindow(D, TABS, at(D, '14:54'), 15)!.classId).toBe('mini');
    expect(currentCheckInWindow(D, TABS, at(D, '14:55'), 15)!.classId).toBe('mini');
    expect(currentCheckInWindow(D, TABS, at(D, '15:44'), 15)!.classId).toBe('mini');
    expect(currentCheckInWindow(D, TABS, at(D, '15:45'), 15)!.classId).toBe('samu');
    expect(currentCheckInWindow(D, TABS, at(D, '16:15'), 15)!.classId).toBe('samu'); // never flips at :15 past
    expect(currentCheckInWindow(D, TABS, at(D, '16:50'), 15)!.classId).toBe('teen');
    expect(nextCheckInWindow(D, TABS, at(D, '16:50'), 15)).toBeNull();
  });

  it('Coach mode only while its window is current; locked wins; default is Student', () => {
    const w1 = windowKey(currentCheckInWindow(D, TABS, at(D, '15:50'), 15), D);
    const w2 = windowKey(currentCheckInWindow(D, TABS, at(D, '16:50'), 15), D);
    const none = new Set<string>();
    expect(resolveRosterMode({ classKey: 'k', currentWindowKey: w1, coachWindowKey: null, lockedClassKeys: none })).toBe('student');
    expect(resolveRosterMode({ classKey: 'k', currentWindowKey: w1, coachWindowKey: w1, lockedClassKeys: none })).toBe('coach');
    expect(resolveRosterMode({ classKey: 'k', currentWindowKey: w2, coachWindowKey: w1, lockedClassKeys: none })).toBe('student');
    expect(resolveRosterMode({ classKey: 'k', currentWindowKey: w1, coachWindowKey: w1, lockedClassKeys: new Set(['k']) })).toBe('locked');
  });

  it('taps, gear and coach tools per mode', () => {
    expect(canTapPresent('locked', { windowOpen: true, allowBeforeWindow: true })).toBe(false);
    expect(canTapPresent('student', { windowOpen: true, allowBeforeWindow: false })).toBe(true);
    expect(canTapPresent('student', { windowOpen: false, allowBeforeWindow: false })).toBe(false);
    expect(canTapPresent('coach', { windowOpen: false, allowBeforeWindow: false })).toBe(true);
    expect(gearActionFor('student')).toBe('menu-student-or-coach');
    expect(gearActionFor('coach')).toBe('coach-view');
    expect(gearActionFor('locked')).toBe('students-view-readonly');
    expect(showCoachTools('student', true)).toBe(false);
    expect(showCoachTools('locked', true)).toBe(false);
    expect(showCoachTools('coach', true)).toBe(true);
    expect(showCoachTools('student', false)).toBe(true);
    expect(showCoachTools(null, true)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
describe('roster mode state: transitions, PIN, locked roster', () => {
  const t = () => today.value;
  const row = (over: Partial<RosterRow> = {}): RosterRow => ({
    id: 'recTESTrow1', gymId: 'mima', isTest: true, date: t(), classId: 'samu', studentId: 's1', studentName: 'Pua Yamada',
    firstName: 'Pua', soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
    presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, ...over,
  });
  const pin = async (code = '1234') => {
    for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
    expect(pinPrompt.value).not.toBeNull();
    return submitPrompt(code);
  };

  beforeEach(() => {
    (v15 as { autoAdvanceAfterComplete: boolean }).autoAdvanceAfterComplete = false; // v1.5.3 auto-advance is tested in v153.test.ts
    setTestTool('latencyMs', 0);
    setTestTool('offline', false);
    resetRosterModes();
    elevation.value = null;
    classes.value = TABS.map((c) => ({ ...c, rosterChangeCount: 0 }));
    classesFor.value = { date: t(), list: classes.value };
    activeClassId.value = 'samu';
    serverRows.value = [row()];
    setClock(() => at(t(), '15:50'));
    startRosterModes();
    refreshModeClock();
  });
  afterEach(() => {
    setClock();
    resetRosterModes();
    resetInbox();
  });

  it('opens in Student check-in and never switches to Coach by itself', () => {
    expect(rosterMode.value).toBe('student');
    for (const hm of ['16:00', '16:15', '16:30', '17:30', '18:15']) {
      setClock(() => at(t(), hm));
      refreshModeClock();
      expect(rosterMode.value).toBe('student');
    }
    expect(coachToolsVisible.value).toBe(!v15.hideCoachToolsOutsideCoachMode);
  });

  // v1.6.0: Coach mode was removed (Gabe, 16 Nov 2026); superseded by tests/v160.test.ts.
  it.skip('Coach mode needs the PIN, switches the whole roster, and ends when the next check-in opens', async () => {
    const wrong = enterCoachMode();
    expect((await pin('9999')).ok).toBe(false);
    pinPrompt.value!.resolve(null);
    expect(await wrong).toBe(false);
    expect(rosterMode.value).toBe('student');

    const p = enterCoachMode();
    expect((await pin('1234')).ok).toBe(true);
    expect(await p).toBe(true);
    expect(rosterMode.value).toBe('coach');
    expect(coachToolsVisible.value).toBe(true);
    activeClassId.value = 'mini'; // the whole roster, any tab
    expect(rosterMode.value).toBe('coach');
    activeClassId.value = 'samu';

    setClock(() => at(t(), '16:49'));
    refreshModeClock();
    expect(rosterMode.value).toBe('coach');
    setClock(() => at(t(), '16:50')); // 5:05 check-in opens
    refreshModeClock();
    expect(rosterMode.value).toBe('student');
    expect(coachWindowKey.value).toBeNull();
    expect(activeClassId.value).toBe('teen'); // the roster moves to the class whose check-in opened
  });

  // v1.6.0: Coach mode was removed (Gabe, 16 Nov 2026); superseded by tests/v160.test.ts.
  it.skip('Attendance Completed locks the roster read-only; a coach unlocks it with the PIN', async () => {
    expect(completeAttendance()).toBe(false); // not from Student mode
    const p = enterCoachMode();
    await pin();
    await p;
    expect(completeAttendance()).toBe(true);
    expect(rosterMode.value).toBe('locked');
    expect(coachToolsVisible.value).toBe(!v15.hideCoachToolsOutsideCoachMode);
    expect(presentTapAllowed(row())).toBe(false);
    expect(presentTapAllowed(row({ present: true }))).toBe(false); // no undo either
    // Other classes are not locked.
    activeClassId.value = 'teen';
    expect(rosterMode.value).toBe('student');
    activeClassId.value = 'samu';
    expect(rosterMode.value).toBe('locked');
    // Still locked when the next window opens (it is that class's completed roster).
    setClock(() => at(t(), '16:50'));
    refreshModeClock();
    activeClassId.value = 'samu';
    expect(rosterMode.value).toBe('locked');

    const u = unlockToCoachMode();
    await pin();
    expect(await u).toBe(true);
    // v1.5.1-dev: after the PIN the roster stays locked until the coach picks a view.
    expect(rosterMode.value).toBe('locked');
    expect(unlockChoice.value).not.toBeNull();
    expect(chooseAfterUnlock('coach')).toBe(true);
    expect(rosterMode.value).toBe('coach');
    expect(presentTapAllowed(row())).toBe(true);
  });

  it('Student taps work in the check-in window (tap to mark, tap again to undo)', () => {
    expect(presentTapAllowed(row())).toBe(true);
    expect(presentTapAllowed(row({ present: true }))).toBe(true);
  });

  it('before the first window, Student taps follow the config flag', () => {
    setClock(() => at(t(), '10:00'));
    refreshModeClock();
    expect(rosterMode.value).toBe('student');
    const prev = v15.allowStudentTapsBeforeWindow;
    try {
      (v15 as { allowStudentTapsBeforeWindow: boolean }).allowStudentTapsBeforeWindow = false;
      expect(presentTapAllowed(row())).toBe(false);
      (v15 as { allowStudentTapsBeforeWindow: boolean }).allowStudentTapsBeforeWindow = true;
      expect(presentTapAllowed(row())).toBe(true);
    } finally {
      (v15 as { allowStudentTapsBeforeWindow: boolean }).allowStudentTapsBeforeWindow = prev;
    }
  });
});

// ---------------------------------------------------------------------------
describe('Week 1–4 memberships', () => {
  it('uses Sunday-start weeks: Nov 2026 week 1 is Sun Nov 1, week 2 is Sun Nov 8', () => {
    expect(isSunday('2026-11-08')).toBe(true);
    expect(isSunday('2026-11-09')).toBe(false);
    expect(sundayOnOrBefore('2026-11-12')).toBe('2026-11-08');
    expect(sundayOnOrBefore('2026-11-08')).toBe('2026-11-08');
    expect(weekOfMonth('2026-11-01')).toBe(1);
    expect(weekOfMonth('2026-11-08')).toBe(2);
    expect(weekOfMonth('2026-11-14')).toBe(2); // Saturday belongs to the week of Sun Nov 8
    expect(weekOfMonth('2026-11-15')).toBe(3);
    expect(weekOfMonth('2026-11-22')).toBe(4);
    expect(weekOfMonth('2026-12-01')).toBe(4); // Tue Dec 1 is in the week of Sun Nov 29 (a 5th Sunday)
    expect(weekOfMonth('2026-12-06')).toBe(1);
  });

  it('a Week 2 membership covers 2, 3, 4, then wraps to week 1', () => {
    expect(coveredWeekOrder(2)).toEqual([2, 3, 4, 1]);
    expect(coveredWeekOrder(1)).toEqual([1, 2, 3, 4]);
    expect(coveredWeekOrder(4)).toEqual([4, 1, 2, 3]);
    expect(cycleWeekIndex(2, '2026-11-08')).toBe(1);
    expect(cycleWeekIndex(2, '2026-11-15')).toBe(2);
    expect(cycleWeekIndex(2, '2026-11-22')).toBe(3);
    expect(cycleWeekIndex(2, '2026-12-06')).toBe(4); // wrapped to week 1 of December
    expect(cycleWeekIndex(2, '2026-12-13')).toBe(1); // the next cycle
    expect(nextCycleStart(2, '2026-11-15')).toBe('2026-12-13');
    expect(cycleStartOnOrBefore(2, '2026-11-16')).toBe('2026-11-08');
    expect(isCycleStart(2, '2026-11-08')).toBe(true);
    expect(isCycleStart(2, '2026-11-15')).toBe(false);
  });

  it('the 5th Sunday follows the config rule', () => {
    expect(rawWeekOfMonth('2026-11-29')).toBe(5);
    expect(weekOfMonth('2026-11-29', 'extends-week-4')).toBe(4);
    expect(weekOfMonth('2026-11-29', 'counts-as-week-1')).toBe(1);
  });

  it('start dates must be the Sunday of their week', () => {
    expect(membershipStartProblems(2, '2026-11-08')).toEqual([]);
    expect(membershipStartProblems(2, '2026-11-09')).toContain('not-sunday');
    expect(membershipStartProblems(3, '2026-11-08')).toEqual(['week-mismatch']);
    expect(membershipStartFor('2026-11-11')).toEqual({ startDate: '2026-11-08', weekType: 2 });
    expect(formatWeekType(2)).toBe('Week 2 membership');
    expect(formatMembershipStart('2026-11-08')).toBe('Starts Sun, Nov 8, 2026');
  });

  it('start date always shows; the end date only when one exists', () => {
    expect(enrollmentDateFacts({ startDate: '2025-03-03', endDate: null }).map((f) => f.label)).toEqual(['Starts']);
    expect(enrollmentDateFacts({ startDate: '2025-03-03', endDate: '2026-11-22' }).map((f) => f.label)).toEqual(['Starts', 'Ends']);
  });

  it('TEST fixtures: one active membership per student, every start is a valid Sunday', () => {
    const st = buildFixtures(todayInStudioTz());
    const list = Object.values(st.memberships);
    expect(list.length).toBeGreaterThan(10);
    expect(studentsWithSeveralActiveMemberships(list)).toEqual([]);
    for (const m of list) expect(membershipStartProblems(m.weekType, m.startDate)).toEqual([]);
    expect(studentsWithSeveralActiveMemberships([
      { status: 'active', memberStudentIds: ['a'] },
      { status: 'active', memberStudentIds: ['a', 'b'] },
      { status: 'ended', memberStudentIds: ['b'] },
    ])).toEqual(['a']);
  });
});

describe('mock proxy: membership, switches and Waitlisted records', () => {
  let m: MockProxyAdapter;
  const today0 = todayInStudioTz();
  beforeEach(async () => {
    setTestTool('latencyMs', 0);
    setTestTool('offline', false);
    setTestTool('failWrites', false);
    m = new MockProxyAdapter('mima');
    await m.reset();
  });

  it("Pua's Week 2 membership lists every enrollment, sibling Noa's included, with the current one marked", async () => {
    const t = await m.getRoster(today0);
    const cls = t.classes.find((c) => c.label === '4:00 Samurai Squad')!;
    const pua = t.rows.find((r) => r.classId === cls.id && r.studentName === 'Pua Yamada')!;
    const d = await m.getMembership(pua.id);
    expect(d.membership!.weekType).toBe(2);
    expect(isSunday(d.membership!.startDate)).toBe(true);
    expect(weekOfMonth(d.membership!.startDate)).toBe(2);
    expect(d.membership!.memberNames).toEqual(['Pua Yamada', 'Noa Yamada']);
    const names = new Set(d.enrollments.map((e) => e.studentName));
    expect(names).toEqual(new Set(['Pua Yamada', 'Noa Yamada']));
    expect(d.enrollments[0].studentName).toBe('Pua Yamada'); // the opened student first
    const current = d.enrollments.find((e) => e.id === d.currentEnrollmentId)!;
    expect(current.classId).toBe(cls.id);
    expect(current.endDate).toBeTruthy(); // switching soon: has a last day
    // The switch is its own record pointing at the old enrollment.
    const sw = d.enrollments.find((e) => e.kind === 'switch')!;
    expect(sw.switchedFromEnrollmentId).toBe(current.id);
    expect(sw.startDate! > today0).toBe(true);
    expect(sw.endDate).toBeNull();
    // A waitlist spot is a separate record with the Waitlisted status.
    const wait = d.enrollments.find((e) => e.kind === 'waitlist')!;
    expect(wait.status).toBe(WAITLISTED_STATUS);
    expect(wait.studentName).toBe('Noa Yamada');
    expect(wait.id).not.toBe(current.id);
    // Every record has a start date.
    expect(d.enrollments.every((e) => !!e.startDate)).toBe(true);
    // Waitlisted records never generate roster rows.
    expect(t.rows.some((r) => r.classId === cls.id && r.studentName === 'Noa Yamada')).toBe(false);
  });

  it('a drop-in with no enrollments has no membership', async () => {
    const t = await m.getRoster(today0);
    const finn = t.rows.find((r) => r.studentName === 'Finn Castillo')!;
    const d = await m.getMembership(finn.id);
    expect(d.membership).toBeNull();
    expect(d.enrollments).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe('Check in on Student (why absent?) — only when Absent', () => {
  const base = { classStarted: false, locked: false, isPast: false };
  it('is enabled only for an Absent record, never for Present', () => {
    expect(isAbsentRecord({ ...base, present: true }, 'not-present')).toBe(false);
    expect(isAbsentRecord({ ...base, present: false }, 'not-present')).toBe(true);
    expect(isAbsentRecord({ ...base, present: true, locked: true, isPast: true, classStarted: true }, 'not-present-after-class-start')).toBe(false);
    expect(isAbsentRecord({ ...base, present: false }, 'not-present-after-class-start')).toBe(false);
    expect(isAbsentRecord({ ...base, present: false, classStarted: true }, 'not-present-after-class-start')).toBe(true);
    expect(isAbsentRecord({ ...base, present: false, classStarted: true }, 'not-present-after-completed')).toBe(false);
    expect(isAbsentRecord({ ...base, present: false, locked: true }, 'not-present-after-completed')).toBe(true);
  });

  it('Coach view uses the renamed label and grays the button unless Absent', () => {
    const cv = read('src/ui/CoachView.tsx');
    expect(CHECK_IN_WHY_ABSENT_LABEL).toBe('Check in on Student (why absent?)');
    expect(cv).toMatch(/disabled=\{!absent \|\| mode === 'future'\}/);
    expect(cv).toMatch(/CHECK_IN_WHY_ABSENT_LABEL/);
    expect(read('src/styles/app.css')).toMatch(/\.ess-btn:disabled/);
  });

  it('drafts the §11.3 text with the team sign-off', () => {
    const t = checkInDraftText({ parentName: 'Malia Yamada', studentName: 'Pua Yamada' });
    expect(t).toBe("Aloha Malia, we're missing Pua at class right now. Is everything alright? Hope to see you soon! - Mindful Martial Arts team");
  });
});

describe('Suggest as Enrollment: Make-up, Trial or Drop-in', () => {
  it('offers exactly Make-up, Trial and Drop-in, each a real attendance_detail option', () => {
    expect(v15.suggestOptions.map((o) => o.label)).toEqual(['Make-up', 'Trial', 'Drop-in']);
    for (const o of v15.suggestOptions) expect(lookupDetail(o.detail)).toBeTruthy();
  });

  it('the mock suggestion queue accepts each option (nothing is enrolled)', async () => {
    setTestTool('latencyMs', 0);
    const m = new MockProxyAdapter('mima');
    await m.reset();
    const t = await m.getRoster(todayInStudioTz());
    const finn = t.rows.find((r) => r.studentName === 'Finn Castillo')!;
    for (const o of v15.suggestOptions) {
      const r = await m.suggestEnrollment({
        classId: finn.classId, date: finn.date, proposedDetail: o.detail, studentId: finn.studentId, newStudent: null,
        source: 'coach-view', notes: `TEST ${o.label}`, clientRequestId: `req-${o.label}`,
      });
      expect(r.status).toBe('queued');
    }
  });

  it('a Trial drafts an Invite to Join Class text signed - Mindful Martial Arts team', () => {
    const t = trialInviteDraftText({ parentName: 'Leah Okamura', studentName: 'Maya Okamura', classLabel: '4:00 Samurai Squad' });
    expect(t).toMatch(/^Aloha Leah, thank you for bringing Maya to try Samurai Squad!/);
    expect(t).toMatch(/join the class/);
    expect(t.endsWith(TEAM_SIGNOFF)).toBe(true);
    expect(endsWithTeamSignoff(t)).toBe(true);
    expect(TEAM_SIGNOFF).toBe('- Mindful Martial Arts team');
    const cv = read('src/ui/CoachView.tsx');
    expect(cv).toMatch(/kind: 'trial-invite'/);
    expect(cv).toMatch(/detail === 'Trial' && v15\.trialCreatesInviteDraft/);
  });
});

describe('coach approval queue: drafts only, never sends', () => {
  afterEach(() => resetInbox());

  it('Approve only marks a draft approved; the bell counts drafts waiting', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    const spies = (['patchAttendance', 'addToRoster', 'suggestEnrollment', 'recordStoreSale'] as const).map((k) =>
      vi.spyOn(api, k),
    );
    const openSpy = vi.spyOn(window, 'open');
    try {
      const a = addDraft({ kind: 'trial-invite', studentName: 'Maya Okamura', classLabel: '4:00 Samurai Squad', date: '2026-11-15', draftText: 'x - Mindful Martial Arts team' });
      const b = addDraft({ kind: 'check-in', studentName: 'Pua Yamada', classLabel: '4:00 Samurai Squad', date: '2026-11-15', draftText: 'y - Mindful Martial Arts team' });
      expect(inboxBadgeCount()).toBe(2);
      expect(pendingApprovals().map((i) => i.id).sort()).toEqual([a, b].sort());
      approveDraft(a);
      const ap = inboxItems.value.find((i) => i.id === a)!;
      expect(ap.status).toBe('approved');
      expect(ap.sentNote).toMatch(/No text was sent/);
      expect(inboxBadgeCount()).toBe(1);
      sendMessage(b); // the v1.4 name also only approves
      expect(inboxItems.value.find((i) => i.id === b)!.status).toBe('approved');
      expect(inboxBadgeCount()).toBe(0);
      const c = addDraft({ kind: 'check-in', studentName: 'Emi Sato', classLabel: '4:00 Samurai Squad', date: '2026-11-15', draftText: 'z' });
      skipDraft(c);
      expect(inboxItems.value.find((i) => i.id === c)!.status).toBe('skipped');
      await new Promise((r) => setTimeout(r, 20));
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(openSpy).not.toHaveBeenCalled();
      for (const s of spies) expect(s).not.toHaveBeenCalled();
      expect(inboxItems.value.some((i) => (i.status as string) === 'sent')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  });

  it('the queue code has no send path at all', () => {
    const inbox = read('src/state/inbox.ts');
    const ui = read('src/ui/Inbox.tsx');
    expect(v15.approveSends).toBe(false);
    for (const src of [inbox, ui]) {
      expect(src).not.toMatch(/fetch\(|api\.|openphone:|sms:|tryOpenScheme|mailto:/);
    }
    expect(ui).toMatch(/Approve/);
    expect(ui).not.toMatch(/>\s*Send\s*</);
  });
});

describe('v1.5.0-dev UI wiring', () => {
  it('no Add photo in the gear menu or on roster cards; the camera lives in Coach view', () => {
    const gear = read('src/ui/GearMenu.tsx');
    const card = read('src/ui/StudentCard.tsx');
    expect(gear).not.toMatch(/Add photo|beginPhotoCrop|type="file"/);
    // v1.13.0 (Gabe t291u item 9): the roster card now HAS a Coach-mode camera (picker/camera -> beginPhotoCrop).
    // v1.14: the card uses the same photo menu as Student details (Take new photo / Edit current photo).
    expect(card).toMatch(/<PhotoMenu row=\{row\} name=\{name\} size=\{17\} class="card__camera card__camera--photo" pinFirst=\{!coach\} \/>/); // v1.14.21: on the photo; v1.14.58: PIN first in Student mode
    expect(card).not.toMatch(/Add photo/);
    expect(gear).toMatch(/Students' View/);
    expect(gear).toMatch(/Coach mode/);
    expect(read('src/ui/CoachView.tsx')).toMatch(/essentials__cam/);
  });

  // v1.6.0: Coach mode was removed (Gabe, 16 Nov 2026); superseded by tests/v160.test.ts.
  it.skip('mode banner/pill, big bottom Attendance Completed, and the coach-tools flag', () => {
    const header = read('src/ui/Header.tsx');
    expect(header).toMatch(/ModeBanner/);
    expect(header).toMatch(/LockedCenter/);
    // v1.5.1-dev: Synced sits directly under the present count.
    expect(header).toMatch(/<div class="count-stack">\s*<div class="present-box"[\s\S]*?<\/div>\s*<SyncChip \/>/);
    const tabs = read('src/ui/Tabs.tsx');
    expect(tabs).toMatch(/export function CompleteBar[\s\S]*Attendance Completed/);
    expect(tabs).not.toMatch(/<small>/); // #29: no button subtitles
    expect(tabs).toMatch(/btn-add-student/);
    expect(read('src/ui/RosterScreen.tsx')).toMatch(/<CompleteBar \/>/);
    expect(tabs).toMatch(/coachToolsVisible/);
    expect(read('src/ui/Notice.tsx')).toMatch(/coachToolsVisible/);
    expect(v15.modeLabels).toEqual({ student: 'Student Check-in', coach: 'Coach Check-in', locked: 'Attendance Completed · Locked' });
    expect(read('src/styles/app.css')).toMatch(/\.roster--locked/);
  });

  it("locked Students' View is read-only (no Share or Purchase actions)", () => {
    const sv = read('src/ui/StudentSection.tsx');
    expect(sv).toMatch(/readOnly \? \{ display: 'none' \}/);
    expect(read('src/ui/DetailViews.tsx')).toMatch(/readOnly=\{studentViewReadOnly\.value\}/);
  });

  it('keeps the TEST MODE strip and the secret scan in the build', () => {
    expect(read('src/ui/Footer.tsx')).toMatch(/TEST MODE — not writing to live roster/);
    expect(JSON.parse(read('package.json')).scripts.build).toMatch(/check-no-secrets\.mjs/);
  });
});
