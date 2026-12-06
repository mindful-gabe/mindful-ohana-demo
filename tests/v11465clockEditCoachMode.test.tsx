/** @vitest-environment happy-dom */
// v1.14.65 (MIMA_CLOCK_V2 is ON in LIVE): on the iPad, correcting the
// clock-in time from the clock notice (ClockNoticePopup -> PIN sheet) must NOT change Coach Mode: off stays off, on stays on (and
// stays the same coach). Before, the PIN went through signInReviewer, which ran the iPad's Coach Mode sign-in hook.
// Mock API, made-up coaches (demo PINs).
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { ClockNoticePopup } from '../src/ui/ClockNotice';
import { PersonalPinSheet } from '../src/ui/PersonalPinSheet';
import { clockNotice, clockNoticeOwner, showClockNotice } from '../src/state/clockNotice';
import { loadLoginCoaches, startIpadCoachSignIn, stopIpadCoachSignIn } from '../src/state/coachLogin';
import { activeReviewer, loadReviewers, reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';
import { coachModeOn } from '../src/state/rosterMode';
import { finishPersonalAsk, personalPinAsk } from '../src/state/personal';
import { officeStatus } from '../src/state/office';

let host: HTMLDivElement;
const tick = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const click = async (el: Element | null | undefined) => {
  expect(el).toBeTruthy();
  await act(async () => { (el as HTMLElement).click(); });
  await tick();
};
const byText = (t: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(t));
const press = async (keys: string) => { for (const k of keys) await click(host.querySelector(`button[aria-label="${k}"]`)); };

// An Milo shift that started 30 minutes ago (on a 5-minute step), so the time picker offers it.
const inAt = new Date(Math.floor((Date.now() - 30 * 60_000) / 300_000) * 300_000).toISOString();
const SHIFT = { id: 'shift-milo-1', inAt, outAt: null, payType: 'Standard', status: 'open' } as never;

async function openEditAndSave() {
  await act(async () => render(h('div', null, h(ClockNoticePopup, {}), h(PersonalPinSheet, {})), host));
  await tick();
  await click(host.querySelector('.clock-notice__time'));
  await click(byText('Save'));
}

beforeEach(async () => {
  host = document.createElement('div');
  document.body.appendChild(host);
  officeStatus.value = { enabled: true, payrollClock: true, clockV2: true, anyCoachClock: false } as never;
  elevation.value = null;
  reviewerSession.value = null;
  await loadLoginCoaches();
  await loadReviewers();
  expect(await startIpadCoachSignIn()).toBe(true); // the iPad's Coach Mode sign-in hook is live (the bug's trigger)
});
afterEach(() => {
  render(null, host);
  host.remove();
  stopIpadCoachSignIn();
  vi.restoreAllMocks();
  if (personalPinAsk.value) finishPersonalAsk(null);
  clockNotice.value = null;
  clockNoticeOwner.value = null;
  elevation.value = null;
  reviewerSession.value = null;
  officeStatus.value = null;
});

describe('correcting a clock time never changes Coach Mode', () => {
  it('Coach Mode OFF stays OFF: the owner confirms with their own PIN and the edit saves with THEIR proof', async () => {
    const edit = vi.spyOn(api, 'payrollClock').mockResolvedValue({ open: SHIFT, shifts: [SHIFT], month: '2026-11' } as never);
    const auth = vi.spyOn(api, 'reviewerAuth');
    showClockNotice({ kind: 'in', name: 'Milo', shift: SHIFT, month: '2026-11' } as never, 'milo', null);
    await openEditAndSave();
    expect(personalPinAsk.value?.clockAction).toBe('identify');
    expect(personalPinAsk.value?.coachKey).toBe('milo'); // only the shift's owner is offered
    expect(host.textContent).toContain('Confirm it is you');
    await click(byText('Milo'));
    await press('2222');
    await tick();
    expect(auth).toHaveBeenCalledWith('milo', '2222', { clockAction: 'identify' }); // no phone: true, no remember
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0][0]).toMatchObject({ action: 'edit', shiftId: 'shift-milo-1', field: 'in' });
    expect(edit.mock.calls[0][1]).toBe('demo-reviewer-milo');
    expect(elevation.value).toBeNull();
    expect(coachModeOn.value).toBe(false);
    expect(reviewerSession.value).toBeNull();
  });
  it('Coach Mode ON (Gabe) stays ON as Gabe while Milo corrects his own time', async () => {
    const edit = vi.spyOn(api, 'payrollClock').mockResolvedValue({ open: SHIFT, shifts: [SHIFT], month: '2026-11' } as never);
    const expiresAt = Date.now() + 10 * 60_000;
    elevation.value = { token: 'fixture-gabe-coach', role: 'coach', gymId: 'demo', expiresAt };
    reviewerSession.value = { token: 'demo-reviewer-gabe', expiresAt, reviewer: { key: 'gabe', label: 'Head Coach Gabe', first: 'Gabe', title: 'Head Coach', head: true } };
    showClockNotice({ kind: 'in', name: 'Milo', shift: SHIFT, month: '2026-11' } as never, 'milo', null);
    await openEditAndSave();
    await click(byText('Milo'));
    await press('2222');
    await tick();
    expect(edit.mock.calls[0][1]).toBe('demo-reviewer-milo'); // Milo's proof, never Gabe's session
    expect(elevation.value?.token).toBe('fixture-gabe-coach');
    expect(activeReviewer.value?.key).toBe('gabe');
  });
  it('right after sign-in the notice already holds the owner\'s proof: no PIN, no sign-in, Coach Mode untouched', async () => {
    const edit = vi.spyOn(api, 'payrollClock').mockResolvedValue({ open: SHIFT, shifts: [SHIFT], month: '2026-11' } as never);
    const auth = vi.spyOn(api, 'reviewerAuth');
    const milo = { coach: { key: 'milo', label: 'Coach Milo', first: 'Milo', title: 'Coach', head: false }, token: 'demo-reviewer-milo' };
    showClockNotice({ kind: 'in', name: 'Milo', shift: SHIFT, month: '2026-11' } as never, 'milo', milo);
    await openEditAndSave();
    expect(personalPinAsk.value).toBeNull();
    expect(auth).not.toHaveBeenCalled();
    expect(edit.mock.calls[0][1]).toBe('demo-reviewer-milo');
    expect(elevation.value).toBeNull();
  });
  it('a clock in / out from the menu goes the same clock-only way (no sign-in hook)', async () => {
    const { identifyForClock } = await import('../src/state/personal');
    const auth = vi.spyOn(api, 'reviewerAuth');
    await act(async () => render(h(PersonalPinSheet, {}), host));
    const p = identifyForClock('in');
    await tick();
    await click(byText('Milo'));
    await press('2222');
    expect((await p)?.coach.key).toBe('milo');
    expect(auth).toHaveBeenCalledWith('milo', '2222', { clockAction: 'in' });
    expect(elevation.value).toBeNull();
    expect(reviewerSession.value).toBeNull();
  });
});
