/** @vitest-environment happy-dom */
// v1.14.19 (Gabe 21 Nov 2026 9:08 PM, item 2): "On open, go to today if it has classes, otherwise the NEXT date with classes
// (Monday). Swiping back from there goes straight to the previous date with classes (Thursday). Never land on a date with no
// classes, on open or on swipe."
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterResponse } from '../src/api';
import { isClassDay, nextClassDay, openingDate } from '../src/domain/classDays';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
// @ts-expect-error plain .mjs
import { createScheduleRoute, weekdayNumber, weekdaysFrom } from '../server/schedule.mjs';

const MON_THU = { weekdays: [1, 2, 3, 4], closures: ['2026-11-26'] }; // classes Mon-Thu; Thanksgiving closed
const SAT = '2026-11-21';

describe('opening date and class-day steps (pure)', () => {
  it('Saturday (no classes) opens on Monday; today with classes opens on today', () => {
    expect(openingDate(SAT, {}, { schedule: MON_THU })).toBe('2026-11-23');
    expect(openingDate('2026-11-24', {}, { schedule: MON_THU })).toBe('2026-11-24');
    expect(openingDate('2026-11-22', {}, { schedule: MON_THU })).toBe('2026-11-23'); // Sunday too
  });
  it('from Monday, back goes straight to Thursday; forward from Thursday goes to Monday', () => {
    expect(nextClassDay('2026-11-23', 'prev', {}, { schedule: MON_THU })).toBe('2026-11-19');
    expect(nextClassDay('2026-11-19', 'next', {}, { schedule: MON_THU })).toBe('2026-11-23');
  });
  it('closed dates are skipped (Thanksgiving Thu 26 Nov -> Mon 30 Nov)', () => {
    expect(nextClassDay('2026-11-25', 'next', {}, { schedule: MON_THU })).toBe('2026-11-30');
    expect(isClassDay('2026-11-26', {}, { schedule: MON_THU })).toBe(false);
  });
  it('what the iPad saw wins: a date loaded empty is skipped, a date loaded with classes is shown (even a Saturday)', () => {
    expect(nextClassDay('2026-11-23', 'next', { '2026-11-24': 0 }, { schedule: MON_THU, knownUntil: '2026-12-12' })).toBe('2026-11-25');
    expect(nextClassDay('2026-11-19', 'next', { [SAT]: 2 }, { schedule: MON_THU })).toBe(SAT);
  });
  it('a long break: keeps looking (up to 60 days), never stops on an empty date', () => {
    const closures = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 11, 20 + i)).toISOString().slice(0, 10));
    expect(nextClassDay('2026-12-17', 'next', {}, { schedule: { weekdays: [1, 2, 3, 4], closures } })).toBe('2027-01-11');
  });
});

describe('server GET /api/schedule (read only)', () => {
  it('weekday names -> numbers, from the generator enrollments and their classes', async () => {
    expect([weekdayNumber('Thursday'), weekdayNumber('mon'), weekdayNumber(''), weekdayNumber('x')]).toEqual([4, 1, null, null]);
    const info = new Map([['recC1', { day: 'Monday' }], ['recC2', { day: 'Thursday' }], ['recC3', { day: '' }]]);
    const enr = [{ fields: { fldDemoeFWHxbNLBq: ['recC2'] } }, { fields: { fldDemoeFWHxbNLBq: ['recC1', 'recC3'] } }];
    expect(weekdaysFrom(enr, info)).toEqual([1, 4]);
    const client = { generatorEnrollments: vi.fn(async () => ({ records: enr, complete: true })), classInfo: vi.fn(async () => info) };
    const route = createScheduleRoute({ client, closures: { list: async () => null }, now: () => 0 });
    const r = await route('2026-11-21');
    expect(r).toMatchObject({ weekdays: [1, 4], complete: true, calendar: 'not_configured' });
    expect(r.closures).toContain('2026-11-26'); // built-in Thanksgiving
    await route('2026-11-21');
    expect(client.generatorEnrollments).toHaveBeenCalledTimes(1); // cached
  });
});

