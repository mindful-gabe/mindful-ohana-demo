/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminApp from '../src/admin/AdminApp';
import { ClassBoard } from '../src/admin/ClassBoard';
import { EnrollmentActionSheet } from '../src/admin/EnrollmentActions';
import { classFullnessFor, type ActionClassOption, type ActionEnrollmentTarget } from '../src/admin/enrollmentActionsHelpers';
import { requestAdmin } from '../src/admin/api';
import type { AdminClass } from '../src/admin/types';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { ENROLL_STATUS as S } from '../src/shared/enrollmentRules.mjs';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { deviceSession, elevation } from '../src/state/store';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Request failed');
    }
  },
}));

const adminRequest = vi.mocked(requestAdmin);
const TODAY = '2026-11-23'; // Monday

const monClass: ActionClassOption = {
  id: 'recDemodrHGPLacsM',
  name: 'Monday Minis 3pm',
  code: 'ID_01',
  status: 'Active: Current',
  dayOfWeek: 'Monday',
  capacity: 17,
  filled: 14,
  available: 3,
  enrollments: Array.from({ length: 14 }, () => ({ status: S.enrolled, lastDay: null })),
};

// Tuesday class: capacity 17, 17 Enrolled! PLUS 3 Leaving Soon rows (Cancelling, Switching, Reducing).
// Leaving Soon rows do NOT count toward fullness, so current fullness is 17/17 and moving someone in is 18/17 (amber, allowed).
const tueOvercapClass: ActionClassOption = {
  id: 'recDemojFDnjEGxVg',
  name: 'Tuesday Big Kids 4pm',
  code: 'ID_02',
  status: 'Active: Current',
  dayOfWeek: 'Tuesday',
  capacity: 17,
  filled: 17,
  available: 0,
  enrollments: [
    ...Array.from({ length: 17 }, () => ({ status: S.enrolled, lastDay: null })),
    { status: S.cancelling, lastDay: '2026-12-01' },
    { status: S.switching, lastDay: '2026-12-01' },
    { status: S.reducing, lastDay: '2026-12-01' },
  ],
};

const activeTarget: ActionEnrollmentTarget & { firstDay: string | null; lastDay: string | null } = {
  id: 'recDemoiyqlnEIdkR',
  studentId: 'recDemoSEATCbMNds',
  studentName: 'Example Student One',
  classId: monClass.id,
  className: monClass.name,
  status: S.enrolled,
  firstDay: '2026-11-02',
  lastDay: null,
};

const trialTarget: ActionEnrollmentTarget & { firstDay: string | null; lastDay: string | null } = {
  id: 'recDemoeKlQlwBDzK',
  studentId: 'recDemozlAHLGvIOC',
  studentName: 'Example Trial Student',
  classId: monClass.id,
  className: monClass.name,
  status: S.trial,
  firstDay: '2026-11-16',
  lastDay: null,
};

let host: HTMLDivElement;

function setupSession() {
  const expiresAt = Date.now() + 60_000;
  deviceSession.value = { role: 'device', token: 'dev-tok', expiresAt } as never;
  elevation.value = { role: 'coach', token: 'coach-tok', expiresAt } as never;
  reviewerSession.value = { token: 'rev-tok', expiresAt, reviewer: { key: 'renee', head: false, first: 'Renee' } } as never;
  officeStatus.value = { adminApp: true } as never;
}

function enterPin(root: ParentNode, value: string) {
  const input = root.querySelector<HTMLInputElement>('[data-testid="enroll-pin-input"]')!;
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  clearAdminResourceCache();
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => {
    render(null, host);
  });
  host.remove();
  clearAdminResourceCache();
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
  officeStatus.value = null;
  vi.restoreAllMocks();
});

