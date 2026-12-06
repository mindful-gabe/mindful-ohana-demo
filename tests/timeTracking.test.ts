// Staff time tracking: the explicit staff list, the
// 2-hour pre-class login window and its X dismissal, clock in/out, auto
// clock-out 2 h after the last class (closing at last class end + 15 min),
// calendar-month pay periods, admin edits, and the CSV columns. v1.4: staff set
// their own clock-in / clock-out times (tap times kept, edit history), own
// same-day corrections, and decimal hours in the export (pay is by the hour).
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { gymConfig, validateGymConfig, GYMS } from '../src/config/gymConfig';
import { addDays, toZonedIso, todayInStudioTz, zonedTimeToMs } from '../src/domain/dates';
import {
  adminCreateEntry,
  adminEditEntry,
  checkSelfTime,
  clockOutSelf,
  CSV_COLUMNS,
  describeHistoryItem,
  describeTimes,
  hoursFromMinutes,
  selfCorrectEntry,
  classesCovered,
  clockIn,
  closeEntry,
  gateState,
  lastClassEndMs,
  loginWindows,
  mergeEntries,
  nearClassTime,
  payPeriod,
  planAutoClose,
  staffStates,
  TIME_ENTRY_COLUMNS,
  timeEntriesToCsv,
  TimeEditError,
  touchLastSeen,
  type CoachSchedule,
  type StaffMember,
  type TimeEntry,
} from '../src/domain/timeTracking';
import { clock, setClock, setClockOffsetMinutes } from '../src/lib/clock';
import { MockProxyAdapter } from '../src/api/mock/mockAdapter';
import { ApiError } from '../src/api/contract';
import { setTestTool } from '../src/testTools';

const TT = gymConfig.timeTracking;
const D = '2026-11-13';
const at = (hhmm: string, date = D) => zonedTimeToMs(date, hhmm);

const member = (key: string, name: string, label: string, role: StaffMember['role'], classIds: string[]): StaffMember => ({
  staffId: `recTEST${key}`,
  key,
  name,
  firstName: name.split(' ')[0],
  label,
  role,
  photoUrl: null,
  scheduled: classIds.length > 0,
  classIds,
});
const GABE = member('gabe', 'Gabe', 'Coach Gabe', 'Head Coach', ['samu', 'teen']);
const MILO = member('milo', 'Milo Hartwell', 'Coach Milo', 'Coach', ['mini', 'samu']);
const THEA = member('thea', 'Thea Brook', 'Thea', 'Assistant', ['samu']);

function schedule(date = D, staff: StaffMember[] = [GABE, MILO, THEA]): CoachSchedule {
  const cls = (id: string, label: string, start: string, minutes: number) => ({
    classId: id,
    label,
    startAt: toZonedIso(at(start, date)),
    endAt: toZonedIso(at(start, date) + minutes * 60_000),
  });
  return {
    gymId: 'mima',
    date,
    staff,
    classes: [cls('mini', '3:10 Mini Ninjas', '15:10', 45), cls('samu', '4:00 Samurai Squad', '16:00', 55), cls('teen', '5:05 Teen and Adult', '17:05', 60)],
  };
}

let n = 0;
const inAt = (staff: StaffMember, hhmm: string, date = D) => clockIn({ entryId: `te_${++n}`, gymId: 'mima', staff, deviceId: 'ipad-test', nowMs: at(hhmm, date) });

const gateAt = (entries: TimeEntry[], hhmm: string, dismissed: string[] = [], sched = schedule()) =>
  gateState(staffStates(sched, entries), { nowMs: at(hhmm), classes: sched.classes, windowMinutes: TT.loginWindowMinutesBeforeClass, dismissedWindowIds: dismissed });

const plan = (entries: TimeEntry[], nowHm: string, nowDate = D, lastEnd: (d: string) => number | null | undefined = (d) => lastClassEndMs(schedule(d))) =>
  planAutoClose({ entries, nowMs: at(nowHm, nowDate), lastClassEndFor: lastEnd, cfg: TT });

describe('config (data, not code)', () => {
  it('only Gabe, Milo and Thea clock in, from an explicit timeClockStaff list', () => {
    expect(TT.timeClockStaff.map((s) => [s.key, s.name, s.label, s.role])).toEqual([
      ['gabe', 'Gabe', 'Coach Gabe', 'Head Coach'],
      ['milo', 'Milo Hartwell', 'Coach Milo', 'Coach'],
      ['thea', 'Thea Brook', 'Thea', 'Assistant'],
    ]);
  });
  it('v1.3 defaults: 120-min login window; auto clock-out 120 min after the last class, closing at +15 min', () => {
    expect(TT.loginWindowMinutesBeforeClass).toBe(120);
    expect(TT.autoClockOutAfterLastClassMinutes).toBe(120);
    expect(TT.autoClockOutAtLastClassEndPlusMinutes).toBe(15);
    expect(TT.payPeriod).toEqual({ kind: 'calendar-month', format: 'YYYY-MM' });
    expect(TT).not.toHaveProperty('idleGraceMinutes');
    expect(validateGymConfig(GYMS.mima)).toEqual([]);
  });
});

describe('injectable clock', () => {
  afterEach(() => {
    setClock();
    setClockOffsetMinutes(0);
  });
  it('drives "today" in Hawaii time and can be shifted', () => {
    setClock(() => Date.parse('2026-11-14T09:30:00Z')); // 11:30 pm Nov 13 in Honolulu
    expect(todayInStudioTz()).toBe('2026-11-13');
    setClockOffsetMinutes(31);
    expect(todayInStudioTz()).toBe('2026-11-14');
    expect(clock.now()).toBe(Date.parse('2026-11-14T10:01:00Z'));
  });
});

