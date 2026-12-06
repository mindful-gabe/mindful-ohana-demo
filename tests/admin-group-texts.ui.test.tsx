/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AdminApp from '../src/admin/AdminApp';
import { GroupTexts } from '../src/admin/GroupTexts';
import {
  MAX_SIDEBAR_OPTIONS_PER_LIST,
  buildAdminSidebarTree,
  validateSidebarNestingLimit,
} from '../src/admin/adminSidebarModel';
import { AdminRequestError, requestAdmin } from '../src/admin/api';
import { GroupTextsActionError, submitGroupTextsAction } from '../src/admin/groupTextsApi';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import {
  checkWeekdayDateMatches,
  smsSegmentInfo,
  type GroupTextsListDetail,
  type GroupTextsListSummary,
  type GroupTextsOptionsResponse,
  type GroupTextsPreviewResponse,
} from '../src/admin/groupTextsTypes';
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

vi.mock('../src/admin/groupTextsApi', () => ({
  submitGroupTextsAction: vi.fn(),
  GroupTextsActionError: class extends Error {
    constructor(
      readonly status: number,
      readonly code: string,
      readonly payload: Record<string, unknown> | null = null,
    ) {
      super(code || 'Request failed');
    }
  },
}));

const adminRequest = vi.mocked(requestAdmin);
const submitAction = vi.mocked(submitGroupTextsAction);
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };
const onUnauthorized = vi.fn();

const sampleOptions: GroupTextsOptionsResponse = {
  asOf: '2026-11-23',
  staffCopyAvailable: false,
  staffCopyNote: 'Staff copy: not available yet',
  classes: [
    { id: 'recDemoyCjccUenjU', label: 'Mon 3:10pm Example Minis', weekday: 'mon', dayLabel: 'Monday', time: '3:10 PM', code: 'ID_01' },
    { id: 'recDemoYGYBUDbDJt', label: 'Wed 4:00pm Example Big Kids', weekday: 'wed', dayLabel: 'Wednesday', time: '4:00 PM', code: 'ID_07' },
    { id: 'recDemoSbJZjPVnAv', label: 'Thu 4:00pm Example Big Kids', weekday: 'thu', dayLabel: 'Thursday', time: '4:00 PM', code: 'ID_10' },
  ],
};

const samplePreview: GroupTextsPreviewResponse = {
  previewOnly: true,
  asOf: '2026-11-23',
  selections: [
    { mode: 'enrollment', weekdays: ['wed', 'thu'], classIds: ['recDemoYGYBUDbDJt', 'recDemoSbJZjPVnAv'], dates: [] },
  ],
  counts: {
    families: 3,
    staff: 0,
    staffCopyTotal: 0,
    totalTexts: 3,
    excluded: 2,
    candidates: 5,
    byReason: { placeholder: 1, 'no-phone': 1, 'bad-phone': 0, duplicate: 0, 'no-guardian': 0, 'not-enrolled': 0, 'opted-out': 0 },
    summary: '3 families + 0 staff = 3 texts',
  },
  recipients: [
    {
      id: 'r-1',
      guardianName: 'Example Alpha Guardian',
      guardianFirstName: 'Alpha',
      studentFirstNames: ['Kai', 'Lani'],
      maskedPhone: '***-0101',
      staffCopy: false,
      reasons: [{ source: 'enrollment', classId: 'recDemoYGYBUDbDJt', classLabel: 'Wed 4:00pm Example Big Kids', date: null, studentFirstName: 'Kai', label: 'Enrolled · Wed 4:00pm Example Big Kids' }],
    },
    {
      id: 'r-2',
      guardianName: 'Example Bravo Guardian',
      guardianFirstName: 'Bravo',
      studentFirstNames: ['Milo'],
      maskedPhone: '***-0102',
      staffCopy: false,
      reasons: [{ source: 'dated', classId: 'recDemoYGYBUDbDJt', classLabel: 'Wed 4:00pm Example Big Kids', date: '2026-11-25', studentFirstName: 'Milo', label: 'Coming on 2026-11-25 · Wed 4:00pm Example Big Kids' }],
    },
    {
      id: 'r-3',
      guardianName: 'Example Charlie Guardian',
      guardianFirstName: 'Charlie',
      studentFirstNames: ['Nani'],
      maskedPhone: '***-0103',
      staffCopy: false,
      reasons: [{ source: 'enrollment', classId: 'recDemoSbJZjPVnAv', classLabel: 'Thu 4:00pm Example Big Kids', date: null, studentFirstName: 'Nani', label: 'Enrolled · Thu 4:00pm Example Big Kids' }],
    },
  ],
  staffCopy: {
    available: false,
    included: false,
    note: 'Staff copy: not available yet',
    recipients: [],
  },
  exclusions: [
    { code: 'placeholder', reasonLabel: 'Placeholder student', name: 'Placeholder', studentId: 'recDemoADzdQshCgM', contactId: null },
    { code: 'no-phone', reasonLabel: 'No phone number', name: 'Example No Phone Guardian', studentId: 'recS99', contactId: 'recG99' },
  ],
  corrections: [
    { contactId: 'recG99', name: 'Example No Phone Guardian', suggestedEmail: 'example@example.invalid', emailMoved: true },
  ],
};

