/** @vitest-environment happy-dom */
// v1.5.1-dev: 3-tap cycle, Attendance Completed -> blanks become Absent, why-absent
// gating, always-open-in-Student-check-in, unlock choice, sign-in -> Clock In Suggested.
// TEST/mock data only; nothing here talks to a network.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { v15 } from '../src/config/v15';
import { blanksToMarkAbsent, markOf, markPatch, nextMark } from '../src/domain/attendanceMark';
import { isAbsentRecord } from '../src/domain/checkInAndInvite';
import { zonedTimeToMs, addDays } from '../src/domain/dates';
import { clockInScreenShows } from '../src/domain/timeTracking';
import { setClock } from '../src/lib/clock';
import { landingClassId } from '../src/domain/rosterModes';
import { activeClassId, classes, classesFor, elevation, openOnUpcomingClass, pinPrompt, rowById, serverRows, submitPrompt, today, togglePresent } from '../src/state/store';
import { markChangeAsk } from '../src/state/store';
import {
  chooseAfterUnlock,
  coachWindowKey,
  completeAttendance,
  enterCoachMode,
  enterStudentCheckInOnSignIn,
  lockedClassKeys,
  refreshModeClock,
  resetRosterModes,
  rosterMode,
  startRosterModes,
  unlockChoice,
  unlockToCoachMode,
} from '../src/state/rosterMode';
import { dismissGate, signInGatePending, startSignInGate } from '../src/state/timeClock';
import { clearQueue, queue } from '../src/sync/syncEngine';
import { pendingAbsent, pendingPresent } from '../src/sync/queue';
import { setTestTool } from '../src/testTools';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const TABS = [
  { id: 'mini', label: '3:10 Mini Ninjas' },
  { id: 'samu', label: '4:00 Samurai Squad' },
  { id: 'teen', label: '5:05 Teen and Adult' },
];
const at = (date: string, hhmm: string) => zonedTimeToMs(date, hhmm);

describe('attendance mark: Present -> Absent -> blank -> Present', () => {
  it('cycles in a fixed order and never marks both', () => {
    expect(markOf({ present: false })).toBe('blank');
    expect(markOf({ present: false, absent: true })).toBe('absent');
    expect(markOf({ present: true, absent: true })).toBe('present'); // present wins if data ever disagrees
    expect(nextMark('blank')).toBe('present');
    expect(nextMark('present')).toBe('absent');
    expect(nextMark('absent')).toBe('blank');
    let m = markOf({ present: false });
    const seen = [m];
    for (let i = 0; i < 6; i++) seen.push((m = nextMark(m)));
    expect(seen).toEqual(['blank', 'present', 'absent', 'blank', 'present', 'absent', 'blank']);
  });

  it('writes distinct payloads for Present, Absent and blank', () => {
    expect(markPatch('present')).toEqual({ present: true, absent: false });
    expect(markPatch('absent')).toEqual({ present: false, absent: true });
    expect(markPatch('blank')).toEqual({ present: false, absent: false });
  });

  it('Attendance Completed picks only blank TEST student rows', () => {
    const r = (id: string, o: Partial<{ present: boolean; absent: boolean; isTest: boolean; role: string }>) => ({
      id, present: false, absent: false, isTest: true, role: 'student', ...o,
    });
    const rows = [
      r('blank', {}),
      r('present', { present: true }),
      r('absent', { absent: true }),
      r('coach', { role: 'coach' }),
      r('live', { isTest: false }),
    ];
    expect(blanksToMarkAbsent(rows, false).map((x) => x.id)).toEqual(['blank']);
    expect(blanksToMarkAbsent(rows, true).map((x) => x.id)).toEqual(['blank', 'coach']);
    expect(v15.completeMarksStaffAbsent).toBe(false);
  });

  it('why-absent is enabled ONLY for Absent, never for blank (default rule)', () => {
    expect(v15.absentRule).toBe('marked-absent');
    const base = { classStarted: true, locked: true, isPast: true };
    expect(isAbsentRecord({ ...base, present: false, absent: true })).toBe(true);
    expect(isAbsentRecord({ ...base, present: false, absent: false })).toBe(false);
    expect(isAbsentRecord({ ...base, present: false })).toBe(false);
    expect(isAbsentRecord({ ...base, present: true, absent: false })).toBe(false);
    // The Coach view passes the row's absent flag into the gate.
    expect(read('src/ui/CoachView.tsx')).toMatch(/absent: row\.absent/);
  });
});

