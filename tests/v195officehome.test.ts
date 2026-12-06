/** @vitest-environment happy-dom */
// v1.9.5 Office "Today" home for Renee: read-only summaries; each card opens an existing screen; no new actions.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type LostFoundItem, type OfficeItem, type RetentionStudents, type RosterRow } from '../src/api';
import { classSummaries, lostSummary, missedTwoPlus, onboardingThisWeek, reviewCounts, trialsThisWeek, weekOf } from '../src/domain/officeHome';
import type { StudentSignals } from '../src/domain/retention';
import { classes, elevation, selectedDate, serverRows, activeClassId } from '../src/state/store';
import { officeData, officeOpen, officeStatus, officeTab } from '../src/state/office';
import { messages } from '../src/state/messages';
import { membershipsData, membershipsView } from '../src/state/memberships';
import { lostItems } from '../src/state/lostFound';
import { demoMemberships } from '../src/api/mock/membershipFixtures';
import { OfficeHome } from '../src/ui/OfficeHome';

const TODAY = '2026-11-18'; // Wednesday
const r = (id: string, classId: string, detail: string | null, x: Partial<RosterRow> = {}) => ({ id, classId, role: 'student', attendanceDetail: detail, present: false, absent: false, studentName: id, date: TODAY, ...x }) as unknown as RosterRow;
const item = (id: string, name: string, trialDate: string | null) => ({ id, name, trialDate }) as unknown as OfficeItem;
const sig = (id: string, missedSinceLast: number, pausedNow = false) => ({ student: { id, name: `Kid ${id}` }, missedSinceLast, pausedNow, lastPresent: '2026-11-04' }) as unknown as StudentSignals;
const RS: RetentionStudents = {
  today: TODAY,
  students: [
    { id: 's1', name: 'Hana New', firstName: 'Hana', gender: null, rank: null, age: null, presents60: 0, lastPromotion: null, startedOn: '2026-11-17', active: true },
    { id: 's2', name: 'Old Timer', firstName: 'Old', gender: null, rank: null, age: null, presents60: 9, lastPromotion: null, startedOn: '2024-01-01', active: true },
    { id: 's3', name: 'Ben Switch', firstName: 'Ben', gender: null, rank: null, age: null, presents60: 3, lastPromotion: null, startedOn: '2025-05-01', active: true },
  ],
  enrollments: [
    { id: 'e1', studentId: 's1', classId: 'c1', className: 'Tue 4pm Kids', status: 'Enrolled!', paused: false, firstDay: '2026-11-17', lastDay: null, pauseStart: null, pauseEnd: null, current: true },
    { id: 'e2', studentId: 's3', classId: 'c2', className: 'Sat 9am Teens', status: 'Enrolled!', paused: false, firstDay: '2026-11-21', lastDay: null, pauseStart: null, pauseEnd: null, current: true },
    { id: 'e3', studentId: 's2', classId: 'c1', className: 'Tue 4pm Kids', status: 'Enrolled!', paused: false, firstDay: '2024-01-01', lastDay: null, pauseStart: null, pauseEnd: null, current: true },
  ],
  complete: true,
  windows: 6,
} as unknown as RetentionStudents;