describe('clock in / clock out', () => {
  it('clock-in writes a §16 record: Hawaii offset, date, last_seen_at, pay period YYYY-MM', () => {
    const e = inAt(THEA, '15:41');
    expect(e).toMatchObject({
      gym_id: 'mima',
      staff_id: THEA.staffId,
      staff_name: 'Thea Brook',
      role: 'Assistant',
      date: D,
      clock_in_at: '2026-11-13T15:41:00-10:00',
      clock_in_tapped_at: '2026-11-13T15:41:00-10:00',
      clock_out_at: null,
      clock_out_tapped_at: null,
      clock_out_method: null,
      duration_minutes: null,
      edit_history: [],
      last_seen_at: '2026-11-13T15:41:00-10:00',
      needs_review: false,
      pay_period: '2026-11',
      payroll_status: 'open',
      device_id: 'ipad-test',
    });
    expect(Object.keys(e).sort()).toEqual([...TIME_ENTRY_COLUMNS].sort());
  });

  it('manual clock-out sets duration and the classes the shift covered; no review needed', () => {
    const e = closeEntry(inAt(MILO, '14:58'), at('17:02'), 'manual', at('17:02'), schedule().classes, { minOverlapMinutes: TT.minClassOverlapMinutes });
    expect(e.clock_out_at).toBe('2026-11-13T17:02:00-10:00');
    expect(e.clock_out_tapped_at).toBe('2026-11-13T17:02:00-10:00');
    expect(e.clock_out_method).toBe('manual');
    expect(e.duration_minutes).toBe(124);
    expect(e.classes_covered).toEqual(['mini', 'samu']);
    expect(e.needs_review).toBe(false);
  });

  it('pay period is the calendar month, 1st to last day', () => {
    expect(payPeriod('2026-11-01')).toBe('2026-11');
    expect(payPeriod('2026-11-15')).toBe('2026-11');
    expect(payPeriod('2026-11-30')).toBe('2026-11');
    expect(payPeriod('2026-12-01')).toBe('2026-12');
  });

  it('classesCovered: any overlap by default; the gym minimum (10 min) stops a 5:06 clock-out "covering" 5:05', () => {
    const c = schedule().classes;
    expect(classesCovered(at('15:50'), at('16:05'), c)).toEqual(['mini', 'samu']);
    expect(classesCovered(at('14:56'), at('17:06'), c, TT.minClassOverlapMinutes)).toEqual(['mini', 'samu']);
  });

  it('heartbeat records last_seen_at on an open entry without counting as an edit', () => {
    const e = inAt(GABE, '15:00');
    const t = touchLastSeen(e, at('17:42'));
    expect(t.last_seen_at).toBe('2026-11-13T17:42:00-10:00');
    expect(t.updated_at).toBe(e.updated_at);
    const closed = closeEntry(e, at('17:00'), 'manual', at('17:00'), []);
    expect(touchLastSeen(closed, at('18:00'))).toBe(closed);
  });
});

describe('the login screen: only in the 2 hours before a class', () => {
  it('windows: 2 h before each class start, merged when they overlap', () => {
    const w = loginWindows(schedule().classes, 120);
    expect(w).toHaveLength(1);
    expect(w[0].id).toBe('2026-11-13T13:10:00-10:00');
    expect(w[0].startMs).toBe(at('13:10'));
    expect(w[0].endMs).toBe(at('17:05'));
    // A morning class and an evening class are two separate windows.
    const two = loginWindows(
      [
        { classId: 'am', label: '9:00', startAt: toZonedIso(at('09:00')), endAt: toZonedIso(at('10:00')) },
        { classId: 'pm', label: '5:00', startAt: toZonedIso(at('17:00')), endAt: toZonedIso(at('18:00')) },
      ],
      120,
    );
    expect(two.map((x) => x.id)).toEqual(['2026-11-13T07:00:00-10:00', '2026-11-13T15:00:00-10:00']);
  });

  it('opened in the morning (or after the last class has started) → no login screen', () => {
    expect(gateAt([], '10:00').show).toBe(false);
    expect(gateAt([], '13:09').show).toBe(false);
    expect(gateAt([], '13:10').show).toBe(true);
    expect(gateAt([], '17:04').show).toBe(true);
    expect(gateAt([], '17:05').show).toBe(false);
    expect(gateAt([], '20:00').show).toBe(false);
  });

  it('a day with no classes never shows it', () => {
    const none: CoachSchedule = { ...schedule(), classes: [], staff: [{ ...GABE, scheduled: false, classIds: [] }] };
    expect(gateAt([], '15:00', [], none).show).toBe(false);
  });

  it('stays up until everyone on today’s classes is in (Gabe, Milo, Thea)', () => {
    const g0 = gateAt([], '14:30');
    expect(g0.missing.map((s) => s.label)).toEqual(['Coach Gabe', 'Coach Milo', 'Thea']);
    const g1 = gateAt([inAt(GABE, '14:40'), inAt(MILO, '14:45')], '14:46');
    expect(g1.show).toBe(true);
    expect(g1.missing.map((s) => s.label)).toEqual(['Thea']);
    expect(gateAt([inAt(GABE, '14:40'), inAt(MILO, '14:45'), inAt(THEA, '14:50')], '14:51')).toMatchObject({ show: false, inCount: 3 });
  });

  it('someone not on today’s classes (Thea on a weekend) is not waited for', () => {
    const offToday = { ...THEA, scheduled: false, classIds: [] };
    const sched = schedule(D, [GABE, MILO, offToday]);
    const g = gateAt([inAt(GABE, '14:40'), inAt(MILO, '14:45')], '14:46', [], sched);
    expect(g.show).toBe(false);
    expect(staffStates(sched, [])[2]).toMatchObject({ status: 'never' });
  });

  it('X dismisses it for the rest of that pre-class window', () => {
    const w = gateAt([], '13:30').window!;
    expect(gateAt([], '13:30', [w.id])).toMatchObject({ show: false, dismissed: true });
    expect(gateAt([], '16:30', [w.id]).show).toBe(false); // still the same merged window
    expect(gateAt([], '16:30', ['2026-11-12T13:10:00-10:00']).show).toBe(true); // yesterday's dismissal doesn't count
  });

  it('a manual clock-out is not "missing"', () => {
    const k = closeEntry(inAt(THEA, '14:00'), at('15:00'), 'manual', at('15:00'), schedule().classes);
    const g = gateAt([inAt(GABE, '14:40'), inAt(MILO, '14:45'), k], '15:30');
    expect(g.show).toBe(false);
  });

  it('missing icons pulse near class time (window start until the last class ends)', () => {
    const c = schedule().classes;
    expect(nearClassTime(c, at('10:00'), 120)).toBe(false);
    expect(nearClassTime(c, at('13:15'), 120)).toBe(true);
    expect(nearClassTime(c, at('17:30'), 120)).toBe(true); // Teen and Adult is still on
    expect(nearClassTime(c, at('18:06'), 120)).toBe(false);
  });

  it('only today’s entries count', () => {
    const yesterday = inAt(GABE, '15:00', addDays(D, -1));
    expect(staffStates(schedule(), [yesterday])[0].status).toBe('never');
  });
});