describe('roster: tap cycle, Attendance Completed, unlock choice, sign-in landing', () => {
  const t = () => today.value;
  const row = (over: Partial<RosterRow> = {}): RosterRow => ({
    id: 'recTESTrow1', gymId: 'mima', isTest: true, date: t(), classId: 'samu', studentId: 's1', studentName: 'Pua Yamada',
    firstName: 'Pua', soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
    presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: false, ...over,
    // v1.7.8: one card per student per class, so each fixture row is its own student unless a test says otherwise.
    ...(over.studentId === undefined && over.id ? { studentId: `s-${over.id}` } : {}),
  });
  const pin = async (code = '1234') => {
    for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
    expect(pinPrompt.value).not.toBeNull();
    return submitPrompt(code);
  };
  const tick = () => new Promise((r) => setTimeout(r, 5));

  beforeEach(async () => {
    (v15 as { autoAdvanceAfterComplete: boolean }).autoAdvanceAfterComplete = false; // v1.5.3 auto-advance is tested in v153.test.ts
    setTestTool('latencyMs', 0);
    setTestTool('offline', false); // sync is never started in this file, so nothing is sent; the queue is inspected instead
    await clearQueue();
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
  afterEach(async () => {
    setClock();
    resetRosterModes();
    await clearQueue();
    setTestTool('offline', false);
  });

  it('Student Check-in (live class): a tap cycles Present -> Absent -> blank -> Present (one coalesced queue entry; today never asks, Gabe 9:09 PM)', async () => {
    expect(rosterMode.value).toBe('student');
    const marks: string[] = [];
    for (let i = 0; i < 4; i++) {
      await togglePresent('recTESTrow1');
      await tick();
      expect(markChangeAsk.value).toBeNull();
      marks.push(markOf(rowById('recTESTrow1')!));
    }
    expect(marks).toEqual(['present', 'absent', 'blank', 'present']);
    expect(queue.value).toHaveLength(1); // rapid taps coalesce: one write, latest mark wins
    expect(queue.value[0].op).toEqual({ kind: 'mark', rowId: 'recTESTrow1', value: 'present' });
  });

  it('a past class is locked (v1.14.19, Gabe item 3a): a tap changes nothing until a coach unlocks it', async () => {
    const past = addDays(t(), -7);
    serverRows.value = [row({ id: 'recTESTpast', date: past })];
    await togglePresent('recTESTpast');
    await tick();
    expect(markOf(rowById('recTESTpast')!)).toBe('blank');
    expect(markChangeAsk.value).toBeNull();
  });

  it('Attendance Completed turns every remaining blank into Absent, then locks', async () => {
    serverRows.value = [
      row({ id: 'recTESTblank1' }),
      row({ id: 'recTESTblank2', studentName: 'Noa Yamada', firstName: 'Noa' }),
      row({ id: 'recTESTpresent', studentName: 'Ana Lee', firstName: 'Ana', present: true }),
      row({ id: 'recTESTabsent', studentName: 'Bo Kim', firstName: 'Bo', absent: true }),
      row({ id: 'recTESTcoach', studentName: 'Gabe', firstName: 'Gabe', role: 'head_coach' as RosterRow['role'] }),
      row({ id: 'recLIVEhal', studentName: 'Hal Brennan', firstName: 'Hal', isTest: false }),
    ];
    const p = enterCoachMode();
    await pin();
    await p;
    expect(completeAttendance({ markAbsent: true })).toBe(true);
    await tick();
    expect(rosterMode.value).toBe('locked');
    const ops = queue.value.map((e) => e.op).sort((a, b) => ('rowId' in a && 'rowId' in b ? a.rowId.localeCompare(b.rowId) : 0));
    expect(ops).toEqual([
      { kind: 'mark', rowId: 'recTESTblank1', value: 'absent' },
      { kind: 'mark', rowId: 'recTESTblank2', value: 'absent' },
    ]);
    expect(markOf(rowById('recTESTblank1')!)).toBe('absent');
    expect(markOf(rowById('recTESTpresent')!)).toBe('present');
    expect(markOf(rowById('recTESTabsent')!)).toBe('absent');
    expect(markOf(rowById('recTESTcoach')!)).toBe('blank'); // staff untouched (config)
    expect(markOf(rowById('recLIVEhal')!)).toBe('blank'); // live rows are never written in Phase 1
    // Locked: taps do nothing.
    await togglePresent('recTESTpresent');
    await tick();
    expect(markOf(rowById('recTESTpresent')!)).toBe('present');
  });

  // v1.6.0: Coach mode was removed (Gabe, 16 Nov 2026); superseded by tests/v160.test.ts.
  it.skip('unlock: PIN, then a two-button choice (Coach Check-in or Student Check-in); cancel stays locked', async () => {
    const p = enterCoachMode();
    await pin();
    await p;
    completeAttendance();
    expect(rosterMode.value).toBe('locked');

    let u = unlockToCoachMode();
    await pin();
    expect(await u).toBe(true);
    expect(unlockChoice.value).not.toBeNull();
    expect(rosterMode.value).toBe('locked'); // nothing changes until a choice is made
    expect(chooseAfterUnlock('cancel')).toBe(false);
    expect(rosterMode.value).toBe('locked');

    u = unlockToCoachMode();
    await pin();
    await u;
    expect(chooseAfterUnlock('student')).toBe(true);
    expect(rosterMode.value).toBe('student');
    expect(coachWindowKey.value).toBeNull();

    const p2 = enterCoachMode();
    await pin();
    await p2;
    completeAttendance();
    u = unlockToCoachMode();
    await pin();
    await u;
    expect(chooseAfterUnlock('coach')).toBe(true);
    expect(rosterMode.value).toBe('coach');

    // The choice UI has both buttons.
    const tabs = read('src/ui/Tabs.tsx');
    expect(tabs).toMatch(/Coach Check-in/);
    expect(tabs).toMatch(/Student Check-in/);
  });

  it('lock persists after an app restart (saved on this iPad, reloaded by a fresh app start)', async () => {
    const p = enterCoachMode();
    await pin();
    await p;
    completeAttendance();
    expect(rosterMode.value).toBe('locked');
    const saved = JSON.parse(localStorage.getItem('mima.v15.lockedClasses') ?? '[]');
    expect(saved).toEqual([`${t()}|samu`]);
    // Simulate a restart: a brand-new module graph reads the saved locks on start-up.
    vi.resetModules();
    const fresh = await import('../src/state/rosterMode');
    expect([...fresh.lockedClassKeys.value]).toEqual([`${t()}|samu`]);
  });

  // v1.6.0: Coach mode was removed (Gabe, 16 Nov 2026); superseded by tests/v160.test.ts.
  it.skip('every sign-in opens in Student check-in, whatever mode was saved', async () => {
    const p = enterCoachMode();
    await pin();
    await p;
    expect(rosterMode.value).toBe('coach');
    enterStudentCheckInOnSignIn();
    expect(rosterMode.value).toBe('student');
    // It lands on the class whose check-in is open (3:50 pm -> 4:00 Samurai Squad), not the one still running.
    activeClassId.value = 'mini';
    openOnUpcomingClass();
    expect(activeClassId.value).toBe('samu');

    const p2 = enterCoachMode();
    await pin();
    await p2;
    completeAttendance();
    expect(rosterMode.value).toBe('locked');
    expect(lockedClassKeys.value.size).toBe(1);
    // v1.5.2-dev (Gabe): a completed class stays locked after re-sign-in...
    enterStudentCheckInOnSignIn();
    expect(v15.signInClearsLocks).toBe(false);
    expect(v15.persistLocksOnThisIpad).toBe(true);
    expect(lockedClassKeys.value.size).toBe(1);
    expect(rosterMode.value).toBe('locked');
    // ...and the landing moves on to the next class's Student Check-in.
    openOnUpcomingClass();
    expect(activeClassId.value).toBe('teen');
    expect(rosterMode.value).toBe('student');
    // No next class (the 5:05 is completed too): stay on the locked roster.
    lockedClassKeys.value = new Set([...lockedClassKeys.value, `${t()}|teen`]);
    activeClassId.value = 'mini';
    openOnUpcomingClass();
    expect(activeClassId.value).toBe('samu');
    expect(rosterMode.value).toBe('locked');
    expect(read('src/ui/App.tsx')).toMatch(/enterStudentCheckInOnSignIn\(\);[\s\S]*startRosterModes\(\);/);
  });

  it('sign-in -> Clock In Suggested -> Student check-in', () => {
    const someoneOut = { show: false, missing: [{ staffId: 'x' }] as never[] };
    const everyoneIn = { show: false, missing: [] as never[] };
    // Before sign-in, outside the pre-class window: no screen.
    expect(clockInScreenShows(someoneOut, false)).toBe(false);
    // Right after sign-in: the screen comes first (even outside the window).
    enterStudentCheckInOnSignIn();
    startSignInGate();
    expect(signInGatePending.value).toBe(true);
    expect(clockInScreenShows(someoneOut, signInGatePending.value)).toBe(true);
    // Completed (everyone clocked in) -> it closes.
    expect(clockInScreenShows(everyoneIn, signInGatePending.value)).toBe(false);
    // Dismissed -> it closes, and the roster underneath is Student check-in.
    dismissGate();
    expect(signInGatePending.value).toBe(false);
    expect(clockInScreenShows(someoneOut, signInGatePending.value)).toBe(false);
    expect(rosterMode.value).toBe('student');
    // The pre-class window rule from v1.4.9 still applies on its own.
    expect(clockInScreenShows({ show: true, missing: [] as never[] }, false)).toBe(true);
    const app = read('src/ui/App.tsx');
    expect(app.indexOf('enterStudentCheckInOnSignIn();')).toBeLessThan(app.indexOf('startSignInGate();'));
  });
});

describe('v1.5.2-dev: landing, labels, Coach view photo', () => {
  const D = '2026-11-15';
  const at2 = (hm: string) => zonedTimeToMs(D, hm);
  it('landingClassId: current class, else the next one; a completed class is skipped; none left = locked', () => {
    const none = new Set<string>();
    expect(landingClassId(D, TABS, at2('10:00'), 15, none)).toBe('mini'); // before the first window: the next class
    expect(landingClassId(D, TABS, at2('15:50'), 15, none)).toBe('samu');
    expect(landingClassId(D, TABS, at2('15:50'), 15, new Set([`${D}|samu`]))).toBe('samu'); // v1.8.5: a completed class stays on screen until the next check-in opens
    expect(landingClassId(D, TABS, at2('17:30'), 15, new Set([`${D}|teen`]))).toBe('teen'); // last class done: its locked view
    expect(landingClassId(D, [], at2('15:50'), 15, none)).toBeNull();
  });

  it('#30: mode names match the unlock sheet exactly', () => {
    expect(v15.modeLabels.student).toBe('Student Check-in');
    expect(v15.modeLabels.coach).toBe('Coach Check-in');
    const tabs = read('src/ui/Tabs.tsx');
    expect(tabs).toMatch(/>\s*Coach Check-in\s*</);
    expect(tabs).toMatch(/>\s*Student Check-in\s*</);
    const header = read('src/ui/Header.tsx');
    expect(header).toMatch(/mode !== 'student' && mode !== 'coach'/); // one banner for both
    expect(header).not.toMatch(/mode-banner__sub/); // #29
  });

  it('#34/#35: the Coach view photo taps through the same cycle and shows the Present style', () => {
    const cv = read('src/ui/CoachView.tsx');
    expect(cv).toMatch(/class=\{`essentials__photo[\s\S]*?onClick=\{\(\) => void togglePresent\(row\.id\)\}/);
    // v1.7.5: the marks come from the shared component used by the roster card too (tests/v175.test.ts).
    expect(cv).toMatch(/<PhotoMarks mark=\{markOf\(row\)\} \/>/);
    const marks = read('src/ui/PhotoMarks.tsx');
    expect(marks).toMatch(/mark === 'present'\) return <PresentCheck \/>/);
    expect(marks).toMatch(/mark === 'absent'\) \{\s*return \(\s*<span class="photo-absent-badge"/); // v1.14.63: centred ABSENT badge
    const css = read('src/styles/app.css');
    expect(css).toMatch(/\.essentials__pic\.is-present \.essentials__photo img,[\s\S]*brightness\(1\.14\)/);
    expect(css).toMatch(/\.essentials__photo\.is-present \{ box-shadow: 0 0 0 2px #8eefb4/);
  });

  it('#13: Attendance Completed is docked under the roster, not floating over it', () => {
    const css = read('src/styles/app.css');
    const last = css.slice(css.lastIndexOf('.complete-bar {'));
    expect(last).toMatch(/position: static/);
    expect(read('src/ui/DetailViews.tsx')).not.toMatch(/Proposal — for Gabe/); // #29
  });
});

describe('queue overlay for marks', () => {
  it('pending marks drive Present and Absent separately', () => {
    const e = (rowId: string, value: 'present' | 'absent' | 'blank', seq: number) => ({
      key: `present:${rowId}`, op: { kind: 'mark' as const, rowId, value }, seq, version: 1, attempts: 0, nextAttemptAt: 0, state: 'pending' as const, createdAt: 0,
    });
    const q = [e('a', 'present', 1), e('b', 'absent', 2), e('c', 'blank', 3)];
    expect([...pendingPresent(q)]).toEqual([['a', true], ['b', false], ['c', false]]);
    expect([...pendingAbsent(q)]).toEqual([['a', false], ['b', true], ['c', false]]);
  });
});

describe('v1.5.1-dev UI wiring and flags', () => {
  it('Present style copied from the v9/v10 mockups; Absent is muted and non-green', () => {
    const css = read('src/styles/app.css');
    expect(css).toMatch(/\.card--present \.photo-img,[\s\S]*brightness\(1\.14\) saturate\(1\.22\) contrast\(1\.04\)/);
    expect(css).toMatch(/0 0 0 2px #8eefb4, 0 0 14px 3px rgba\(80, 210, 130, 0\.45\)/);
    expect(read('src/ui/icons.tsx')).toMatch(/fill="#159A45"/);
    const absent = css.slice(css.indexOf('.card--absent {'), css.indexOf('/* ---- Header'));
    expect(absent).toMatch(/grayscale/);
    expect(absent).not.toMatch(/#5fc887|#8eefb4|#159A45/i);
  });

  it('v1.14.18: demo-build features ON (Gabe 22 Nov: flags on unless risky); why-absent stays gated to Absent, draft only', () => {
    expect(v15.features).toEqual({ membership: true, membershipPopup: true, suggestAsEnrollment: true, checkInWhyAbsent: true, coachClockIn: true /* mock build; greyed in production */, payrollStatement: false });
  });
});
