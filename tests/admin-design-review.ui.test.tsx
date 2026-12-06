/** @vitest-environment happy-dom */
import { render } from 'preact';
import { expect, it, vi } from 'vitest';
import { ClassBoard } from '../src/admin/ClassBoard';
import { StudentAttendanceHistory } from '../src/admin/StudentAttendanceHistory';
import type { HistorySession } from '../src/admin/studentHistoryTypes';
import type { AdminStudent } from '../src/admin/types';

it('explains negative availability without changing inventory', () => {
  const host = document.createElement('div');
  render(<ClassBoard classes={[{
    id: 'class1', name: 'Monday Minis', code: 'ID_01', status: 'Active: Current', capacity: 8, filled: 10, available: -2,
    overbooked: true, heldNotCounted: 1, enrollments: [], square: { status: 'checked', available: 3 },
  }]} onSelect={vi.fn()} onExpand={vi.fn()} onViewEnrollments={vi.fn()} />, host);
  const disclosure = host.querySelector<HTMLDetailsElement>('.mima-admin-capacity-explanation')!;
  expect(disclosure.open).toBe(false);
  expect(disclosure.querySelector('summary')?.textContent).toBe('Why over by 2?');
  expect(disclosure.querySelector('summary')?.title).toBe('Capacity 8 minus 10 reserved spots');
  expect(disclosure.textContent).toContain('Capacity8Reserved spots10Spots available-2');
  expect(host.textContent).toContain('Adjust inventory in Square to match Airtable’s sellable spots.');
});

it('puts newest unassigned class groups first and includes rank credits in Totals', () => {
  const host = document.createElement('div');
  const session = (date: string): HistorySession => ({ date, source: 'current', kind: 'trial', mark: 'present' });
  const profile: AdminStudent = {
    id: 'student1', name: 'Sample Student', first: 'Sample', last: 'Student', age: null, rank: '', status: '',
    enrollments: [], memberships: [], sessions: [], credits: [{ date: '2026-11-21', credits: 7 }],
    unassigned: [
      { classId: '1', className: 'Alpha', sessions: [session('2026-11-19')] },
      { classId: '2', className: 'Zulu', sessions: [session('2026-11-18'), session('2026-11-21')] },
    ],
  };
  render(<StudentAttendanceHistory profile={profile} />, host);
  expect(host.querySelector('[aria-label="Totals"]')?.textContent).toContain('Classes ever0Rank credits7');
  expect([...host.querySelectorAll('summary')].map((item) => item.textContent)).toEqual(['Zulu · 2 attended', 'Alpha · 1 attended']);
  expect([...host.querySelectorAll('time')].map((item) => item.textContent)).toEqual(['Nov 21, 2026', 'Nov 18, 2026', 'Nov 19, 2026']);
});