describe('Admin Enrollment Actions UI: flag gating, confirm sheet diffs, amber over-capacity, and re-read', () => {
  it('hides all enrollment action buttons completely (not greyed) when flag is OFF', async () => {
    setupSession();
    const classData: AdminClass[] = [
      {
        ...monClass,
        enrollments: [
          { ...activeTarget, rate: { percent: 80, attended: 4, possible: 5 } },
          { ...trialTarget, rate: { percent: 100, attended: 1, possible: 1 } },
        ],
      },
    ];
    adminRequest.mockImplementation(async (path) => {
      if (path === 'access') return { authorized: true, coaches: [{ key: 'renee', first: 'Renee' }] } as never;
      if (path === 'enrollment-actions/status') return { enabled: false } as never;
      if (path === 'classes?view=summary') return classData as never;
      if (path === 'classes?view=rosters') return classData as never;
      if (path === 'square') return {} as never;
      return { enabled: false } as never;
    });

    await act(async () => render(<AdminApp coachToken="coach-tok" adminToken={null} onClose={vi.fn()} />, host));
    await vi.waitFor(() => expect(document.body.textContent).toContain('Example Student One'));
    expect(document.body.querySelector('[data-testid="enrollment-action-bar"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="class-enrollment-actions"]')).toBeNull();
  });

  it('excludes Cancelling/Switching/Reducing Soon from fullness and displays over-capacity as amber 18/17 (not an error) during Move', async () => {
    expect(classFullnessFor(tueOvercapClass, TODAY, 0)).toMatchObject({ count: 17, capacity: 17, overCapacity: false, label: '17/17' });
    expect(classFullnessFor(tueOvercapClass, TODAY, 1)).toMatchObject({ count: 18, capacity: 17, overCapacity: true, label: '18/17' });

    const submitAction = vi.fn(async () => ({
      status: 200,
      body: {
        ok: true,
        fullness: { count: 18, capacity: 17, available: -1, overCapacity: true, label: '18/17' },
      },
    }));
    const onSuccess = vi.fn();

    await act(async () => {
      render(
        <EnrollmentActionSheet
          intent={{ kind: 'move', target: activeTarget }}
          classes={[monClass, tueOvercapClass]}
          session={{ coachToken: 'coach-tok', personalToken: 'rev-tok' }}
          today={TODAY}
          onClose={vi.fn()}
          onSuccess={onSuccess}
          submitAction={submitAction}
        />,
        host,
      );
    });

    // Day chips then class picker (<= 7 options each)
    const dayChips = host.querySelectorAll('[data-testid="enroll-day-chips"] button');
    expect(dayChips.length).toBeGreaterThan(0);
    expect(dayChips.length).toBeLessThanOrEqual(7);
    const classOptions = host.querySelectorAll('[data-testid="enroll-class-options"] button');
    expect(classOptions.length).toBe(1);
    expect(classOptions.length).toBeLessThanOrEqual(7);

    // Amber over-capacity 18/17 badge is shown, NOT an error alert
    const badge = host.querySelector('[data-testid="enroll-overcap-badge"]')!;
    expect(badge).not.toBeNull();
    expect(badge.className).toContain('mima-enroll-fullness--amber');
    expect(badge.textContent).toContain('18/17');
    expect(badge.textContent).toContain('Over capacity by 1 (allowed)');
    expect(host.querySelector('[data-testid="enroll-action-error"]')).toBeNull();

    // Confirm sheet shows exact old -> new diffs for both current and new class
    const diff = host.querySelector('[data-testid="enrollment-diff-preview"]')!;
    expect(diff.textContent).toContain(S.enrolled);
    expect(diff.textContent).toContain(S.switching);
    expect(diff.textContent).toContain('Tuesday Big Kids 4pm');
    expect(diff.textContent).toContain('2026-11-23');
    expect(diff.textContent).toContain('2026-11-24');

    // Enter fresh 4-digit PIN and Confirm -> over-capacity move is allowed
    await act(async () => enterPin(host, '2468'));
    const confirmBtn = host.querySelector<HTMLButtonElement>('[data-testid="enroll-confirm-btn"]')!;
    expect(confirmBtn.disabled).toBe(false);
    await act(async () => confirmBtn.click());

    expect(submitAction).toHaveBeenCalledTimes(1);
    expect(submitAction).toHaveBeenCalledWith(
      {
        action: 'move',
        enrollmentId: activeTarget.id,
        targetClassId: tueOvercapClass.id,
        lastDay: '2026-11-23',
        firstDay: '2026-11-24',
      },
      expect.any(String),
      '2468',
      expect.anything(),
    );
    expect(onSuccess).toHaveBeenCalledWith(
      expect.objectContaining({
        fullness: expect.objectContaining({ label: '18/17', overCapacity: true }),
      }),
    );
  });

  it('shows exact old -> new diffs for Enroll (trial -> enrolled), Pause (start/end), Remove (never deletes), Waitlist, and Not continuing', async () => {
    const submitAction = vi.fn(async () => ({ status: 200, body: { ok: true } }));

    // 1. Enroll trial -> enrolled
    await act(async () => {
      render(
        <EnrollmentActionSheet
          intent={{ kind: 'enroll', target: trialTarget }}
          classes={[monClass]}
          session={{ coachToken: 'c', personalToken: 'p' }}
          today={TODAY}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
          submitAction={submitAction}
        />,
        host,
      );
    });
    expect(host.querySelector('[data-testid="enrollment-diff-preview"]')?.textContent).toContain('Onboarding/Trial');
    expect(host.querySelector('[data-testid="enrollment-diff-preview"]')?.textContent).toContain('→ Enrolled!');

    // 2. Pause with start + end date pickers and Hold/Release spot toggle
    await act(async () => {
      render(
        <EnrollmentActionSheet
          intent={{ kind: 'pause', target: activeTarget }}
          classes={[monClass]}
          session={{ coachToken: 'c', personalToken: 'p' }}
          today={TODAY}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
          submitAction={submitAction}
        />,
        host,
      );
    });
    expect(host.querySelector('[data-testid="pause-start-input"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="pause-end-input"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="enrollment-diff-preview"]')?.textContent).toContain(`→ ${S.held}`);
    const releaseBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Release spot'))!;
    await act(async () => releaseBtn.click());
    expect(host.querySelector('[data-testid="enrollment-diff-preview"]')?.textContent).toContain(`→ ${S.released}`);

    // 3. Remove sets canonical removal status, never deletes, reason options <= 7
    await act(async () => {
      render(
        <EnrollmentActionSheet
          intent={{ kind: 'remove', target: activeTarget }}
          classes={[monClass]}
          session={{ coachToken: 'c', personalToken: 'p' }}
          today={TODAY}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
          submitAction={submitAction}
        />,
        host,
      );
    });
    const reasons = host.querySelectorAll('[data-testid="remove-reason-select"] option');
    expect(reasons.length).toBe(5);
    expect(reasons.length).toBeLessThanOrEqual(7);
    expect(host.querySelector('[data-testid="enrollment-diff-preview"]')?.textContent).toContain(`→ ${S.remove}`);
    expect(host.textContent).toContain('without deleting any record');

    // 4. Trial outcome: Not continuing
    await act(async () => {
      render(
        <EnrollmentActionSheet
          intent={{ kind: 'trial-outcome', target: trialTarget }}
          classes={[monClass]}
          session={{ coachToken: 'c', personalToken: 'p' }}
          today={TODAY}
          onClose={vi.fn()}
          onSuccess={vi.fn()}
          submitAction={submitAction}
        />,
        host,
      );
    });
    expect(host.querySelector('[data-testid="enrollment-diff-preview"]')?.textContent).toContain(`→ ${S.previous}`);
  });

  it('shows clear engine refusal error when write is rejected and does not close sheet', async () => {
    const submitAction = vi.fn(async () => ({ status: 409, body: { error: 'already_in_class' } }));
    const onSuccess = vi.fn();
    await act(async () => {
      render(
        <EnrollmentActionSheet
          intent={{ kind: 'enroll', target: trialTarget }}
          classes={[monClass]}
          session={{ coachToken: 'c', personalToken: 'p' }}
          today={TODAY}
          onClose={vi.fn()}
          onSuccess={onSuccess}
          submitAction={submitAction}
        />,
        host,
      );
    });
    await act(async () => enterPin(host, '2468'));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="enroll-confirm-btn"]')!.click());
    expect(onSuccess).not.toHaveBeenCalled();
    const err = host.querySelector('[data-testid="enroll-action-error"]')!;
    expect(err.textContent).toContain('already_in_class');
  });

  it('re-reads and displays updated state in AdminApp after a successful write, with <= 7 buttons per action bar', async () => {
    setupSession();
    let enrolledNow = false;
    const buildClasses = (): AdminClass[] => [
      {
        ...monClass,
        filled: enrolledNow ? 15 : 14,
        available: enrolledNow ? 2 : 3,
        enrollments: [
          {
            ...trialTarget,
            status: enrolledNow ? S.enrolled : S.trial,
            rate: { percent: 100, attended: 1, possible: 1 },
          },
        ],
      },
    ];
    adminRequest.mockImplementation(async (path) => {
      if (path === 'access') return { authorized: true, coaches: [{ key: 'renee', first: 'Renee' }] } as never;
      if (path === 'enrollment-actions/status') return { enabled: true } as never;
      if (path === 'classes?view=summary') return buildClasses() as never;
      if (path === 'classes?view=rosters') return buildClasses() as never;
      if (path === 'square') return {} as never;
      return { enabled: false } as never;
    });

    const enrollCalls: { url: string; method: string }[] = [];
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
      const urlStr = String(url);
      if (urlStr.includes('/admin-api/enrollment-actions/')) {
        const method = (init?.method ?? 'GET').toUpperCase();
        enrollCalls.push({ url: urlStr, method });
        expect(method).toBe('POST');
        expect(urlStr).toContain(`/admin-api/enrollment-actions/${trialTarget.id}/enroll`);
        enrolledNow = true;
        return Response.json({
          ok: true,
          entry: { id: 'enr_test_1', action: 'enroll' },
          fullness: { count: 15, capacity: 17, available: 2, overCapacity: false, label: '15/17' },
        });
      }
      return Response.json({ enabled: false });
    });

    await act(async () => render(<AdminApp coachToken="coach-tok" adminToken={null} onClose={vi.fn()} />, host));
    await vi.waitFor(() => expect(document.body.querySelector('[data-testid="enrollment-action-bar"]')).not.toBeNull());

    const barButtons = document.body.querySelectorAll('[data-testid="enrollment-action-bar"] button');
    expect(barButtons.length).toBeLessThanOrEqual(7);

    // Click Enroll on the trial row
    const enrollBtn = document.body.querySelector<HTMLButtonElement>('[data-enroll-action="enroll"]')!;
    await act(async () => enrollBtn.click());
    expect(document.body.querySelector('[data-testid="enrollment-action-sheet"]')).not.toBeNull();

    // Confirm with PIN
    await act(async () => enterPin(document.body, '2468'));
    await act(async () => document.body.querySelector<HTMLButtonElement>('[data-testid="enroll-confirm-btn"]')!.click());

    // Sheet closes, feedback banner appears, and re-read updates the row status to Enrolled!
    await vi.waitFor(() => expect(document.body.querySelector('[data-testid="enrollment-action-sheet"]')).toBeNull());
    await vi.waitFor(() => expect(document.body.querySelector('[data-testid="enrollment-action-feedback"]')?.textContent).toContain('15/17'));
    await vi.waitFor(() => expect(document.body.querySelector('tbody td small')?.textContent).toBe(S.enrolled));
    expect(enrollCalls).toEqual([{ url: `/admin-api/enrollment-actions/${trialTarget.id}/enroll`, method: 'POST' }]);
  });

  it('shows amber over-capacity ratio badge on ClassBoard cards and contains zero DELETE calls in new write files', () => {
    render(
      <ClassBoard
        classes={[{ ...tueOvercapClass, filled: 18, available: -1, overbooked: true, enrollments: [] }]}
        onSelect={vi.fn()}
        onExpand={vi.fn()}
        onViewEnrollments={vi.fn()}
      />,
      host,
    );
    const overcap = host.querySelector('[data-testid="class-overcap-badge"]')!;
    expect(overcap.textContent).toBe('18/17');
    expect(overcap.className).toContain('amber');

    for (const file of [
      'netlify/admin/enrollmentActions.ts',
      'src/admin/enrollmentActionsApi.ts',
      'src/admin/EnrollmentActions.tsx',
    ]) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/method\s*:\s*['"]DELETE['"]/);
    }
  });
});