// ---------- the store: open + auto-skip when a date loads with no classes ----------
const roster = (date: string, n: number): RosterResponse =>
  ({ gymId: 'mima', date, classes: Array.from({ length: n }, (_, i) => ({ id: `recClass${i}aaaaaaaaa`, label: `Class ${i}`, code: `ID_0${i}`, dayOfWeek: 'Monday', ageGroup: null, rosterChangeCount: 0 })), rows: [] }) as unknown as RosterResponse;

async function boot(schedule: { weekdays: number[]; closures: string[]; complete: boolean } | null) {
  vi.resetModules();
  const now = zonedTimeToMs(SAT, '18:00');
  setClock(() => now);
  vi.setSystemTime(now);
  localStorage.clear();
  await (await import('idb-keyval')).clear();
  const { api } = await import('../src/api');
  const store = await import('../src/state/store');
  const days = await import('../src/state/classDays');
  if (schedule) days.setClassSchedule(schedule);
  store.today.value = SAT;
  store.selectedDate.value = SAT;
  return { api, store };
}
const settle = async () => {
  for (let i = 0; i < 12; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('the app opens on a class date and never stays on an empty one', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  it('with the schedule known: Saturday -> opens on Monday', async () => {
    const { api, store } = await boot({ ...MON_THU, complete: true });
    vi.spyOn(api, 'getSchedule').mockResolvedValue({ ...MON_THU, complete: true });
    const get = vi.spyOn(api, 'getRoster').mockImplementation(async (d: string) => roster(d, d === '2026-11-23' ? 2 : 0));
    store.openOnClassDate();
    await store.loadRoster();
    await settle();
    expect(store.selectedDate.value).toBe('2026-11-23');
    expect(get.mock.calls.map((c) => c[0])).not.toContain(SAT);
  });
  it('without a schedule yet: Saturday loads empty -> moves on (Sunday empty too) -> lands on Monday', async () => {
    const { api, store } = await boot(null);
    vi.spyOn(api, 'getSchedule').mockRejectedValue(new Error('offline'));
    vi.spyOn(api, 'getRoster').mockImplementation(async (d: string) => roster(d, d === '2026-11-23' ? 1 : 0));
    store.openOnClassDate();
    await store.loadRoster();
    await settle();
    expect(store.selectedDate.value).toBe('2026-11-23');
  });
  it('a swipe back that lands on an empty date keeps going back to a class date', async () => {
    const { api, store } = await boot(null);
    vi.spyOn(api, 'getSchedule').mockRejectedValue(new Error('offline'));
    // Thu 19 has classes; Fri 20 / Sat 21 / Sun 22 do not
    vi.spyOn(api, 'getRoster').mockImplementation(async (d: string) => roster(d, ['2026-11-19', '2026-11-23'].includes(d) ? 2 : 0));
    store.selectedDate.value = '2026-11-23';
    store.selectDate('2026-11-22', { auto: 'prev' });
    await settle();
    expect(store.selectedDate.value).toBe('2026-11-19');
  });
  it('a date picked in the calendar is shown as picked (even an empty one)', async () => {
    const { api, store } = await boot(null);
    vi.spyOn(api, 'getSchedule').mockRejectedValue(new Error('offline'));
    vi.spyOn(api, 'getRoster').mockImplementation(async (d: string) => roster(d, 0));
    store.selectDate('2026-11-22');
    await settle();
    expect(store.selectedDate.value).toBe('2026-11-22');
  });
  it('v1.14.24: a swipe that finds no class within 3 weeks goes back to where it started (never weeks away on an empty date)', async () => {
    const { api, store } = await boot({ weekdays: [2, 4], closures: ['2026-11-26'], complete: true });
    vi.spyOn(api, 'getSchedule').mockResolvedValue({ weekdays: [2, 4], closures: ['2026-11-26'], complete: true });
    // only Thu 19 has rows; every later Tue/Thu is empty (not generated)
    vi.spyOn(api, 'getRoster').mockImplementation(async (d: string) => roster(d, d === '2026-11-19' ? 1 : 0));
    store.selectedDate.value = '2026-11-19';
    store.selectDate('2026-11-24', { auto: 'next' });
    for (let i = 0; i < 12; i++) await settle();
    expect(store.selectedDate.value).toBe('2026-11-19');
    expect(store.toast.value?.text).toMatch(/No classes found in the next 3 weeks, so it stays on/);
  });
});
