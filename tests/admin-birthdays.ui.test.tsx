/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { Birthdays } from '../src/admin/Birthdays';
import { AdminRequestError, requestAdmin } from '../src/admin/api';
import { downloadCsv } from '../src/ui/OfficePrint';
import { birthdaysCsv } from '../src/admin/birthdaysCsv';
import { birthdayLabel, filterBirthdays } from '../src/admin/birthdaysTypes';
import { birthdayReport } from './admin-birthdays.fixture';

vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(),
  AdminRequestError: class extends Error { constructor(readonly status: number) { super('Request failed'); } } }));
vi.mock('../src/ui/OfficePrint', () => ({ downloadCsv: vi.fn() }));
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };
const onSelect = vi.fn(), onUnauthorized = vi.fn();
let root: HTMLDivElement;
function show(nextSession = session) {
  act(() => render(<Birthdays session={nextSession} onSelect={onSelect} onUnauthorized={onUnauthorized} />, root));
}
async function loaded(count = '3 birthdays') {
  await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe(count));
}
function button(name: string) { return [...root.querySelectorAll('button')].find((el) => el.textContent === name)!; }
function select(label: string, value: string) {
  const element = root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  expect(element.closest('label')).toBeTruthy();
  act(() => { element.value = value; element.dispatchEvent(new Event('change', { bubbles: true })); });
}
beforeEach(() => {
    clearAdminResourceCache(); // v1.14.47: Office reads are cached for the session
  root = document.createElement('div'); document.body.append(root); vi.clearAllMocks();
  vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true } : birthdayReport());
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe('Birthdays screen', () => {
  it('shows date groups, badges, month/day, turning age, days until, current classes and missing totals', async () => {
    show(); await loaded();
    expect([...root.querySelectorAll('h3')].map((el) => el.textContent)).toEqual(['November 18', 'November 22', 'December 18']);
    expect(root.querySelectorAll('.mima-admin-birthdays-badges .mima-admin-chip')).toHaveLength(3);
    expect(root.textContent).toContain('Birthday November 18 · Turning 8 · Today');
    expect(root.textContent).toContain('In 30 days'); expect(root.textContent).toContain('Class not recorded.');
    expect(root.querySelector('[aria-label="All current students totals"]')?.textContent)
      .toBe('Today1This week2Upcoming birthdays3No birthday on file2');
    expect(vi.mocked(requestAdmin).mock.calls.map(([path]) => path)).toEqual(['birthdays/status', 'birthdays']);
    expect(root.querySelectorAll('form, input, a[href^="tel:"], a[href^="sms:"], a[href^="mailto:"]')).toHaveLength(0);
    expect(root.textContent).not.toMatch(/2018|2016|DOB:/);
  });
  it('combines class/day on the same class, keeps all current classes, and uses the existing student jump', async () => {
    show(); await loaded(); select('Day', 'Monday'); await loaded('1 birthday');
    expect(root.textContent).toContain('Tuesday · 3:10 PM');
    act(() => button('Sample Alpha').click()); expect(onSelect).toHaveBeenCalledWith({ id: 'fixture-alpha', name: 'Sample Alpha' });
    select('Class', 'fixture-tuesday'); await loaded('0 birthdays');
    expect(button('Download CSV').disabled).toBe(true);
    select('Day', 'Tuesday'); await loaded('2 birthdays');
    expect(root.querySelector('[aria-label="All current students totals"]')?.textContent).toContain('Upcoming birthdays3');
  });
  it('exports exactly the visible students with month/day and no birth year or session data', async () => {
    show(); await loaded(); select('Day', 'Monday');
    const report = birthdayReport(), dates = filterBirthdays(report.dates, { classId: '', day: 'Monday' });
    act(() => button('Download CSV').click());
    const csv = birthdaysCsv(report, dates);
    expect(downloadCsv).toHaveBeenCalledWith('birthdays-2026-11-18.csv', csv);
    expect(csv).toContain('Sample Alpha'); expect(csv).toContain('11-18'); expect(csv).toContain('Monday / 4:00 PM');
    for (const value of ['Sample Bravo', 'Sample Charlie', '2018', 'fixture-personal', 'fixture-coach']) expect(csv).not.toContain(value);
    expect(csv.startsWith('\uFEFF')).toBe(true); expect(csv).toContain('\r\n');
  });
  it('neutralizes formulas in names and class descriptions and quotes commas/newlines/double quotes', () => {
    for (const value of ['=SUM(1,2)', '+cmd', '-cmd', '@cmd', '\tcmd', '\rcmd', '  =SUM(1,2)', '\n@cmd']) {
      const report = birthdayReport(); report.dates[0].students[0].studentName = value;
      report.dates[0].students[0].classes[0].day = value;
      report.dates[0].students[0].classes[0].name = 'Class, "Quoted"';
      const csv = birthdaysCsv(report, [report.dates[0]]);
      expect(csv).toContain("'" + value.replace(/"/g, '""')); expect(csv).toContain('Class, ""Quoted""');
    }
  });
  it('handles empty windows and no filter matches with a disabled export', async () => {
    const report = birthdayReport(); report.dates = []; report.totals.upcoming = 0;
    vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true } : report);
    show(); await loaded('0 birthdays');
    expect(root.textContent).toContain('No birthdays match this window and these filters.');
    expect(button('Download CSV').disabled).toBe(true);
  });
  it('hides the disabled feature without a report request', async () => {
    vi.mocked(requestAdmin).mockResolvedValue({ enabled: false }); show();
    await vi.waitFor(() => expect(root.textContent).toBe('')); expect(requestAdmin).toHaveBeenCalledTimes(1);
  });
  it.each(['status', 'report'])('retries a failed %s', async (stage) => {
    let failed = false;
    vi.mocked(requestAdmin).mockImplementation(async (path) => {
      if (!failed && (stage === 'status' ? path.endsWith('/status') : !path.endsWith('/status'))) {
        failed = true; throw new AdminRequestError(503);
      }
      return path.endsWith('/status') ? { enabled: true } : birthdayReport();
    });
    show(); await vi.waitFor(() => expect(root.querySelector('[aria-label="Retry birthdays"]')).not.toBeNull());
    act(() => root.querySelector<HTMLButtonElement>('[aria-label="Retry birthdays"]')!.click());
    await loaded(); expect(onUnauthorized).not.toHaveBeenCalled();
  });
  it('shows loading while status is unresolved', () => {
    vi.mocked(requestAdmin).mockImplementation(() => new Promise(() => {})); show();
    expect(root.querySelector('[aria-label="Loading birthdays"]')).not.toBeNull(); expect(root.querySelector('h4')).toBeNull();
  });
  it.each([401, 403])('returns %s from either stage to the gate without rows', async (status) => {
    for (const stage of ['status', 'report']) {
      vi.mocked(requestAdmin).mockImplementation(async (path) => {
        if (stage === 'status' || !path.endsWith('/status')) throw new AdminRequestError(status);
        return { enabled: true };
      });
      show({ ...session, personalToken: stage });
      await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled());
      expect(root.querySelector('h4')).toBeNull();
      onUnauthorized.mockClear();
    }
  });
  it('retains filters through refresh and clears rows on session expiry or disabled status', async () => {
    show(); await loaded(); select('Day', 'Monday'); act(() => button('Refresh').click()); await loaded('1 birthday');
    vi.mocked(requestAdmin).mockRejectedValue(new AdminRequestError(403)); act(() => button('Refresh').click());
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalled()); expect(root.querySelector('h4')).toBeNull();
    vi.mocked(requestAdmin).mockResolvedValue({ enabled: false }); act(() => button('Refresh').click());
    await vi.waitFor(() => expect(root.textContent).toBe(''));
  });
  it('filters without mutating the report and formats leap day without a birth year', () => {
    const report = birthdayReport(), original = JSON.stringify(report);
    expect(filterBirthdays(report.dates, { day: 'Monday', classId: 'fixture-tuesday' })).toEqual([]);
    expect(JSON.stringify(report)).toBe(original); expect(birthdayLabel('02-29')).toBe('February 29');
  });
});
