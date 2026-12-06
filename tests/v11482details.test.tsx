/** @vitest-environment happy-dom */
// v1.14.82 (CALAHR 3:15 PM item 4: parents stuck on "Loading…", stats "—" for seconds). The details read the coach opened goes
// ahead of background reads; the background prefetch waits while a details window is open; until the details arrive the screen
// uses what the roster already has (start date, the card's two percentages); the parents show a skeleton, then "taking a while"
// after 10 s, and say so honestly if the read failed. Made-up people; no network.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { isPreferred, prefer } from '../src/api/http/requestGate';
import { StudentParents, PARENTS_SLOW_MS } from '../src/ui/StudentParents';
import { StudentsViewBody } from '../src/ui/AttendanceViews';
import { cardRates, ratesKey } from '../src/state/cardRates';
import { today } from '../src/state/store';

const row = (over: Partial<RosterRow> = {}): RosterRow => ({
  id: 'recDemoCECyvsZdPY', gymId: 'mima', isTest: true, date: today.value, classId: 'recDemoKoyFYhEdqr', studentId: 'recDemoToVcDoAwpu', studentName: 'Sample Kid',
  firstName: 'Sample', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null, className: 'Mon 3:10pm', startedOn: '2024-03-01', ...over,
});
let host: HTMLElement | null = null;
const draw = async (v: preact.VNode<any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  host = document.createElement('div'); document.body.appendChild(host); await act(async () => render(v, host!)); return host; };
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } cardRates.value = null; vi.useRealTimers(); });

describe('item 4: Student details never sits on "Loading…"', () => {
  it('the details read the coach opened goes ahead of background reads (for a short while)', () => {
    prefer('/api/attendance/recDemoCECyvsZdPY/', 50);
    expect(isPreferred('/api/attendance/recDemoCECyvsZdPY/student')).toBe(true);
    expect(isPreferred('/api/attendance/recDemoChnJAPFuus/student')).toBe(false);
    expect(isPreferred('/api/attendance/recDemoCECyvsZdPY/student', Date.now() + 1000)).toBe(false);
    expect(readFileSync('src/api/http/httpAdapter.ts', 'utf8')).toMatch(/path\.startsWith\('\/api\/roster'\) \|\| isPreferred\(path\)( \|\| coachList)? \? 'high' : 'normal'/); // v1.14.100: + the coach lists
    expect(readFileSync('src/state/detailPrefetch.ts', 'utf8')).toMatch(/route\.value\.name !== 'roster'/);
  });
  it('parents: a skeleton while loading, "taking a while" after 10 s, an honest message if the read failed', async () => {
    vi.useFakeTimers();
    const root = await draw(h(StudentParents, { row: row(), guardians: undefined, loading: true }));
    expect(root.querySelector('[data-testid=parents-skeleton]')).toBeTruthy();
    expect(root.textContent).not.toContain('Loading…');
    await act(async () => { vi.advanceTimersByTime(PARENTS_SLOW_MS + 10); });
    expect(root.querySelector('[data-testid=parents-slow]')!.textContent).toContain('taking a while');
    vi.useRealTimers();
    await act(async () => render(h(StudentParents, { row: row(), guardians: undefined, loading: false, failed: true }), host!));
    expect(host!.textContent).toContain("Couldn't load the parents");
    await act(async () => render(h(StudentParents, { row: row(), guardians: [], loading: false }), host!));
    expect(host!.textContent).toContain('No parent on file.');
  });
  it('until the details arrive: the start date and the card\'s two percentages from the roster, not "—"', async () => {
    const r = row();
    cardRates.value = { key: ratesKey(r.date, r.classId), rates: { [r.id]: { thisClass: { percent: 75, attended: 3, possible: 4 }, allClasses: { percent: 60, attended: 6, possible: 10 } } } } as never;
    const root = await draw(h(StudentsViewBody, { row: r, data: null, loading: true }));
    const text = root.textContent!;
    expect(text).toContain('75%');
    expect(text).toContain('60%');
    expect(root.querySelector('.fact .fact__value')!.textContent).not.toBe('—');
    expect(root.querySelector('.fact .fact__value')!.textContent).toMatch(/\d/); // "… since Mar 2024"
  });
});
