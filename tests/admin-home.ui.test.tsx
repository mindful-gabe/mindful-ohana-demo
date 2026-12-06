/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adminDestinations } from '../src/admin/AdminMenu';
import { AdminHomeUnified } from '../src/admin/AdminHomeUnified';
import { AdminOfficeScreen } from '../src/admin/AdminOfficeScreen';
import { PayHoursGate } from '../src/admin/PayHoursGate';
import {
  buildAdminHomeDestinations,
  buildNeedsAttentionCards,
  countBillingGaps,
  countPauseReturns,
  DIRECT_OFFICE_TAB_MAP,
  groupAdminHomeDestinations,
} from '../src/admin/adminHomeModel';
import { requestAdmin } from '../src/admin/api';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { resetPayrollCacheForTests } from '../src/ui/PayrollAdmin';
import { api, ApiError, type OfficeStatus } from '../src/api';
import { officeAdminSession } from '../src/state/adminSession';
import { officeData, officeError, officeLoading, officeMarks, officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { activeClassId, classes as rosterClasses, elevation, selectedDate, serverRows } from '../src/state/store';
import { walkInsData } from '../src/state/walkIns';
import { retentionStudents } from '../src/state/retention';
import { clearOfficeLock } from '../src/admin/officeSession';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Request failed');
    }
  },
}));

const fullOfficeStatus: OfficeStatus = {
  enabled: true,
  writes: false,
  home: true,
  retention: true,
  lostFound: true,
  memberships: true,
  walkIns: true,
  print: true,
  signin: true,
  belts: true,
  adminPins: true,
  payrollClock: true,
  adminApp: true,
  adminOffice: true,
  adminPeople: ['gabe', 'renee'],
} as unknown as OfficeStatus;

let root: HTMLDivElement;
const onSelect = vi.fn();
const onLeaveToRoster = vi.fn();
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };

beforeEach(() => {
  clearAdminResourceCache();
  resetPayrollCacheForTests();
  clearOfficeLock();
  root = document.createElement('div');
  document.body.append(root);
  vi.clearAllMocks();

  officeStatus.value = fullOfficeStatus;
  officeData.value = null;
  officeMarks.value = {};
  officeError.value = null;
  officeLoading.value = false;
  officeAdminSession.value = null;
  walkInsData.value = null;
  retentionStudents.value = null;
  rosterClasses.value = [];
  serverRows.value = [];
  selectedDate.value = '2026-11-27';
  activeClassId.value = '';
  elevation.value = { role: 'coach', token: 'fixture-coach', expiresAt: Date.now() + 60_000 } as never;
  reviewerSession.value = { token: 'fixture-personal', expiresAt: Date.now() + 60_000, reviewer: { key: 'gabe', first: 'Gabe', head: true } } as never;

  vi.mocked(requestAdmin).mockImplementation(async (path) => {
    if (path === 'enrollments?scope=current') {
      return [
        { id: 'e1', studentId: 's1', studentName: 'Example Student A', className: 'Monday Minis', status: 'Enrolled! - Paused', statusGroup: 'Paused (spot held)', pauseStart: '2026-11-01', pauseEnd: '2026-12-03' },
        { id: 'e2', studentId: 's2', studentName: 'Example Student B', className: 'Monday Minis', status: 'Enrolled! - Paused', statusGroup: 'Paused (spot held)', pauseStart: '2026-11-01', pauseEnd: null },
        { id: 'e3', studentId: 's3', studentName: 'Example Student C', className: 'Monday Minis', status: 'Enrolled!', statusGroup: 'Active', pauseStart: null, pauseEnd: null },
      ] as never;
    }
    if (path === 'billing-gaps') {
      return {
        available: true,
        students: [{ id: 's1', name: 'Example Student A', enrollments: [{ id: 'e1', className: 'Monday Minis' }] }],
        memberships: [{ id: 'm1', name: 'Example Plan', status: 'Active', studentNames: ['Example Student B'] }],
      } as never;
    }
    if (path === 'trials-waitlist') {
      return {
        asOf: '2026-11-27',
        week: { from: '2026-11-23', to: '2026-11-29' },
        totals: { trialsThisWeek: 2, waitlisted: 3, classesWithOpenSpots: 1 },
        classes: [],
      } as never;
    }
    return { enabled: true } as never;
  });
});

afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.restoreAllMocks();
});

