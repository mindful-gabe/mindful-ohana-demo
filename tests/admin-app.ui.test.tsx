/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import AdminApp from '../src/admin/AdminApp';
import { requestAdmin } from '../src/admin/api';
import { AdminAppHost, openAdminApp } from '../src/ui/AdminAppHook';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { deviceSession, elevation } from '../src/state/store';
import type { AdminBilling, AdminClass, AdminStudent } from '../src/admin/types';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error { constructor(readonly status: number) { super(); } },
}));

const adminRequest = vi.mocked(requestAdmin);
const enrollment = {
  id: 'enrollment1', studentId: 'student1', classId: 'class1', className: 'Monday Minis',
  status: 'Enrolled!', firstDay: '2024-03-01', lastDay: null,
};
const membership = {
  id: 'membership1', name: 'Minis plan', status: 'Active', monthlyRate: 125, billingSystem: 'Spark', enrollments: [enrollment],
};
const classes: AdminClass[] = [{
  id: 'class1', name: 'Monday Minis', code: 'ID_01', status: 'Active: Current', capacity: 8, filled: 6, available: 2,
  square: { status: 'checked', available: 1 },
  enrollments: [{ ...enrollment, studentName: 'Test Learner', rate: { percent: 50, attended: 2, possible: 4 } }],
}];
const billing: AdminBilling = { students: [{ id: 'student1', name: 'Test Learner', memberships: [membership] }] };
const student: AdminStudent = {
  id: 'student1', name: 'Test Learner', first: 'Test', last: 'Learner', age: 8, rank: 'White belt', status: 'Active student',
  enrollments: [enrollment], memberships: [membership],
  sessions: [
    { date: '2026-03-03', classId: 'class1', className: 'Monday Minis', enrollmentIds: [enrollment.id] },
    { date: '2024-03-04', classId: 'class1', className: 'Monday Minis', enrollmentIds: [enrollment.id] },
  ],
};
let host: HTMLDivElement;
const coachToken = 'coach-session';
const personalToken = 'personal-session';
const dialog = () => document.body.querySelector<HTMLElement>('.mima-admin-overlay');

beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  const expiresAt = Date.now() + 60_000;
  deviceSession.value = { role: 'device', token: 'device-session', expiresAt } as never;
  elevation.value = { role: 'coach', token: coachToken, expiresAt } as never;
  reviewerSession.value = { token: personalToken, expiresAt, reviewer: { key: 'gabe', head: true, first: 'Gabe' } } as never;
  officeStatus.value = { adminApp: true } as never;
  adminRequest.mockImplementation(async (path) => {
    if (path === 'access') return { authorized: true, coaches: [{ key: 'gabe', first: 'Gabe' }] } as never;
    if (path === 'classes?view=summary') return [{ ...classes[0], filled: 8, available: 0 }] as never;
    if (path === 'classes?view=rosters') return classes as never;
    if (path === 'square') return { ID_01: classes[0].square } as never;
    if (path === 'billing') return billing as never;
    return student as never;
  });
});

afterEach(async () => {
  await act(async () => {
    dialog()?.querySelector<HTMLButtonElement>('.mima-admin-close')?.click();
    render(null, host);
  });
  host.remove();
  officeStatus.value = null;
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
  vi.resetAllMocks();
});

async function click(label: string) {
  const button = await vi.waitFor(() => {
    const match = Array.from(dialog()?.querySelectorAll('button') ?? []).find((node) => (node.getAttribute('aria-label') ?? node.textContent) === label);
    expect(match).toBeDefined();
    return match;
  });
  await act(async () => button?.click());
}

