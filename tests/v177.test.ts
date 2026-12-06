/** @vitest-environment happy-dom */
// v1.7.7 (Gabe, 16 Nov 2026), app side:
//  1. "Mark attendance completed" with every card (students AND staff) already marked: no confirm steps.
//     Coach mode locks right away; Student view asks only "Enter coach PIN to finish", then locks.
//     Any unmarked card keeps the two-step confirm exactly as before.
//  2. The all-classes rate counts make-ups attended (one class's rate never does).
//  3. Coach mode: every roster card (students and staff) shows "this class / all classes".
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow } from '../src/api';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';
import { allCardsMarked } from '../src/domain/attendanceMark';
import { aggregateRates, ATTENDANCE_RATE_INFO, computeRate } from '../src/domain/attendanceRate';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
import { activeClassId, activeRoster, classes, classesFor, elevation, pinPrompt, route, selectedDate, serverRows, submitPrompt, today } from '../src/state/store';
import {
  answerCompleteConfirm,
  askCompleteAttendance,
  coachModeOn,
  completeConfirm,
  openCoachView,
  refreshModeClock,
  resetRosterModes,
  rosterMode,
  startRosterModes,
} from '../src/state/rosterMode';
import { cardRates, loadCardRates, resetCardRates, startCardRates } from '../src/state/cardRates';
import { offlineCoachPending } from '../src/state/offlineCoach';
import { browserOnline, clearQueue } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';
import { StudentCard } from '../src/ui/StudentCard';
import { cardPercentText } from '../src/ui/CardRates';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const t = () => today.value;
const at = (date: string, hhmm: string) => zonedTimeToMs(date, hhmm);
const TABS = [
  { id: 'mini', label: '3:10 Mini Ninjas' },
  { id: 'samu', label: '4:00 Samurai Squad' },
];
const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: t(), classId: 'samu', studentId: `s-${id}`, studentName: `Kid ${id}`,
  firstName: 'Kid', soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
  presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: false, ...over,
});
const waitPin = async () => {
  for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
};
const pin = async (code = '1234') => {
  await waitPin();
  expect(pinPrompt.value).not.toBeNull();
  return submitPrompt(code);
};
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 10));
};
const lockedNow = async () => {
  await new Promise((r) => setTimeout(r, 5));
  activeClassId.value = 'samu';
  return rosterMode.value === 'locked';
};

