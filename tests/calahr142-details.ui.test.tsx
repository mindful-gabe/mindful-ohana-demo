/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { AttendanceCoachView } from '../src/ui/AttendanceViews';
import { serverRows, selectedDate, today } from '../src/state/store';
vi.mock('../src/state/detailPrefetch', () => ({ detailKey: () => 'fixture', cachedDetail: () => null,
  fetchDetail: () => new Promise(() => {}), putDetail: vi.fn() }));
it.each([
  ['2026-08-01', 'Member since Aug 2026 (3 mos)'],
  ['2025-11-28', 'Member since 2025 (1 yr)'],
  ['2024-08-01', 'Member since 2024 (2 yrs, 3 mos)'],
])('shows the expected tenure for a start date of %s in the header and Details', (startedOn, tenure) => {
  const root = document.createElement('div');
  const oldRows = serverRows.value, oldToday = today.value, oldDate = selectedDate.value;
  today.value = selectedDate.value = '2026-11-28';
  serverRows.value = [{ id: 'fixture-row', studentId: 'fixture-student', studentName: 'Sample Student', role: 'student',
    date: today.value, classId: 'fixture-class', photos: [], rank: 'White Belt', startedOn,
    present: false, absent: false, attendanceDetail: 'Regular' } as unknown as RosterRow];
  try {
    act(() => render(<AttendanceCoachView rowId="fixture-row" />, root));
    expect(root.querySelector('.cv-top__who .card__tenure')?.textContent).toBe(tenure);
    const fact = [...root.querySelectorAll('.fact')].find((el) => el.textContent?.includes('Member since'))!;
    expect(fact.textContent).toBe(`Membership${tenure}`);
    expect(root.querySelector('.cv-top__pic .card__belt')).toBeTruthy();
    const css = readFileSync('src/styles/v114.css', 'utf8');
    expect(css).toMatch(/\.cv-top__pic \.card__belt, \.grid \.card \.card__belt, \.grid \.card \.belt \{ height: 18px/);
  } finally {
    act(() => render(null, root));
    serverRows.value = oldRows; today.value = oldToday; selectedDate.value = oldDate;
  }
});
