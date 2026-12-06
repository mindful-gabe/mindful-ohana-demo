/** @vitest-environment happy-dom */
// v1.14.3 (Gabe t319u + t320u, 20 Nov 2026): Student details > Attendance history. Made-up rows; read only; nothing is written.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttendanceRate, RosterRow, StudentFacing } from '../src/api';
import { buildAttendanceHistory, defaultHistoryScope, historyScope, historyTag, HISTORY_MAX, type HistoryEvent } from '../src/domain/attendanceHistory';
// @ts-expect-error plain .mjs server module
import { buildAttendanceHistory as serverBuild, historyTag as serverTag, HISTORY_MAX as SERVER_MAX } from '../server/attendanceHistory.mjs';
import { AttendanceHistoryPanel } from '../src/ui/AttendanceHistory';
import { StudentsViewBody } from '../src/ui/AttendanceViews';

const TODAY = '2026-11-20';
const MON = 'recCLASSmon00001';
const WED = 'recCLASSwed00001';
const SAT = 'recCLASSsat00001';
const LABELS: Record<string, string> = { [MON]: 'Mon 3:10pm Mini Ninjas', [WED]: 'Wed 3:10pm Mini Ninjas', [SAT]: 'Sat 10am Samurai Squad' };
const rate = (percent: number, attended: number, possible: number): AttendanceRate => ({ percent, attended, possible, makeups: 0, since: null });
const ev = (id: string, date: string, classId: string, o: Partial<HistoryEvent> = {}): HistoryEvent => ({
  id, date, classId, present: false, absent: false, detail: null, enrollmentId: classId === MON ? 'enrMON' : classId === WED ? 'enrWED' : null, kind: 'regular', ...o,
});
// Mon + Wed enrolled; Monday missed, a Tuesday-style make-up in Sat attended (Gabe's % rule example), a trial, a hidden row,
// an old-enrollment row, today's unmarked Mon row and a future Wed row.
const EVENTS: HistoryEvent[] = [
  ev('r1', '2026-11-16', MON, { absent: true }),
  ev('r2', '2026-11-17', SAT, { present: true, detail: 'Make Up', kind: 'makeup' }),
  ev('r3', '2026-11-18', WED, { present: true }),
  ev('r4', '2026-11-11', WED, { present: true }),
  ev('r5', '2026-11-09', MON, { present: true }),
  ev('r6', '2026-10-01', SAT, { present: true, detail: 'TRIAL', kind: 'makeup' }),
  ev('r7', '2026-11-04', MON, { present: true, detail: 'Hidden by Coach', kind: 'excluded' }),
  ev('r8', '2026-09-01', MON, { present: true, enrollmentId: 'enrOLDmon' }),
  ev('r9', TODAY, MON),
  ev('r10', '2026-11-25', WED),
];
const CLASSES = [
  { classId: MON, label: LABELS[MON], enrollmentIds: ['enrMON'], rate: rate(50, 1, 2) }, // Monday % drops (missed Nov 16)
  { classId: WED, label: LABELS[WED], enrollmentIds: ['enrWED'], rate: rate(100, 2, 2) },
];
const OVERALL = rate(100, 4, 4); // 3 regular + 1 make-up of 4 possible: the overall % does not drop
const input = { events: EVENTS, classes: CLASSES, overall: OVERALL, today: TODAY, labelOf: (id: string | null) => (id ? LABELS[id] : 'Class'), fullFrom: '2026-09-21' };

describe('v1.14.3 attendance history rules', () => {
  it('scopes: each enrolled class, then Other, then All; the class % and the overall % are the existing rule', () => {
    const hh = buildAttendanceHistory(input);
    expect(hh.scopes.map((s) => [s.key, s.kind, s.rate?.percent ?? null])).toEqual([[MON, 'class', 50], [WED, 'class', 100], ['other', 'other', null], ['all', 'all', 100]]);
  });
  it('records: newest first; future and hidden rows left out; make-ups, trials and old-enrollment rows are Other with a tag', () => {
    const hh = buildAttendanceHistory(input);
    expect(hh.records.map((r) => [r.id, r.scope, r.status, r.tag])).toEqual([
      ['r9', MON, 'unmarked', null],
      ['r3', WED, 'present', null],
      ['r2', 'other', 'present', 'Make-up'],
      ['r1', MON, 'absent', null],
      ['r4', WED, 'present', null],
      ['r5', MON, 'present', null],
      ['r6', 'other', 'present', 'Trial'],
      ['r8', 'other', 'present', 'Not enrolled'],
    ]);
    expect(historyScope(hh, MON).counts).toEqual({ present: 1, absent: 1, unmarked: 1 });
    expect(historyScope(hh, 'other').records.map((r) => r.id)).toEqual(['r2', 'r6', 'r8']);
    expect(historyScope(hh, 'all').records).toHaveLength(8);
    expect(defaultHistoryScope(hh, WED)).toBe(WED);
    expect(defaultHistoryScope(hh, SAT)).toBe('all'); // the tapped row's class is not an enrolled class
  });
  it('the server builder gives exactly the same answer as the app builder (shared API for Mindful Ohana)', () => {
    expect(serverBuild(input)).toEqual(buildAttendanceHistory(input));
    expect(SERVER_MAX).toBe(HISTORY_MAX);
    for (const d of ['Make Up', 'mu - make-up', 'MU - make-up', 'TRIAL', 't - trial', 'Drop In', 'di - drop-in', 'Regular', null]) expect(serverTag(d)).toBe(historyTag(d));
    const many = Array.from({ length: HISTORY_MAX + 5 }, (_, i) => ev(`m${i}`, '2026-10-0' + ((i % 9) + 1), WED, { present: true }));
    const big = buildAttendanceHistory({ ...input, events: many });
    expect(big.records).toHaveLength(HISTORY_MAX);
    expect(big.truncated).toBe(true);
    expect(serverBuild({ ...input, events: many })).toEqual(big);
  });
});

