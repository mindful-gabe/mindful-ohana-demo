import { showClockNotice, rememberClock, clockAskPerson, clockNotice, clockNoticeOwner } from './clockNotice';
import { activeReviewer, reviewerToken } from './review';
// v1.13.0 (Gabe t278u): coach clock-in / My hours. Records time and shows pay; the SERVER does the rounding and the pay
// maths and holds the rates. Needs the coach's PERSONAL PIN (30-minute session). Nothing here writes to Airtable, the
// Work Session Log or anywhere else, and nothing is sent or paid.
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type PayrollMe, type PayType, type Reviewer, type PayrollShift } from '../api';
import { randomId } from '../lib/sha256';
import { identifyForClock, requirePersonalCoach } from './personal';
import { showToast } from './store';
import { officeStatus } from './office';
import { resetPayHistory } from './contractorPayHistory';
import { resetContractorClasses } from './contractorClasses';

/** v1.14.120+: 'classes', 'statement', 'history', 'paperwork' and 'timeoff' are the contractor app tabs (MIMA_CONTRACTOR_APP). */
export type PayrollTab = 'clock' | 'hours' | 'classes' | 'statement' | 'history' | 'paperwork' | 'timeoff';
export const payrollOpen = signal<PayrollTab | null>(null);
export const payrollData = signal<PayrollMe | null>(null);
export const payrollBusy = signal(false);
export const payrollError = signal<string | null>(null);
let pendingReq: { action: string; id: string } | null = null;

/** On unless the server says MIMA_PAYROLL_CLOCK=0 (an unloaded status counts as on: the server still refuses if it is off). */
export const payrollOn = () => officeStatus.value?.payrollClock !== false;

const msg = (e: unknown, fallback: string) => (e instanceof NetworkError ? "Couldn't reach the server. Check the wifi and try again." : e instanceof ApiError && e.message ? e.message : fallback);

export async function loadPayroll(month: string | null = null): Promise<void> {
  const me = await requirePersonalCoach('to see your hours and clock in');
  if (!me) {
    payrollOpen.value = null;
    return;
  }
  payrollBusy.value = true;
  payrollError.value = null;
  try {
    payrollData.value = await api.getPayrollMe(month, me.token);
  } catch (e) {
    payrollError.value = msg(e, "Couldn't load your hours.");
  } finally {
    payrollBusy.value = false;
  }
}

export async function openPayroll(tab: PayrollTab): Promise<void> {
  payrollData.value = null;
  payrollError.value = null;
  payrollOpen.value = tab;
  await loadPayroll();
}

export function closePayroll() {
  payrollOpen.value = null;
  payrollData.value = null;
  payrollError.value = null;
  resetPayHistory();
  resetContractorClasses();
}

/** Clock in or out. The same tap retried (wifi blip) re-uses its request id, so it never clocks twice. */
export async function clockTap(action: 'in' | 'out', payType: PayType): Promise<void> {
  if (payrollBusy.value) return;
  const me = await requirePersonalCoach(action === 'in' ? 'to clock in' : 'to clock out');
  if (!me) return;
  if (!pendingReq || pendingReq.action !== action) pendingReq = { action, id: randomId('pc') };
  payrollBusy.value = true;
  payrollError.value = null;
  try {
    const r = await api.payrollClock({ action, requestId: pendingReq.id, ...(action === 'in' ? { payType } : {}) }, me.token);
    pendingReq = null;
    payrollData.value = r;
    showToast(action === 'in' ? 'Clocked in.' : `Clocked out. Thanks ${me.coach.first}!`);
  } catch (e) {
    if (e instanceof ApiError) pendingReq = null;
    payrollError.value = msg(e, action === 'in' ? 'Clock-in did not save. Try again.' : 'Clock-out did not save. Try again.');
  } finally {
    payrollBusy.value = false;
  }
}

// v1.14.57: the clock state lives with the clock notice so sign-in clock-ins update it too.
export { clockState, rememberClock, type ClockState } from './clockNotice';