function makeSavedList(overrides: Partial<GroupTextsListDetail> = {}): GroupTextsListDetail {
  return {
    id: 'gt-fixture-000001',
    planId: 'contact-list-v1-abc',
    state: 'previewed',
    title: 'Thanksgiving notice',
    asOf: '2026-11-23',
    createdAt: '2026-11-23T22:00:00.000Z',
    updatedAt: '2026-11-23T22:00:00.000Z',
    createdBy: { key: 'renee', first: 'Example Renee' },
    selections: samplePreview.selections,
    includeStaff: true,
    message: { template: 'Aloha {guardian}! Reminder: ON Wednesday, Nov 25.', referencedDates: ['2026-11-25'] },
    warnings: [],
    counts: samplePreview.counts,
    recipients: samplePreview.recipients,
    staffCopy: { available: true, included: true, note: null, recipients: [], missingPhone: [] },
    exclusions: samplePreview.exclusions,
    corrections: samplePreview.corrections,
    approval: null,
    dryRun: null,
    ...overrides,
  };
}

let host: HTMLDivElement;

function dialog(): HTMLElement | null {
  return document.body.querySelector<HTMLElement>('.mima-admin-overlay');
}

function setupAdminSession() {
  const expiresAt = Date.now() + 60_000;
  deviceSession.value = { role: 'device', token: 'device-session', expiresAt } as never;
  elevation.value = { role: 'coach', token: 'coach-session', expiresAt } as never;
  reviewerSession.value = {
    token: 'personal-session',
    expiresAt,
    reviewer: { key: 'renee', head: false, first: 'Renee' },
  } as never;
  officeStatus.value = { adminApp: true, adminOffice: true } as never;
}

beforeEach(() => {
  clearAdminResourceCache();
  host = document.createElement('div');
  document.body.append(host);
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => render(null, host));
  host.remove();
  officeStatus.value = null;
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
});

