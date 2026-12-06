/** @vitest-environment happy-dom */
// v1.9.0 (Gabe, 18 Nov 2026): Tenure and sorting on roster cards, and swiping the header to change the day.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RosterRow } from '../src/api';
import { formatTenure, tenureLabel, wholeMonths } from '../src/domain/tenure';
import { SWIPE, followOffset, swipeAxis, swipeBlockedTarget, swipeDecision, wheelDecision } from '../src/domain/swipe';
import { rankScore } from '../src/domain/belt';
import { gymConfig } from '../src/config/gymConfig';
import { compareRows, isTrialRow, sortedRoster } from '../src/domain/roster';
// @ts-expect-error plain .mjs server module
import { applyStudentFacts, startedAttending, studentFactsOf, ROSTER_STUDENT_FIELDS } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs server module
import { enrichRoster } from '../server/studentView.mjs';
import { setClock } from '../src/lib/clock';
import { zonedTimeToMs } from '../src/domain/dates';
import { activeClassId, classes, classesFor, datePickerOpen, route, selectedDate, serverRows, today } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startCoachSession, startRosterModes } from '../src/state/rosterMode';
import { StudentCard } from '../src/ui/StudentCard';
import { Header } from '../src/ui/Header';
import { stepDay } from '../src/ui/useHeaderSwipe';

const T = '2026-11-18';

describe('§30 tenure text', () => {
  it('short and long forms', () => {
    expect(formatTenure('2024-08-18', T)).toBe('2y, 3mo');
    expect(formatTenure('2024-08-18', T, 'long')).toBe('2 years, 3 months');
    expect(formatTenure('2025-11-18', T)).toBe('1y');
    expect(formatTenure('2025-11-18', T, 'long')).toBe('1 year');
    expect(formatTenure('2025-10-18', T, 'long')).toBe('1 year, 1 month');
    expect(formatTenure('2026-06-10', T)).toBe('5mo');
    expect(formatTenure('2026-10-18', T, 'long')).toBe('1 month');
    expect(formatTenure('2026-10-28', T)).toBe('3 wk');
    expect(formatTenure('2026-11-04', T, 'long')).toBe('2 weeks');
    expect(formatTenure('2026-11-11', T)).toBe('1 wk');
    expect(formatTenure('2026-11-15', T)).toBe('New');
    expect(formatTenure('2026-11-25', T)).toBe('New'); // starts next week
  });
  it('unknown start -> nothing (never a made-up tenure)', () => {
    expect(formatTenure(null, T)).toBeNull();
    expect(formatTenure(undefined, T)).toBeNull();
    expect(formatTenure('soon', T)).toBeNull();
    expect(tenureLabel(null, T)).toBeNull();
  });
  it('a month counts once its day-of-month is reached (short months handled)', () => {
    expect(wholeMonths('2026-10-19', T)).toBe(0);
    expect(wholeMonths('2026-10-18', T)).toBe(1);
    expect(wholeMonths('2026-01-31', '2026-02-28')).toBe(1);
    expect(wholeMonths('2026-01-31', '2026-02-27')).toBe(0);
  });
  it('label reads naturally', () => {
    expect(tenureLabel('2024-08-18', T)).toBe('Attending 2 years, 3 months, since August 18, 2024');
  });
});

describe('§30 server: start date from the same ONE Students read', () => {
  it('earliest of current enrollments, previous enrollments and the older First Day Of Class', () => {
    expect(ROSTER_STUDENT_FIELDS).toEqual(['fldDemomFWQdVcUKF', 'fldDemokNhkQNPExl', 'fldDemoglMadgfDDS', 'fldDemoXHhJxXOYZf']);
    const f = { fldDemomFWQdVcUKF: 7, fldDemokNhkQNPExl: ['2026-09-16', '2026-11-17'], fldDemoglMadgfDDS: ['2025-03-04', '2024-05-23'], fldDemoXHhJxXOYZf: null };
    expect(studentFactsOf({ id: 'recA', fields: f })).toEqual({ presents60Any: 7, startedOn: '2024-05-23' });
    expect(startedAttending({ fldDemoXHhJxXOYZf: '2022-01-10', fldDemokNhkQNPExl: ['2024-01-01'] }, [])).toBe('2022-01-10');
    expect(studentFactsOf({ id: 'recB', fields: {} })).toEqual({ presents60Any: null, startedOn: null });
  });
  it('applyStudentFacts fills both; unknown students keep null', () => {
    const roster = { rows: [{ studentId: 'recA', presents60AnyClass: null, startedOn: null }, { studentId: 'recZ', presents60AnyClass: null, startedOn: null }] };
    applyStudentFacts(roster, new Map([['recA', { presents60Any: 3, startedOn: '2025-01-02' }]]));
    expect(roster.rows[0]).toMatchObject({ presents60AnyClass: 3, startedOn: '2025-01-02' });
    expect(roster.rows[1]).toMatchObject({ presents60AnyClass: null, startedOn: null });
  });
  it('enrichRoster uses studentFacts when the client has it, and still loads if the read fails', async () => {
    const rid = 'recDemoRWluMXfUsr';
    const sid = 'recDemoNYFEnFQkia';
    const roster = { classes: [], rows: [{ studentId: sid, presents60AnyClass: null, startedOn: null }] };
    await enrichRoster({ classInfo: async () => new Map(), studentFacts: async () => new Map([[sid, { presents60Any: 2, startedOn: '2023-03-01' }]]) }, roster);
    expect(roster.rows[0]).toMatchObject({ presents60AnyClass: 2, startedOn: '2023-03-01' });
    const logs: string[] = [];
    const r2 = { classes: [], rows: [{ id: rid, studentId: sid, presents60AnyClass: null, startedOn: null }] };
    await enrichRoster({ classInfo: async () => new Map(), studentFacts: async () => { throw new Error('429'); } }, r2, (s: string) => logs.push(s));
    expect(r2.rows[0].startedOn).toBeNull();
    expect(logs).toContain('students_read_failed');
  });
});

