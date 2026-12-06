/** @vitest-environment happy-dom */
// v1.14.87 (CALAHR item 9: an unmarked student black and white on the card, colour in a details panel). The mark is carried on the
// picture itself in every view, and one rule greys it: card, Student details (Students' View) and Coach details get the same class
// for the same mark. Made-up row; no network.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import type { RosterRow } from '../src/api';
import { StudentCard } from '../src/ui/StudentCard';
import { StudentsViewBody } from '../src/ui/AttendanceViews';
import { today } from '../src/state/store';

const row = (over: Partial<RosterRow> = {}): RosterRow => ({
  id: 'recDemoCECyvsZdPY', gymId: 'mima', isTest: true, date: today.value, classId: 'recDemoKoyFYhEdqr', studentId: 'recDemoToVcDoAwpu', studentName: 'Clay Hale',
  firstName: 'Clay', soundsLike: null, prefers: null, photos: [{ id: 'attDemo0000000001', url: 'https://example.invalid/clay.jpg' }], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null, className: 'Mon 3:10pm', startedOn: '2024-03-01', ...over,
});
let host: HTMLElement | null = null;
const draw = async (v: preact.VNode<any>) => { host = document.createElement('div'); document.body.appendChild(host); await act(async () => render(v, host!)); return host; }; // eslint-disable-line @typescript-eslint/no-explicit-any
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } });

describe('item 9: same photo look for the same mark everywhere', () => {
  for (const [label, over, cls] of [['not marked', {}, 'photo-state--blank'], ['Present', { present: true }, 'photo-state--present'], ['Absent', { absent: true }, 'photo-state--absent']] as const) {
    it(`${label}: card and Student details carry ${cls}`, async () => {
      const card = await draw(h(StudentCard, { row: row(over) }));
      expect(card.querySelector('.card__photo .photo-img')!.classList.contains(cls)).toBe(true);
      await act(async () => render(h(StudentsViewBody, { row: row(over), data: null, loading: false }), host!));
      expect(host!.querySelector('.sv2__photo .photo-img')!.classList.contains(cls)).toBe(true);
    });
  }
  it('Coach details, the older views and one CSS rule per state', () => {
    const v = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    expect(v).toMatch(/<PhotoImg photos=\{row\.photos\} localUrl=\{local\} name=\{name\} mark=\{mark\} \/>/); // Coach details
    expect(readFileSync('src/ui/CoachView.tsx', 'utf8')).toMatch(/mark=\{markOf\(row\)\} \/>/);
    expect(readFileSync('src/ui/StudentSection.tsx', 'utf8')).toMatch(/mark=\{markOf\(row\)\} \/>/);
    const css = readFileSync('src/styles/v11470.css', 'utf8');
    expect(css).toMatch(/\.photo-img\.photo-state--blank, \.photo-initials\.photo-state--blank \{ filter: grayscale\(1\) !important/);
    expect(css).toMatch(/\.photo-img\.photo-state--present, \.photo-initials\.photo-state--present \{ filter: none !important/);
  });
});
