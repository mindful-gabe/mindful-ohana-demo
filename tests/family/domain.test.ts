import { describe, expect, it } from 'vitest';
import { gymConfig } from '../../src/config/gymConfig';
import { attendanceSummary, beltProgress, monthsBetween, nextClass, rankScore, tenure, upcomingDates } from '../../src/family/domain';

const sys = gymConfig.beltSystem;

describe('tenure', () => {
  it('formats years and months', () => {
    expect(tenure('2024-08-12', '2026-11-18')?.short).toBe('2y, 3mo');
    expect(tenure('2024-08-12', '2026-11-18')?.long).toBe('2 years, 3 months');
    expect(tenure('2025-11-18', '2026-11-18')?.short).toBe('1y');
    expect(tenure('2026-09-20', '2026-11-18')?.short).toBe('1mo');
    expect(tenure('2026-11-02', '2026-11-18')?.short).toBe('New this month');
    expect(tenure(null, '2026-11-18')).toBeNull();
    expect(tenure('2027-01-01', '2026-11-18')).toBeNull();
    expect(monthsBetween('2026-01-31', '2026-02-28')).toBe(0);
  });
});

describe('next class', () => {
  const e = [
    { classId: 'a', className: 'Tue 4pm Samurai Squad', day: 'Tue', time: '4pm' },
    { classId: 'b', className: 'Thu 4pm Samurai Squad', day: 'Thu', time: '4pm' },
  ];
  it('finds the soonest class', () => {
    expect(nextClass(e, '2026-11-18')).toMatchObject({ classId: 'b', date: '2026-11-19', when: 'Tomorrow' });
    expect(nextClass(e, '2026-11-17', 9 * 60)).toMatchObject({ classId: 'a', when: 'Today' });
    expect(nextClass(e, '2026-11-17', 18 * 60)).toMatchObject({ classId: 'b', date: '2026-11-19' });
  });
  it('skips paused weeks', () => {
    const paused = [{ ...e[0], pause: { start: '2026-11-18', end: '2026-12-08' } }];
    expect(nextClass(paused, '2026-11-18')?.date).toBe('2026-12-08');
  });
});

describe('belt progress (kids: 4 stripes per color step)', () => {
  it('white belt, 3 red stripes = step 11 of 16, next 4th red', () => {
    const p = beltProgress('White Belt, 3 Red Stripes', sys)!;
    expect(p.stepsDone).toBe(11);
    expect(p.stepsTotal).toBe(16);
    expect(p.next).toBe('Next: 4th red stripe');
  });
  it('a full color step points at the next color', () => {
    expect(beltProgress('White Belt, 4 Yellow Stripes', sys)!.next).toBe('Next: 1st white stripe');
    expect(beltProgress('White Belt, 4 Gray Stripes', sys)!.next).toBe('Next: Gray-White belt');
  });
  it('adult style stripes', () => {
    const p = beltProgress('Blue Belt, 2 Stripes', sys)!;
    expect(p.stepsDone).toBe(2);
    expect(p.stepsTotal).toBe(4);
    expect(p.next).toBe('Next: 3rd stripe');
  });
  it('sorts by rank', () => {
    expect(rankScore('Gray-White Belt, 1 White Stripe', sys)).toBeGreaterThan(rankScore('White Belt, 4 Gray Stripes', sys));
    expect(rankScore(null, sys)).toBe(-1);
  });
});

describe('attendance + dates', () => {
  it('summarises 60 days and the current streak', () => {
    const h = [
      { date: '2026-11-17', present: true },
      { date: '2026-11-10', present: true },
      { date: '2026-11-03', present: false },
      { date: '2026-10-27', present: true },
    ];
    expect(attendanceSummary(h, '2026-11-18')).toEqual({ present: 3, total: 4, rate: 75, streak: 2 });
  });
  it('lists upcoming class dates', () => {
    expect(upcomingDates('Thu', '2026-11-18', 2)).toEqual(['2026-11-19', '2026-11-26']);
  });
});
