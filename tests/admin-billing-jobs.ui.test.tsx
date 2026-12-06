/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BillingOverview } from '../src/admin/BillingOverview';
import { requestAdmin } from '../src/admin/api';
import { postBillingJobAction } from '../src/admin/billingJobsApi';
import type { AdminBilling, AdminEnrollment, AdminMembership } from '../src/admin/types';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import type { BillingJob } from '../src/shared/billingJobs';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Admin request failed');
    }
  },
}));

vi.mock('../src/admin/billingJobsApi', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/admin/billingJobsApi')>();
  return {
    ...actual,
    postBillingJobAction: vi.fn(),
  };
});

const mockRequestAdmin = vi.mocked(requestAdmin);
const mockPostAction = vi.mocked(postBillingJobAction);

const enrollment: AdminEnrollment = {
  id: 'recDemoLhXPbWNdyq',
  studentId: 'recDemoToVcDoAwpu',
  classId: 'recDemoKoyFYhEdqr',
  className: 'Big Kids 2x',
  status: 'Enrolled!',
  firstDay: '2026-09-01',
  lastDay: null,
};
const membership: AdminMembership = {
  id: 'recDemoYdzRCNGsuX',
  name: 'Big Kids 2x',
  status: 'Active',
  monthlyRate: 142,
  billingSystem: 'Spark',
  enrollments: [enrollment],
};
const billing: AdminBilling = {
  students: [{ id: 'recDemoToVcDoAwpu', name: 'Example Learner', memberships: [membership] }],
};
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };

const sampleJob: BillingJob = {
  id: 'bj-sample-000001',
  clientRequestId: 'bjreq_ui_001',
  type: 'create_membership',
  membershipId: 'recDemoYdzRCNGsuX',
  payload: {
    type: 'create_membership',
    membershipId: 'recDemoYdzRCNGsuX',
    studentIds: ['recDemoToVcDoAwpu'],
    studentNames: ['Example Learner'],
    enrollmentIds: ['recDemoLhXPbWNdyq'],
    enrollmentLabels: ['Big Kids 2x'],
    planName: 'Big Kids 2x',
    payerName: 'Example Guardian',
    monthlyRateCents: 14200,
    listRateCents: 17800,
    siblingDiscount: true,
    scholarshipPercent: 0,
    startDate: '2026-12-01',
    billDay: 28,
    sparkLabel: 'Big Kids 2x',
    sparkNotes: '',
    sendCardLink: true,
    autocharge: false,
    isPastDue: false,
    pastDueCents: null,
    downPaymentCents: 0,
  },
  reviewSummary: 'Create Spark membership: Big Kids 2x · $142/mo · bills the 28th · payer Example Guardian · card link by email · effective 2026-12-01',
  money: false,
  test: true,
  dryRun: true,
  status: 'queued',
  attempts: 0,
  requestedBy: { key: 'renee', first: 'Example Renee' },
  requestedAt: '2026-11-27T20:00:00.000Z',
  approvedBy: { key: 'renee', first: 'Example Renee' },
  approvedAt: '2026-11-27T20:01:00.000Z',
  confirmedPhrase: 'OK $142',
  updatedAt: '2026-11-27T20:01:00.000Z',
  botLog: [{ at: '2026-11-27T20:01:00.000Z', actor: 'Example Renee', action: 'approved_and_queued', note: 'Approved (OK $142) and queued as TEST dry run.' }],
  result: null,
};

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  clearAdminResourceCache();
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => render(null, host));
  host.remove();
  clearAdminResourceCache();
});