describe('Admin Home model', () => {
  it('groups into the 6 planned sections in order, replaces nested office with direct screens, and has zero duplicates', () => {
    const destinations = buildAdminHomeDestinations({
      baseDestinations: adminDestinations,
      developerPagesVisible: true,
      canOpenPayAndHours: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      groupTextsEnabled: true,
      officeInboxEnabled: true,
      doTodayEnabled: true,
      officeStatus: fullOfficeStatus,
    });

    const keys = destinations.map((d) => d.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain('office');
    for (const officeKey of Object.keys(DIRECT_OFFICE_TAB_MAP)) {
      expect(keys, `Expected direct Office destination ${officeKey}`).toContain(officeKey);
    }

    const sections = groupAdminHomeDestinations(destinations);
    expect(sections.map((s) => s.id)).toEqual([
      'today',
      'students-families',
      'classes-attendance',
      'billing',
      'pay-hours',
      'setup-health',
    ]);
    expect(sections.find((s) => s.id === 'pay-hours')?.requiresFreshPin).toBe(true);
    expect(sections.find((s) => s.id === 'setup-health')?.collapsedByDefault).toBe(true);

    const groupedKeys = sections.flatMap((s) => s.items.map((i) => i.key));
    expect(groupedKeys.sort()).toEqual([...keys].sort());
  });

  it('hides Pay & hours for non-admin coaches and routes unknown keys into More', () => {
    const destinations = buildAdminHomeDestinations({
      baseDestinations: adminDestinations,
      developerPagesVisible: false,
      canOpenPayAndHours: false,
      trendsEnabled: false,
      contactsEnabled: false,
      flagsViewEnabled: false,
      waitlistEnabled: false,
      birthdaysEnabled: false,
      groupTextsEnabled: false,
      officeStatus: fullOfficeStatus,
    });
    expect(destinations.some((d) => d.key === 'office-pay')).toBe(false);
    expect(destinations.some((d) => d.key === 'data-health')).toBe(false);

    const withExtra = [
      ...destinations,
      { key: 'future-screen', label: 'Future screen', detail: 'Not yet categorized' },
    ];
    const sections = groupAdminHomeDestinations(withExtra);
    expect(sections.some((s) => s.id === 'pay-hours')).toBe(false);
    const more = sections.find((s) => s.id === 'more');
    expect(more?.collapsedByDefault).toBe(true);
    expect(more?.items.map((i) => i.key)).toEqual(['future-screen']);
  });

  it('orders Needs attention today cards per plan and calculates pause returns and billing gaps', () => {
    const cards = buildNeedsAttentionCards({
      officeEnabled: true,
      retentionEnabled: true,
      walkInsEnabled: true,
      trialsWaitlistEnabled: true,
      followupsCount: 4,
      checkinsCount: 2,
      walkInsCount: 1,
      trialsWaitlistCount: 5,
      pauseReturnsCount: 2,
      billingGapsCount: 3,
    });
    expect(cards.map((c) => c.id)).toEqual([
      'followups',
      'checkins',
      'walkins',
      'trials-waitlist',
      'pause-returns',
      'billing-gaps',
    ]);
    expect(cards.length).toBeLessThanOrEqual(6);

    expect(countPauseReturns([
      { id: '1', studentId: 's1', studentName: 'Example A', className: 'Minis', status: 'Enrolled! - Paused', statusGroup: 'Paused (spot held)', pauseStart: '2026-11-01', pauseEnd: '2026-12-05' },
      { id: '2', studentId: 's2', studentName: 'Example B', className: 'Minis', status: 'Enrolled! - Paused', statusGroup: 'Paused (spot held)', pauseStart: '2026-11-01', pauseEnd: '2027-02-01' },
      { id: '3', studentId: 's3', studentName: 'Example C', className: 'Minis', status: 'Enrolled! - Paused', statusGroup: 'Paused (spot held)', pauseStart: '2026-11-01', pauseEnd: null },
    ] as never, '2026-11-27')).toBe(2);

    expect(countBillingGaps({ available: false, students: [], memberships: [] })).toBeNull();
    expect(countBillingGaps({
      available: true,
      students: [{ id: 's1', name: 'Example A', enrollments: [] }],
      memberships: [{ id: 'm1', name: 'Plan', status: 'Active', studentNames: [] }],
    })).toBe(2);
  });
});

describe('AdminHomeUnified UI', () => {
  const destinations = buildAdminHomeDestinations({
    baseDestinations: adminDestinations,
    developerPagesVisible: true,
    canOpenPayAndHours: true,
    trendsEnabled: true,
    contactsEnabled: true,
    flagsViewEnabled: true,
    waitlistEnabled: true,
    birthdaysEnabled: true,
    groupTextsEnabled: true,
    officeStatus: fullOfficeStatus,
  });

  it('v1.14.110: the Check-ins card shows the SAME number as the bell (openConcernCount), with a named screen-reader label', async () => {
    const { demoRetentionStudents, demoRetentionWindow } = await import('../src/api/mock/retentionFixtures');
    const { loadRetention, openConcernCount } = await import('../src/state/retention');
    const { todayInStudioTz } = await import('../src/domain/dates');
    const today = todayInStudioTz();
    vi.spyOn(api, 'getRetentionStudents').mockResolvedValue(demoRetentionStudents(today));
    vi.spyOn(api, 'getRetentionWindow').mockImplementation(async (w: number) => demoRetentionWindow(today, w));
    await act(async () => { await loadRetention(true); });
    expect(openConcernCount.value).toBeGreaterThan(0);
    act(() => render(
      <AdminHomeUnified session={session} onUnauthorized={vi.fn()} onSelect={onSelect} onLeaveToRoster={onLeaveToRoster} destinations={destinations} trialsWaitlistEnabled />,
      root,
    ));
    await vi.waitFor(() => {
      const count = root.querySelector('[data-attention-card="checkins"] .mima-admin-attention-count');
      expect(count?.textContent).toBe(String(openConcernCount.value));
      expect(count?.getAttribute('aria-label')).toBe(`${openConcernCount.value} Check-ins`);
    });
  });

  it('renders nothing when flag is off (enabled=false)', () => {
    act(() => render(<AdminHomeUnified enabled={false} onSelect={onSelect} destinations={destinations} />, root));
    expect(root.textContent).toBe('');
    expect(requestAdmin).not.toHaveBeenCalled();
  });

  it('shows Needs attention today, Today at a glance, 6 sections with Setup collapsed, and opens destinations on click', async () => {
    officeData.value = {
      today: '2026-11-27',
      complete: true,
      notesOk: true,
      notes: [],
      items: [
        {
          id: 's1',
          name: 'Example Prospect',
          types: ['Prospect'],
          prospect: true,
          enrolled: false,
          trialing: true,
          nextActionBy: '2026-11-27',
          trialDate: '2026-11-27',
        },
      ],
    } as never;
    rosterClasses.value = [{ id: 'cls1', label: 'Fri 4:00 PM Dragons', time: '4:00 PM' }] as never;
    serverRows.value = [
      { id: 'r1', classId: 'cls1', studentId: 's1', studentName: 'Example Student A', present: true, absent: false, attendanceDetail: 'Regular', role: 'student' },
      { id: 'r2', classId: 'cls1', studentId: 's2', studentName: 'Example Student B', present: false, absent: false, attendanceDetail: 'Trial', role: 'student' },
    ] as never;

    act(() => render(
      <AdminHomeUnified
        session={session}
        onUnauthorized={vi.fn()}
        onSelect={onSelect}
        onLeaveToRoster={onLeaveToRoster}
        destinations={destinations}
        trialsWaitlistEnabled
      />,
      root,
    ));

    await vi.waitFor(() => {
      expect(root.querySelector('[data-attention-card="followups"]')?.textContent).toContain('1');
      expect(root.querySelector('[data-attention-card="pause-returns"]')?.textContent).toContain('2');
      expect(root.querySelector('[data-attention-card="billing-gaps"]')?.textContent).toContain('2');
      expect(root.querySelector('[data-attention-card="trials-waitlist"]')?.textContent).toContain('5');
    });

    // Clicking a Needs attention card navigates to its screen
    act(() => (root.querySelector('[data-attention-card="billing-gaps"]') as HTMLButtonElement).click());
    expect(onSelect).toHaveBeenCalledWith('billing-gaps');

    // Today at a glance shows class summary and jumps to roster on tap
    const classBtn = root.querySelector('[data-glance-class="cls1"]') as HTMLButtonElement;
    expect(classBtn.textContent).toContain('Fri 4:00 PM Dragons');
    expect(classBtn.textContent).toContain('1 present');
    act(() => classBtn.click());
    expect(activeClassId.value).toBe('cls1');
    expect(onLeaveToRoster).toHaveBeenCalledTimes(1);

    // 6 sections: 5 primary tiles + 1 collapsed Setup & health disclosure
    const sectionTiles = root.querySelectorAll('[data-admin-home-section]');
    expect(sectionTiles).toHaveLength(6);
    const setupDetails = root.querySelector<HTMLDetailsElement>('[data-admin-home-group="setup-health"]');
    expect(setupDetails?.open).toBe(false);

    // Single-screen Pay & hours tile jumps directly to office-pay
    act(() => (root.querySelector('[data-admin-home-section="pay-hours"]') as HTMLButtonElement).click());
    expect(onSelect).toHaveBeenCalledWith('office-pay');

    // Search filters across all sections (including Setup & health)
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => {
      search.value = 'birthdays';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(root.textContent).toContain('1 matching screen');
    const bdayBtn = [...root.querySelectorAll('button.mima-admin-home-item')].find(
      (btn) => btn.querySelector('strong')?.textContent === 'Birthdays',
    ) as HTMLButtonElement;
    act(() => bdayBtn.click());
    expect(onSelect).toHaveBeenCalledWith('birthdays');
  });
});

describe('PayHoursGate (second PIN confirmation + Gabe & Renee only)', () => {
  it('blocks non-admin coaches before requesting any payroll data', () => {
    reviewerSession.value = { token: 'milo-token', expiresAt: Date.now() + 60_000, reviewer: { key: 'milo', first: 'Milo', head: false } } as never;
    const getPayroll = vi.spyOn(api, 'getPayrollAdmin');
    const authSpy = vi.spyOn(api, 'auth');

    act(() => render(<PayHoursGate session={session} onBack={vi.fn()} />, root));
    expect(root.textContent).toContain('Pay & hours is limited to Gabe and Renee.');
    expect(getPayroll).not.toHaveBeenCalled();
    expect(authSpy).not.toHaveBeenCalled();
  });

  it('requires a fresh PIN even when an Admin/Office session is already active, and unlocks only after valid PIN', async () => {
    officeAdminSession.value = { role: 'admin', token: 'existing-admin-token', gymId: 'mima', expiresAt: Date.now() + 60_000 };
    const getPayroll = vi.spyOn(api, 'getPayrollAdmin').mockResolvedValue({
      month: '2026-11',
      months: ['2026-11'],
      roundMinutes: 5,
      minShiftMinutes: 15,
      totals: { roundedMinutes: 60, payCents: 2500 },
      coaches: [],
      rates: [],
      audit: [],
    } as never);
    const authSpy = vi.spyOn(api, 'auth')
      .mockRejectedValueOnce(new ApiError(401, 'Wrong PIN', 'bad_pin'))
      .mockResolvedValueOnce({ role: 'admin', token: 'fresh-admin-token', gymId: 'mima', expiresAt: Date.now() + 600_000 });

    act(() => render(<PayHoursGate session={session} onBack={vi.fn()} />, root));
    // Existing session is NOT enough: payroll must not have been fetched yet
    expect(root.textContent).toContain('Confirm your PIN for Pay & hours');
    expect(getPayroll).not.toHaveBeenCalled();

    const enterPin = async (digits: string) => {
      for (const d of digits) {
        const keyBtn = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(d) && b.className.includes('pin-key'));
        expect(keyBtn, `digit button ${d}`).toBeTruthy();
        await act(async () => keyBtn!.click());
      }
      const okBtn = [...root.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'OK');
      await act(async () => okBtn!.click());
    };

    // Wrong PIN keeps payroll locked
    await enterPin('1234');
    await vi.waitFor(() => expect(root.textContent).toContain("That PIN isn't right."));
    expect(getPayroll).not.toHaveBeenCalled();

    // Correct PIN verifies via api.auth and unlocks OfficePayroll
    await enterPin('5678');
    await vi.waitFor(() => expect(root.querySelector('[data-testid="pay-hours-unlocked"]')).not.toBeNull());
    expect(authSpy).toHaveBeenLastCalledWith('5678', 'admin', { personal: 'fixture-personal' });
    await vi.waitFor(() => expect(getPayroll).toHaveBeenCalledTimes(1));

    // Clicking Lock Pay & hours re-locks immediately
    const lockBtn = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('Lock Pay & hours')) as HTMLButtonElement;
    act(() => lockBtn.click());
    expect(root.querySelector('[data-testid="pay-hours-unlocked"]')).toBeNull();
    expect(root.textContent).toContain('Confirm your PIN for Pay & hours');
  });
});

