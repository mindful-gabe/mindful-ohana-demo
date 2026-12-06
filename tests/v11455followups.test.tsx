/** @vitest-environment happy-dom */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { ageChipText, nameWithAge, isPlausibleAge } from '../src/domain/names';
import { DoTodayScreen } from '../src/admin/DoTodayScreen';
import { officeActions, officeMarks, officeStatus } from '../src/state/office';
import { api } from '../src/api';
import { demoOffice } from '../src/api/mock/officeFixtures';
import { clockState, rememberClock } from '../src/state/payrollClock';

describe('v1.14.55 implausible ages', () => {
  it('126 and 60 are a DOB typo: roster blank, Office "age?"', () => {
    expect(isPlausibleAge(126)).toBe(false);
    expect(ageChipText('126yrs')).toBe('age?');
    expect(ageChipText('60')).toBe('age?');
    expect(ageChipText('7yrs')).toBe('7 yo');
    expect(ageChipText('NaNyrs')).toBeNull();
    expect(nameWithAge('Orin Tern', '126')).toBe('Orin Tern');
    expect(nameWithAge('Finn Rowan', '7')).toBe('Finn Rowan, 7yo');
  });
});

describe('v1.14.55 clock state', () => {
  it('remembers who is clocked in and clears on clock out', () => {
    rememberClock('milo', 'Milo', new Date().toISOString());
    expect(Object.keys(clockState.value)).toEqual(['milo']);
    rememberClock('milo', 'Milo', null);
    expect(clockState.value).toEqual({});
  });  it('v1.14.57: a sign-in clock-in notice updates the menu clock state (and a clock-out notice clears it)', async () => {
    const { showClockNotice } = await import('../src/state/clockNotice');
    const inAt = new Date().toISOString();
    showClockNotice({ kind: 'in', name: 'Gabe', shift: { inAt } as never, month: '2026-11' }, 'gabe');
    expect(clockState.value).toEqual({ gabe: { name: 'Gabe', since: inAt } });
    showClockNotice({ kind: 'out', name: 'Gabe', shift: { inAt } as never, month: '2026-11' }, 'gabe');
    expect(clockState.value).toEqual({});
  });
});

const TODAY = '2026-11-23';
const session = { personalToken: null } as never;
let host: HTMLDivElement;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); localStorage.clear(); officeActions.value = []; officeMarks.value = {}; officeStatus.value = null; });
afterEach(async () => { await act(async () => { render(null, host); }); host.remove(); vi.restoreAllMocks(); });

describe('v1.14.55 Do today Done and Snooze', () => {
  it('member cards carry a Member label', async () => {
    await act(async () => render(<DoTodayScreen audience="members" session={session} initialData={demoOffice(TODAY)} />, host));
    expect(host.querySelectorAll('[data-testid="dotoday-member-chip"]').length).toBeGreaterThan(0);
  });
  it('Snooze moves the date, saves locally, and writes nothing to Airtable while writes are off', async () => {
    const write = vi.spyOn(api, 'officeAction');
    await act(async () => render(<DoTodayScreen audience="members" session={session} initialData={demoOffice(TODAY)} />, host));
    const card = host.querySelector('[data-testid="dotoday-card"]')!;
    const id = card.getAttribute('data-student-id')!;
    await act(async () => { (card.querySelector('[data-testid="dotoday-snooze-btn"]') as HTMLButtonElement).click(); });
    await act(async () => { (card.querySelector('[data-testid="dotoday-snooze-7"]') as HTMLButtonElement).click(); });
    expect(officeMarks.value[id]?.nextBy).toBe('2026-11-30');
    expect(officeActions.value[0]?.note).toContain('Snoozed');
    expect(write).not.toHaveBeenCalled();
    expect(host.querySelector(`[data-student-id="${id}"]`)).toBeNull();
  });
  it('Done asks to confirm, then clears the follow-up', async () => {
    await act(async () => render(<DoTodayScreen audience="members" session={session} initialData={demoOffice(TODAY)} />, host));
    const card = host.querySelector('[data-testid="dotoday-card"]')!;
    const id = card.getAttribute('data-student-id')!;
    await act(async () => { (card.querySelector('[data-testid="dotoday-done-btn"]') as HTMLButtonElement).click(); });
    expect(officeActions.value.length).toBe(0);
    await act(async () => { (card.querySelector('[data-testid="dotoday-done-confirm"]') as HTMLButtonElement).click(); });
    expect(officeMarks.value[id]?.nextBy).toBeNull();
    expect(officeActions.value[0]?.nextNeeded).toBeNull();
  });
});