describe('Sidebar wiring for Group texts (preview)', () => {
  it('shows "Group texts (preview)" at item 5 only when enabled and keeps every list <= 7', () => {
    const offTree = buildAdminSidebarTree({
      canViewAdminDoToday: true,
      showMassSmsPlaceholder: true,
      groupTextsEnabled: false,
    });
    expect(offTree.map((n) => n.label)).toContain('Send mass SMS');
    expect(offTree.map((n) => n.label)).not.toContain('Group texts (preview)');
    expect(validateSidebarNestingLimit(offTree, MAX_SIDEBAR_OPTIONS_PER_LIST)).toEqual([]);

    const defaultOffTree = buildAdminSidebarTree({ canViewAdminDoToday: true });
    expect(defaultOffTree.map((n) => n.label)).not.toContain('Group texts (preview)');
    expect(defaultOffTree.map((n) => n.label)).not.toContain('Send mass SMS');

    const onTree = buildAdminSidebarTree({
      canViewAdminDoToday: true,
      showMassSmsPlaceholder: true,
      groupTextsEnabled: true,
      trendsEnabled: true,
      contactsEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      officeEnabled: true,
      doTodayEnabled: true,
    });
    expect(onTree.map((n) => n.label)).toEqual([
      'Actions needed',
      'Enrollments',
      'Memberships',
      'Students',
      'Group texts (preview)',
      'More',
    ]);
    expect(onTree[4]).toMatchObject({ kind: 'destination', destination: 'group-texts', label: 'Group texts (preview)' });
    expect(validateSidebarNestingLimit(onTree, MAX_SIDEBAR_OPTIONS_PER_LIST)).toEqual([]);
  });

  it('opens the Group texts (preview) screen from AdminSidebar inside AdminApp when enabled', async () => {
    setupAdminSession();
    adminRequest.mockImplementation(async (path) => {
      if (path === 'access') return { authorized: true, coaches: [{ key: 'renee', first: 'Renee' }] } as never;
      if (path === 'admin-sidebar/status') return { enabled: true, canViewAdminDoToday: true } as never;
      if (path === 'group-texts/status') return { enabled: true, approveEnabled: false } as never;
      if (path === 'group-texts/options') return sampleOptions as never;
      if (path.startsWith('group-texts/preview?')) return samplePreview as never;
      if (path.endsWith('/status')) return { enabled: false } as never;
      if (path === 'classes?view=summary' || path === 'classes?view=rosters') return [] as never;
      return {} as never;
    });

    await act(async () => render(<AdminApp coachToken="coach-session" adminToken={null} onClose={vi.fn()} />, host));
    await vi.waitFor(() =>
      expect(dialog()?.querySelector<HTMLButtonElement>('button[data-sidebar-destination="group-texts"]')).not.toBeNull(),
    );

    const navBtn = dialog()!.querySelector<HTMLButtonElement>('button[data-sidebar-destination="group-texts"]')!;
    expect(navBtn.textContent).toContain('Group texts (preview)');
    await act(async () => navBtn.click());
    await vi.waitFor(() => expect(dialog()?.querySelector('[data-testid="group-texts-screen"]')).not.toBeNull());
    expect(dialog()?.textContent).toContain("Preview only. Sending isn't turned on yet.");
  });
});

