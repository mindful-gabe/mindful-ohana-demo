/** @vitest-environment happy-dom */
// v1.14.19: Gabe's feedback, 21 Nov 2026 9:08 PM (from his phone on LIVE v1.14.16), items 3, 4 and 6.
//   3a past dates are completed and locked (no "Mark completed", no "2026 · Past · coach PIN to edit")
//   3b the phone opens in Coach Mode and never times out; 3c a past unlock lasts 5 minutes; 3d one sign-in per phone install,
//   then remembered; 3e "Coach Mode - Gabe"
//   4  "You are changing this student's attendance status. Are you sure?" + "Yes, change to X" x2 + "No, never mind. Cancel."
//   6  Renee (admin) has every coach right
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RosterRow } from '../src/api';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
import { can, ROLE_PERMISSIONS } from '../src/domain/permissions';
import {
  activeClassId, answerMarkChange, classes, classesFor, elevation, markChangeAsk, markChangeOptions, needsMarkConfirm, pinPrompt, selectedDate,
  serverRows, today, togglePresent,
} from '../src/state/store';
import {
  coachModeOn, coachSessionUntil, exitCoachMode, PAST_UNLOCK_MS, presentTapAllowed, refreshModeClock, resetRosterModes, rosterMode, setCoachNeverTimesOut,
  startCoachSession, startRosterModes, touchCoachSession, unlockAttendance,
} from '../src/state/rosterMode';
import { coachModeLabel } from '../src/ui/Header';
import { detailLockReason } from '../src/state/detailEdit';
import { clearQueue } from '../src/sync/syncEngine';

const read = (p: string) => readFileSync(p, 'utf8');
const SAT = '2026-11-21';
const THU = '2026-11-19';
let now = zonedTimeToMs(SAT, '10:00');
const row = (id: string, date: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date, classId: 'samu', studentId: `s-${id}`, studentName: `Kid ${id}`, firstName: 'Kid', soundsLike: null,
  prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null, presents60ThisEnrollment: null, presents60AnyClass: null,
  attendanceDetail: 'Regular', present: false, absent: false, ...over,
}) as RosterRow;
const show = (date: string, rows: RosterRow[]) => {
  selectedDate.value = date;
  classes.value = [{ id: 'samu', label: 'Thu 4pm Samurai Squad' }] as never;
  classesFor.value = { date, list: classes.value };
  activeClassId.value = 'samu';
  serverRows.value = rows;
};
const tick = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

beforeEach(async () => {
  now = zonedTimeToMs(SAT, '10:00');
  setClock(() => now);
  today.value = SAT;
  resetRosterModes();
  startRosterModes();
  elevation.value = null;
  markChangeAsk.value = null;
  await clearQueue();
});
afterEach(() => {
  pinPrompt.value = null;
  resetRosterModes();
});

