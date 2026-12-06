// v1.14: attendance percentages. Gabe's rule: a Mon + Wed student misses Monday, books a Tuesday make-up
// and comes. The Monday-class % drops (they did not make Monday); the overall % does not drop. Made-up ids only.
import { describe, expect, it } from 'vitest';
import { ratesForEnrollments, type AttendanceEvent, type EnrollmentRateInput } from '../src/domain/attendanceRate';

const TODAY = '2026-11-11'; // Wed
const en = (classId: string, dayOfWeek: string): EnrollmentRateInput => ({ classId, className: classId, dayOfWeek, time: '', firstDayOfClass: '2026-11-09', lastDayOfClass: null, pauses: [] });
const MON = en('MON', 'Monday');
const WED = en('WED', 'Wednesday');
const ev = (date: string, classId: string, present: boolean, detail: string | null = 'Regular'): AttendanceEvent => ({ date, classId, present, detail });

describe('spec B: make-ups and the two percentages', () => {
  const baseline = ratesForEnrollments([MON, WED], TODAY, [], [ev('2026-11-09', 'MON', true), ev('2026-11-11', 'WED', true)]);
  it('baseline: both classes made -> 100% each and overall', () => {
    expect(baseline.perEnrollment.map((r) => r.percent)).toEqual([100, 100]);
    expect(baseline.overall.percent).toBe(100);
  });
  it('Monday missed, Tuesday make-up attended: Monday-class % drops, overall unchanged', () => {
    const r = ratesForEnrollments([MON, WED], TODAY, [], [ev('2026-11-09', 'MON', false), ev('2026-11-10', 'TUE', true, 'Make Up'), ev('2026-11-11', 'WED', true)]);
    expect(r.perEnrollment[0]).toMatchObject({ attended: 0, possible: 1, percent: 0 });
    expect(r.perEnrollment[1].percent).toBe(100);
    expect(r.overall.percent).toBe(baseline.overall.percent);
    expect(r.overall).toMatchObject({ attended: 2, possible: 2, makeups: 1 });
  });
  it('a make-up written "MU - make-up" (any case) counts like "Make Up", never as the Monday class itself', () => {
    for (const detail of ['mu - make-up', 'MU - make-up', 'MU - Make-up', 'Makeup']) {
      const r = ratesForEnrollments([MON, WED], TODAY, [], [ev('2026-11-09', 'MON', false), ev('2026-11-10', 'MON', true, detail), ev('2026-11-11', 'WED', true)]);
      expect(r.perEnrollment[0].percent, detail).toBe(0);
      expect(r.overall.percent, detail).toBe(100);
    }
  });
  it('a plain Present on an unscheduled day (no make-up detail) is counted the same way: overall only', () => {
    const r = ratesForEnrollments([MON, WED], TODAY, [], [ev('2026-11-09', 'MON', false), ev('2026-11-10', 'MON', true, 'Regular'), ev('2026-11-11', 'WED', true)]);
    expect(r.perEnrollment[0].percent).toBe(0);
    expect(r.overall.percent).toBe(100);
  });
  it('a make-up that was missed never lowers either rate', () => {
    const r = ratesForEnrollments([MON, WED], TODAY, [], [ev('2026-11-09', 'MON', true), ev('2026-11-10', 'TUE', false, 'Make Up'), ev('2026-11-11', 'WED', true)]);
    expect(r.perEnrollment.map((x) => x.percent)).toEqual([100, 100]);
    expect(r.overall.percent).toBe(100);
  });
});

describe('spec B fix: make-up names in any letter case', () => {
  it('"MU - make-up" on a SCHEDULED Monday is a make-up (app and server agree), not Monday attendance', async () => {
    const { isMakeupDetail } = await import('../src/domain/attendanceDetail');
    // @ts-expect-error plain .mjs
    const { detailKind } = await import('../server/mapping.mjs');
    for (const d of ['mu - make-up', 'MU - make-up', 'MU - Make-up', 'make up']) {
      expect(isMakeupDetail(d), d).toBe(true);
      expect(detailKind(d), d).toBe('makeup');
    }
    expect(isMakeupDetail('Makeup or trial?')).toBe(false);
    const r = ratesForEnrollments([MON, WED], TODAY, [], [ev('2026-11-09', 'MON', true, 'MU - make-up'), ev('2026-11-11', 'WED', true)]);
    expect(r.perEnrollment[0].percent).toBe(0);
    expect(r.overall.percent).toBe(100);
  });
});
