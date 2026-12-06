/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { TEST_MODE } from '../src/api';
import {
  ATTENDANCE_RATE_INFO,
  LOW_ATTENDANCE_PERCENT,
  formatDualRate,
  formatPercentOrDash,
  isCurrentlyPaused,
  isLowAttendance,
  thisClassRate,
  visiblePauseRanges,
  type AttendanceRate,
} from '../src/domain/attendanceRate';
import { planGuardianContact, testModeContactMessage } from '../src/lib/guardianContact';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

const rate = (percent: number, possible = 10, attended = percent): AttendanceRate => ({
  percent,
  attended,
  possible,
  makeups: 0,
  since: '2026-09-02',
});

describe('dual attendance rates and the red <50% flag', () => {
  it('formats this class / all classes as 10% / 75%, and uses an em dash when a window is empty', () => {
    expect(formatDualRate(rate(10, 10, 1), rate(75, 12, 9))).toBe('10% / 75%');
    expect(formatPercentOrDash(rate(0, 0, 0))).toBe('—');
    expect(formatDualRate(null, rate(75))).toBe('— / 75%');
    expect(
      thisClassRate(
        [
          { classId: 'other', attendanceRate: rate(90) },
          { classId: 'samu', attendanceRate: rate(10, 10, 1) },
        ],
        'samu',
      )?.percent,
    ).toBe(10);
  });

  it('flags any percentage under 50 as low, including 0, but not 50 or an empty window', () => {
    expect(LOW_ATTENDANCE_PERCENT).toBe(50);
    expect(isLowAttendance(0, 8)).toBe(true);
    expect(isLowAttendance(49, 10)).toBe(true);
    expect(isLowAttendance(50, 10)).toBe(false);
    expect(isLowAttendance(10, 0)).toBe(false);
    expect(isLowAttendance(null)).toBe(false);
  });

  it('explains the 60-day moving average, make-ups, and the 100% cap', () => {
    expect(ATTENDANCE_RATE_INFO).toMatch(/this class/i);
    expect(ATTENDANCE_RATE_INFO).toMatch(/all of this student's classes/i);
    expect(ATTENDANCE_RATE_INFO).toMatch(/60 days/);
    expect(ATTENDANCE_RATE_INFO).toMatch(/Make-ups do not add possible classes/);
    expect(ATTENDANCE_RATE_INFO).toMatch(/capped at 100%/);
  });
});

describe('pause visibility', () => {
  const today = '2026-11-15';

  it('is on pause for a current range, a paused status, or a future end date with no start on file', () => {
    expect(isCurrentlyPaused(today, { pauses: [{ start: '2026-11-01', end: '2026-12-06' }] })).toBe(true);
    expect(isCurrentlyPaused(today, { status: 'Enrolled! - Paused' })).toBe(true);
    expect(isCurrentlyPaused(today, { pauseEndDate: '2026-12-06' })).toBe(true);
    expect(isCurrentlyPaused(today, { pauses: [{ start: '2026-08-01', end: '2026-08-20' }] })).toBe(false);
  });

  it('keeps dates hidden until asked, then returns start and end ranges', () => {
    const ranges = visiblePauseRanges(today, [{ start: '2026-11-01', end: '2026-12-06' }]);
    expect(ranges).toEqual([{ start: '2026-11-01', end: '2026-12-06' }]);
    expect(visiblePauseRanges(today, [], '2026-12-06')).toEqual([{ start: '', end: '2026-12-06' }]);
  });
});

describe('TEST MODE guardian contact', () => {
  it('plans a Quo deep link in live mode, and refuses to open or send in TEST MODE', () => {
    const g = { id: 'g1', name: 'Malia Yamada', relationship: 'Mom', phone: '+18085550142' };
    expect(TEST_MODE).toBe(true);
    const testPlan = planGuardianContact('text', g, true);
    expect(testPlan).toMatchObject({ ok: false, reason: 'test-mode', kind: 'text', name: 'Malia Yamada' });
    expect(testModeContactMessage('text', 'Malia Yamada')).toMatch(/TEST MODE — nothing is sent/);
    const live = planGuardianContact('call', g, false);
    expect(live.ok).toBe(true);
    if (live.ok) expect(live.url).toMatch(/^openphone:\/\/dial/);
    expect(planGuardianContact('text', { ...g, phone: null }, true)).toEqual({ ok: false, reason: 'no-phone' });
  });
});

describe('v1.4.6 Coach view layout', () => {
  it('uses a Settings-style sidebar, belt under the photo, dual rates, info, guardians, and conditional pause', () => {
    const coach = read('src/ui/CoachView.tsx');
    const css = read('src/styles/app.css');
    expect(coach).toMatch(/this class \/ all classes/);
    expect(coach).toMatch(/ATTENDANCE_RATE_INFO/);
    expect(coach).toMatch(/info-btn/);
    expect(coach).toMatch(/<BeltBar /);
    expect(coach).toMatch(/card__belt/);
    expect(coach).toMatch(/coach-nav/);
    expect(coach).toMatch(/See Pause Start and End Dates/);
    expect(coach).toMatch(/isCurrentlyPaused/);
    expect(coach).toMatch(/TEST_MODE/);
    expect(coach).toMatch(/planGuardianContact/);
    expect(coach).toMatch(/<StudentSection /);
    expect(coach).toMatch(/'attendance'[\s\S]*'enrollments'[\s\S]*'notes'[\s\S]*'purchase'/);
    expect(css).toMatch(/\.coach-shell/);
    expect(css).toMatch(/\.rate--low/);
    expect(css).toMatch(/coach-shell--list/);
    expect(css).toMatch(/orientation: portrait/);
  });
});