describe('auto clock-out: 2 h after the last class, closing at last class end + 15 min', () => {
  it('last class ends 6:05 pm → runs at 8:05 pm → clock_out_at 6:20 pm, auto_end_of_night, needs_review', () => {
    expect(lastClassEndMs(schedule())).toBe(at('18:05'));
    const e = inAt(GABE, '15:40');
    expect(plan([e], '20:04')).toEqual([]);
    const p = plan([e], '20:05');
    expect(p).toEqual([{ entryId: e.entry_id, atMs: at('18:20'), method: 'auto_end_of_night' }]);
    const closed = closeEntry(e, p[0].atMs, p[0].method, at('20:05'), schedule().classes, { minOverlapMinutes: TT.minClassOverlapMinutes });
    expect(closed).toMatchObject({ clock_out_at: '2026-11-13T18:20:00-10:00', clock_out_method: 'auto_end_of_night', needs_review: true, duration_minutes: 160 });
    expect(closed.clock_out_tapped_at).toBeNull(); // nobody tapped
    expect(closed.classes_covered).toEqual(['mini', 'samu', 'teen']);
  });

  it('the iPad being closed or hidden no longer clocks anyone out (v1.2 rule dropped)', () => {
    const e = inAt(MILO, '14:50');
    // Nothing happens at 4:30 pm even if the iPad was last seen at 3:00 pm.
    expect(plan([touchLastSeen(e, at('15:00'))], '16:30')).toEqual([]);
  });

  it('on next launch, a forgotten entry from last night closes at that night’s last class end + 15', () => {
    const y = addDays(D, -1);
    const e = touchLastSeen(inAt(THEA, '15:45', y), at('17:55', y));
    const p = plan([e], '14:00');
    expect(p).toEqual([{ entryId: e.entry_id, atMs: at('18:20', y), method: 'auto_end_of_night' }]);
    expect(closeEntry(e, p[0].atMs, p[0].method, at('14:00'), schedule(y).classes).last_seen_at).toBe('2026-11-12T17:55:00-10:00');
  });

  it('several open entries all close; closed ones are left alone', () => {
    const a = inAt(GABE, '14:40');
    const b = inAt(MILO, '14:50');
    const done = closeEntry(inAt(THEA, '15:00'), at('17:00'), 'manual', at('17:00'), []);
    expect(plan([a, b, done], '21:00').map((x) => x.entryId)).toEqual([a.entry_id, b.entry_id]);
  });

  it('hours are never invented: a clock-in after classes closes at its own clock-in time (0 min) for review', () => {
    const late = inAt(GABE, '19:00');
    const p = plan([late], '20:10');
    expect(p).toEqual([{ entryId: late.entry_id, atMs: at('19:00'), method: 'auto_end_of_night' }]);
  });

  it('a day with no classes closes at midnight-check time, at the clock-in (0 min); an unknown schedule waits', () => {
    const e = inAt(GABE, '11:00');
    expect(plan([e], '23:59', D, () => null)).toEqual([]);
    expect(plan([e], '00:01', addDays(D, 1), () => null)).toEqual([{ entryId: e.entry_id, atMs: at('11:00'), method: 'auto_end_of_night' }]);
    expect(plan([e], '09:00', addDays(D, 3), () => undefined)).toEqual([]);
  });

  it('the timing comes from config', () => {
    const e = inAt(GABE, '15:40');
    const p = planAutoClose({
      entries: [e],
      nowMs: at('18:35'),
      lastClassEndFor: () => at('18:05'),
      cfg: { autoClockOutAfterLastClassMinutes: 30, autoClockOutAtLastClassEndPlusMinutes: 5 },
    });
    expect(p[0].atMs).toBe(at('18:10'));
  });
});