describe('GroupTexts four-step read-only preview UI (approveEnabled = false)', () => {
  beforeEach(() => {
    adminRequest.mockImplementation(async (path) => {
      if (path === 'group-texts/status') return { enabled: true, approveEnabled: false } as never;
      if (path === 'group-texts/options') return sampleOptions as never;
      if (path.startsWith('group-texts/preview?')) return samplePreview as never;
      return {} as never;
    });
  });

  it('renders all four steps, builds a preview, renders 3 first-name sample texts, checks dates/segments, and has NO send or approve control when approve flag is off', async () => {
    await act(async () => render(<GroupTexts session={session} onUnauthorized={onUnauthorized} />, host));
    await vi.waitFor(() => expect(host.querySelector('#gt-step-who')).not.toBeNull());

    expect(host.querySelector('[data-testid="gt-staff-unavailable"]')?.textContent).toContain('Staff copy: not available yet');

    const wedBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Wed')!;
    const thuBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Thu')!;
    await act(async () => { wedBtn.click(); thuBtn.click(); });

    await vi.waitFor(() =>
      expect(host.querySelector('[data-testid="gt-count-line"]')?.textContent).toBe('3 families + 0 staff = 3 texts'),
    );

    expect(host.querySelector('[data-testid="gt-exclusions-list"]')?.textContent).toContain('Placeholder student');
    expect(host.querySelector('[data-testid="gt-exclusions-list"]')?.textContent).toContain('No phone number');
    expect(host.querySelector('[data-testid="gt-corrections-list"]')?.textContent).toContain('example@example.invalid');

    const textarea = host.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message text"]')!;
    const msg = 'Aloha {guardian}! Reminder for {student}: classes ON Wednesday, Nov 25, OFF Wednesday, Nov 26, past 2026-11-20.';
    await act(async () => {
      textarea.value = msg;
      textarea.dispatchEvent(new Event('input', { bubbles: true }));
    });

    expect(host.querySelector('[data-testid="gt-sms-counter"]')?.textContent).toContain('1 SMS segment (GSM-7)');
    expect(host.querySelector('[data-testid="gt-weekday-checks"]')?.textContent).toContain('Wednesday, Nov 25 ✓');
    expect(host.querySelector('[data-testid="gt-weekday-checks"]')?.textContent).toContain('Weekday mismatch: Wednesday, Nov 26 is a Thursday');
    expect(host.querySelector('[data-testid="gt-message-warnings"]')?.textContent).toContain('Date is in the past: 2026-11-20');

    const samples = host.querySelectorAll('[data-testid="gt-samples"] article');
    expect(samples).toHaveLength(3);
    expect(samples[0].textContent).toContain('Aloha Alpha! Reminder for Kai, Lani:');
    expect(samples[0].textContent).toContain('***-0101');
    expect(samples[0].textContent).not.toContain('Guardian');

    expect(host.querySelector('[data-testid="gt-recipients-list"]')?.textContent).toContain('Enrolled · Wed 4:00pm Example Big Kids');
    expect(host.querySelector('[data-testid="gt-recipients-list"]')?.textContent).toContain('***-0102');

    // Hard safety when approveEnabled is false: NO send/approve/PIN controls
    const buttons = [...host.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim().toLowerCase());
    expect(buttons.some((label) => /\b(send|approve|pin|confirm send|text now)\b/.test(label))).toBe(false);
    expect(host.querySelectorAll('a[href^="sms:"], a[href^="tel:"], a[href^="mailto:"], input[type="password"]')).toHaveLength(0);
    expect(host.textContent).toContain("Preview only. Sending isn't turned on yet.");
  });

  it('supports adding a second "Coming on a date" group with booking kind chips', async () => {
    await act(async () => render(<GroupTexts session={session} onUnauthorized={onUnauthorized} />, host));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-add-group"]')).not.toBeNull());

    const wedBtn = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="gt-group-0"] button')].find((b) => b.textContent === 'Wed')!;
    await act(async () => wedBtn.click());

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="gt-add-group"]')!.click());
    const group1 = host.querySelector('[data-testid="gt-group-1"]')!;
    const datedBtn = [...group1.querySelectorAll('button')].find((b) => b.textContent === 'Coming on a date')!;
    await act(async () => datedBtn.click());

    const dateInput = group1.querySelector<HTMLInputElement>('input[type="date"]')!;
    await act(async () => {
      dateInput.value = '2026-11-25';
      dateInput.dispatchEvent(new Event('input', { bubbles: true }));
      dateInput.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const regularsBtn = [...group1.querySelectorAll('button')].find((b) => b.textContent === 'Regulars')!;
    await act(async () => regularsBtn.click());

    await vi.waitFor(() => {
      const previewCalls = adminRequest.mock.calls.map(([p]) => String(p)).filter((p) => p.startsWith('group-texts/preview?'));
      expect(previewCalls.some((p) => p.includes('selections=') && p.includes('2026-11-25'))).toBe(true);
    });
  });

  it('hides cleanly when disabled, retries 503, and calls onUnauthorized on 403', async () => {
    adminRequest.mockResolvedValue({ enabled: false, approveEnabled: false } as never);
    await act(async () => render(<GroupTexts session={session} onUnauthorized={onUnauthorized} />, host));
    await vi.waitFor(() => expect(host.textContent).toBe(''));
    expect(adminRequest).toHaveBeenCalledTimes(1);

    await act(async () => render(null, host));
    clearAdminResourceCache();
    let failed = false;
    adminRequest.mockImplementation(async (path) => {
      if (!failed && path === 'group-texts/options') { failed = true; throw new AdminRequestError(503); }
      return path.endsWith('/status') ? { enabled: true, approveEnabled: false } : sampleOptions;
    });
    await act(async () => render(<GroupTexts session={session} onUnauthorized={onUnauthorized} />, host));
    await vi.waitFor(() => expect(host.querySelector('[aria-label="Retry group texts"]')).not.toBeNull());
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Retry group texts"]')!.click());
    await vi.waitFor(() => expect(host.querySelector('#gt-step-who')).not.toBeNull());

    await act(async () => render(null, host));
    clearAdminResourceCache();
    adminRequest.mockRejectedValue(new AdminRequestError(403));
    await act(async () => render(<GroupTexts session={{ ...session, personalToken: 'other' }} onUnauthorized={onUnauthorized} />, host));
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
  });
});