export const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
export const hm = (minutes: number) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`;

/** Server flag: wait for status before replacing the legacy clock. */
export const clockV2On = () => officeStatus.value?.clockV2 === true;
/** v1.14.64 (MIMA_ANY_COACH_CLOCK): Clock in / Clock out in Coach tools for ANY coach (own PIN), Coach Mode unchanged. */
export const anyCoachClockOn = () => officeStatus.value?.anyCoachClock === true;
/** The menu's Clock in + Clock out buttons (clock v2, or any-coach clock on). */
export const menuClockOn = () => (clockV2On() || anyCoachClockOn()) && payrollOn();

export async function menuClock(action: 'in' | 'out') {
  if (payrollBusy.value) return;
  const person = await identifyForClock(action);
  if (!person) return;
  // v1.14.57 (Gabe, 23 Nov 2:51 PM): a manual clock-in opens the same Clock in window as sign-in, so the coach picks the time.
  // v1.14.64: without clock v2 there is no time window (the server takes "now"); clock in straight away.
  if (action === 'in' && !clockV2On()) {
    await performClock('in', person);
    return;
  }
  if (action === 'in') {
    // v1.14.59 (CALAHR 1615 #4): already clocked in -> say so (with the time to correct) instead of offering a new clock-in.
    const me = await api.getPayrollMe(null, person.token).catch(() => null);
    if (me?.open) {
      rememberClock(person.coach.key, person.coach.first, me.open.inAt);
      // v1.14.66 (Gemini 1.14.65): keep this coach's proof with the notice, so correcting the time asks no second PIN
      showClockNotice({ kind: 'in', already: true, name: person.coach.first, shift: me.open, month: me.month }, person.coach.key, person, { force: true });
      return;
    }
    showClockNotice({ kind: 'ask', name: person.coach.first }, person.coach.key, person, { force: true }); // v1.14.84: the menu always asks
    return;
  }
  await performClock(action, person);
}

/** v1.14.57: the Clock in window's button: clock in the person it was opened for, at the chosen time (ISO). */
export async function confirmClockIn(inAt: string): Promise<void> {
  const person = clockAskPerson.value;
  if (!person || payrollBusy.value) return;
  await performClock('in', person, inAt);
  if (!payrollError.value) clockAskPerson.value = null;
}

/** v1.14.61 (Gabe, 23 Nov 7:33 PM): the Clock in window's choices: 5-minute steps from 2 HOURS before now to 1 HOUR after; the default is now (rounded). */
export const CLOCK_IN_BEFORE_MIN = 120;
export const CLOCK_IN_AFTER_MIN = 60;
/** Quick buttons (minutes from now) above the fine 5-minute list: a 3-hour range is 37 steps, too long to scroll for a common pick. */
export const CLOCK_IN_QUICK_MIN = [-120, -60, -30, -15, 0, 15, 30, 60];
export function clockInChoices(nowMs: number): { options: string[]; defaultAt: string } {
  const step = 5 * 60_000;
  // v1.14.68 (Gemini LIVE review MED-2): "Now" rounds DOWN to the 5-minute step, never into the future
  const rounded = Math.floor(nowMs / step) * step;
  const first = rounded - CLOCK_IN_BEFORE_MIN * 60_000;
  const last = rounded + CLOCK_IN_AFTER_MIN * 60_000;
  const options: string[] = [];
  for (let t = first; t <= last; t += step) options.push(new Date(t).toISOString());
  return { options, defaultAt: new Date(rounded).toISOString() };
}

async function performClock(action: 'in' | 'out', person: { coach: Reviewer; token: string }, inAt?: string) {
  payrollBusy.value = true;
  payrollError.value = null;
  // Scope retries to the person. A second coach can never reuse someone else's operation id.
  if (!pendingV2 || pendingV2.key !== person.coach.key || pendingV2.action !== action) pendingV2 = { key: person.coach.key, action, id: randomId('clock') };
  try {
    const before = await api.getPayrollMe(null, person.token);
    if (action === 'out' && !before.open && !pendingV2.shiftId) {
      rememberClock(person.coach.key, person.coach.first, null);
      showClockNotice({ kind: 'not_in', name: person.coach.first });
      return;
    }
    if (before.open) pendingV2.shiftId = before.open.id;
    const shiftId = pendingV2.shiftId;
    const result = await api.payrollClock({ action, requestId: pendingV2.id, ...(action === 'in' && inAt ? { inAt } : {}) }, person.token);
    pendingV2 = null;
    payrollData.value = result;
    payrollOpen.value = null;
    const shift = action === 'in' ? result.open : result.shifts.find((s) => s.id === shiftId);
    rememberClock(person.coach.key, person.coach.first, action === 'in' ? (result.open?.inAt ?? shift?.inAt ?? null) : null);
    if (shift) showClockNotice({ kind: action, name: person.coach.first, shift, month: result.month, ...(action === 'in' && before.open ? { already: true } : {}) }, person.coach.key, person);
  } catch (e) {
    if (e instanceof ApiError) pendingV2 = null;
    showClockNotice({ kind: 'error', message: msg(e, 'Your time did not save. Try again from the menu.') });
  } finally { payrollBusy.value = false; }
}
let pendingV2: { key: string; action: 'in' | 'out'; id: string; shiftId?: string } | null = null;

/**
 * v1.14.65 (MIMA_CLOCK_V2 is ON in LIVE): who corrects a time. The shift's owner: their own proof from the
 * notice, else the signed-in coach if it is them, else they confirm with their own PIN through the CLOCK-ONLY identify. It never
 * calls the sign-in path, so Coach Mode stays exactly as it was (on stays on, off stays off).
 */
async function clockEditPerson(from: 'notice' | 'hours'): Promise<{ coach: Reviewer; token: string } | null> {
  // v1.14.68 (Gemini LIVE review HIGH-1): the notice's owner (and their proof) counts ONLY while that clock notice is open and the
  // edit comes from it. My hours edits the signed-in coach's own shifts with their own session, never another coach's token.
  if (from === 'hours') return requirePersonalCoach('to correct your time');
  const n = clockNotice.value;
  const owner = n && (n.kind === 'in' || n.kind === 'out') ? clockNoticeOwner.value : null;
  if (owner?.person) return owner.person;
  const t = reviewerToken();
  const me = activeReviewer.value;
  if (t && me && (!owner || owner.key === me.key)) return { coach: me, token: t };
  return identifyForClock('identify', owner?.key, 'to correct your time');
}

export async function editClockTime(shift: PayrollShift, month: string, field: 'in' | 'out', time: string, from: 'notice' | 'hours' = 'notice'): Promise<boolean> {
  const person = await clockEditPerson(from);
  if (!person || payrollBusy.value) return false;
  payrollBusy.value = true;
  payrollError.value = null;
  try {
    payrollData.value = await api.payrollClock({ action: 'edit', requestId: randomId('edit'), shiftId: shift.id, month, field, time }, person.token);
    window.dispatchEvent(new Event('mima:notifications-changed'));
    return true;
  } catch (e) { payrollError.value = msg(e, 'Your time did not save. Try again.'); return false; }
  finally { payrollBusy.value = false; }
}