let host: HTMLElement;
beforeEach(async () => {
  setTestTool('latencyMs', 0);
  setTestTool('offline', false);
  await clearQueue();
  resetRosterModes();
  resetCardRates();
  elevation.value = null;
  route.value = { name: 'roster' };
  selectedDate.value = t();
  classes.value = TABS.map((c) => ({ ...c, rosterChangeCount: 0 }));
  classesFor.value = { date: t(), list: classes.value };
  activeClassId.value = 'samu';
  setClock(() => at(t(), '15:50'));
  startRosterModes();
  refreshModeClock();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(async () => {
  vi.restoreAllMocks();
  render(null, host);
  document.body.innerHTML = '';
  setClock();
  resetRosterModes();
  resetCardRates();
  elevation.value = null;
  await clearQueue();
});

describe('v1.7.7 everyone marked: no "are you sure"', () => {
  it('allCardsMarked: every card, students and staff, Present or Absent; an empty roster is not "all marked"', () => {
    expect(allCardsMarked([])).toBe(false);
    expect(allCardsMarked([{ present: true, absent: false }, { present: false, absent: true }])).toBe(true);
    expect(allCardsMarked([{ present: true, absent: false }, { present: false, absent: false }])).toBe(false);
  });

  it('Student view: the only prompt is "Enter coach PIN to finish", then it locks (nothing marked Absent)', async () => {
    serverRows.value = [row('recA', { present: true }), row('recB', { absent: true }), row('recC', { role: 'coach', studentName: 'Coach Milo', present: true })];
    expect(rosterMode.value).toBe('student');
    const p = askCompleteAttendance();
    await waitPin();
    expect(pinPrompt.value?.lede).toBe('Enter coach PIN to finish.');
    expect((await pin()).ok).toBe(true);
    expect(await p).toBe(true);
    expect(completeConfirm.value).toBeNull(); // no step 1, no step 2
    expect(coachModeOn.value).toBe(false); // finishing still ends Coach mode (v1.6.2)
    expect(await lockedNow()).toBe(true);
    expect(activeRoster.value.find((r) => r.id === 'recA')!.present).toBe(true);
  });

  it('Student view: cancelling the PIN leaves the class open', async () => {
    serverRows.value = [row('recA', { present: true })];
    const p = askCompleteAttendance();
    await waitPin();
    pinPrompt.value!.resolve(null);
    expect(await p).toBe(false);
    expect(completeConfirm.value).toBeNull();
    expect(rosterMode.value).toBe('student');
  });

  it('Coach mode: locks right away with no PIN and no confirm', async () => {
    serverRows.value = [row('recA', { present: true }), row('recB', { absent: true })];
    const ok = openCoachView(serverRows.value[0]);
    await pin();
    await ok;
    route.value = { name: 'roster' };
    expect(rosterMode.value).toBe('coach');
    expect(await askCompleteAttendance()).toBe(true);
    expect(pinPrompt.value).toBeNull();
    expect(completeConfirm.value).toBeNull();
    expect(await lockedNow()).toBe(true);
  });

  it('an unmarked STAFF card still gets the confirm (v1.14.2: the one LOOK UP! check)', async () => {
    serverRows.value = [row('recA', { present: true }), row('recC', { role: 'assistant', studentName: 'Asst Kai' })];
    const p = askCompleteAttendance();
    await waitPin();
    expect(pinPrompt.value?.lede).toBe('Marking attendance completed needs the coach PIN.');
    await pin();
    expect(await p).toBe(true);
    expect(completeConfirm.value).toMatchObject({ step: 1 });
    setClock(() => at(t(), '15:50') + 2100); // the buttons appear after 2 s
    expect(answerCompleteConfirm('yes')).toBe(true);
  });

  it('an unmarked student gets the LOOK UP! check, in Coach mode too', async () => {
    serverRows.value = [row('recA'), row('recB', { present: true })];
    const ok = openCoachView(serverRows.value[1]);
    await pin();
    await ok;
    route.value = { name: 'roster' };
    expect(await askCompleteAttendance()).toBe(true);
    expect(completeConfirm.value).toMatchObject({ step: 1, blanks: 1 });
    expect(answerCompleteConfirm('cancel')).toBe(false);
    expect(rosterMode.value).toBe('coach');
  });
});

describe('v1.7.7 all-classes rate counts make-ups attended (demo build math)', () => {
  it('fills missed classes, capped at 100%; one class keeps its own number', () => {
    const tue = computeRate({ possibleDates: ['2026-11-03', '2026-11-10'], attendedDates: ['2026-11-03'], makeups: 0, since: null });
    expect(tue.percent).toBe(50);
    expect(aggregateRates([tue], 1)).toMatchObject({ attended: 2, possible: 2, percent: 100 });
    expect(aggregateRates([tue], 3).percent).toBe(100);
    expect(ATTENDANCE_RATE_INFO).toMatch(/all classes only, never toward one class/);
    expect(read('src/ui/AttendanceViews.tsx')).toMatch(/count toward attendance for all classes, not\s+toward one class/);
  });
});

describe('v1.7.7 Coach mode: both percentages on every card', () => {
  const RATES = {
    recA: { thisClass: { percent: 92, attended: 11, possible: 12 }, allClasses: { percent: 100, attended: 14, possible: 14 } },
    recB: { thisClass: { percent: 40, attended: 2, possible: 5 }, allClasses: { percent: 0, attended: 0, possible: 0 } },
    recC: { thisClass: { percent: 75, attended: 3, possible: 4 }, allClasses: { percent: 75, attended: 3, possible: 4 } },
  };

  it('formats "92%", and "—" for an empty window or no data', () => {
    expect(cardPercentText({ percent: 92, attended: 11, possible: 12 })).toBe('92%');
    expect(cardPercentText({ percent: 0, attended: 0, possible: 0 })).toBe('—');
    expect(cardPercentText(null)).toBe('—');
  });

  it('loads once per class and date in Coach mode, and shows on student and staff cards (red under 50%)', async () => {
    serverRows.value = [row('recA', { present: true }), row('recB'), row('recC', { role: 'coach', studentName: 'Coach Milo' })];
    const spy = vi.spyOn(api, 'getClassRates').mockResolvedValue({ date: t(), classId: 'samu', rates: RATES });
    startCardRates();
    // Student view: nothing fetched, nothing shown
    render(h('div', null, serverRows.value.map((r) => h(StudentCard, { row: r, key: r.id }))), host);
    expect(host.querySelector('.card-rates')).toBeNull();
    expect(spy).not.toHaveBeenCalled();

    const ok = openCoachView(serverRows.value[0]);
    await pin();
    await ok;
    route.value = { name: 'roster' };
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0].slice(0, 2)).toEqual([t(), 'samu']);
    expect(spy.mock.calls[0][2]).toBeTruthy(); // the coach session token
    render(h('div', null, serverRows.value.map((r) => h(StudentCard, { row: r, key: r.id }))), host);
    const lines = [...host.querySelectorAll('.card-rates')].map((e) => e.textContent?.replace(/\s+/g, ''));
    expect(lines).toEqual(['92%/100%', '40%/—', '75%/75%']); // the coach card too
    expect(host.querySelectorAll('.card-rates__pct--low')).toHaveLength(1);
    // cached: a second load for the same class and date does not ask again
    await loadCardRates(t(), 'samu');
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('a failed read shows no numbers at all (v1.14.21 design review: no empty "— / —"), never a made-up number', async () => {
    serverRows.value = [row('recA', { present: true })];
    vi.spyOn(api, 'getClassRates').mockRejectedValue(new Error('offline'));
    startCardRates();
    const ok = openCoachView(serverRows.value[0]);
    await pin();
    await ok;
    route.value = { name: 'roster' };
    await settle();
    expect(cardRates.value).toBeNull();
    render(h(StudentCard, { row: serverRows.value[0] }), host);
    expect(host.querySelector('.card-rates')).toBeNull();
  });

  it('waits until online and verified before asking for rates', async () => {
    const getRates = vi.spyOn(api, 'getClassRates').mockResolvedValue({ date: t(), classId: 'samu', rates: RATES });
    const wasOnline = browserOnline.value;
    try {
      browserOnline.value = false;
      offlineCoachPending.value = true;
      startCardRates();
      const ok = openCoachView(row('recA'));
      await pin();
      await ok;
      expect(getRates).not.toHaveBeenCalled();
      browserOnline.value = true;
      expect(getRates).not.toHaveBeenCalled();
      offlineCoachPending.value = false;
      expect(getRates).toHaveBeenCalledTimes(1);
    } finally {
      browserOnline.value = wasOnline;
      offlineCoachPending.value = false;
    }
  });

  it('does not send a rates request for an unlinked class', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const adapter = new HttpProxyAdapter('https://rates.invalid', api.gymId);
    expect(await adapter.getClassRates(t(), 'class:Unlinked', 'fixture-coach')).toEqual({
      date: t(), classId: 'class:Unlinked', rates: {},
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('the production build allows only this one new read-only call', () => {
    expect(read('src/api/impl.production.ts')).toMatch(/'getCoachDetail', 'getClassRates'/);
    expect(read('src/ui/App.tsx')).toMatch(/startCardRates\(\)/);
  });
});