describe('GroupTexts Step 2 UI: Save, Approve (PIN + count), rebuild change notice, Dry run, Sent lists tab', () => {
  const optionsWithStaff: GroupTextsOptionsResponse = {
    ...sampleOptions,
    staffCopyAvailable: true,
    staffCopyNote: '1 active staff has no phone on file and is excluded.',
    staffMissingPhone: [{ id: 'staff:renee', name: 'Example Renee', role: 'staff', note: 'No phone on file' }],
    optOutFieldConfigured: true,
  };
  const previewWithStaff: GroupTextsPreviewResponse = {
    ...samplePreview,
    staffCopy: {
      available: true,
      included: true,
      note: '1 active staff has no phone on file and is excluded.',
      recipients: [
        {
          id: 'r-staff-1',
          guardianName: 'Example Gabe',
          guardianFirstName: 'Gabe',
          studentFirstNames: [],
          maskedPhone: '***-0199',
          staffCopy: true,
          alsoFamily: false,
          reasons: [{ source: 'staff', classId: null, classLabel: null, date: null, studentFirstName: null, label: 'Staff copy' }],
        },
      ],
      missingPhone: [{ id: 'staff:renee', name: 'Example Renee', role: 'staff', note: 'No phone on file' }],
    },
  };

  it('shows staff without phone as excluded, saves list, handles rebuild change, approves with PIN + count, runs dry run, and renders Sent lists tab', async () => {
    const savedPreviewed = makeSavedList();
    const rebuiltList = makeSavedList({
      counts: { ...samplePreview.counts, totalTexts: 4, families: 4, summary: '4 families + 0 staff = 4 texts' },
    });
    const approvedList = makeSavedList({
      state: 'approved',
      counts: rebuiltList.counts,
      approval: { role: 'renee', byKey: 'renee', byFirst: 'Example Renee', approvedAt: '2026-11-23T22:05:00.000Z', confirmedCount: 4 },
    });
    const dryRunDoneList = makeSavedList({
      state: 'dry-run-done',
      counts: rebuiltList.counts,
      approval: approvedList.approval,
      dryRun: {
        ranAt: '2026-11-23T22:06:00.000Z',
        byKey: 'renee',
        byFirst: 'Example Renee',
        totalTexts: 1,
        entries: [{
          id: 'r-1',
          guardianName: 'Example Alpha Guardian',
          guardianFirstName: 'Alpha',
          studentFirstNames: ['Kai'],
          maskedPhone: '***-0101',
          staffCopy: false,
          alsoFamily: false,
          status: 'dry-run',
          statusLabel: 'dry run: would send',
          steps: ['queued', 'dry run: would send'],
          renderedText: 'Aloha Example Alpha Guardian! Reminder: ON Wednesday, Nov 25.',
          reasons: [],
        }],
      },
    });
    const savedSummaries: GroupTextsListSummary[] = [
      {
        id: dryRunDoneList.id,
        planId: dryRunDoneList.planId,
        state: 'dry-run-done',
        title: 'Thanksgiving notice',
        asOf: '2026-11-23',
        createdAt: dryRunDoneList.createdAt,
        updatedAt: dryRunDoneList.updatedAt,
        createdBy: dryRunDoneList.createdBy,
        messagePreview: 'Aloha {guardian}! Reminder: ON Wednesday, Nov 25.',
        counts: dryRunDoneList.counts,
        approval: dryRunDoneList.approval,
        dryRunAt: dryRunDoneList.dryRun!.ranAt,
      },
    ];

    adminRequest.mockImplementation(async (path) => {
      if (path === 'group-texts/status') return { enabled: true, approveEnabled: true } as never;
      if (path === 'group-texts/options') return optionsWithStaff as never;
      if (path.startsWith('group-texts/preview?')) return previewWithStaff as never;
      if (path === 'group-texts/lists') return { lists: savedSummaries } as never;
      if (path === `group-texts/list/${dryRunDoneList.id}`) return { list: dryRunDoneList } as never;
      return {} as never;
    });

    await act(async () => render(<GroupTexts session={session} onUnauthorized={onUnauthorized} />, host));
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-tab-sent-lists"]')).not.toBeNull());
    expect(host.textContent).toContain('Sending turns on in a later release.');

    // Select Wed to trigger preview
    const wedBtn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Wed')!;
    await act(async () => wedBtn.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-staff-missing-phone"]')).not.toBeNull());
    expect(host.querySelector('[data-testid="gt-staff-missing-phone"]')?.textContent).toContain('Example Renee');
    expect(host.querySelector('[data-testid="gt-staff-missing-phone"]')?.textContent).toContain('No phone on file (excluded)');

    // Save list
    submitAction.mockResolvedValueOnce({ list: savedPreviewed });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="gt-save-list-btn"]')!.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-approve-form"]')).not.toBeNull());

    // First approve attempt returns 409 list_changed ("1 new since preview")
    submitAction.mockRejectedValueOnce(new GroupTextsActionError(409, 'list_changed', {
      error: 'list_changed',
      changed: true,
      addedCount: 1,
      removedCount: 0,
      message: '1 new since preview',
      added: [{
        guardianName: 'Example Late Guardian',
        maskedPhone: '***-0198',
        studentFirstNames: ['Late'],
        staffCopy: false,
        reasons: [{ source: 'dated', classId: 'recDemoYGYBUDbDJt', classLabel: 'Wed 4:00pm Example Big Kids', date: '2026-11-25', studentFirstName: 'Late', label: 'Coming on 2026-11-25 · Wed 4:00pm Example Big Kids' }],
      }],
      removed: [],
      list: rebuiltList,
    }));

    const countInput = host.querySelector<HTMLInputElement>('input[aria-label="Confirm exact text count"]')!;
    const pinInput = host.querySelector<HTMLInputElement>('input[aria-label="Your personal PIN"]')!;
    await act(async () => {
      countInput.value = '3';
      countInput.dispatchEvent(new Event('input', { bubbles: true }));
      pinInput.value = '7391';
      pinInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLFormElement>('[data-testid="gt-approve-form"]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-rebuild-changed"]')).not.toBeNull());
    expect(host.querySelector('[data-testid="gt-rebuild-changed"]')?.textContent).toContain('1 new since preview');
    expect(host.querySelector('[data-testid="gt-rebuild-changed"]')?.textContent).toContain('Example Late Guardian');

    // Second approve attempt with updated count 4 succeeds
    submitAction.mockResolvedValueOnce({ list: approvedList });
    await act(async () => {
      countInput.value = '4';
      countInput.dispatchEvent(new Event('input', { bubbles: true }));
      pinInput.value = '7391';
      pinInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLFormElement>('[data-testid="gt-approve-form"]')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-dry-run-btn"]')).not.toBeNull());

    // Run dry run -> displays per-recipient log
    submitAction.mockResolvedValueOnce({ list: dryRunDoneList });
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="gt-dry-run-btn"]')!.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-dry-run-log"]')).not.toBeNull());
    expect(host.querySelector('[data-testid="gt-dry-run-log"]')?.textContent).toContain('queued → dry run: would send');
    expect(host.querySelector('[data-testid="gt-dry-run-log"]')?.textContent).toContain('***-0101');
    expect(host.querySelector('[data-testid="gt-dry-run-log"]')?.textContent).toContain('Aloha Example Alpha Guardian!');

    // Never a real "Send now" button
    const buttonLabels = [...host.querySelectorAll('button')].map((b) => (b.textContent ?? '').trim().toLowerCase());
    expect(buttonLabels.some((l) => /\b(send now|send texts|text now)\b/.test(l))).toBe(false);

    // Switch to "Sent lists" tab and open saved list detail
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="gt-tab-sent-lists"]')!.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-saved-lists"]')).not.toBeNull());
    expect(host.querySelector('[data-testid="gt-saved-lists"]')?.textContent).toContain('Dry-run done');
    await act(async () => host.querySelector<HTMLButtonElement>(`[data-testid="gt-open-list-${dryRunDoneList.id}"]`)!.click());
    await vi.waitFor(() => expect(host.querySelector('[data-testid="gt-selected-list-detail"] [data-testid="gt-dry-run-log"]')).not.toBeNull());
  });

  it('has zero Quo, Twilio, /api/sms, or send-function calls in Group Texts UI source files', () => {
    for (const file of ['src/admin/GroupTexts.tsx', 'src/admin/useGroupTexts.ts', 'src/admin/groupTextsApi.ts', 'src/admin/groupTextsTypes.ts']) {
      const src = readFileSync(file, 'utf8');
      expect(src).not.toMatch(/\/api\/sms|openphone|twilio|\bquo\b|sendSms|reviewSend|sendOwnerApprovals|mailto:|sms:|tel:/i);
    }
    expect(smsSegmentInfo('Hello').segments).toBe(1);
    expect(smsSegmentInfo('Hello 👋').encoding).toBe('Unicode');
    expect(checkWeekdayDateMatches('Wednesday, Nov 25 and Thursday, Nov 26', '2026-11-23')).toEqual([
      { matchedText: 'Wednesday, Nov 25', claimedDay: 'Wednesday', actualDay: 'Wednesday', isoDate: '2026-11-25', matches: true },
      { matchedText: 'Thursday, Nov 26', claimedDay: 'Thursday', actualDay: 'Thursday', isoDate: '2026-11-26', matches: true },
    ]);
  });
});