describe('v1.4: staff set their own times (trusted, no approval)', () => {
  const classes = schedule().classes;

  it('clock-in: arrived 2:15, taps at 2:45, sets 2:15 → 2:15 counts, the 2:45 tap is kept, the difference is logged', () => {
    const e = clockIn({ entryId: 'te_a', gymId: 'mima', staff: GABE, deviceId: 'ipad-test', nowMs: at('14:45'), atMs: at('14:15'), by: 'Coach Gabe' });
    expect(e).toMatchObject({
      clock_in_at: '2026-11-13T14:15:00-10:00',
      clock_in_tapped_at: '2026-11-13T14:45:00-10:00',
      date: D,
      needs_review: false, // trusted: no approval, no flag
      edited_by: null,
    });
    expect(e.edit_history).toEqual([
      { at: '2026-11-13T14:45:00-10:00', by: 'Coach Gabe', kind: 'self_clock_in', field: 'clock_in_at', from: '2026-11-13T14:45:00-10:00', to: '2026-11-13T14:15:00-10:00', note: null },
    ]);
    expect(describeHistoryItem(e.edit_history[0])).toBe('Coach Gabe set clock-in to 2:15 pm (tapped 2:45 pm, 30 min earlier)');
  });

  it('the control defaults to now: no time set (or the same minute) → tap time counts, no history', () => {
    const plain = clockIn({ entryId: 'te_b', gymId: 'mima', staff: MILO, deviceId: 'ipad-test', nowMs: at('14:45') + 20_000 });
    expect(plain.clock_in_at).toBe('2026-11-13T14:45:20-10:00');
    expect(plain.clock_in_tapped_at).toBe(plain.clock_in_at);
    expect(plain.edit_history).toEqual([]);
    const same = clockIn({ entryId: 'te_c', gymId: 'mima', staff: MILO, deviceId: 'ipad-test', nowMs: at('14:45') + 20_000, atMs: at('14:45') });
    expect(same.clock_in_at).toBe('2026-11-13T14:45:20-10:00');
    expect(same.edit_history).toEqual([]);
  });

  it('clock-out: finished 5:00, taps at 5:20, sets 5:00 → hours use 5:00; the tap is kept and logged', () => {
    const e = clockOutSelf(inAt(MILO, '14:50'), { nowMs: at('17:20'), atMs: at('17:00'), by: 'Coach Milo' }, classes, { minOverlapMinutes: 10 });
    expect(e).toMatchObject({
      clock_out_at: '2026-11-13T17:00:00-10:00',
      clock_out_tapped_at: '2026-11-13T17:20:00-10:00',
      clock_out_method: 'manual',
      duration_minutes: 130,
      needs_review: false,
    });
    expect(e.classes_covered).toEqual(['mini', 'samu']);
    expect(e.edit_history.map((h) => describeHistoryItem(h))).toEqual(['Coach Milo set clock-out to 5:00 pm (tapped 5:20 pm, 20 min earlier)']);
    // No time set: a plain clock-out at the tap, no history.
    const plain = clockOutSelf(inAt(MILO, '14:50'), { nowMs: at('17:20') }, classes);
    expect(plain.clock_out_at).toBe(plain.clock_out_tapped_at);
    expect(plain.edit_history).toEqual([]);
  });

  it('sanity limits: no future times, same day only, clock-out after clock-in', () => {
    expect(() => checkSelfTime({ kind: 'in', atMs: at('15:00'), nowMs: at('14:45') })).toThrow(/future/);
    expect(() => checkSelfTime({ kind: 'in', atMs: at('23:30', addDays(D, -1)), nowMs: at('14:45') })).toThrow(/admin/i);
    expect(() => checkSelfTime({ kind: 'out', atMs: at('14:50'), nowMs: at('17:00'), clockInMs: at('14:50') })).toThrow(/after clock-in/);
    expect(() => checkSelfTime({ kind: 'out', atMs: at('14:51'), nowMs: at('17:00'), clockInMs: at('14:50') })).not.toThrow();
    expect(() => checkSelfTime({ kind: 'in', atMs: at('00:00'), nowMs: at('14:45') })).not.toThrow();
    // The same limits guard the entry functions themselves.
    expect(() => clockIn({ entryId: 'x', gymId: 'mima', staff: GABE, deviceId: 'd', nowMs: at('14:45'), atMs: at('15:30') })).toThrow(TimeEditError);
    expect(() => clockIn({ entryId: 'x', gymId: 'mima', staff: GABE, deviceId: 'd', nowMs: at('14:45'), atMs: at('22:00', addDays(D, -1)) })).toThrow(TimeEditError);
    expect(() => clockOutSelf(inAt(GABE, '15:00'), { nowMs: at('17:00'), atMs: at('14:30') }, classes)).toThrow(TimeEditError);
    expect(() => clockOutSelf(inAt(GABE, '15:00'), { nowMs: at('17:00'), atMs: at('17:30') }, classes)).toThrow(TimeEditError);
  });

  it('a plain clock-out "now" is always allowed, even for an entry left open past midnight', () => {
    const y = addDays(D, -1);
    const e = clockOutSelf(inAt(GABE, '23:30', y), { nowMs: at('00:10') }, []);
    expect(e.clock_out_at).toBe('2026-11-13T00:10:00-10:00');
    // …but setting a time on another day goes to an admin.
    expect(() => clockOutSelf(inAt(GABE, '23:30', y), { nowMs: at('00:10'), atMs: at('23:45', y) }, [])).toThrow(/admin/i);
  });

  it('later, with their own PIN: correct their open entry’s clock-in (stays open; tap time unchanged)', () => {
    const open = inAt(THEA, '15:55');
    const fixed = selfCorrectEntry(open, { clockInMs: at('15:40'), clockOutMs: null, by: 'Thea' }, at('16:30'), classes);
    expect(fixed).toMatchObject({ clock_in_at: '2026-11-13T15:40:00-10:00', clock_in_tapped_at: '2026-11-13T15:55:00-10:00', clock_out_at: null, duration_minutes: null, updated_at: '2026-11-13T16:30:00-10:00' });
    expect(fixed.edit_history.map((h) => describeHistoryItem(h))).toEqual(['Thea corrected clock-in from 3:55 pm to 3:40 pm at 4:30 pm']);
    expect(() => selfCorrectEntry(open, { clockInMs: at('15:40'), clockOutMs: at('16:00') }, at('16:30'), classes)).toThrow(/still open/);
  });

  it('later: correct a same-day closed entry (both times), duration and classes recomputed, history kept in order', () => {
    const closed = clockOutSelf(inAt(MILO, '14:50'), { nowMs: at('17:20'), atMs: at('17:00'), by: 'Coach Milo' }, classes, { minOverlapMinutes: 10 });
    const fixed = selfCorrectEntry(closed, { clockInMs: at('14:30'), clockOutMs: at('17:10'), by: 'Coach Milo' }, at('17:40'), classes, TT);
    expect(fixed).toMatchObject({
      clock_in_at: '2026-11-13T14:30:00-10:00',
      clock_out_at: '2026-11-13T17:10:00-10:00',
      clock_in_tapped_at: '2026-11-13T14:50:00-10:00',
      clock_out_tapped_at: '2026-11-13T17:20:00-10:00',
      clock_out_method: 'manual',
      duration_minutes: 160,
    });
    expect(fixed.edit_history.map((h) => h.kind)).toEqual(['self_clock_out', 'self_correction', 'self_correction']);
    // Nothing changed → the same entry back (no history, no write).
    expect(selfCorrectEntry(closed, { clockInMs: at('14:50'), clockOutMs: at('17:00') }, at('17:40'), classes)).toBe(closed);
  });

  it('later corrections keep the limits: today’s entry only, no future, clock-out after clock-in', () => {
    const closed = closeEntry(inAt(GABE, '15:00'), at('18:00'), 'manual', at('18:00'), classes);
    expect(() => selfCorrectEntry(closed, { clockInMs: at('15:00'), clockOutMs: at('18:30') }, at('18:10'), classes)).toThrow(/future/);
    expect(() => selfCorrectEntry(closed, { clockInMs: at('18:05'), clockOutMs: at('18:00') }, at('18:10'), classes)).toThrow(/after clock-in/);
    expect(() => selfCorrectEntry(closed, { clockInMs: at('23:00', addDays(D, -1)), clockOutMs: at('18:00') }, at('18:10'), classes)).toThrow(/admin/i);
    expect(() => selfCorrectEntry(closed, { clockInMs: at('15:00'), clockOutMs: null }, at('18:10'), classes)).toThrow(TimeEditError);
    // Yesterday's entry: not theirs to fix any more; it goes to an admin.
    const y = addDays(D, -1);
    const old = closeEntry(inAt(GABE, '15:00', y), at('18:00', y), 'manual', at('18:00', y), []);
    expect(() => selfCorrectEntry(old, { clockInMs: at('14:30', y), clockOutMs: at('18:00', y) }, at('10:00'), [])).toThrow(/admin/i);
  });

  it('correcting the end of an auto clock-out the same evening makes it a manual time; the review flag stays for the admin', () => {
    const auto = closeEntry(inAt(GABE, '15:40'), at('18:20'), 'auto_end_of_night', at('20:05'), classes);
    const fixed = selfCorrectEntry(auto, { clockInMs: at('15:40'), clockOutMs: at('18:10'), by: 'Coach Gabe' }, at('20:30'), classes);
    expect(fixed).toMatchObject({ clock_out_method: 'manual', needs_review: true, clock_out_tapped_at: null, duration_minutes: 150 });
  });
});

