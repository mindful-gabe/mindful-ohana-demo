/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type PayrollMe, type PayrollShift, type OfficeStatus } from '../src/api';
import { clockNotice, showClockNotice } from '../src/state/clockNotice';
import { ClockNoticePopup } from '../src/ui/ClockNotice';
import { PersonalPinSheet } from '../src/ui/PersonalPinSheet';
import { CoachMenu } from '../src/ui/CoachMenu';
import { clockV2On, menuClock, payrollBusy, payrollData, payrollOpen } from '../src/state/payrollClock';
import { finishPersonalAsk, personalPinAsk } from '../src/state/personal';
import { reviewerSession, reviewersInfo } from '../src/state/review';
import { officeStatus } from '../src/state/office';
import { inboxItems } from '../src/state/inbox';
import { messages } from '../src/state/messages';
import { notificationItems, notificationsBadge, personalNotifications } from '../src/state/notifications';
const coach = { key: 'milo', first: 'Milo', label: 'Coach Milo', title: 'Coach', head: false };
const shift: PayrollShift = { id: 'sh_mock001', inAt: '2026-11-24T01:00:00Z', outAt: null, payType: 'Standard', source: 'clock', status: 'open', minutes: 0, roundedMinutes: 0, hours: 0, rateCents: 3000, payCents: 0, counted: false, edited: false };
const me: PayrollMe = { enabled: true, month: '2026-11', months: ['2026-11'], tz: 'Pacific/Honolulu', roundMinutes: 5, minShiftMinutes: 15, me: { key: 'milo', label: 'Milo', mapped: true }, rate: null, open: null, shifts: [], totals: { roundedMinutes: 0, hours: 0, payCents: 0 } };
let host: HTMLElement;
const flush = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(1); }); };
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-24T01:30:00Z'));
  host = document.createElement('div'); document.body.append(host);
  clockNotice.value = null; payrollBusy.value = false; payrollData.value = null; payrollOpen.value = null;
  reviewerSession.value = { token: 'mock-personal', expiresAt: Date.now() + 600_000, reviewer: coach };
  reviewersInfo.value = { reviewers: [coach], smsEnabled: false, testOnly: true };
  officeStatus.value = { enabled: false, clockV2: true, payrollClock: true } as OfficeStatus;
  personalNotifications.value = []; messages.value = []; inboxItems.value = [];
});
afterEach(() => {
  act(() => render(null, host)); host.remove(); clockNotice.value = null;
  finishPersonalAsk(null); reviewerSession.value = null; officeStatus.value = null;
  vi.restoreAllMocks(); vi.useRealTimers();
});
const welcome = async () => {
  act(() => { clockNotice.value = { kind: 'in', name: 'Milo', shift, month: '2026-11' }; render(<ClockNoticePopup />, host); });
  await flush();
};
describe('clock popups', () => {
  it('welcomes by name with HST time and STAYS until Done (v1.14.55: Gabe, keep the confirmation up)', async () => {
    await welcome();
    expect(host.textContent).toContain("Welcome, Coach Milo! You're clocked in since 3:00 PM.");
    expect(host.querySelector('[data-testid="clock-notice-stay"]')).not.toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(120_000); }); expect(clockNotice.value).not.toBeNull();
  });
  it('touch anywhere cancels dismissal; Done closes it', async () => {
    await welcome();
    host.querySelector('[role="dialog"]')!.dispatchEvent(new Event('touchstart', { bubbles: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(6000); }); expect(clockNotice.value).not.toBeNull();
    act(() => (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Done')!).click());
    expect(clockNotice.value).toBeNull();
  });
  it('picker stays open, uses five-minute steps and saves an audited server edit', async () => {
    const saved = { ...me, open: { ...shift, inAt: '2026-11-24T00:55:00Z', edited: true }, shifts: [] };
    const edit = vi.spyOn(api, 'payrollClock').mockResolvedValue({ ok: true, ...saved });
    await welcome();
    act(() => (host.querySelector('.clock-notice__time') as HTMLButtonElement).click()); await flush();
    const select = host.querySelector('select')!;
    expect(Array.from(select.options).every((o) => Number(o.value.slice(-2)) % 5 === 0)).toBe(true);
    act(() => { select.value = '14:55'; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(4000); }); expect(clockNotice.value).not.toBeNull();
    act(() => (Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Save')!).click()); await flush();
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({ action: 'edit', shiftId: shift.id, field: 'in', time: '14:55' }), 'mock-personal');
    expect(clockNotice.value).toBeNull();
  });
  it('outside-window FYI has OK and creates no shift', async () => {
    const clock = vi.spyOn(api, 'payrollClock');
    act(() => { clockNotice.value = { kind: 'outside', name: 'Milo' }; render(<ClockNoticePopup />, host); }); await flush();
    expect(host.textContent).toContain("Welcome, Milo. FYI, you're not clocked in. You can clock in from the menu if you wish.");
    expect(host.textContent).toContain('OK');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); expect(clockNotice.value).toBeNull(); expect(clock).not.toHaveBeenCalled();
  });
});
describe('menu actions always identify, even when another coach is signed in', () => {
  it('places two plain clock actions first', async () => {
    act(() => render(<CoachMenu />, host));
    act(() => (host.querySelector('[data-testid="coach-menu"]') as HTMLButtonElement).click()); await flush();
    const labels = Array.from(host.querySelectorAll('[role="menu"] > button')).map((b) => b.textContent);
    expect(labels.slice(0, 2)).toEqual(['Clock in', 'Clock out']);
    expect(clockV2On()).toBe(true);
  });
  it.each(['in', 'out'] as const)('%s requires Identify yourself and cancel does nothing', async (action) => {
    vi.spyOn(api, 'getReviewers').mockResolvedValue({ reviewers: [coach], smsEnabled: false, testOnly: true });
    const clock = vi.spyOn(api, 'payrollClock');
    const pending = menuClock(action); await flush();
    act(() => render(<PersonalPinSheet />, host)); await flush();
    expect(host.textContent).toContain(`Clock ${action}: pick your name`); expect(host.textContent).toContain('does not sign you in'); expect(personalPinAsk.value?.clockAction).toBe(action);
    finishPersonalAsk(null); await pending;
    expect(clock).not.toHaveBeenCalled();
  });
  it('verified menu clock in shows welcome; clock out shows editable confirmation', async () => {
    vi.spyOn(api, 'getReviewers').mockResolvedValue({ reviewers: [coach], smsEnabled: false, testOnly: true });
    // v1.14.59: the menu Clock in checks first (not clocked in), then the clock itself, then clock out.
    vi.spyOn(api, 'getPayrollMe').mockResolvedValueOnce(me).mockResolvedValueOnce(me).mockResolvedValueOnce({ ...me, open: shift });
    const closed = { ...shift, outAt: '2026-11-24T01:30:00Z', status: 'done' as const };
    vi.spyOn(api, 'payrollClock').mockResolvedValueOnce({ ok: true, ...me, open: shift }).mockResolvedValueOnce({ ok: true, ...me, shifts: [closed] });
    const first = menuClock('in'); await flush(); finishPersonalAsk(coach); await first;
    // v1.14.57: a manual clock-in opens the Clock in window first; nothing is saved until the coach taps Clock in.
    expect(clockNotice.value).toEqual({ kind: 'ask', name: 'Milo' });
    expect(api.payrollClock).not.toHaveBeenCalled();
    act(() => render(<ClockNoticePopup />, host)); await flush();
    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Clock-in time"]')!;
    const opts = [...select.options].map((o) => o.value);
    expect(opts[0]).toBe('2026-11-23T23:30:00.000Z'); // 2 hours before 01:30Z (3:30 PM HST), v1.14.61
    expect(opts[opts.length - 1]).toBe('2026-11-24T02:30:00.000Z'); // 1 hour after
    expect(opts).toHaveLength(37);
    const quick = [...host.querySelectorAll('.clock-quick button')].map((b) => b.textContent);
    expect(quick).toEqual(['2 hr ago', '1 hr ago', '30 min ago', '15 min ago', 'Now', '+15 min', '+30 min', '+1 hr']);
    expect(select.value).toBe('2026-11-24T01:30:00.000Z'); // default now
    act(() => { select.value = '2026-11-24T01:10:00.000Z'; select.dispatchEvent(new Event('change')); }); await flush();
    expect(host.textContent).toContain('Clock in at 3:10 PM');
    act(() => { host.querySelector<HTMLButtonElement>('[data-testid="clock-in-confirm"]')!.click(); }); await flush(); await flush();
    expect(api.payrollClock).toHaveBeenCalledWith(expect.objectContaining({ action: 'in', inAt: '2026-11-24T01:10:00.000Z' }), 'mock-personal');
    expect(clockNotice.value?.kind).toBe('in');
    const second = menuClock('out'); await flush(); finishPersonalAsk(coach); await second;
    expect(clockNotice.value).toMatchObject({ kind: 'out', shift: { outAt: closed.outAt } });
  });
  it('v1.14.59: menu Clock in when already clocked in says so instead of offering a new clock-in', async () => {
    vi.spyOn(api, 'getReviewers').mockResolvedValue({ reviewers: [coach], smsEnabled: false, testOnly: true });
    vi.spyOn(api, 'getPayrollMe').mockResolvedValue({ ...me, open: shift }); const clock = vi.spyOn(api, 'payrollClock');
    const p1 = menuClock('in'); await flush(); finishPersonalAsk(coach); await p1;
    expect(clockNotice.value).toMatchObject({ kind: 'in', already: true, shift: { inAt: shift.inAt } });
    expect(clock).not.toHaveBeenCalled();
    // shown again on a second menu tap (explicit ask), unlike the sign-in notice
    clockNotice.value = null;
    const p2 = menuClock('in'); await flush(); finishPersonalAsk(coach); await p2;
    expect(clockNotice.value).toMatchObject({ kind: 'in', already: true });
  });
  it('v1.14.59: the sign-in "already clocked in" notice shows once per session per shift', () => {
    const n = { kind: 'in' as const, already: true, name: 'Milo', shift, month: me.month };
    showClockNotice(n, 'milo-once'); expect(clockNotice.value).toMatchObject({ already: true });
    clockNotice.value = null;
    showClockNotice(n, 'milo-once'); expect(clockNotice.value).toBeNull();
    showClockNotice(n, 'milo-once', null, { force: true }); expect(clockNotice.value).toMatchObject({ already: true });
  });
  it('v1.14.57: Not now closes the Clock in window without saving', async () => {
    const clock = vi.spyOn(api, 'payrollClock');
    act(() => { clockNotice.value = { kind: 'ask', name: 'Milo' }; render(<ClockNoticePopup />, host); }); await flush();
    expect(host.textContent).toContain('Welcome, Coach Milo! Clock in?');
    act(() => { host.querySelector<HTMLButtonElement>('[data-testid="clock-in-not-now"]')!.click(); }); await flush();
    expect(clockNotice.value).toBeNull(); expect(clock).not.toHaveBeenCalled();
  });
  it('not-clocked-in clock out offers Clock in without creating a shift', async () => {
    vi.spyOn(api, 'getReviewers').mockResolvedValue({ reviewers: [coach], smsEnabled: false, testOnly: true });
    vi.spyOn(api, 'getPayrollMe').mockResolvedValue(me); const clock = vi.spyOn(api, 'payrollClock');
    const pending = menuClock('out'); await flush(); finishPersonalAsk(coach); await pending;
    act(() => render(<ClockNoticePopup />, host)); await flush();
    expect(host.textContent).toContain("You're not clocked in"); expect(host.textContent).toContain('Clock in'); expect(clock).not.toHaveBeenCalled();
  });
});
describe('notifications badge', () => {
  it('counts open personal items and ready legacy approvals without leaking personal text in the list', () => {
    personalNotifications.value = [{ id: 'auto:one', type: 'clock', coachKey: 'milo', coachName: 'Milo', createdAt: new Date().toISOString() }, { id: 'passcode', type: 'passcode', coachKey: 'milo', coachName: 'Milo', createdAt: new Date().toISOString() }];
    inboxItems.value = [{ id: 'legacy', kind: 'check-in', title: 'Message ready for review', studentName: 'Sample', classLabel: '', date: '2026-11-23', status: 'ready', startedAt: Date.now(), result: null, draftText: 'Private draft', sentNote: null }];
    expect(notificationsBadge.value).toBe(3);
    expect(JSON.stringify(notificationItems.value)).not.toContain('Private draft');
    inboxItems.value = inboxItems.value.map((i) => ({ ...i, status: 'approved' as const }));
    expect(notificationsBadge.value).toBe(2);
  });
});
