/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PauseReturns } from '../src/admin/PauseReturns';
import { requestAdmin } from '../src/admin/api';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { deviceSession } from '../src/state/store';
import {
  PAUSE_BILLING_REMINDER,
  PAUSE_DISMISS_STORAGE_KEY,
  type BreakSignalsReport,
  type PausePreviewResponse,
} from '../src/admin/pauseStudentTypes';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Admin request failed');
    }
  },
}));

const adminRequest = vi.mocked(requestAdmin);

const SESSION = { coachToken: 'coach-token', personalToken: 'personal-token' };

const SIGNALS_REPORT: BreakSignalsReport = {
  asOf: '2026-11-23',
  horizonDays: 28,
  counts: { total: 2, actionNeeded: 1, missedAndNote: 1 },
  items: [
    {
      studentId: 'recDemoSEATCbMNds',
      studentName: 'Example Student One',
      reason: 'action_needed',
      reasonLabel: 'Break in Do today action',
      snippet: 'Mom asked for a break starting 11/18',
      actionNeededBy: '2026-11-23',
      missedInRow: 0,
      activeEnrollments: [{ id: 'recDemoMHBcFndxpT', classId: 'recDemodrHGPLacsM', className: 'Mon 4:00 PM Samurai', day: 'Monday' }],
    },
    {
      studentId: 'recDemozlAHLGvIOC',
      studentName: 'Example Student Two',
      reason: 'missed_and_note',
      reasonLabel: '2 missed in a row + break note',
      snippet: 'Family on vacation through Dec 2',
      actionNeededBy: null,
      missedInRow: 2,
      activeEnrollments: [{ id: 'recDemowGMwaDrzgr', classId: 'recDemoiovjrVuYGy', className: 'Wed 4:00 PM Samurai', day: 'Wednesday' }],
    },
  ],
};

function makePreview(overrides: Partial<PausePreviewResponse> = {}): PausePreviewResponse {
  return {
    asOf: '2026-11-23',
    studentId: 'recDemoSEATCbMNds',
    studentName: 'Example Student One',
    pauseStartsAfter: '2026-11-18',
    pauseEnds: '2026-12-02',
    spanDays: 14,
    enrollments: [
      {
        id: 'recDemoMHBcFndxpT',
        classId: 'recDemodrHGPLacsM',
        className: 'Mon 4:00 PM Samurai',
        day: 'Monday',
        status: 'Enrolled!',
        pauseStart: null,
        pauseEnd: null,
        selected: true,
      },
    ],
    selectedEnrollmentIds: ['recDemoMHBcFndxpT'],
    rowsToHide: [
      {
        id: 'recDemonupldbGYip',
        date: '2026-11-23',
        classId: 'recDemodrHGPLacsM',
        className: 'Mon 4:00 PM Samurai',
        enrollmentId: 'recDemoMHBcFndxpT',
        detail: 'Regular',
        mark: 'unmarked',
        alreadyHidden: false,
      },
    ],
    alreadyHiddenRows: [],
    markedRowsUntouched: [
      {
        id: 'recDemoUYCZXQVrWJ',
        date: '2026-11-20',
        classId: 'recDemodrHGPLacsM',
        className: 'Mon 4:00 PM Samurai',
        enrollmentId: 'recDemoMHBcFndxpT',
        detail: 'Regular',
        mark: 'present',
        alreadyHidden: false,
      },
    ],
    overCap: false,
    capReasons: [],
    summary: 'Example Student One, Mon 4:00 PM Samurai. Hides 1 row: Mon Nov 23. Back Wed Dec 2.',
    billingReminder: PAUSE_BILLING_REMINDER,
    draftText: 'Aloha! We have paused Example classes after Wed Nov 18 and expect Example back on Wed Dec 2.',
    canWrite: true,
    ...overrides,
  };
}

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  window.localStorage.removeItem(PAUSE_DISMISS_STORAGE_KEY);
  clearAdminResourceCache();
  deviceSession.value = { role: 'device', token: 'device-token', expiresAt: Date.now() + 60_000 } as never;
});