describe('3a/3c: past dates are locked; a coach unlock lasts 5 minutes', () => {
  it('a past class is locked with no completion on this iPad; taps are refused', () => {
    show(THU, [row('a', THU)]);
    expect(rosterMode.value).toBe('locked');
    expect(presentTapAllowed(serverRows.value[0])).toBe(false);
  });
  it('Coach unlock opens it for exactly 5 minutes, then it locks again by itself', async () => {
    show(THU, [row('a', THU)]);
    elevation.value = { token: 'c', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 3_600_000 } as never;
    startCoachSession();
    expect(await unlockAttendance()).toBe(true);
    expect(rosterMode.value).not.toBe('locked');
    expect(presentTapAllowed(serverRows.value[0])).toBe(true);
    now += PAST_UNLOCK_MS - 1000;
    refreshModeClock();
    expect(rosterMode.value).not.toBe('locked');
    now += 2000;
    refreshModeClock();
    expect(rosterMode.value).toBe('locked');
    expect(PAST_UNLOCK_MS).toBe(5 * 60_000);
  });
  it('no "Mark completed" on a past date, and no "2026 · Past · coach PIN to edit" next to it', () => {
    expect(read('src/ui/Tabs.tsx')).toMatch(/if \(selectedMode\.value === 'past'\) return null;/);
    expect(read('src/ui/Header.tsx')).toMatch(/\{selectedMode\.value !== 'past' && <span class="dateheader__subtext">/);
  });
  it('today still works as before (Student check-in)', () => {
    show(SAT, [row('a', SAT)]);
    expect(rosterMode.value).not.toBe('locked');
  });
});

describe('v1.14.24: Student details follow the roster lock (found by real taps)', () => {
  it('type changes on a locked past class are refused until Coach unlock, then allowed for the 5 minutes', async () => {
    show(THU, [row('a', THU)]);
    expect(detailLockReason(serverRows.value[0])).toMatch(/past class is locked/);
    elevation.value = { token: 'c', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 3_600_000 } as never;
    startCoachSession();
    expect(await unlockAttendance()).toBe(true);
    expect(detailLockReason(serverRows.value[0])).toBeNull();
    now += PAST_UNLOCK_MS + 1000;
    refreshModeClock();
    expect(detailLockReason(serverRows.value[0])).toMatch(/past class is locked/);
  });
  it('Change student and Hide from roster are disabled while locked; the photo text says locked', () => {
    const v = read('src/ui/AttendanceViews.tsx');
    expect(v).toMatch(/const locked = classLocked\(row\.date, row\.classId\);/);
    expect(v).toMatch(/class="ess-btn ess-btn--change" disabled=\{locked\}/);
    expect(v).toMatch(/class="ess-btn ess-btn--hide" disabled=\{locked\}/);
    expect(v).not.toMatch(/planned roster, view only/);
  });
});

describe('3b/3d/3e: phone Coach mode', () => {
  it('the phone stays in Coach Mode: the pill does not drop it to Student mode (Gabe 9:09 PM); the iPad exits as before', () => {
    setCoachNeverTimesOut(true);
    startCoachSession();
    exitCoachMode();
    expect(coachModeOn.value).toBe(true);
    setCoachNeverTimesOut(false);
    exitCoachMode();
    expect(coachModeOn.value).toBe(false);
  });
  it('on a phone Coach mode never times out; on the iPad it still ends after 5 idle minutes', () => {
    setCoachNeverTimesOut(true);
    startCoachSession();
    now += 6 * 3_600_000;
    touchCoachSession();
    refreshModeClock();
    expect(coachModeOn.value).toBe(true);
    setCoachNeverTimesOut(false);
    startCoachSession();
    now += 6 * 60_000;
    refreshModeClock();
    expect(coachModeOn.value).toBe(false);
    expect(coachSessionUntil.value).toBe(0);
  });
  it('the phone asks who the coach is right at launch (remembered), not at the first coach action', () => {
    const s = read('src/state/phoneSignIn.ts');
    expect(s).toMatch(/async function launch\(\)[\s\S]*if \(await resumeCoach\(\)\) return true;[\s\S]*return !!\(await ask\(PHONE_SIGN_IN_WHY\)\);/);
    expect(s).toMatch(/setPhoneLaunchResume\(launch\)/);
    expect(s).toMatch(/setCoachNeverTimesOut\(true\)/);
    expect(read('src/state/review.ts')).toMatch(/api\.reviewerAuth\(key, pin, rememberCoach \? \{ phone: true, remember: true, \.\.\.\(clockAction/); // v1.14.25: a shared iPad does not remember
    expect(read('server/trust.mjs')).toMatch(/Tokens never expire on their own/);
  });
  it('"Coach Mode - Gabe" when the coach is known; plain "Coach Mode" on the shared iPad PIN', () => {
    expect(coachModeLabel('Gabe')).toBe('Coach Mode · Gabe'); // v1.14.27 (Gabe item 4): a middle dot
    expect(coachModeLabel(null)).toBe('Coach Mode');
    expect(coachModeLabel('  ')).toBe('Coach Mode');
  });
});

describe('4: attendance-change confirmation', () => {
  it('offers the two statuses it is not, in order', () => {
    expect(markChangeOptions('present')).toEqual(['absent', 'blank']);
    expect(markChangeOptions('absent')).toEqual(['present', 'blank']);
    expect(markChangeOptions('blank')).toEqual(['present', 'absent']);
  });
  it('Gabe 9:09 PM: every date except today asks (past AND future); today stays one tap', async () => {
    expect(needsMarkConfirm({ present: false, absent: false, date: SAT })).toBe(false);
    expect(needsMarkConfirm({ present: true, absent: false, date: SAT })).toBe(false);
    expect(needsMarkConfirm({ present: false, absent: false, date: THU })).toBe(true);
    expect(needsMarkConfirm({ present: true, absent: false, date: '2026-11-23' })).toBe(true);
    show(SAT, [row('p', SAT, { present: true })]);
    startCoachSession();
    await togglePresent('p');
    await tick();
    expect(markChangeAsk.value).toBeNull(); // today: Present -> Absent at once
  });
  it('a future (planned) date can be changed by a coach, after the question', async () => {
    const MON = '2026-11-23';
    show(MON, [row('f', MON)]);
    elevation.value = { token: 'c', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 3_600_000 } as never;
    startCoachSession();
    expect(presentTapAllowed(serverRows.value[0])).toBe(true);
    await togglePresent('f');
    await tick();
    expect(markChangeAsk.value).toMatchObject({ rowId: 'f', from: 'blank', options: ['present', 'absent'] });
    expect(answerMarkChange('absent')).toBe(true);
  });
  it('Cancel changes nothing; "Yes, change to Unmarked" queues exactly that', async () => {
    show(THU, [row('p', THU, { present: true })]);
    elevation.value = { token: 'c', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 3_600_000 } as never;
    startCoachSession();
    expect(await unlockAttendance()).toBe(true);
    await togglePresent('p');
    await tick();
    expect(markChangeAsk.value).toMatchObject({ from: 'present', options: ['absent', 'blank'] });
    expect(answerMarkChange(null)).toBe(false);
    expect(markChangeAsk.value).toBeNull();
    await togglePresent('p');
    await tick();
    expect(answerMarkChange('blank')).toBe(true);
    await tick();
    expect(serverRows.value.length).toBe(1);
    expect(answerMarkChange('present')).toBe(false); // nothing pending any more
  });
  it('an unlocked past date asks too, even for an unmarked student', async () => {
    show(THU, [row('u', THU)]);
    elevation.value = { token: 'c', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 3_600_000 } as never;
    startCoachSession();
    expect(await unlockAttendance()).toBe(true);
    await togglePresent('u');
    await tick();
    expect(markChangeAsk.value).toMatchObject({ rowId: 'u', from: 'blank', options: ['present', 'absent'] });
  });
  it('the sheet has Gabe\'s words', () => {
    const t = read('src/ui/Tabs.tsx');
    expect(t).toContain("You are changing this student's attendance status. Are you sure?");
    expect(t).toMatch(/Yes, change to \{MARK_LABEL\[m\]\}/);
    expect(t).toContain('No, never mind. Cancel.');
    expect(read('src/state/store.ts')).toMatch(/blank: 'Unmarked'/);
  });
});

describe('6: Renee (admin) has every coach right', () => {
  it('the admin role holds every coach permission (iPad)', () => {
    for (const p of ROLE_PERMISSIONS.coach) expect(can('admin', p), p).toBe(true);
  });

});
