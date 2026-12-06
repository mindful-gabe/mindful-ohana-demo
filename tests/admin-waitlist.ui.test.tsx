/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { TrialsWaitlist } from '../src/admin/TrialsWaitlist';
import { AdminRequestError, requestAdmin } from '../src/admin/api';
import { downloadCsv } from '../src/ui/OfficePrint';
import { trialsWaitlistCsv } from '../src/admin/trialsWaitlistCsv';
import { filterTrialsWaitlist } from '../src/admin/trialsWaitlistTypes';
import { waitlistReport } from './admin-waitlist.fixture';

vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(),
  AdminRequestError: class extends Error { constructor(readonly status: number) { super('Request failed'); } } }));
vi.mock('../src/ui/OfficePrint', () => ({ downloadCsv: vi.fn() }));
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };
const onSelect = vi.fn(), onUnauthorized = vi.fn(), onContacts = vi.fn();
let root: HTMLDivElement;
function show() { act(() => render(<TrialsWaitlist session={session} onSelect={onSelect} onUnauthorized={onUnauthorized} onContacts={onContacts} />, root)); }
async function loaded() { await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('3 classes · 3 enrollments')); }
function button(name: string) { return [...root.querySelectorAll('button')].find((el) => el.textContent === name)!; }
function select(label: string, value: string) {
  const element = root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  expect(element).toBeTruthy();
  act(() => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); });
}
function ready(value: boolean) {
  const element = root.querySelector<HTMLInputElement>('input[aria-label="Ready to offer only"]')!;
  act(() => { element.checked = value; element.dispatchEvent(new Event('change', { bubbles: true })); });
}
beforeEach(() => {
    clearAdminResourceCache(); // v1.14.47: Office reads are cached for the session
  root = document.createElement('div'); document.body.append(root); vi.clearAllMocks();
  vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true } : waitlistReport());
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe('Trials & waitlist screen', () => {
  it.each([
    [0, '0 classes · 0 enrollments'],
    [1, '1 class · 1 enrollment'],
    [2, '2 classes · 2 enrollments'],
  ] as const)('renders the status for %i classes and enrollments', async (count, status) => {
    const data = waitlistReport();
    data.classes = data.classes.slice(0, count).map((entry) => ({ ...entry, enrollments: entry.enrollments.slice(0, 1) }));
    vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true } : data);
    show();
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe(status));
  });
  it('shows class counts, over capacity, missing ages, empty open classes, and longest waits first', async () => {
    show(); await loaded();
    expect([...root.querySelectorAll('li h4')].map((el) => el.textContent)).toEqual(['Sample Alpha', 'Sample Trial', 'Sample Bravo']);
    expect(root.textContent).toContain('-1 (over capacity)'); expect(root.textContent).toContain('Birth year-month2018-02');
    expect(root.textContent).toContain('AgeNot recorded'); expect(root.textContent).toContain('No trials or waitlisted enrollments in this class.');
    expect(root.querySelector('[aria-label="All classes totals"]')?.textContent).toBe('Trials this week1Waitlisted2Classes with open spots2');
    expect(vi.mocked(requestAdmin).mock.calls.map(([path]) => path)).toEqual(['trials-waitlist/status', 'trials-waitlist']);
    expect(root.querySelectorAll('form, a[href^="tel:"], a[href^="sms:"], a[href^="mailto:"]')).toHaveLength(0);
  });
  it('combines day/class/status/ready filters, opens the existing enrollment jump and the contacts callback', async () => {
    show(); await loaded(); select('Day', 'Monday'); select('Class', 'fixture-monday'); select('Status', 'Waitlisted'); ready(true);
    expect(root.querySelectorAll('li')).toHaveLength(1);
    act(() => button('Sample Alpha').click());
    expect(onSelect).toHaveBeenCalledWith({ id: 'fixture-alpha', name: 'Sample Alpha', enrollmentId: 'fixture-wait' });
    expect(root.querySelector('select[aria-label="Status"]')?.getAttribute('aria-label')).toBe('Status');
    expect(root.querySelectorAll('li')).toHaveLength(1);
    act(() => button('Contacts directory').click()); expect(onContacts).toHaveBeenCalledTimes(1);
    select('Status', 'Trial'); expect(root.querySelectorAll('li')).toHaveLength(1); expect(root.textContent).toContain('Sample Trial');
  });
  it('exports exactly the filtered classes/enrollments with formula-safe and quoted cells and no full DOB', async () => {
    show(); await loaded(); ready(true); select('Status', 'Waitlisted');
    const report = waitlistReport();
    const classes = filterTrialsWaitlist(report.classes, { classId: '', day: '', status: 'Waitlisted', readyOnly: true });
    act(() => button('Download CSV').click());
    expect(downloadCsv).toHaveBeenCalledWith('trials-waitlist-2026-11-22.csv', trialsWaitlistCsv(report, classes));
    const csv = trialsWaitlistCsv(report, classes);
    expect(csv).toContain('Sample Alpha'); expect(csv).not.toContain('Sample Bravo'); expect(csv).not.toContain('Sample Trial');
    for (const value of ['=SUM(1,2)', '+cmd', '-cmd', '@cmd', '\tcmd', '\rcmd', '  =SUM(1,2)', '\n@cmd']) {
      const changed = [{ ...classes[0], name: 'Class, "Quoted"', enrollments: [{ ...classes[0].enrollments[0], studentName: value }] }];
      const output = trialsWaitlistCsv(report, changed);
      expect(output).toContain("'" + value.replace(/"/g, '""')); expect(output).toContain('Class, ""Quoted""');
    }
    expect(csv.startsWith('\uFEFF')).toBe(true); expect(csv).toContain('\r\n');
    expect(csv).not.toContain('fixture-coach'); expect(csv).not.toContain('2018-02-03');
  });
  it('keeps empty classes exportable, and disables download when filters match nothing', async () => {
    show(); await loaded(); select('Class', 'fixture-empty');
    expect(button('Download CSV').disabled).toBe(false); act(() => button('Download CSV').click());
    expect(vi.mocked(downloadCsv).mock.calls[0][1]).toContain('Thursday 5 PM Open class');
    select('Status', 'Trial');
    expect(root.textContent).toContain('No classes or enrollments match these filters.'); expect(button('Download CSV').disabled).toBe(true);
  });
  it('hides disabled features and makes no report request', async () => {
    vi.mocked(requestAdmin).mockResolvedValue({ enabled: false }); show();
    await vi.waitFor(() => expect(root.textContent).toBe(''));
    expect(requestAdmin).toHaveBeenCalledTimes(1);
  });
  it.each(['status', 'report'])('retries a failed %s read', async (stage) => {
    let failed = false;
    vi.mocked(requestAdmin).mockImplementation(async (path) => {
      if (!failed && (stage === 'status' ? path.endsWith('/status') : !path.endsWith('/status'))) { failed = true; throw new AdminRequestError(503); }
      return path.endsWith('/status') ? { enabled: true } : waitlistReport();
    });
    show(); await vi.waitFor(() => expect(root.querySelector('[aria-label="Retry trials and waitlist"]')).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>('[aria-label="Retry trials and waitlist"]')!.click());
    await loaded(); expect(onUnauthorized).not.toHaveBeenCalled();
  });
  it('shows a loading state while status is unresolved', () => {
    vi.mocked(requestAdmin).mockImplementation(() => new Promise(() => {})); show();
    expect(root.querySelector('[aria-label="Loading trials and waitlist"]')).not.toBeNull(); expect(root.querySelector('li')).toBeNull();
  });
  it.each([401, 403])('returns %s to the Admin gate without rows', async (status) => {
    vi.mocked(requestAdmin).mockRejectedValueOnce(new AdminRequestError(status)); show();
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1)); expect(root.querySelector('li')).toBeNull();
  });
  it('clears old rows when refreshed sessions expire, and preserves filters across a successful refresh', async () => {
    show(); await loaded(); select('Day', 'Monday');
    act(() => button('Refresh').click());
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe('1 class · 2 enrollments'));
    vi.mocked(requestAdmin).mockRejectedValue(new AdminRequestError(403));
    act(() => button('Refresh').click());
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled()); expect(root.querySelector('li')).toBeNull();
  });
  it('sorts unknown waiting dates last without mutating the response', () => {
    const report = waitlistReport(); report.classes[1].enrollments[0].daysWaiting = null;
    const original = JSON.stringify(report);
    const result = filterTrialsWaitlist(report.classes, { classId: '', day: '', status: '', readyOnly: false });
    expect(result[0].enrollments.map((row) => row.studentName)).toEqual(['Sample Alpha', 'Sample Trial']);
    expect(JSON.stringify(report)).toBe(original);
  });
});