describe('admin edit', () => {
  const auto = () => closeEntry(inAt(GABE, '15:40'), at('18:20'), 'auto_end_of_night', at('20:05'), schedule().classes);

  it('requires a reason and a clock-out after clock-in', () => {
    const e = auto();
    expect(() => adminEditEntry(e, { clockInMs: at('15:40'), clockOutMs: at('18:10'), reason: '  ', editor: 'Admin' }, at('21:00'), schedule().classes)).toThrow(TimeEditError);
    expect(() => adminEditEntry(e, { clockInMs: at('15:40'), clockOutMs: at('15:00'), reason: 'typo', editor: 'Admin' }, at('21:00'), schedule().classes)).toThrow(TimeEditError);
  });

  it('sets admin_edit, clears needs_review, records who and why, recomputes duration, classes and pay period', () => {
    const u = adminEditEntry(auto(), { clockInMs: at('15:40'), clockOutMs: at('16:50'), reason: 'Left after Samurai', editor: 'Admin' }, at('21:00'), schedule().classes, TT);
    expect(u).toMatchObject({ clock_out_method: 'admin_edit', needs_review: false, edited_by: 'Admin', duration_minutes: 70, pay_period: '2026-11' });
    // Audit trail inside the §16 fields: the old times stay at the end of the reason.
    expect(u.edit_reason).toBe('Left after Samurai [was 3:40 pm–6:20 pm, auto_end_of_night]');
    // …and, since v1.4, as a line in the entry's edit history.
    expect(u.edit_history.map((h) => describeHistoryItem(h))).toEqual(['Admin changed clock-out from 6:20 pm to 4:50 pm at 9:00 pm: Left after Samurai']);
    expect(u.classes_covered).toEqual(['mini', 'samu']);
  });

  it('confirming an auto time without changing it keeps the method but clears the flag', () => {
    const u = adminEditEntry(auto(), { clockInMs: at('15:40'), clockOutMs: at('18:20'), reason: 'Checked, correct', editor: 'Admin' }, at('21:00'), schedule().classes);
    expect(u.clock_out_method).toBe('auto_end_of_night');
    expect(u.needs_review).toBe(false);
  });

  it('describeTimes summarizes an entry for the audit trail', () => {
    expect(describeTimes(inAt(GABE, '15:40'))).toBe('3:40 pm–open');
    expect(describeTimes(auto())).toBe('3:40 pm–6:20 pm, auto_end_of_night');
  });

  it('Admin can add an entry for someone who forgot to clock in (reason required, no review, no last_seen)', () => {
    const base = { entryId: 'te_add', gymId: 'mima', staff: THEA, deviceId: 'ipad-test', nowMs: at('21:00'), classes: schedule().classes };
    expect(() => adminCreateEntry({ ...base, clockInMs: at('15:45'), clockOutMs: at('17:00'), reason: ' ', editor: 'Admin' })).toThrow(TimeEditError);
    expect(() => adminCreateEntry({ ...base, clockInMs: at('17:00'), clockOutMs: at('15:45'), reason: 'x', editor: 'Admin' })).toThrow(TimeEditError);
    expect(() => adminCreateEntry({ ...base, clockInMs: at('15:45'), clockOutMs: at('22:00'), reason: 'x', editor: 'Admin' })).toThrow(TimeEditError);
    const e = adminCreateEntry({ ...base, clockInMs: at('15:50'), clockOutMs: at('17:00'), reason: 'Forgot to clock in', editor: 'Admin' }, TT);
    expect(e).toMatchObject({
      staff_name: 'Thea Brook',
      role: 'Assistant',
      date: D,
      clock_in_at: '2026-11-13T15:50:00-10:00',
      clock_out_at: '2026-11-13T17:00:00-10:00',
      clock_out_method: 'admin_edit',
      duration_minutes: 70,
      clock_in_tapped_at: null,
      clock_out_tapped_at: null,
      last_seen_at: null,
      needs_review: false,
      edited_by: 'Admin',
      edit_reason: 'Forgot to clock in [added by admin]',
      pay_period: '2026-11',
    });
    expect(e.classes_covered).toEqual(['samu']);
    expect(Object.keys(e).sort()).toEqual([...TIME_ENTRY_COLUMNS].sort());
  });

  it('mergeEntries keeps the newer edit and sorts newest first', () => {
    const e = auto();
    const edited = adminEditEntry(e, { clockInMs: at('15:40'), clockOutMs: at('18:00'), reason: 'fix', editor: 'Admin' }, at('21:00'), schedule().classes);
    const other = inAt(MILO, '14:50');
    expect(mergeEntries([e, other], [edited]).map((x) => [x.entry_id, x.clock_out_method])).toEqual([
      [e.entry_id, 'admin_edit'],
      [other.entry_id, null],
    ]);
  });
});

