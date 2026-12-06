/** @vitest-environment happy-dom */
// v1.14.64: any coach clocks in or out from Coach tools with their OWN PIN, without
// signing in or changing who is in Coach Mode. Behind MIMA_ANY_COACH_CLOCK (TEST on, LIVE off); MIMA_CLOCK_V2 stays off on LIVE.
// Mock API and made-up coaches (the demo PINs); the server part uses a fake Airtable and throwaway PIN hashes.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { CoachMenu } from '../src/ui/CoachMenu';
import { finishPersonalAsk, identifyForClock, personalPinAsk, setClockIdentity } from '../src/state/personal';
import { activeReviewer, identifyClockOnly, reviewerSession } from '../src/state/review';
import { anyCoachClockOn, menuClock, menuClockOn } from '../src/state/payrollClock';
import { elevation } from '../src/state/store';
import { officeStatus } from '../src/state/office';
// @ts-expect-error plain .mjs server module
import { anyCoachClockEnabled, clockV2Enabled } from '../server/clockV2.mjs';

let host: HTMLDivElement | null = null;
const tick = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const gabeSignedIn = () => {
  const expiresAt = Date.now() + 60_000;
  reviewerSession.value = { token: 'demo-reviewer-gabe', expiresAt, reviewer: { key: 'gabe', label: 'Head Coach Gabe', first: 'Gabe', title: 'Head Coach', head: true } };
  elevation.value = { token: 'fixture-coach-session', role: 'coach', gymId: 'demo', expiresAt };
};
beforeEach(() => {
  officeStatus.value = { enabled: true, payrollClock: true, clockV2: false, anyCoachClock: true } as never;
});
afterEach(async () => {
  if (host) { await act(async () => { render(null, host!); }); host.remove(); host = null; }
  vi.restoreAllMocks(); reviewerSession.value = null; elevation.value = null; officeStatus.value = null;
  if (personalPinAsk.value) finishPersonalAsk(null);
});

describe('the flag', () => {
  it('MIMA_ANY_COACH_CLOCK: TEST on, LIVE off unless =1; MIMA_CLOCK_V2 is still off on LIVE', () => {
    expect(anyCoachClockEnabled({}, 'test')).toBe(true);
    expect(anyCoachClockEnabled({}, 'production')).toBe(false);
    expect(anyCoachClockEnabled({ MIMA_ANY_COACH_CLOCK: '1' }, 'production')).toBe(true);
    expect(anyCoachClockEnabled({ MIMA_ANY_COACH_CLOCK: '0' }, 'test')).toBe(false);
    expect(anyCoachClockEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(clockV2Enabled({ AIRTABLE_PROFILE: 'production' })).toBe(false);
  });
});

describe('iPad: Milo clocks in while Gabe stays in Coach Mode', () => {
  it('identifyClockOnly proves Milo without touching the signed-in coach', async () => {
    gabeSignedIn();
    const r = await identifyClockOnly('milo', '2222', 'in');
    expect(r.ok).toBe(true);
    expect(r.person?.coach.key).toBe('milo');
    expect(activeReviewer.value?.key).toBe('gabe');
    expect(elevation.value?.token).toBe('fixture-coach-session');
    expect((await identifyClockOnly('milo', '9999', 'in')).ok).toBe(false);
  });
  it('identifyForClock returns the clock-only person (with their own token), not the signed-in coach', async () => {
    gabeSignedIn();
    const p = identifyForClock('in');
    expect(personalPinAsk.value?.clockAction).toBe('in');
    const proof = await identifyClockOnly('milo', '2222', 'in');
    setClockIdentity(proof.person!);
    finishPersonalAsk(proof.person!.coach);
    const who = await p;
    expect(who?.coach.key).toBe('milo');
    expect(who?.token).toBe('demo-reviewer-milo');
    expect(activeReviewer.value?.key).toBe('gabe');
  });
  it('Clock in (no clock v2): one clock-in for Milo at "now" (no time window, no inAt), Coach Mode unchanged', async () => {
    gabeSignedIn();
    vi.spyOn(api, 'getPayrollMe').mockResolvedValue({ open: null, shifts: [], month: '2026-11' } as never);
    const clock = vi.spyOn(api, 'payrollClock').mockResolvedValue({ open: { id: 'sh1', inAt: '2026-11-26T20:00:00.000Z' }, shifts: [], month: '2026-11' } as never);
    const run = menuClock('in');
    await tick();
    const proof = await identifyClockOnly('milo', '2222', 'in');
    setClockIdentity(proof.person!);
    finishPersonalAsk(proof.person!.coach);
    await run;
    expect(clock).toHaveBeenCalledTimes(1);
    const [input, token] = clock.mock.calls[0];
    expect(input).toMatchObject({ action: 'in' });
    expect(input).not.toHaveProperty('inAt');
    expect(token).toBe('demo-reviewer-milo');
    expect(activeReviewer.value?.key).toBe('gabe');
  });
  it('Coach tools shows Clock in / Clock out (not the old tile) with the flag on; the old tile with it off', async () => {
    gabeSignedIn();
    expect(anyCoachClockOn()).toBe(true);
    expect(menuClockOn()).toBe(true);
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => { render(<CoachMenu />, host!); }); await tick();
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=coach-menu]')!.click(); }); await tick();
    expect(host.querySelector('[data-testid=menu-clock-in]')).toBeTruthy();
    expect(host.querySelector('[data-testid=menu-clock-out]')).toBeTruthy();
    expect(host.querySelector('[data-testid=tile-clockin]')).toBeNull();
    officeStatus.value = { enabled: true, payrollClock: true, clockV2: false, anyCoachClock: false } as never;
    await tick();
    expect(host.querySelector('[data-testid=menu-clock-in]')).toBeNull();
    expect(host.querySelector('[data-testid=tile-clockin]')).toBeTruthy();
  });
});
