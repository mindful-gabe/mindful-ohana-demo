/** @vitest-environment happy-dom */
// v1.14.86 (CALAHR 3:15 PM item 8: "1 missed in last 7 days; 7 in a row" on one draft; "Absent this week" tags 11/23-11/25).
// ONE absence rule everywhere (src/domain/absenceRule.ts): a miss = a regular class MARKED Absent (untaken classes are not misses
// and don't break a streak); in a row = misses since the last Present; this week = the current HST week, Monday to today.
import { describe, expect, it } from 'vitest';
import type { RetentionEvent } from '../src/api/contract';
import { absenceSummary, absenceWeek, hstWeekStart, isMiss, missesBetween, missStreak } from '../src/domain/absenceRule';
import { signalsOf } from '../src/domain/retention';
import { weekAbsentees } from '../src/state/weekAbsences';

const C = 'recDemoKoyFYhEdqr';
const ev = (date: string, present: 0 | 1, absent: 0 | 1): RetentionEvent => [date, 'r', present, absent, C];

describe('item 8: one absence window, one streak', () => {
  it('the week is the current HST week (Monday .. today)', () => {
    expect(hstWeekStart('2026-11-27')).toBe('2026-11-23'); // Friday
    expect(hstWeekStart('2026-11-23')).toBe('2026-11-23'); // Monday
    expect(hstWeekStart('2026-11-29')).toBe('2026-11-23'); // Sunday
    expect(absenceWeek('2026-11-27')).toEqual({ from: '2026-11-23', to: '2026-11-27' });
  });
  it('only a class MARKED Absent is a miss; untaken classes neither count nor break the streak', () => {
    expect(isMiss(ev('2026-11-24', 0, 1))).toBe(true);
    expect(isMiss(ev('2026-11-24', 0, 0))).toBe(false); // attendance never taken
    const events = [ev('2026-11-02', 1, 0), ev('2026-11-04', 0, 0), ev('2026-11-09', 0, 1), ev('2026-11-11', 0, 0), ev('2026-11-16', 0, 0), ev('2026-11-18', 0, 0), ev('2026-11-23', 0, 0), ev('2026-11-25', 0, 1)];
    expect(missStreak(events, '2026-11-02', '2026-11-27')).toBe(2);
    expect(missesBetween(events, '2026-11-23', '2026-11-27')).toEqual(['2026-11-25']);
  });
  it('the CALAHR case: 1 marked Absent this week + 6 untaken classes no longer reads "7 in a row"', () => {
    const events = [ev('2026-11-02', 1, 0), ev('2026-11-04', 0, 0), ev('2026-11-09', 0, 0), ev('2026-11-11', 0, 0), ev('2026-11-16', 0, 0), ev('2026-11-18', 0, 0), ev('2026-11-23', 0, 0), ev('2026-11-25', 0, 1)];
    const s = signalsOf({ id: 'recDemoToVcDoAwpu', name: 'Sample Kid', first: 'Sample', startedOn: '2024-01-01' } as never, [], events, '2026-11-27');
    expect(s.missedSinceLast).toBe(1);
    const list = weekAbsentees([{ signals: s, concerns: [] }], new Map([['recDemoToVcDoAwpu', events]]) as never, '2026-11-27');
    expect(list[0].missed).toEqual(['2026-11-25']);
    expect(absenceSummary(list[0].missed.length, s.missedSinceLast)).toBe('1 marked Absent this week');
    expect(absenceSummary(2, 4)).toBe('2 marked Absent this week; 4 in a row');
  });
});
