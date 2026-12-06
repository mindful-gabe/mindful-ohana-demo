// No live services: in-memory Blobs, synthetic schedule, no outbound transport.
import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error server module
import { createPayrollRoutes, zonedToMs } from '../server/payrollClock.mjs';
// @ts-expect-error server module
import { clockV2Enabled, inLoginWindow, roundClock, endOfNightTime, createClockSchedule } from '../server/clockV2.mjs';
// @ts-expect-error server module
import { createNotifications, PASSCODE_REMINDER } from '../server/notifications.mjs';
// @ts-expect-error server module
import { memoryStore } from '../server/secure.mjs';
const tz = 'Pacific/Honolulu';
const date = '2026-11-23';
const hst = (time: string, d = date): number => zonedToMs(d, time, tz);
const coach = { key: 'milo', first: 'Milo', title: 'Coach' };
function setup(v2 = true, classes = [{ start: hst('16:00'), end: hst('17:00') }]) {
  let time = hst('15:03');
  const store = memoryStore();
  const notifications = createNotifications({ store, now: () => time });
  const sync = vi.fn(async () => ({ status: 'off' }));
  const payroll = createPayrollRoutes({ timezone: tz, clockV2: v2, payrollClock: true }, {
    store, now: () => time, notifications, syncShift: sync,
    getSchedule: vi.fn(async () => classes), effectiveCoaches: async () => ({ list: [coach] }),
    lockout: { fail: vi.fn() }, verifyPin: () => true, parsePinHash: () => null, effectivePins: async () => ({ admin: {} }),
  });
  const action = (a: 'in' | 'out', requestId: string) => payroll.clock(coach, { action: a, requestId });
  return { store, notifications, payroll, sync, action, set: (t: number) => { time = t; } };
}
describe('clock v2 window and timestamps', () => {
  it('new flag is on in TEST, off in production, explicit overrides win', () => {
    expect(clockV2Enabled({ AIRTABLE_PROFILE: 'test' })).toBe(true);
    expect(clockV2Enabled({ AIRTABLE_PROFILE: 'production' })).toBe(false);
    expect(clockV2Enabled({ AIRTABLE_PROFILE: 'test', MIMA_CLOCK_V2: '0' })).toBe(false);
    expect(clockV2Enabled({ MIMA_CLOCK_V2: '1' })).toBe(true);
  });
  it('120 inclusive, 121 out, exact start inclusive, after start out, no classes out', () => {
    const classes = [{ start: hst('16:00'), end: hst('17:00') }];
    expect(inLoginWindow(hst('14:00'), classes, 120)).toBe(true);
    expect(inLoginWindow(hst('13:59'), classes, 120)).toBe(false);
    expect(inLoginWindow(hst('16:00'), classes, 120)).toBe(true);
    expect(inLoginWindow(hst('16:01'), classes, 120)).toBe(false);
    expect(inLoginWindow(hst('15:00'), [], 120)).toBe(false);
  });
  it('nearest five, halves up, seconds and hour rollover', () => {
    expect(roundClock(hst('15:02'))).toBe(hst('15:00'));
    expect(roundClock(hst('15:03'))).toBe(hst('15:05'));
    expect(roundClock(hst('15:57') + 30_000)).toBe(hst('16:00'));
  });
  // v1.14.57 (Gabe, 23 Nov 2:51 PM): sign-in no longer clocks in by itself; it asks (the app shows the Clock in window).
  it('sign-in asks instead of clocking in; already clocked in shows the open shift', async () => {
    const s = setup();
    expect(await s.payroll.signIn(coach)).toEqual({ kind: 'ask', name: 'Milo' });
    expect((await s.payroll.me(coach)).shifts).toEqual([]);
    const r = await s.action('in', 'chosen_in');
    expect(r.status).toBe(200);
    expect(await s.payroll.signIn(coach)).toMatchObject({ kind: 'in', already: true, name: 'Milo', shift: { inAt: r.body.open.inAt } });
    expect((await s.payroll.me(coach)).shifts).toHaveLength(1);
  });
  it('outside the class window sign-in still asks and creates no shift', async () => {
    const s = setup(); s.set(hst('13:59'));
    expect(await s.payroll.signIn(coach)).toEqual({ kind: 'ask', name: 'Milo' });
    expect((await s.payroll.me(coach)).shifts).toEqual([]);
  });
  it('v1.14.57: a chosen clock-in time from 2 hours before to 1 hour after now is saved (rounded); outside is refused (v1.14.61)', async () => {
    for (const [at, ok, saved] of [['14:05', true, '14:05'], ['15:35', true, '15:35'], ['14:00', true, '14:00'], ['13:05', true, '13:05'], ['16:00', true, '16:00'], ['12:55', false, ''], ['16:15', false, '']] as const) {
      const s = setup();
      const r = await s.payroll.clock(coach, { action: 'in', requestId: `pick_${at.replace(':', '')}`, inAt: new Date(hst(at)).toISOString() });
      if (!ok) { expect(r).toMatchObject({ status: 400, error: 'clock_in_window' }); continue; }
      expect(r.status).toBe(200);
      expect(r.body.open).toMatchObject({ inAt: new Date(hst(saved)).toISOString(), clock_in_tapped_at: new Date(hst('15:03')).toISOString() });
    }
    const s = setup();
    for (const inAt of ['not a time', 12, null]) expect((await s.payroll.clock(coach, { action: 'in', requestId: 'pick_bad', inAt })).status).toBe(400);
  });
  it('rounding through HST midnight stores the shift in the rounded timestamp month', async () => {
    const s = setup(); s.set(hst('23:59', '2026-11-30'));
    const r = await s.action('in', 'month_edge');
    expect(r.body.open.inAt).toBe(new Date(hst('00:00', '2026-12-01')).toISOString());
    expect(r.body.month).toBe('2026-12'); // clock operation returns the shift's own month
    expect((await s.store.get('payroll-shifts:milo:2026-12')).shifts).toHaveLength(1);
  });
});
describe('own-time edits and manual clock-out', () => {
  it('audits edits; refuses future, non-five-minute, another day and another coach', async () => {
    const s = setup();
    const r = await s.action('in', 'start_001');
    s.set(hst('15:20'));
    const body = { action: 'edit', requestId: 'edit_001', month: '2026-11', shiftId: r.body.open.id, field: 'in', time: '14:50' };
    const saved = await s.payroll.clock(coach, body);
    expect(saved.status).toBe(200);
    expect(saved.body.open.edits[0]).toMatchObject({ by: 'milo', before: { inAt: r.body.open.inAt } });
    expect((await s.payroll.clock(coach, body)).body.repeat).toBe(true);
    // v1.14.68 (Gemini LIVE review MED-2): a clock-in may be corrected up to 1 hour ahead (like clocking in); more is refused
    for (const time of ['16:30', '14:51']) expect((await s.payroll.clock(coach, { ...body, requestId: 'edit_other', time })).status).toBe(400);
    expect((await s.payroll.clock({ ...coach, key: 'gabe' }, body)).status).toBe(404);
    s.set(hst('15:20', '2026-11-24'));
    expect((await s.payroll.clock(coach, { ...body, requestId: 'edit_nextday' })).status).toBe(400);
  });
  it('blocks overlap, including Admin additions, while allowing adjoining shifts', async () => {
    const s = setup(); s.set(hst('14:00'));
    await s.action('in', 'first_in'); s.set(hst('14:30')); await s.action('out', 'first_out');
    s.set(hst('15:00')); const second = await s.action('in', 'second_in');
    const b = { action: 'edit', requestId: 'overlap_001', month: '2026-11', shiftId: second.body.open.id, field: 'in', time: '14:25' };
    expect((await s.payroll.clock(coach, b)).error).toBe('overlap');
    expect((await s.payroll.clock(coach, { ...b, time: '14:30' })).status).toBe(200);
    expect((await s.payroll.admin({ action: 'addShift', coachKey: 'milo', inDate: date, inTime: '14:15', outDate: date, outTime: '14:25', reason: 'Missed shift' }, { ip: 'local' })).error).toBe('overlap');
  });
  it('clock-out preserves tap, rounds time and repeats idempotently; no shift returns not_in', async () => {
    const s = setup();
    expect((await s.action('out', 'no_open_01')).error).toBe('not_in');
    await s.action('in', 'manual_001'); s.set(hst('16:02'));
    const r = await s.action('out', 'manual_002');
    expect(r.body.shifts[0]).toMatchObject({ outAt: new Date(hst('16:00')).toISOString(), clock_out_tapped_at: new Date(hst('16:02')).toISOString(), clock_out_method: 'manual' });
    expect((await s.action('out', 'manual_002')).body.repeat).toBe(true);
  });
});
describe('end-of-night closure, without an open iPad', () => {
  it('waits for 23:55 then closes at last end +15, needs_review, zero totals, one notification', async () => {
    const s = setup(); await s.action('in', 'night_in');
    s.set(hst('23:54')); await s.payroll.endOfNight();
    expect((await s.payroll.me(coach)).open).not.toBeNull();
    s.set(hst('23:55')); await s.payroll.endOfNight();
    const me = await s.payroll.me(coach);
    expect(me.open).toBeNull();
    expect(me.shifts[0]).toMatchObject({ outAt: new Date(hst('17:15')).toISOString(), clock_out_method: 'auto_end_of_night', needs_review: true, status: 'needs_review', counted: false });
    expect(me.totals.hours).toBe(0);
    await s.payroll.endOfNight();
    const mine = await s.notifications.mine('milo', false);
    expect(mine).toHaveLength(1);
    expect(mine[0].text).toContain('5:15 PM');
  });
  it('recovers a close interrupted before its notification was saved', async () => {
    const s = setup(); await s.action('in', 'recover_in'); s.set(hst('23:55'));
    vi.spyOn(s.notifications, 'put').mockRejectedValueOnce(new Error('Blobs unavailable'));
    await expect(s.payroll.endOfNight()).rejects.toThrow('Blobs unavailable');
    expect((await s.store.get('payroll-shifts:milo:2026-11')).shifts[0].outAt).not.toBeNull();
    expect(await s.store.get('payroll-open:milo')).not.toBeNull();
    await s.payroll.endOfNight();
    expect(await s.store.get('payroll-open:milo')).toBeNull();
    expect(await s.notifications.mine('milo', false)).toHaveLength(1);
  });
  it('next-launch backup catches old open shifts and replaces the old 14-hour rule', async () => {
    const s = setup(); s.set(hst('01:00')); await s.action('in', 'long_shift');
    s.set(hst('16:00')); expect((await s.payroll.me(coach)).open.status).toBe('open');
    s.set(hst('08:00', '2026-11-24')); expect((await s.payroll.me(coach)).open).toBeNull();
  });
  it('late/no-class shift closes at in +15 and remains flagged', async () => {
    expect(endOfNightTime(hst('18:00'), [{ end: hst('17:00') }])).toBe(hst('18:15'));
    expect(endOfNightTime(hst('15:00'), [])).toBe(hst('15:15'));
    const s = setup(true, []); await s.action('in', 'event_shift'); s.set(hst('23:55'));
    await s.payroll.endOfNight(); expect((await s.payroll.me(coach)).shifts[0].needs_review).toBe(true);
  });
  it('an Admin fix clears review status and the notification, keeping history', async () => {
    const s = setup(); await s.action('in', 'adminfix_in'); s.set(hst('23:55')); await s.payroll.endOfNight();
    const shift = (await s.payroll.me(coach)).shifts[0];
    const r = await s.payroll.admin({ action: 'fixShift', coachKey: 'milo', fromMonth: '2026-11', shiftId: shift.id, inDate: date, inTime: '15:05', outDate: date, outTime: '17:30', reason: 'Coach confirmed departure' }, { ip: 'local' });
    expect(r.status).toBe(200);
    expect((await s.payroll.me(coach)).shifts[0]).toMatchObject({ counted: true, edited: true, needs_review: false });
    expect(await s.notifications.mine('milo', false)).toEqual([]);
  });
});
describe('personal notifications', () => {
  it('reminder is flag gated, persistent, deduped and resolved only when changed', async () => {
    const s = setup();
    await s.notifications.reminder(coach, true, false);
    expect(await s.notifications.mine('milo', true)).toEqual([]);
    await s.notifications.reminder(coach, true, true); await s.notifications.reminder(coach, true, true);
    expect((await s.notifications.mine('milo', true))[0].text).toBe(PASSCODE_REMINDER);
    expect(await s.notifications.mine('milo', false)).toEqual([]);
    const summary = await s.notifications.summary([coach], true);
    expect(summary).toHaveLength(1); expect(summary[0]).not.toHaveProperty('text');
    expect(await s.notifications.mine('gabe', true)).toEqual([]);
    await s.notifications.reminder(coach, false, true);
    expect(await s.notifications.mine('milo', true)).toEqual([]);
    expect((await s.store.get('notif:milo')).items).toHaveLength(1); // history kept
  });
});
describe('schedule reader uses class schedule and closures', () => {
  it('uses any active scheduled class, respects closures, refuses incomplete reads', async () => {
    const client = { generatorEnrollments: vi.fn(async () => ({ complete: true, records: [{ fields: { fldDemoeFWHxbNLBq: ['class01'] } }] })), classInfo: async () => new Map([['class01', { name: 'Mon 4pm Samurai Squad', day: 'Monday', active: 'Active' }]]) };
    const read = createClockSchedule({ client, closures: { list: async () => [] } });
    expect(await read(date)).toEqual([{ start: hst('16:00'), end: hst('16:55') }]);
    const fromAgeGroup = createClockSchedule({ client: { ...client, clockClassInfo: async () => new Map([['class01', { name: 'Mon 4pm', day: 'Monday', durationMinutes: 45 }]]) }, closures: { list: async () => [] } });
    expect(await fromAgeGroup(date)).toEqual([{ start: hst('16:00'), end: hst('16:45') }]);
    const closed = createClockSchedule({ client, closures: { list: async () => [{ date }] } });
    expect(await closed(date)).toEqual([]);
    client.generatorEnrollments.mockResolvedValueOnce({ complete: false, records: [] });
    await expect(read(date)).rejects.toThrow('schedule_unavailable');
  });
});
