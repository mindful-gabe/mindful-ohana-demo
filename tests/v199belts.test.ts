// v1.9.9 Office belt review sheets: built from the roster already on the iPad. Read only; no phones.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildBeltSheets } from '../src/domain/beltSheet';
import { buildWeekSignInSheets, weekDaysMonSat } from '../src/domain/signInSheet';
// @ts-expect-error plain .mjs server module
import { officeBeltsEnabled } from '../server/officeHome.mjs';

const R = (id: string, classId: string, name: string, over: Record<string, unknown> = {}) =>
  ({ id, classId, studentId: `s-${id}`, studentName: name, role: 'student', rank: 'Yellow Belt', age: '9', attendanceDetail: null, startedOn: '2024-08-01', presents60ThisEnrollment: 8, presents60AnyClass: 10, ...over }) as never;
const CLASSES = [{ id: 'c1', label: 'Mon 4:00 PM Kids' }, { id: 'c2', label: 'Mon 5:00 PM Teens' }] as never;

describe('v1.9.9 belt review sheet builder', () => {
  const rows = [
    R('1', 'c1', 'Zoe Test'),
    R('2', 'c1', 'Ava Test', { presents60AnyClass: 4 }),
    R('3', 'c1', 'Max Trial', { attendanceDetail: 'Trial' }),
    R('4', 'c1', 'Coach Kai', { role: 'coach' }),
    R('5', 'c1', 'Unknown Kid', { startedOn: null, presents60ThisEnrollment: null, presents60AnyClass: null }),
    R('6', 'c1', 'Zoe Test', { studentId: 's-1' }),
    R('7', 'c2', 'Teen Test'),
  ];
  const [a, b] = buildBeltSheets(rows, CLASSES, '2026-11-18');
  it('students only: no staff, no trials, one line per student', () => {
    expect(a.lines.map((l) => l.name)).toEqual(['Zoe Test', 'Ava Test', 'Unknown Kid']);
    expect(b.lines.map((l) => l.name)).toEqual(['Teen Test']);
  });
  it('most 60-day classes first; unknown stays unknown, never made up', () => {
    const u = a.lines[2];
    expect(u.time).toBeNull();
    expect(u.presentsClass).toBeNull();
    expect(a.lines[0].time).toBe('2y, 3mo');
  });
  it('has no phone, note or attendance_code fields', () => {
    expect(JSON.stringify(a)).not.toMatch(/phone|attendance_code|note/i);
  });
});

describe('v1.9.9 flag', () => {
  it('TEST on unless =0; production only with =1', () => {
    expect(officeBeltsEnabled({}, 'test')).toBe(true);
    expect(officeBeltsEnabled({ MIMA_OFFICE_BELTS: '0' }, 'test')).toBe(false);
    expect(officeBeltsEnabled({}, 'production')).toBe(true); // v1.14.18: on in LIVE too
    expect(officeBeltsEnabled({ MIMA_OFFICE_BELTS: '0' }, 'production')).toBe(false);
    expect(officeBeltsEnabled({ MIMA_OFFICE_BELTS: '1' }, 'production')).toBe(true);
  });
  it('is wired into /api/office/status and the print view', () => {
    expect(readFileSync('server/secure.mjs', 'utf8')).toContain('belts: !!cfg.officeBelts');
    expect(readFileSync('src/ui/OfficePrint.tsx', 'utf8')).toContain('Belt review sheets');
  });
});

describe('v1.9.9 weekly sign-in sheets', () => {
  it('Mon-Sat of the week; one sheet per class per weekday; regulars only', () => {
    expect(weekDaysMonSat('2026-11-22')).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']);
    const rows = [R('1', 'c1', 'Ava'), R('2', 'c1', 'Max', { attendanceDetail: 'Trial' }), R('3', 'c1', 'Mia', { attendanceDetail: 'Make Up' }), R('4', 'c1', 'Kai', { role: 'coach' })];
    const sheets = buildWeekSignInSheets([{ date: '2026-11-16', classes: CLASSES, rows }, { date: '2026-11-17', classes: CLASSES, rows }]);
    expect(sheets.map((s) => `${s.weekday}|${s.label}`)).toEqual(['Monday|Mon 4:00 PM Kids', 'Monday|Mon 5:00 PM Teens', 'Tuesday|Mon 4:00 PM Kids', 'Tuesday|Mon 5:00 PM Teens']);
    expect(sheets[0].lines.map((l) => l.name)).toEqual(['Ava']);
  });
});
