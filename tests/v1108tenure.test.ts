// v1.10.8 (Gabe, Nov 18 2026): "Attending for 2 years, 3 months (since Feb 2024)" from the earliest
// Historical_Attendances date, falling back to enrollments / Students.First Day Of Class / Current rows.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { HIST, STU, historicalEarliestDate, earliestKnownStart } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs
import { buildStudentView } from '../server/studentView.mjs';
import { attendingFor, monthYear } from '../src/domain/tenure';

const S = 'recDemoSEATCbMNds';
const hist = (id: string, student: string, date: string, code = 'Present') => ({ id, fields: { [HIST.student]: [student], [HIST.date]: date, [HIST.code]: code } });

describe('attendingFor text', () => {
  const today = '2026-11-18';
  it('years and months', () => {
    expect(attendingFor('2024-08-03', today)).toEqual({ main: 'Attending for 2 years, 3 months', since: 'since Aug 2024' });
  });
  it('exact years, singular, months only, weeks', () => {
    expect(attendingFor('2025-11-18', today)?.main).toBe('Attending for 1 year');
    expect(attendingFor('2026-10-18', today)?.main).toBe('Attending for 1 month');
    expect(attendingFor('2026-08-03', today)?.main).toBe('Attending for 3 months');
    expect(attendingFor('2026-11-01', today)?.main).toBe('Attending for 2 weeks');
  });
  it('brand new / unknown', () => {
    expect(attendingFor('2026-11-16', today)?.main).toBe('New this week');
    expect(attendingFor(null, today)).toBeNull();
    expect(monthYear('2024-02-29')).toBe('Feb 2024');
  });
});

describe('server start-date sources', () => {
  it('earliest present-like Historical row for exactly this student', () => {
    const recs = [hist('a', S, '2024-03-05'), hist('b', S, '2023-09-12'), hist('c', S, '2020-01-01', 'Absent (or Class Hasn\'t Happened Yet)'), hist('d', 'recDemodtgUbfljPO', '2019-01-01')];
    expect(historicalEarliestDate(recs, S)).toBe('2023-09-12');
    expect(historicalEarliestDate([], S)).toBeNull();
  });
  it('earliest of Historical, enrollments, legacy; falls back when Historical is empty', () => {
    const f = { [STU.firstDayCurrent]: ['2026-08-03'], [STU.firstDayPrevious]: ['2025-01-06'] };
    expect(earliestKnownStart(f, [], '2023-09-12')).toBe('2023-09-12');
    expect(earliestKnownStart(f, [], null)).toBe('2025-01-06');
    expect(earliestKnownStart({ [STU.firstDayLegacy]: '2021-05-01' }, [], '2022-01-01')).toBe('2021-05-01');
    expect(earliestKnownStart({}, [{ present: true, date: '2026-10-01' }], null)).toBe('2026-10-01');
    expect(earliestKnownStart({}, [], null)).toBeNull();
  });
  it('historicalEarliest is in the client and shares the cached read with historicalCount', async () => {
    const src = await import('node:fs').then((fs) => fs.readFileSync('server/airtable.mjs', 'utf8'));
    expect(src).toMatch(/async historicalEarliest\(/);
    expect(src).toMatch(/loadHistory/);
    expect(typeof buildStudentView).toBe('function');
  });
});