describe('CSV export', () => {
  it('header: the §16 fields in order, plus the v1.4 tap times, edit_history and decimal hours', () => {
    expect(timeEntriesToCsv([])).toBe(
      'entry_id,gym_id,staff_id,staff_name,role,date,clock_in_at,clock_in_tapped_at,clock_out_at,clock_out_tapped_at,clock_out_method,duration_minutes,duration_hours,classes_covered,device_id,last_seen_at,needs_review,edited_by,edit_reason,edit_history,pay_period,payroll_status,created_at,updated_at\r\n',
    );
    expect(CSV_COLUMNS.filter((c) => !(TIME_ENTRY_COLUMNS as readonly string[]).includes(c))).toEqual(['duration_hours']);
  });

  it('pay is by the hour: the export carries decimal hours next to minutes', () => {
    expect(hoursFromMinutes(160)).toBe(2.67);
    expect(hoursFromMinutes(90)).toBe(1.5);
    expect(hoursFromMinutes(null)).toBeNull();
    const closed = closeEntry(inAt(GABE, '15:40'), at('18:20'), 'manual', at('18:20'), schedule().classes);
    const open = inAt(MILO, '14:50');
    const [header, r1, r2] = timeEntriesToCsv([closed, open]).split('\r\n').map((l) => l.split(','));
    expect(r1[header.indexOf('duration_minutes')]).toBe('160');
    expect(r1[header.indexOf('duration_hours')]).toBe('2.67');
    expect(r2[header.indexOf('duration_hours')]).toBe('');
  });

  it('tap time vs entered time and the edit history are in the export', () => {
    const e = clockIn({ entryId: 'te_csv', gymId: 'mima', staff: GABE, deviceId: 'ipad-test', nowMs: at('14:45'), atMs: at('14:15'), by: 'Coach Gabe' });
    const [header, row] = timeEntriesToCsv([e]).split('\r\n').map((l) => l.split(','));
    expect(row[header.indexOf('clock_in_at')]).toBe('2026-11-13T14:15:00-10:00');
    expect(row[header.indexOf('clock_in_tapped_at')]).toBe('2026-11-13T14:45:00-10:00');
    expect(timeEntriesToCsv([e])).toContain('"Coach Gabe set clock-in to 2:15 pm (tapped 2:45 pm, 30 min earlier)"');
  });

  it('one row per entry: booleans, ";"-joined classes, empty for null, RFC 4180 quoting, formula guard', () => {
    const closed = closeEntry(touchLastSeen(inAt(GABE, '15:40'), at('18:02')), at('18:20'), 'auto_end_of_night', at('20:05'), schedule().classes, { minOverlapMinutes: 10 });
    const edited = adminEditEntry(closed, { clockInMs: at('15:40'), clockOutMs: at('18:10'), reason: 'Forgot, "left" 6:10, said so\nnext day', editor: 'Admin' }, at('21:00'), schedule().classes);
    const evil = { ...inAt(MILO, '14:50'), edit_reason: '=HYPERLINK("x")' };
    const lines = timeEntriesToCsv([closed, edited, evil]).split('\r\n');
    const header = lines[0].split(',');
    const row1 = lines[1].split(',');
    expect(row1).toHaveLength(header.length);
    const col = (row: string[], name: string) => row[header.indexOf(name)];
    expect(col(row1, 'clock_out_method')).toBe('auto_end_of_night');
    expect(col(row1, 'needs_review')).toBe('TRUE');
    expect(col(row1, 'classes_covered')).toBe('mini;samu;teen');
    expect(col(row1, 'duration_minutes')).toBe('160');
    expect(col(row1, 'last_seen_at')).toBe('2026-11-13T18:02:00-10:00');
    expect(col(row1, 'pay_period')).toBe('2026-11');
    expect(col(row1, 'edited_by')).toBe('');
    const all = lines.join('\r\n');
    expect(all).toContain('"Forgot, ""left"" 6:10, said so\nnext day [was 3:40 pm–6:20 pm, auto_end_of_night]"');
    expect(all).toContain(`"'=HYPERLINK(""x"")"`);
    expect(all.endsWith('\r\n')).toBe(true);
  });
});