it('opens through the actual lazy hook, flags a Square mismatch, and loads billing with coverage', async () => {
  await act(async () => {
    render(<AdminAppHost />, host);
    await openAdminApp();
  });
  await vi.waitFor(() => expect(dialog()?.textContent).toContain('Out of sync Square has 1'));
  await vi.waitFor(() => expect(dialog()?.textContent).toContain('50%'));
  expect(dialog()?.textContent).toContain('2 of 4 sessions');
  expect(dialog()?.querySelector('.mima-admin-class-head')?.textContent).toMatch(/6\s*Enrolled/);
  expect(adminRequest.mock.calls.map(([path]) => path)).toEqual(['access', 'attendance-trends/status', 'admin-declutter/status', 'admin-sidebar/status', 'do-today/status', 'feature-flags/status', 'trials-waitlist/status', 'birthdays/status', 'rolling-attendance/status', 'group-texts/status', 'contacts/status', 'families/status', 'enrollment-actions/status', 'classes?view=summary', 'square', 'classes?view=rosters']);
  expect(adminRequest).toHaveBeenCalledWith('classes?view=summary', { coachToken, personalToken }, expect.anything());
  expect(document.querySelectorAll('.mima-admin-overlay')).toHaveLength(1);
  await click('Billing');
  await vi.waitFor(() => expect(dialog()?.textContent).toContain('$125.00 / month'));
  expect(dialog()?.textContent).toContain('Monday Minis · From Mar 1, 2024');
});

it('can browse previous years in a read-only student detail', async () => {
  await act(async () => render(<AdminApp coachToken={coachToken} adminToken={null} onClose={vi.fn()} />, host));
  await click('Test Learner');
  await click('Enrollments');
  await vi.waitFor(() => expect(dialog()?.textContent).toContain('2 attended'));
  await click('Attendance history');
  const year = dialog()!.querySelector('select')!;
  year.value = '2024';
  await act(async () => { year.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(dialog()!.querySelector('button[aria-label="Mar 4, 2024 · Monday Minis"]')).toBeTruthy();
  expect(dialog()!.querySelector('button[aria-label="Mar 3, 2026 · Monday Minis"]')).toBeNull();

  await click('Overview');
  expect(dialog()?.querySelector('form')).toBeNull();
  await click('Back to list');
  expect(dialog()?.textContent).toContain('Test Learner');
});

it('uses the Admin PIN hook props to open the personal identity gate before requesting data', async () => {
  const adminToken = 'shared-admin-session';
  elevation.value = { role: 'admin', token: adminToken, expiresAt: Date.now() + 60_000 } as never;
  reviewerSession.value = null;
  adminRequest.mockResolvedValueOnce({ authorized: false, coaches: [{ key: 'renee_v', first: 'Kelly' }] });
  await act(async () => render(<AdminApp coachToken={adminToken} adminToken={adminToken} onClose={vi.fn()} />, host));
  await vi.waitFor(() => expect(dialog()?.textContent).toContain('Choose your name and enter your personal coach PIN.'));
  expect(adminRequest).toHaveBeenCalledTimes(1);
  expect(adminRequest).toHaveBeenCalledWith('access', { coachToken: adminToken, personalToken: undefined }, expect.anything());
});


it('lets a coach browse student history without a name editor', async () => {
  adminRequest.mockResolvedValueOnce({ authorized: true, coaches: [{ key: 'milo', first: 'Milo' }] });
  await act(async () => render(<AdminApp coachToken={coachToken} adminToken={null} onClose={vi.fn()} />, host));
  await click('Test Learner');
  await vi.waitFor(() => expect(dialog()?.textContent).toContain('Memberships'));
  expect(dialog()?.textContent).not.toContain('Edit name');
});

it('shows an unresolved roster when reserved spots have no linked current enrollments', async () => {
  const regular = adminRequest.getMockImplementation()!;
  adminRequest.mockImplementation(async (path, ...args) => path === 'classes?view=rosters'
    ? [{ ...classes[0], filled: 8, available: 0, enrollments: [] }] as never
    : regular(path, ...args));
  await act(async () => render(<AdminApp coachToken={coachToken} adminToken={null} onClose={vi.fn()} />, host));
  await vi.waitFor(() => expect(dialog()?.textContent).toContain(
    'Airtable reports reserved spots, but no current enrollments are linked to this class.',
  ));
  expect(dialog()?.textContent).not.toContain('No current enrollments.');
});