describe('AdminOfficeScreen (direct screen without nested Office tab strip)', () => {
  it('renders a direct Office destination with Admin home back button and no nested tab strip', () => {
    officeAdminSession.value = { role: 'admin', token: 'admin-token', gymId: 'mima', expiresAt: Date.now() + 600_000 };
    officeData.value = { today: '2026-11-27', complete: true, notesOk: true, notes: [], items: [] } as never;
    const onBack = vi.fn();

    act(() => render(<AdminOfficeScreen screen="office-requests" session={session} onBack={onBack} />, root));
    expect(root.querySelector('[data-direct-office-screen="office-requests"]')).not.toBeNull();
    expect(root.querySelector('[role="tablist"]')).toBeNull();
    expect(root.textContent).toContain('Requests');
    const backBtn = [...root.querySelectorAll('button')].find((b) => b.textContent?.includes('Admin home')) as HTMLButtonElement;
    act(() => backBtn.click());
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('routes office-pay through PayHoursGate with no auto-unlock', () => {
    officeAdminSession.value = { role: 'admin', token: 'admin-token', gymId: 'mima', expiresAt: Date.now() + 600_000 };
    const getPayroll = vi.spyOn(api, 'getPayrollAdmin');

    act(() => render(<AdminOfficeScreen screen="office-pay" session={session} onBack={vi.fn()} />, root));
    expect(root.textContent).toContain('Confirm your PIN for Pay & hours');
    expect(getPayroll).not.toHaveBeenCalled();
  });
});