describe('a whole day, start to finish', () => {
  it('morning: nothing → window: login screen → X → two clock in → Thea from her icon → auto clock-out → admin fix → CSV', () => {
    const sched = schedule();
    let entries: TimeEntry[] = [];
    const dismissed: string[] = [];
    const auto = (nowHm: string) => {
      const p = plan(entries, nowHm);
      entries = entries.map((e) => {
        const x = p.find((q) => q.entryId === e.entry_id);
        return x ? closeEntry(e, x.atMs, x.method, at(nowHm), sched.classes, { minOverlapMinutes: 10 }) : e;
      });
      return p;
    };
    expect(gateAt(entries, '09:30').show).toBe(false);
    const g = gateAt(entries, '13:20');
    expect(g.show).toBe(true);
    dismissed.push(g.window!.id);
    expect(gateAt(entries, '14:00', dismissed).show).toBe(false);
    entries.push(inAt(GABE, '14:41'), inAt(MILO, '14:55'));
    expect(gateAt(entries, '15:00', dismissed).missing.map((s) => s.label)).toEqual(['Thea']);
    entries.push(inAt(THEA, '15:50'));
    expect(gateAt(entries, '15:51').show).toBe(false);
    // Milo and Thea clock out; Gabe forgets.
    entries = entries.map((e) =>
      e.staff_id === MILO.staffId || e.staff_id === THEA.staffId ? closeEntry(e, at('17:00'), 'manual', at('17:00'), sched.classes, { minOverlapMinutes: 10 }) : e,
    );
    expect(auto('19:30')).toHaveLength(0);
    expect(auto('20:06')).toEqual([expect.objectContaining({ method: 'auto_end_of_night', atMs: at('18:20') })]);
    expect(entries.filter((e) => e.needs_review)).toHaveLength(1);
    const g2 = entries.find((e) => e.clock_out_method === 'auto_end_of_night')!;
    entries = entries.map((e) =>
      e === g2 ? adminEditEntry(e, { clockInMs: at('14:41'), clockOutMs: at('18:15'), reason: 'Left at 6:15', editor: 'Admin' }, at('21:00'), sched.classes, TT) : e,
    );
    const csv = timeEntriesToCsv(entries);
    expect(csv.split('\r\n').filter(Boolean)).toHaveLength(1 + 3);
    expect(csv).toContain('admin_edit');
    expect(entries.filter((e) => e.needs_review)).toHaveLength(0);
  });
});