describe('BillingOverview + BillingJobs UI (MIMA_BILLING_JOBS)', () => {
  it('keeps BillingOverview completely unchanged when flag is OFF', async () => {
    mockRequestAdmin.mockImplementation(async (path) => {
      if (path === 'billing-jobs/status') return { enabled: false, writable: false, dryRun: true, profile: 'production', webhookConfigured: false } as never;
      return {} as never;
    });

    await act(async () =>
      render(<BillingOverview billing={billing} onViewStudents={vi.fn()} onRefresh={vi.fn()} session={session} onUnauthorized={vi.fn()} />, host),
    );
    await vi.waitFor(() => expect(mockRequestAdmin).toHaveBeenCalledWith('billing-jobs/status', session, expect.anything()));
    expect(host.querySelector('[data-testid="billing-jobs-tabs"]')).toBeNull();
    expect(host.textContent).toContain('Billing overview');
    expect(host.textContent).toContain('$142.00');
  });

  it('shows 3 tabs when flag is ON, enforces 20-char Spark label with overflow move, past-due warning, and PIN + typed confirm', async () => {
    mockRequestAdmin.mockImplementation(async (path) => {
      if (path === 'billing-jobs/status') return { enabled: true, writable: true, dryRun: true, profile: 'test', webhookConfigured: false } as never;
      if (path === 'rate-card') return { siblingDiscountPercent: 20, plans: [{ id: 'plan1', name: 'Big Kids 2x', program: 'Big Kids', classesPerWeek: 2, monthlyRate: 178, legacyRate: null, status: 'Active' }] } as never;
      if (path === 'billing-jobs') return { jobs: [sampleJob], dryRun: true, writable: true } as never;
      return {} as never;
    });

    mockPostAction.mockImplementation(async (path) => {
      if (path === 'draft') return { job: { ...sampleJob, status: 'draft' }, duplicate: false } as never;
      return { job: sampleJob, webhookNudged: false } as never;
    });

    await act(async () =>
      render(<BillingOverview billing={billing} onViewStudents={vi.fn()} onRefresh={vi.fn()} session={session} onUnauthorized={vi.fn()} />, host),
    );

    await vi.waitFor(() => expect(host.querySelector('[data-testid="billing-jobs-tabs"]')).not.toBeNull());
    expect(host.querySelectorAll('[data-testid="billing-jobs-tabs"] [role="tab"]')).toHaveLength(3);

    // Open Set up / change tab
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="billing-tab-setup"]')!.click());
    expect(host.querySelector('[data-testid="billing-jobs-dryrun-banner"]')?.textContent).toContain('TEST dry run');
    expect(host.querySelectorAll('[data-testid^="bj-type-"]').length).toBeLessThanOrEqual(7);

    // Fill payer, rate, bill day, and an over-20-char Spark label
    const payer = host.querySelector<HTMLInputElement>('[data-testid="bj-payer-input"]')!;
    const rate = host.querySelector<HTMLInputElement>('[data-testid="bj-rate-input"]')!;
    const billDay = host.querySelector<HTMLInputElement>('[data-testid="bj-bill-day"]')!;
    const label = host.querySelector<HTMLInputElement>('[data-testid="bj-label-input"]')!;

    await act(async () => {
      payer.value = 'Example Guardian';
      payer.dispatchEvent(new Event('input', { bubbles: true }));
      rate.value = '142';
      rate.dispatchEvent(new Event('input', { bubbles: true }));
      billDay.value = '28';
      billDay.dispatchEvent(new Event('input', { bubbles: true }));
      label.value = 'Big Kids Twice Weekly Super Long';
      label.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(host.querySelector('[data-testid="bj-label-overflow-warning"]')).not.toBeNull();
    expect(host.querySelector<HTMLButtonElement>('[data-testid="bj-save-draft-btn"]')!.disabled).toBe(true);

    // Move overflow to notes
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="bj-move-overflow-btn"]')!.click());
    expect(host.querySelector('[data-testid="bj-label-overflow-warning"]')).toBeNull();
    expect(label.value.length).toBeLessThanOrEqual(20);
    expect(host.querySelector<HTMLTextAreaElement>('[data-testid="bj-notes-input"]')!.value).toContain(
      'Big Kids Twice Weekly Super Long',
    );

    // Past-due warning
    const pastDueToggle = host.querySelector<HTMLInputElement>('[data-testid="bj-past-due-toggle"]')!;
    await act(async () => {
      pastDueToggle.checked = true;
      pastDueToggle.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const pastDueAmount = host.querySelector<HTMLInputElement>('[data-testid="bj-past-due-input"]')!;
    await act(async () => {
      pastDueAmount.value = '142';
      pastDueAmount.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="bj-past-due-warning"]')?.textContent).toBe(
      'Adding a card now will charge $142 immediately',
    );

    // Turn past due back off and verify plain-English review summary
    await act(async () => {
      pastDueToggle.checked = false;
      pastDueToggle.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="bj-review-summary"]')?.textContent).toContain('$142/mo');
    expect(host.querySelector('[data-testid="bj-review-summary"]')?.textContent).toContain('bills the 28th');
    expect(host.querySelector('[data-testid="bj-review-summary"]')?.textContent).toContain('payer Example Guardian');

    // Approve with typed OK $142 + 4-digit PIN
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="bj-open-approve-btn"]')!.click());
    const phrase = host.querySelector<HTMLInputElement>('[data-testid="bj-confirm-phrase-input"]')!;
    const pin = host.querySelector<HTMLInputElement>('[data-testid="bj-pin-input"]')!;
    await act(async () => {
      phrase.value = 'OK $142';
      phrase.dispatchEvent(new Event('input', { bubbles: true }));
      pin.value = '4829';
      pin.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLFormElement>('[data-testid="bj-approve-form"]')!.dispatchEvent(
        new Event('submit', { bubbles: true, cancelable: true }),
      );
    });

    await vi.waitFor(() => expect(mockPostAction).toHaveBeenCalledWith('draft', expect.anything(), session));
    await vi.waitFor(() =>
      expect(mockPostAction).toHaveBeenCalledWith(
        'bj-sample-000001/approve',
        { pin: '4829', confirmPhrase: 'OK $142' },
        session,
      ),
    );

    // Switched to Spark jobs tab and displays the queued job with TEST dry run chip
    await vi.waitFor(() => expect(host.querySelector('[data-testid="spark-job-bj-sample-000001"]')).not.toBeNull());
    expect(host.querySelector('[data-testid="spark-job-bj-sample-000001"]')?.textContent).toContain('Queued');
    expect(host.querySelector('[data-testid="spark-job-bj-sample-000001"]')?.textContent).toContain('TEST dry run');
    expect(host.querySelectorAll('[data-testid^="bj-filter-"]').length).toBeLessThanOrEqual(7);
  });
});
