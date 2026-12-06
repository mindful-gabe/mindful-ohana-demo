/** @vitest-environment happy-dom */
// v1.8.5: after Attendance Completed the roster stays on the locked class and moves on 10 minutes
// before the next class (or right away if that window is already open). The last class stays locked.
import 'fake-indexeddb/auto';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RosterRow } from '../src/api';
import { v15 } from '../src/config/v15';
import { zonedTimeToMs } from '../src/domain/dates';

import { setClock } from '../src/lib/clock';
import { activeClassId, classes, classesFor, elevation, serverRows, today } from '../src/state/store';
import {
  completeAttendance,
  lockedClassKeys,
  refreshModeClock,
  resetRosterModes,
  rosterMode,
  startRosterModes,
} from '../src/state/rosterMode';
import { clearQueue } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';
const TABS = [
  { id: 'mini', label: '3:10 Mini Ninjas' },
  { id: 'samu', label: '4:00 Samurai Squad' },
  { id: 'teen', label: '5:05 Teen and Adult' },
];
const at = (date: string, hhmm: string) => zonedTimeToMs(date, hhmm);

describe('v1.8.5 roster after lock', () => {
  const t = () => today.value;
  const row = (over: Partial<RosterRow> = {}): RosterRow => ({
    id: 'recTESTrow1', gymId: 'mima', isTest: true, date: t(), classId: 'samu', studentId: 's1', studentName: 'Pua Yamada',
    firstName: 'Pua', soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
    presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: false, ...over,
  });
  beforeEach(async () => {
    (v15 as { autoAdvanceAfterComplete: boolean }).autoAdvanceAfterComplete = false;
    setTestTool('latencyMs', 0);
    setTestTool('offline', false);
    await clearQueue();
    resetRosterModes();
    elevation.value = null;
    classes.value = TABS.map((c) => ({ ...c, rosterChangeCount: 0 }));
    classesFor.value = { date: t(), list: classes.value };
    activeClassId.value = 'samu';
    serverRows.value = [row()];
    setClock(() => at(t(), '16:45'));
    startRosterModes();
    refreshModeClock();
  });
  afterEach(async () => {
    setClock();
    resetRosterModes();
    await clearQueue();
  });

  it('stays on the locked 4:00 class, then moves to 5:05 at 4:55 (10 minutes before)', () => {
    expect(v15.studentCheckInMinutesBeforeClass).toBe(10);
    expect(completeAttendance()).toBe(true);
    expect(activeClassId.value).toBe('samu');
    expect(rosterMode.value).toBe('locked');
    setClock(() => at(t(), '16:54'));
    refreshModeClock();
    expect(activeClassId.value).toBe('samu');
    setClock(() => at(t(), '16:55'));
    refreshModeClock();
    expect(activeClassId.value).toBe('teen');
    expect(rosterMode.value).toBe('student');
    expect(lockedClassKeys.value.has(`${t()}|samu`)).toBe(true);
  });

  it('completed after the next window opened -> moves right away', () => {
    setClock(() => at(t(), '16:57'));
    refreshModeClock();
    activeClassId.value = 'samu';
    completeAttendance();
    expect(activeClassId.value).toBe('teen');
  });

  it('an earlier class completed while a later window is open -> moves to that open class', () => {
    setClock(() => at(t(), '17:00'));
    refreshModeClock();
    activeClassId.value = 'mini';
    completeAttendance();
    expect(activeClassId.value).toBe('teen');
  });

  it('the last class of the day stays locked', () => {
    activeClassId.value = 'teen';
    setClock(() => at(t(), '18:00'));
    refreshModeClock();
    completeAttendance();
    expect(activeClassId.value).toBe('teen');
    expect(rosterMode.value).toBe('locked');
  });
});