describe('mock proxy: staff, PINs, time entries', () => {
  let api: MockProxyAdapter;
  // A Monday (3 classes in the demo schedule): the test must not depend on the real weekday.
  const today = '2026-11-16';
  beforeEach(async () => {
    setTestTool('latencyMs', 0);
    setTestTool('offline', false);
    setTestTool('failWrites', false);
    api = new MockProxyAdapter('mima');
    await api.reset();
  });

  it('staff = the config list matched to Students; scheduled from their enrollments', async () => {
    const s = await api.getCoachSchedule(today);
    expect(s.staff.map((m) => [m.label, m.role, m.scheduled])).toEqual([
      ['Coach Gabe', 'Head Coach', true],
      ['Coach Milo', 'Coach', true],
      ['Thea', 'Assistant', true],
    ]);
    expect(s.staff[2].classIds.map((id) => s.classes.find((c) => c.classId === id)!.label)).toEqual(['4:00 Samurai Squad']);
    expect(s.classes.map((c) => c.label)).toEqual(['3:10 Mini Ninjas', '4:00 Samurai Squad', '5:05 Teen and Adult']);
    expect(s.classes[0].startAt.slice(11)).toBe('15:10:00-10:00');
    expect(s.classes[0].endAt.slice(11)).toBe('15:55:00-10:00');
    expect(new Date(lastClassEndMs(s)!).toISOString()).toBe(new Date(zonedTimeToMs(today, '18:05')).toISOString());
  });

  it('nobody else clocks in: Junior Assistants and other assistants are not on the list; Thea is off on weekends', async () => {
    // Class IDs are per weekday, so if today is Saturday the curated "today" roster
    // also covers every Saturday. Pick a weekend day that is not today's weekday.
    const days = Array.from({ length: 7 }, (_, i) => addDays(today, i + 1));
    const todayDow = new Date(`${today}T12:00:00Z`).getUTCDay();
    // v1.14.11: the mock seeds its curated roster from the REAL studio date, not this test's fixed `today`; on a real
    // Saturday the Saturday in this window was that curated day (Thea on it), so this failed every Saturday.
    const realDow = new Date(`${todayInStudioTz()}T12:00:00Z`).getUTCDay();
    const weekend = days.find((d) => {
      const dow = new Date(`${d}T12:00:00Z`).getUTCDay();
      return (dow === 0 || dow === 6) && dow !== todayDow && dow !== realDow;
    })!;
    const tue = days.find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 2)!;
    const s = await api.getCoachSchedule(weekend);
    expect(s.staff.map((m) => [m.key, m.scheduled])).toEqual([
      ['gabe', true],
      ['milo', true],
      ['thea', false],
    ]);
    const t = await api.getCoachSchedule(tue);
    expect(t.staff).toHaveLength(3);
    expect(t.staff.some((m) => /Lee Ortiz|Keola/.test(m.name))).toBe(false);
  });

  it('personal PINs: Gabe, Milo and Thea all use 1234 (same as studio / Coach / Admin)', async () => {
    const s = await api.getCoachSchedule(today);
    const [gabe, milo, thea] = s.staff;
    await expect(api.verifyStaffPin(gabe.staffId, '1234')).resolves.toMatchObject({ ok: true });
    await expect(api.verifyStaffPin(milo.staffId, '1234')).resolves.toMatchObject({ ok: true });
    await expect(api.verifyStaffPin(thea.staffId, '1234')).resolves.toMatchObject({ ok: true });
    await expect(api.verifyStaffPin(thea.staffId, '1111')).rejects.toBeInstanceOf(ApiError);
    await expect(api.verifyStaffPin(gabe.staffId, '0000')).rejects.toBeInstanceOf(ApiError);
  });

  it('Admin sets / changes personal PINs: 4 digits; uniqueness is off so matching codes are allowed', async () => {
    expect(gymConfig.pinPolicy.requireUniquePins).toBe(false);
    const s = await api.getCoachSchedule(today);
    const [gabe, milo, thea] = s.staff;
    const coach = await api.auth('1234', 'coach');
    await expect(api.updateStaffPin(thea.staffId, '4321', coach.token)).rejects.toBeInstanceOf(ApiError);
    const admin = await api.auth('1234', 'admin');
    const before = await api.getPinSettings(admin.token);
    expect(before.staff.map((x) => [x.label, x.set])).toEqual([
      ['Coach Gabe', true],
      ['Coach Milo', true],
      ['Thea', true],
    ]);
    await expect(api.updateStaffPin(thea.staffId, '12', admin.token)).rejects.toBeInstanceOf(ApiError);
    // Uniqueness off: 1234 may match studio / Coach / Admin / someone else.
    await expect(api.updateStaffPin(thea.staffId, '1234', admin.token)).resolves.toMatchObject({ staff: expect.any(Array) });
    const after = await api.updateStaffPin(thea.staffId, '4321', admin.token);
    expect(after.staff.find((x) => x.staffId === thea.staffId)!.updatedAt).toBeTruthy();
    await expect(api.verifyStaffPin(thea.staffId, '4321')).resolves.toMatchObject({ ok: true });
    await expect(api.verifyStaffPin(thea.staffId, '1234')).rejects.toBeInstanceOf(ApiError);
    await expect(api.updatePin('coach', '1234', admin.token)).resolves.toBeTruthy();
    await expect(api.verifyStaffPin(milo.staffId, '1234')).resolves.toMatchObject({ ok: true });
    await expect(api.verifyStaffPin(gabe.staffId, '1234')).resolves.toMatchObject({ ok: true });
  });

  it('requireUniquePins forbids a personal PIN that matches studio/Coach/Admin or another person', async () => {
    const prev = gymConfig.pinPolicy.requireUniquePins;
    gymConfig.pinPolicy.requireUniquePins = true;
    try {
      const s = await api.getCoachSchedule(today);
      const [gabe, milo, thea] = s.staff;
      const admin = await api.auth('1234', 'admin');
      for (const bad of ['12', '1234']) {
        await expect(api.updateStaffPin(thea.staffId, bad, admin.token)).rejects.toBeInstanceOf(ApiError);
      }
      await expect(api.updateStaffPin(thea.staffId, '4321', admin.token)).resolves.toBeTruthy();
      await expect(api.updateStaffPin(milo.staffId, '4321', admin.token)).rejects.toMatchObject({ code: 'pin_in_use' });
      await expect(api.updatePin('coach', '4321', admin.token)).rejects.toMatchObject({ code: 'pin_in_use' });
      await expect(api.verifyStaffPin(gabe.staffId, '1234')).resolves.toMatchObject({ ok: true });
    } finally {
      gymConfig.pinPolicy.requireUniquePins = prev;
    }
  });

  it('time entries: idempotent last-write-wins; listing needs the Admin PIN; seeds use YYYY-MM and include auto clock-outs', async () => {
    const s = await api.getCoachSchedule(today);
    const e = clockIn({ entryId: 'te_unit', gymId: 'mima', staff: s.staff[0], deviceId: 'ipad-test', nowMs: zonedTimeToMs(today, '15:40') });
    await api.upsertTimeEntry(e);
    const closed = closeEntry(e, zonedTimeToMs(today, '18:00'), 'manual', zonedTimeToMs(today, '18:00'), s.classes);
    await api.upsertTimeEntry(closed);
    await api.upsertTimeEntry(e); // a stale retry must not reopen it
    const coach = await api.auth('1234', 'coach');
    await expect(api.listTimeEntries(coach.token)).rejects.toBeInstanceOf(ApiError);
    const admin = await api.auth('1234', 'admin');
    const list = await api.listTimeEntries(admin.token);
    expect(list.find((x) => x.entry_id === 'te_unit')!.clock_out_method).toBe('manual');
    const autos = list.filter((x) => x.clock_out_method === 'auto_end_of_night');
    expect(autos.length).toBeGreaterThanOrEqual(2);
    for (const a of autos) {
      expect(a.needs_review).toBe(true);
      expect(a.clock_out_at!.slice(11, 16)).toBe('18:20');
      expect(a.last_seen_at).toBeTruthy();
    }
    expect(list.some((x) => x.clock_out_method === 'admin_edit' && /\[was .*auto_end_of_night\]/.test(x.edit_reason ?? ''))).toBe(true);
    expect(list.every((x) => /^\d{4}-\d{2}$/.test(x.pay_period))).toBe(true);
    // v1.4 seeds: one late tap with an entered clock-in, one late tap with an entered clock-out.
    const lateIn = list.find((x) => x.edit_history.some((h) => h.kind === 'self_clock_in'))!;
    expect(lateIn.staff_name).toBe('Milo Hartwell');
    expect(Date.parse(lateIn.clock_in_tapped_at!) - Date.parse(lateIn.clock_in_at)).toBe(21 * 60_000);
    const lateOut = list.find((x) => x.edit_history.some((h) => h.kind === 'self_clock_out'))!;
    expect(lateOut.staff_name).toBe('Gabe');
    expect(Date.parse(lateOut.clock_out_tapped_at!) - Date.parse(lateOut.clock_out_at!)).toBe(25 * 60_000);
    expect(lateOut.needs_review).toBe(false);
    expect(list.every((x) => Array.isArray(x.edit_history) && 'clock_in_tapped_at' in x && 'clock_out_tapped_at' in x)).toBe(true);
    expect(list.some((x) => x.staff_name === 'Thea Brook')).toBe(true);
    await expect(api.upsertTimeEntry({ ...e, entry_id: 'x', gym_id: 'other' })).rejects.toBeInstanceOf(ApiError);
  });
});