afterEach(async () => {
  await act(async () => {
    render(null, host);
  });
  host.remove();
  deviceSession.value = null;
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

describe('PauseReturns + PauseStudentSheet UI', () => {
  it('flag OFF = no change to PauseReturns (no break-signals section, no Pause student buttons)', async () => {
    adminRequest.mockImplementation(async (path) => {
      if (path === 'enrollments?scope=current') return [] as never;
      if (path === 'pause-student/status') return { enabled: false, canWrite: false } as never;
      throw new Error(`Unexpected path: ${path}`);
    });

    await act(async () => {
      render(<PauseReturns session={SESSION} onUnauthorized={vi.fn()} onSelect={vi.fn()} />, host);
    });

    await vi.waitFor(() => expect(host.textContent).toContain('Returning soon'));
    expect(host.querySelector('[data-testid="break-signals-section"]')).toBeNull();
    expect(host.textContent).not.toContain('Break asked for, no pause set');
    expect(host.textContent).not.toContain('Pause student');
  });

  it('flag ON renders Break asked for, no pause set with counts, reason filters, and 14-day Not a break dismissal', async () => {
    adminRequest.mockImplementation(async (path) => {
      if (path === 'enrollments?scope=current') return [] as never;
      if (path === 'pause-student/status') return { enabled: true, canWrite: true } as never;
      if (path === 'pause-student/signals') return SIGNALS_REPORT as never;
      throw new Error(`Unexpected path: ${path}`);
    });

    await act(async () => {
      render(<PauseReturns session={SESSION} onUnauthorized={vi.fn()} onSelect={vi.fn()} />, host);
    });

    await vi.waitFor(() => expect(host.querySelector('[data-testid="break-signals-count"]')?.textContent).toBe('2'));
    expect(host.textContent).toContain('Example Student One');
    expect(host.textContent).toContain('Example Student Two');

    // Filter to Do today action only
    const actionFilter = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.includes('Do today action'));
    await act(async () => actionFilter?.click());
    expect(host.textContent).toContain('Example Student One');
    expect(host.textContent).not.toContain('Example Student Two');

    // Back to All, then dismiss Example Student One as "Not a break"
    const allFilter = Array.from(host.querySelectorAll('button')).find((b) => b.textContent?.startsWith('All ('));
    await act(async () => allFilter?.click());
    const notABreakButtons = Array.from(host.querySelectorAll('button')).filter((b) => b.textContent === 'Not a break');
    expect(notABreakButtons).toHaveLength(2);
    await act(async () => notABreakButtons[0].click());

    expect(host.querySelector('[data-testid="break-signals-count"]')?.textContent).toBe('1');
    expect(host.textContent).not.toContain('Example Student One');
    expect(host.textContent).toContain('Example Student Two');
    expect(window.localStorage.getItem(PAUSE_DISMISS_STORAGE_KEY)).toContain('recDemoSEATCbMNds');
  });

  it('opens PauseStudentSheet pre-filled, displays preview + marked rows + billing reminder + draft text (no send), enforces over-cap confirmation, and submits + undoes on TEST', async () => {
    let previewPayload = makePreview({
      overCap: true,
      capReasons: ['Spans 10 weeks (over the 8-week limit).'],
    });

    adminRequest.mockImplementation(async (path) => {
      if (path === 'enrollments?scope=current') return [] as never;
      if (path === 'pause-student/status') return { enabled: true, canWrite: true } as never;
      if (path === 'pause-student/signals') return SIGNALS_REPORT as never;
      if (path.startsWith('pause-student/preview')) return previewPayload as never;
      throw new Error(`Unexpected path: ${path}`);
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/admin-api/pause-student')) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: 'pause-test-1',
            idempotentReplay: false,
            updatedEnrollments: 1,
            skippedEnrollments: 0,
            hiddenRows: 1,
            alreadyHiddenRows: 0,
            markedRowsUntouched: 1,
            summary: previewPayload.summary,
            billingReminder: PAUSE_BILLING_REMINDER,
            undoExpiresAt: Date.now() + 600_000,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/admin-api/pause-student/undo')) {
        return new Response(
          JSON.stringify({
            ok: true,
            requestId: 'pause-test-1',
            restoredEnrollments: 1,
            restoredRows: 1,
            skippedRows: 0,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    await act(async () => {
      render(<PauseReturns session={SESSION} onUnauthorized={vi.fn()} onSelect={vi.fn()} />, host);
    });

    await vi.waitFor(() => expect(host.textContent).toContain('Example Student One'));
    const pauseBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Pause student');
    await act(async () => pauseBtn?.click());

    await vi.waitFor(() => expect(host.querySelector('[data-testid="pause-preview-box"]')).toBeTruthy());
    expect(host.textContent).toContain('Already marked — left alone (1)');
    expect(host.textContent).toContain(PAUSE_BILLING_REMINDER);
    expect(host.textContent).toContain('Draft text (copy only — nothing is sent)');
    // Verify no send button exists anywhere in the sheet
    const sheetButtons = Array.from(host.querySelectorAll('[data-testid="pause-student-sheet"] button'));
    expect(sheetButtons.some((b) => /send/i.test(b.textContent ?? ''))).toBe(false);

    // Over-cap disables Save pause until checkbox ticked
    const saveBtn = sheetButtons.find((b) => b.textContent === 'Save pause') as HTMLButtonElement;
    expect(saveBtn.disabled).toBe(true);
    const overCapBox = host.querySelector<HTMLInputElement>('[data-testid="pause-over-cap"] input[type="checkbox"]')!;
    await act(async () => {
      overCapBox.checked = true;
      overCapBox.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(saveBtn.disabled).toBe(false);

    // Enter synthetic PIN and save
    const pinInput = host.querySelector<HTMLInputElement>('.mima-pause-submit-form input[type="password"]')!;
    await act(async () => {
      pinInput.value = '2468';
      pinInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => saveBtn.click());

    await vi.waitFor(() => expect(host.querySelector('[data-testid="pause-student-applied"]')).toBeTruthy());
    expect(host.textContent).toContain('Pause saved.');

    // Undo pause
    previewPayload = makePreview();
    const undoPinInput = host.querySelector<HTMLInputElement>('.mima-pause-undo-form input[type="password"]')!;
    await act(async () => {
      undoPinInput.value = '2468';
      undoPinInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const undoBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Undo pause')!;
    await act(async () => undoBtn.click());

    await vi.waitFor(() => expect(host.textContent).toContain('Pause undone (1 enrollment, 1 row restored).'));
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it('shows read-only preview note and no write form when canWrite is false (LIVE)', async () => {
    adminRequest.mockImplementation(async (path) => {
      if (path === 'enrollments?scope=current') return [] as never;
      if (path === 'pause-student/status') return { enabled: true, canWrite: false } as never;
      if (path === 'pause-student/signals') return SIGNALS_REPORT as never;
      if (path.startsWith('pause-student/preview')) return makePreview({ canWrite: false }) as never;
      throw new Error(`Unexpected path: ${path}`);
    });

    await act(async () => {
      render(<PauseReturns session={SESSION} onUnauthorized={vi.fn()} onSelect={vi.fn()} />, host);
    });
    await vi.waitFor(() => expect(host.textContent).toContain('Example Student One'));
    const pauseBtn = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Pause student');
    await act(async () => pauseBtn?.click());

    await vi.waitFor(() => expect(host.querySelector('[data-testid="pause-readonly-note"]')).toBeTruthy());
    expect(host.querySelector('.mima-pause-submit-form')).toBeNull();
  });
});
