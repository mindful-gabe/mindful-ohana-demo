/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
// v1.10.9 (Gabe t261u, 18 Nov 2026): "the % calculation should update as soon as you click someone as present".
// Finn Rowan, Wed 3:10pm Mini Ninjas, 18 Nov: the card showed 0% this class after he was marked Present,
// because the card kept the numbers read before the tap (today's blank row is not yet a possible class) for
// 5 minutes and never re-read after a mark. Now the proxy sends both rates for each of the card's own marks
// and the card picks the one for the mark on screen (pending writes included), then re-reads quietly.
import { describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { elevation } from '../src/state/store';
// @ts-expect-error plain .mjs server module
import { rateFor } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs server module
import { ratesByMark } from '../server/studentView.mjs';
import { cardRates, cardRatesFor, loadCardRates, pickCardRates, ratesKey, resetCardRates, scheduleCardRatesRefresh } from '../src/state/cardRates';
import { MockProxyAdapter } from '../src/api/mock/mockAdapter';

const TODAY = '2026-11-18';
const WED = 'recDemoNkZfmIngts';
const MON = 'recDemoSYNOUExVem';
type Ev = { id: string; date: string; present: boolean; absent: boolean; classId: string; detail: string | null; enrollmentId: string | null };
// Finn's real Current_Attendances rows in the window (read-only copy of the live shape, Nov 18).
const finn: Ev[] = [
  { id: 'recDemoqyCorXRhSR', date: '2026-11-18', present: false, absent: false, classId: WED, detail: 'Regular', enrollmentId: 'recDemoXiImFkAiJF' },
  { id: 'recDemopcYcTZtUaq', date: '2026-11-11', present: false, absent: false, classId: WED, detail: 'Regular', enrollmentId: 'recDemoXiImFkAiJF' },
  { id: 'recDemoMJgiOmHvIb', date: '2026-11-04', present: true, absent: false, classId: WED, detail: 'Make Up', enrollmentId: null },
  { id: 'recDemoVJXijrfbuR', date: '2026-11-16', present: true, absent: false, classId: MON, detail: 'Make Up', enrollmentId: null },
  { id: 'recDemoosCouTUkWr', date: '2026-11-02', present: true, absent: false, classId: MON, detail: 'Regular', enrollmentId: 'recDemoycVajeswbn' },
  { id: 'recDemoltHzhDARyv', date: '2026-10-26', present: false, absent: false, classId: MON, detail: 'Regular', enrollmentId: 'recDemoycVajeswbn' },
];
const both = (evs: Ev[]) => ({
  thisClass: rateFor(evs, { today: TODAY, classId: WED }),
  allClasses: rateFor(evs, { today: TODAY }),
});
const row = { id: 'recDemoqyCorXRhSR', date: TODAY, classId: WED, attendanceDetail: 'Regular', enrollmentId: 'recDemoXiImFkAiJF' };

describe('v1.10.9 card % follows the mark at once (Finn, Wed 3:10pm, 18 Nov)', () => {
  it('reproduces the bug: before the tap his Wed rate is 0% (today blank is not a possible class yet)', () => {
    expect(rateFor(finn, { today: TODAY, classId: WED })).toMatchObject({ possible: 1, attended: 0, percent: 0 });
  });

  it('the proxy sends the rate for each of the card’s marks: Present 50%, Absent 0% of 2, blank 0% of 1', () => {
    const m = ratesByMark(finn, row, both);
    expect(m.present.thisClass).toMatchObject({ possible: 2, attended: 1, percent: 50 });
    expect(m.absent.thisClass).toMatchObject({ possible: 2, attended: 0, percent: 0 });
    expect(m.blank.thisClass).toMatchObject({ possible: 1, attended: 0, percent: 0 });
    // all classes: make-ups count there, so Present raises it too
    expect(m.present.allClasses.attended).toBe(m.blank.allClasses.attended + 1);
    expect(m.present.allClasses.possible).toBe(m.blank.allClasses.possible + 1);
  });

  it('works when the card row was not among the rows read (added just now)', () => {
    const m = ratesByMark(finn.filter((e) => e.id !== row.id), row, both);
    expect(m.present.thisClass).toMatchObject({ possible: 2, attended: 1, percent: 50 });
    expect(m.blank.thisClass).toMatchObject({ possible: 1, attended: 0 });
  });

  it('a trial / make-up card: Present never changes this class, but raises all classes', () => {
    const trial = { id: 'recDemooLJOKJLQPX', date: TODAY, classId: WED, attendanceDetail: 'Trial', enrollmentId: null };
    const m = ratesByMark([], trial, both);
    expect(m.present.thisClass).toMatchObject({ possible: 0, attended: 0 });
    expect(m.present.allClasses).toMatchObject({ attended: 1 });
    expect(m.blank.allClasses).toMatchObject({ attended: 0 });
  });

  it('the card picks the pair for the mark on screen; older proxies (no byMark) fall back to the plain pair', () => {
    const m = ratesByMark(finn, row, both);
    const entry = { ...m.blank, byMark: m };
    expect(pickCardRates(entry, { present: true })?.thisClass.percent).toBe(50);
    expect(pickCardRates(entry, { present: false, absent: true })?.thisClass).toMatchObject({ possible: 2, percent: 0 });
    expect(pickCardRates(entry, { present: false })?.thisClass).toMatchObject({ possible: 1, percent: 0 });
    expect(pickCardRates({ thisClass: m.blank.thisClass, allClasses: m.blank.allClasses }, { present: true })?.thisClass.percent).toBe(0);
    expect(pickCardRates(null, { present: true })).toBeNull();
  });

  it('cardRatesFor(row) follows a pending tap and un-tap with no new read', () => {
    const m = ratesByMark(finn, row, both);
    cardRates.value = { key: ratesKey(TODAY, WED), rates: { [row.id]: { ...m.blank, byMark: m } } };
    expect(cardRatesFor(row.id, TODAY, WED, { present: false })?.thisClass.percent).toBe(0);
    expect(cardRatesFor(row.id, TODAY, WED, { present: true })?.thisClass.percent).toBe(50);
    expect(cardRatesFor(row.id, TODAY, WED, { present: false })?.thisClass.percent).toBe(0);
    expect(cardRatesFor(row.id, TODAY, 'recDemoANuMCkBIqA', { present: true })).toBeNull();
    cardRates.value = null;
  });
});

describe('v1.10.9 mock adapter sends byMark too', () => {
  it('each row has present / absent / blank pairs and Present never lowers the rate', async () => {
    const api = new MockProxyAdapter('mima');
    const roster = await api.getRoster(new Date().toLocaleDateString('en-CA', { timeZone: 'Pacific/Honolulu' }));
    const cls = roster.classes[0];
    const out = await api.getClassRates(roster.date, cls.id, 'coach-token');
    const entries = Object.values(out.rates).filter((x) => x);
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e!.byMark).toBeDefined();
      expect(e!.byMark!.present.allClasses.attended).toBeGreaterThanOrEqual(e!.byMark!.blank.allClasses.attended);
    }
  });
});

describe('v1.10.9 re-read after a mark', () => {
  it('a scheduled refresh skips the 5-minute cache and asks the proxy again once', async () => {
    vi.useFakeTimers();
    resetCardRates();
    elevation.value = { token: 'coach-session', role: 'coach', expiresAt: Date.now() + 3_600_000 } as never;
    const spy = vi.spyOn(api, 'getClassRates').mockResolvedValue({ date: TODAY, classId: WED, rates: {} });
    await loadCardRates(TODAY, WED);
    await loadCardRates(TODAY, WED);
    expect(spy).toHaveBeenCalledTimes(1);
    scheduleCardRatesRefresh(TODAY, WED, 1000);
    scheduleCardRatesRefresh(TODAY, WED, 1000); // taps in a row -> one read
    await vi.advanceTimersByTimeAsync(1500);
    expect(spy).toHaveBeenCalledTimes(2);
    spy.mockRestore();
    elevation.value = null;
    resetCardRates();
    vi.useRealTimers();
  });
});
