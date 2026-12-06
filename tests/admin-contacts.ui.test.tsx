/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { ContactsDirectory } from '../src/admin/ContactsDirectory';
import { requestAdmin, AdminRequestError } from '../src/admin/api';
import { downloadCsv } from '../src/ui/OfficePrint';
import { contactsCsv } from '../src/admin/contactsCsv';
import { contactId, contactsReport } from './admin-contacts.fixture';
vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(), AdminRequestError: class extends Error {
  constructor(readonly status: number) { super('Request failed'); }
} }));
vi.mock('../src/ui/OfficePrint', () => ({ downloadCsv: vi.fn() }));
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };
const onSelect = vi.fn(), onUnauthorized = vi.fn(), onGuardians = vi.fn();
let root: HTMLDivElement;
const button = (name: string) => [...root.querySelectorAll('button')].find((element) => element.textContent === name)!;
function show() { act(() => render(<ContactsDirectory session={session} onSelect={onSelect} onUnauthorized={onUnauthorized} onGuardians={onGuardians} />, root)); }
async function loaded(count = 4) { await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe(`${count} ${count === 1 ? 'student' : 'students'}`)); }
function select(label: string, value: string) {
  const element = [...root.querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))!.querySelector('select')!;
  act(() => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); });
}
function check(label: string) {
  const element = [...root.querySelectorAll('label')].find((item) => item.textContent === label)!.querySelector('input')!;
  act(() => { element.checked = !element.checked; element.dispatchEvent(new Event('change', { bubbles: true })); });
}
beforeEach(() => {
    clearAdminResourceCache(); // v1.14.47: Office reads are cached for the session
  vi.clearAllMocks(); root = document.createElement('div'); document.body.append(root);
  vi.mocked(requestAdmin).mockImplementation(async (path) => path === 'contacts/status' ? { enabled: true } : contactsReport(path.endsWith('=1')));
});
afterEach(() => { act(() => render(null, root)); root.remove(); });
describe('Contacts directory screen', () => {
  it.each([
    [0, '0 students'],
    [1, '1 student'],
    [2, '2 students'],
  ] as const)('renders the status for %i students', async (count, status) => {
    const data = contactsReport();
    data.students = data.students.slice(0, count);
    vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true } : data);
    show();
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe(status));
  });
  it('browses grouped students, filters day/class/status, jumps with enrollment and preserves filters', async () => {
    show(); await loaded();
    expect(root.querySelectorAll('.mima-admin-contacts-list > li')).toHaveLength(4);
    expect(root.textContent).toContain('Fixture Coach · Coach');
    select('Day', 'Tuesday'); await loaded(2); select('Class', contactId('t')); select('Status', 'Cancelling soon'); await loaded(1);
    act(() => button('Sample Bravo').click());
    expect(onSelect).toHaveBeenCalledWith({ id: contactId('b'), name: 'Sample Bravo', enrollmentId: contactId('C') });
    expect(root.querySelectorAll('.mima-admin-contacts-list > li')).toHaveLength(1);
    act(() => button('Find by name in Guardian directory').click()); expect(onGuardians).toHaveBeenCalledTimes(1);
  });
  it('filters missing info, includes trials on demand and resets a trial status when unchecked', async () => {
    show(); await loaded();
    check('Include trials'); await loaded(5);
    select('Status', 'Trial'); await loaded(1); expect(root.textContent).toContain('Guardian with no phone');
    check('Missing info only'); await loaded(1);
    check('Include trials'); await loaded(4);
    expect(root.textContent).not.toContain('Sample Trial');
    expect(vi.mocked(requestAdmin).mock.calls.some(([path]) => path === 'contacts?includeTrials=1')).toBe(true);
  });
  it('downloads filtered students and all staff, with guardians and safe CSV escaping', async () => {
    show(); await loaded(); select('Status', 'Switching soon'); await loaded(1);
    act(() => button('Download CSV').click());
    const csv = vi.mocked(downloadCsv).mock.calls[0][1];
    expect(csv).toContain('Sample Charlie'); expect(csv).toContain('No guardian linked'); expect(csv).toContain('Fixture Coach');
    expect(csv).not.toContain('Sample Alpha'); expect(csv).not.toContain('fixture-personal');
    const report = contactsReport(); report.students[0].studentName = '=SUM(1,2)';
    report.students[0].guardians[0].name = 'Fixture, "Quoted"\nGuardian';
    const all = contactsCsv(report, report.students);
    expect(all).toContain("'=SUM(1,2)"); expect(all).toContain('Fixture, ""Quoted""');
    expect(all).toContain('808-555-0101'); expect(all).toContain('alpha@example.com');
    expect(all.startsWith('\uFEFF')).toBe(true); expect(all.endsWith('\r\n')).toBe(true);
  });
  it('renders contacts as text without links or sending actions', async () => {
    show(); await loaded();
    expect(root.textContent).toContain('808-555-0101'); expect(root.textContent).toContain('alpha@example.com');
    expect(root.querySelector('a[href^="tel:"], a[href^="sms:"], a[href^="mailto:"]')).toBeNull();
    expect([...root.querySelectorAll('button')].some((item) => /^(send|call|text|email|message)\b/i.test(item.textContent ?? ''))).toBe(false);
    expect(root.querySelector('form')).toBeNull();
  });
  it('shows empty results while staff remains separate and exportable', async () => {
    show(); await loaded(); select('Day', 'Friday'); await loaded(0);
    expect(root.textContent).toContain('No students match these filters.');
    act(() => button('Download CSV').click());
    const csv = vi.mocked(downloadCsv).mock.calls[0][1]; expect(csv).toContain('Fixture Coach'); expect(csv).not.toContain('Sample Alpha');
  });
  it('hides all UI when disabled without a directory read', async () => {
    vi.mocked(requestAdmin).mockResolvedValue({ enabled: false }); show();
    await vi.waitFor(() => expect(requestAdmin).toHaveBeenCalledTimes(1)); expect(root.textContent).toBe('');
  });
  it('shows loading after the status check while the report is pending', async () => {
    vi.mocked(requestAdmin).mockImplementation(async (path) => path === 'contacts/status'
      ? { enabled: true } : new Promise(() => {}));
    show();
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Loading contacts directory"]')).not.toBeNull());
    expect(root.textContent).not.toContain('808-555-0101');
  });
  it('shows a loading state, a generic retry, and recovers', async () => {
    vi.mocked(requestAdmin).mockRejectedValueOnce(new Error('Sample Alpha 808-555-0101'));
    show(); await vi.waitFor(() => expect(root.querySelector('[aria-label="Retry contacts directory"]')).not.toBeNull());
    expect(root.textContent).not.toContain('808-555-0101');
    act(() => root.querySelector<HTMLButtonElement>('[aria-label="Retry contacts directory"]')!.click()); await loaded();
  });
  it('returns expired sessions to the existing gate and removes data on denial', async () => {
    show(); await loaded();
    vi.mocked(requestAdmin).mockRejectedValue(new AdminRequestError(403)); act(() => button('Refresh').click());
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
    expect(root.textContent).not.toContain('808-555-0101');
  });
});