let host: HTMLElement;
const flush = () => new Promise((r) => setTimeout(r, 0));
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  host.remove();
});
const pills = () => [...host.querySelectorAll('.ahist__pill')].map((b) => [b.textContent, b.getAttribute('aria-selected')]);

describe('v1.14.3 the shared component', () => {
  it('pills, the % at the top, Present / Absent / Unmarked labels; Other shows tags and class names; no % for Other', async () => {
    render(h(AttendanceHistoryPanel, { history: buildAttendanceHistory(input), loading: false, classId: MON, who: 'Sample Kid' }), host);
    expect(pills()).toEqual([[LABELS[MON], 'true'], [LABELS[WED], 'false'], ['Other', 'false'], ['All', 'false']]);
    expect(host.querySelector('[data-testid="ahist-pct"]')!.textContent).toBe('50%');
    expect([...host.querySelectorAll('.ahist__status')].map((x) => x.textContent)).toEqual(['Unmarked', 'Absent', 'Present']);
    (host.querySelectorAll('.ahist__pill')[2] as HTMLButtonElement).click();
    await flush();
    expect(host.querySelector('[data-testid="ahist-pct"]')!.textContent).toBe('3'); // attended, no %
    expect(host.textContent).toMatch(/No % for these/);
    expect([...host.querySelectorAll('.ahist__tag')].map((x) => x.textContent)).toEqual(['Make-up', 'Trial', 'Not enrolled']);
    expect(host.textContent).toMatch(/Sat 10am Samurai Squad/);
    expect(host.textContent).toMatch(/Absent and unmarked classes are listed from Mon, Sep 21, 2026/); // r8 (Sep 1) is older
    (host.querySelectorAll('.ahist__pill')[3] as HTMLButtonElement).click();
    await flush();
    expect(host.querySelector('[data-testid="ahist-pct"]')!.textContent).toBe('100%');
    expect(host.querySelectorAll('.ahist__row')).toHaveLength(8);
  });
  it('v1.14.4 "Show older classes" loads the full history through the given loader (shared component stays props-only)', async () => {
    const short = buildAttendanceHistory(input);
    const full = buildAttendanceHistory({ ...input, fullFrom: null, events: [...EVENTS, ev('old1', '2026-08-03', MON, { absent: true })] });
    let calls = 0;
    render(h(AttendanceHistoryPanel, { history: short, loading: false, classId: MON, loadOlder: async () => (calls++, full) }), host);
    const btn = host.querySelector('.ahist__older') as HTMLButtonElement;
    expect(btn.textContent).toBe('Show older classes');
    btn.click();
    for (let i = 0; i < 5; i++) await flush();
    expect(calls).toBe(1);
    expect(host.querySelector('.ahist__older')).toBeNull();
    expect([...host.querySelectorAll('.ahist__date')].map((x) => x.textContent)).toContain('Mon, Aug 3, 2026');
  });
  it('could not read the rows -> a plain note, never an empty "0" history', () => {
    render(h(AttendanceHistoryPanel, { history: null, loading: false }), host);
    expect(host.textContent).toMatch(/Couldn't read the attendance records/);
  });
  it('is inside StudentsViewBody, which BOTH student mode (AttendanceInfoView) and coach mode (AttendanceCoachView) render', () => {
    const r = { id: 'recDemoCECyvsZdPY', gymId: 'mima', isTest: true, date: TODAY, classId: WED, studentId: 'recDemoToVcDoAwpu', studentName: 'Sample Kid', firstName: 'Sample', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: 'enrWED', presents60ThisEnrollment: 2, presents60AnyClass: 4, attendanceDetail: null, present: false, absent: false, age: null, className: LABELS[WED] } as unknown as RosterRow;
    const data = { row: r, startedAttending: '2026-09-01', totalClassesApprox: 9, presents60AnyClass: 4, enrollments: [], overallAttendance: OVERALL, attendanceHistory: buildAttendanceHistory(input) } as StudentFacing;
    render(h(StudentsViewBody, { row: r, data, loading: false }), host);
    expect(host.querySelector('.ahist')).not.toBeNull();
    expect(pills().find((p) => p[1] === 'true')![0]).toBe(LABELS[WED]); // opens on the class the coach tapped
    const src = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    const info = src.slice(src.indexOf('export function AttendanceInfoView'), src.indexOf('export function ZapierName'));
    const coach = src.slice(src.indexOf('export function AttendanceCoachView'), src.indexOf('export function HideConfirmSheet'));
    expect(info).toMatch(/<StudentsViewBody /);
    expect(coach).toMatch(/<StudentsViewBody /);
    expect((src.match(/<AttendanceHistoryPanel /g) || []).length).toBe(1); // one shared place, not two copies
  });
});
