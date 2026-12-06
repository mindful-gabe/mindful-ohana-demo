// v1.14.18 (Gabe, 22 Nov 2026): the date swipe skips days with no classes.
import { describe, expect, it } from 'vitest';
import { learnWeekdays, nextClassDay } from '../src/domain/classDays';

// Mon 16 Nov 2026 .. Thu 19 Nov had classes; Fri 20, Sat 21, Sun 22 had none.
const COUNTS = { '2026-11-16': 3, '2026-11-17': 3, '2026-11-18': 3, '2026-11-19': 3, '2026-11-20': 0, '2026-11-21': 0, '2026-11-22': 0 };

describe('nextClassDay', () => {
  it('Thursday -> next Monday (skips the learned empty Fri/Sat/Sun); Monday <- back to Thursday', () => {
    expect(nextClassDay('2026-11-19', 'next', COUNTS)).toBe('2026-11-23');
    expect(nextClassDay('2026-11-23', 'prev', COUNTS)).toBe('2026-11-19');
  });
  it('a known empty date (holiday) is skipped; an unknown class weekday is shown', () => {
    const c = { ...COUNTS, '2026-11-26': 0 }; // Thanksgiving loaded, empty
    expect(nextClassDay('2026-11-25', 'next', c)).toBe('2026-11-30');
    expect(nextClassDay('2026-11-23', 'next', c)).toBe('2026-11-24'); // Tuesday never loaded: shown
  });
  it('a known zero far ahead (rows not generated yet) is not trusted past knownUntil', () => {
    const c = { ...COUNTS, '2026-12-14': 0 };
    expect(nextClassDay('2026-12-13', 'next', c, { knownUntil: '2026-12-01' })).toBe('2026-12-14');
  });
  it('break weeks are skipped', () => {
    expect(nextClassDay('2026-11-19', 'next', COUNTS, { breakWeeks: [{ start: '2026-11-23', end: '2026-11-27' }] })).toBe('2026-11-30');
  });
  it('knowing nothing: plain one-day steps; nothing found in two weeks: one day', () => {
    expect(nextClassDay('2026-11-19', 'next', {})).toBe('2026-11-20');
    const allEmpty = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [new Date(Date.UTC(2026, 10, 1 + i)).toISOString().slice(0, 10), 0]));
    expect(nextClassDay('2026-11-10', 'next', allEmpty)).toBe('2026-11-11');
  });
  it('learns weekdays from loaded dates', () => {
    const w = learnWeekdays(COUNTS);
    expect([...w.withClasses].sort()).toEqual([1, 2, 3, 4]);
    expect([...w.onlyEmpty].sort()).toEqual([0, 5, 6]);
  });
});