// ---------- UI ----------
const MON = 'recDemoAZKKtfkgbF';
const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: today.value, classId: MON, studentId: `s-${id}`, studentName: 'Finn Rowan',
  firstName: 'Finn', soundsLike: null, prefers: null, photos: [], rank: 'White Belt, 1 Red Stripe', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null,
  className: 'Mon 3:10pm Mini Ninjas', startedOn: '2024-08-01', ...over,
});
let host: HTMLElement;
const draw = (v: preact.VNode<any>) => { render(null, host); render(v, host); return host; }; // eslint-disable-line @typescript-eslint/no-explicit-any
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(() => {
  resetRosterModes();
  setClock(() => zonedTimeToMs(today.value, '15:20'));
  route.value = { name: 'roster' };
  selectedDate.value = today.value;
  classes.value = [{ id: MON, label: 'Mon 3:10pm Mini Ninjas', rosterChangeCount: 0 }];
  classesFor.value = { date: today.value, list: classes.value };
  activeClassId.value = MON;
  serverRows.value = [row('recBIRCH0000001')];
  startRosterModes();
  refreshModeClock();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  document.body.innerHTML = '';
  setClock();
  resetRosterModes();
  datePickerOpen.value = false;
});

describe('§30 cards', () => {
  it('Student mode: tenure instead of the class count (v1.14 C2; v1.14.10: "Connected for 2 years, 3 months")', () => {
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    expect(host.querySelector('.count60')).toBeNull();
    expect(host.querySelector('.card__tenure-long')!.textContent).toMatch(/^Member since \d{4} \(\d+ yrs?(, \d+ mos?)?\)$/);
  });
  it('Student mode, unknown start date: no chip and still no count', () => {
    draw(h(StudentCard, { row: row('recBIRCH0000001', { startedOn: null }) }));
    expect(host.querySelector('.card__tenure')).toBeNull();
    expect(host.querySelector('.count60')).toBeNull();
  });
  it('Coach mode: tenure next to the badge, plus the rates (v1.13.0 t291u: no 60-day number any more)', () => {
    startCoachSession();
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    expect(host.querySelector('.card__tenure')).not.toBeNull(); // v1.14 C2: the same tenure line in both modes
    expect(host.querySelector('.card-rates')).toBeNull(); // v1.14.21: no data yet = no "— / —" (design review item 9)
    expect(host.querySelector('.count60')).toBeNull();
  });
});

describe('§31 swipe rules', () => {
  it('taps and vertical scrolls never change the day', () => {
    expect(swipeAxis(5, 3)).toBeNull();
    expect(swipeAxis(4, 40)).toBe('y');
    expect(swipeAxis(30, 25)).toBe('y'); // diagonal-ish: not clearly horizontal
    expect(swipeAxis(-30, 5)).toBe('x');
    expect(swipeDecision(10, 0, 100)).toBeNull();
    expect(swipeDecision(-40, 60, 100)).toBeNull();
  });
  it('left = next day, right = previous day; slow drags need distance, flicks need speed', () => {
    expect(swipeDecision(-SWIPE.commitPx, 0, 600)).toBe('next');
    expect(swipeDecision(SWIPE.commitPx, 0, 600)).toBe('prev');
    expect(swipeDecision(-40, 0, 1000)).toBeNull(); // slow and short
    expect(swipeDecision(-40, 0, 60)).toBe('next'); // flick
  });
  it('trackpad: needs a real horizontal swipe', () => {
    expect(wheelDecision(40, 0)).toBeNull();
    expect(wheelDecision(120, 10)).toBe('next');
    expect(wheelDecision(-120, 10)).toBe('prev');
    expect(wheelDecision(120, 110)).toBeNull();
  });
  it('the label follows the finger, damped and capped; typing and the calendar never start a swipe', () => {
    expect(followOffset(100)).toBeCloseTo(55);
    expect(followOffset(-1000)).toBe(-SWIPE.followMaxPx);
    const input = document.createElement('input');
    document.body.appendChild(input);
    expect(swipeBlockedTarget(input)).toBe(true);
    expect(swipeBlockedTarget(document.body)).toBe(false);
  });
});