describe('v1.9.5 Office home (domain)', () => {
  it('class counts: enrolled / trials / make-ups, students only', () => {
    const rows = [r('a', 'c1', 'Student', { present: true }), r('b', 'c1', 'Trial'), r('c', 'c1', 'Make Up', { absent: true }), r('d', 'c1', null, { role: 'coach' } as never), r('e', 'c2', null), r('f', 'c2', 'Make-up')];
    expect(classSummaries(rows, [{ id: 'c1', label: '3pm Minis' }, { id: 'c2', label: '4pm Kids' }])).toEqual([
      { id: 'c1', label: '3pm Minis', total: 3, enrolled: 1, trials: 1, makeups: 1, present: 1, absent: 1 },
      { id: 'c2', label: '4pm Kids', total: 2, enrolled: 1, trials: 0, makeups: 1, present: 0, absent: 0 },
    ]);
  });
  it('this week = Monday..Sunday; trials and onboarding inside it', () => {
    expect(weekOf(TODAY)).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(weekOf('2026-11-22')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    expect(weekOf('2026-11-16')).toEqual({ from: '2026-11-16', to: '2026-11-22' });
    const t = trialsThisWeek([item('p1', 'Later', '2026-11-21'), item('p2', 'Soon', '2026-11-19'), item('p3', 'Last week', '2026-11-14'), item('p4', 'None', null)], TODAY);
    expect(t.map((x) => x.name)).toEqual(['Soon', 'Later']);
    expect(onboardingThisWeek(RS, TODAY).map((o) => [o.name, o.firstDay, o.className])).toEqual([
      ['Hana New', '2026-11-17', 'Tue 4pm Kids'],
      ['Ben Switch', '2026-11-21', 'Sat 9am Teens'],
    ]);
    expect(onboardingThisWeek(null, TODAY)).toEqual([]);
  });
  it('missed 2+ (not paused), lost & found, review queue counts', () => {
    expect(missedTwoPlus([sig('a', 1), sig('b', 3), sig('c', 2), sig('d', 5, true)]).map((s) => s.student.id)).toEqual(['b', 'c']);
    const lf = [{ status: 'unclaimed', claimCount: 2 }, { status: 'unclaimed' }, { status: 'claimed', claimCount: 1 }] as unknown as LostFoundItem[];
    expect(lostSummary(lf)).toEqual({ open: 2, claims: 2 });
    expect(lostSummary(null)).toBeNull();
    expect(reviewCounts([{ status: 'proposed' }, { status: 'proposed' }, { status: 'approved' }, { status: 'sent' }])).toEqual({ waiting: 2, approved: 1 });
  });
});

describe('v1.9.5 Office home (screen)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    elevation.value = { token: 'admin-tok', role: 'admin', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    officeStatus.value = { enabled: true, admin: true, adminPinSet: true, home: true, lostFound: true, memberships: true, retention: false };
    officeData.value = { today: TODAY, items: [item('p2', 'Otis Pali', '2026-11-19')], notes: [], complete: true, notesOk: true, writes: false };
    selectedDate.value = TODAY;
    classes.value = [{ id: 'c1', label: '3:10pm Mini Ninjas' }] as never;
    serverRows.value = [r('a', 'c1', 'Student'), r('b', 'c1', 'Trial')];
    messages.value = [{ status: 'proposed' }, { status: 'approved' }] as never;
    membershipsData.value = demoMemberships();
    lostItems.value = [{ id: 'lf_1', status: 'unclaimed', claimCount: 1 }] as never;
    officeOpen.value = true;
    officeTab.value = 'home';
  });
  it('shows every card; buttons only open existing screens; no write or send calls', async () => {
    const calls = (['officeAction', 'officeUndo', 'sendSms', 'reviewSend', 'setLostStatus', 'patchAttendance'] as const).map((k) => vi.spyOn(api, k));
    vi.spyOn(api, 'listLostItems').mockResolvedValue({ items: lostItems.value ?? [], publicPath: '/lost', keepDays: 60 });
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(OfficeHome, {}), root);
    await new Promise((x) => setTimeout(x, 0));
    const t = root.textContent ?? '';
    expect(t).toContain("Today's classes");
    expect(t).toContain('1 enrolled · 1 trial · 0 make-ups');
    expect(t).toContain('Otis Pali');
    expect(t).toContain('1 "might be ours" request');
    expect(t).toContain('1 waiting for a coach');
    expect(t).toMatch(/6 need attention · 2 waiting on enrollment rates \(expected\)/);
    expect(t).not.toContain('Missed 2+'); // retention off -> card hidden
    const btn = (s: string) => [...root.querySelectorAll('button')].find((b) => b.textContent?.includes(s))!;
    btn('Open Needs attention').click();
    expect(officeTab.value).toBe('memberships');
    expect(membershipsView.value).toBe('attention');
    btn('Open Lost & Found').click();
    expect(officeTab.value).toBe('lostfound');
    btn('Open Pipeline').click();
    expect(officeTab.value).toBe('pipeline');
    btn('3:10pm Mini Ninjas').click();
    expect(activeClassId.value).toBe('c1');
    expect(officeOpen.value).toBe(false);
    for (const c of calls) expect(c).not.toHaveBeenCalled();
    render(null, root);
  });
  it('the source has no write calls; tab + flag wiring', () => {
    const src = readFileSync('src/ui/OfficeHome.tsx', 'utf8') + readFileSync('src/domain/officeHome.ts', 'utf8');
    expect(src).not.toMatch(/officeAction|officeUndo|sendSms|reviewSend|setLostStatus|queueProposal|patchAttendance|api\./);
    const office = readFileSync('src/ui/Office.tsx', 'utf8');
    expect(office).toMatch(/officeStatus\.value\?\.home \? \(\[\['home', 'Today', 0\]\]/);
  });
});