describe('§31 header swipe in the app', () => {
  const pointer = (el: Element, type: string, x: number, y: number) =>
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, pointerId: 1, pointerType: 'touch' }));
  it('a left swipe across the header moves to tomorrow; a right swipe back to today; a tap opens the calendar only', async () => {
    const start = today.value;
    draw(h(Header, {}));
    await wait(30); // the swipe hook attaches in an effect
    const header = host.querySelector('header')!;
    const btn = host.querySelector('.dateheader')!;
    pointer(btn, 'pointerdown', 300, 40);
    pointer(btn, 'pointermove', 280, 42);
    pointer(btn, 'pointermove', 200, 44);
    pointer(btn, 'pointerup', 200, 44);
    await wait(200);
    expect(selectedDate.value).not.toBe(start);
    expect(selectedDate.value > start).toBe(true);
    pointer(header, 'pointerdown', 100, 40);
    pointer(header, 'pointermove', 140, 40);
    pointer(header, 'pointermove', 220, 40);
    pointer(header, 'pointerup', 220, 40);
    await wait(200);
    expect(selectedDate.value).toBe(start);
    // a plain tap: no day change
    pointer(btn, 'pointerdown', 300, 40);
    pointer(btn, 'pointerup', 302, 41);
    (btn as HTMLButtonElement).click();
    await wait(200);
    expect(selectedDate.value).toBe(start);
    expect(datePickerOpen.value).toBe(true);
  });
  it('a vertical drag on the header does nothing', async () => {
    const start = today.value;
    draw(h(Header, {}));
    await wait(30); // the swipe hook attaches in an effect
    const header = host.querySelector('header')!;
    pointer(header, 'pointerdown', 300, 40);
    pointer(header, 'pointermove', 305, 90);
    pointer(header, 'pointermove', 310, 200);
    pointer(header, 'pointerup', 310, 200);
    await wait(200);
    expect(selectedDate.value).toBe(start);
  });
  it('stepDay works without an element (reduced motion / keyboard)', () => {
    const start = today.value;
    stepDay('prev', null);
    expect(selectedDate.value < start).toBe(true);
    stepDay('next', null);
    expect(selectedDate.value).toBe(start);
  });
});

describe('§32 card sort', () => {
  const sys = gymConfig.beltSystem;
  it('rank score: belts in config order, stripes in the earned order', () => {
    expect(rankScore('Black Belt, 0 Stripes', sys)).toBeGreaterThan(rankScore('Brown Belt, 4 Stripes', sys));
    expect(rankScore('Blue Belt, 0 Stripes', sys)).toBeGreaterThan(rankScore('Green-Black Belt, 4 Blue Stripes', sys));
    expect(rankScore('Yellow Belt, 1 Red Stripe', sys)).toBeGreaterThan(rankScore('Yellow Belt, 4 White Stripes', sys));
    expect(rankScore('Yellow Belt, 2 Red Stripes', sys)).toBeGreaterThan(rankScore('Yellow Belt, 1 Red Stripe', sys));
    expect(rankScore(null, sys)).toBe(-1);
    expect(rankScore('NA Stripe, NA', sys)).toBe(-1);
  });
  it('v1.12.8 (Gabe t289u): Gabe first, then coaches, assistants, then trials, then everyone else alphabetical (not by rank)', () => {
    const r = (studentName: string, role: RosterRow['role'], over: Partial<RosterRow> = {}) => row(studentName, { studentName, firstName: studentName.split(' ')[0], role, ...over });
    const rows = [
      r('Zoe Adams', 'student', { rank: 'White Belt, 2 Stripes', startedOn: '2025-01-01' }),
      r('Ana Brown', 'student', { rank: 'Green Belt, 1 Red Stripe', startedOn: '2026-01-01' }),
      r('Kai Trial', 'student', { attendanceDetail: 'Trial', rank: null }),
      r('Aly Kano Piper', 'assistant'),
      r('Thea Brook', 'assistant'),
      r('Kyle Kano Piper', 'assistant'),
      r('Milo Hartwell', 'coach'),
      r('Gabe', 'coach'), // today's row only says Coach; still first
      r('Mia Older', 'student', { rank: 'White Belt, 2 Stripes', startedOn: '2023-05-01' }),
      r('Ben Same', 'student', { rank: 'White Belt, 2 Stripes', startedOn: '2023-05-01' }),
      r('No Rank', 'student', { rank: null, startedOn: null }),
    ];
    expect(sortedRoster(rows).map((x) => x.studentName)).toEqual([
      'Gabe', 'Milo Hartwell', 'Thea Brook', 'Aly Kano Piper', 'Kyle Kano Piper',
      'Kai Trial', 'Ana Brown', 'Ben Same', 'Mia Older', 'No Rank', 'Zoe Adams',
    ]);
    expect(isTrialRow({ attendanceDetail: 'Trial' })).toBe(true);
    expect(isTrialRow({ attendanceDetail: 'Make Up' })).toBe(false);
    expect(compareRows(r('Gabe', 'student'), r('Milo Hartwell', 'coach'))).toBeLessThan(0);
  });
});
