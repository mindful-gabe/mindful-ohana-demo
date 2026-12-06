/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { AttendanceTrends } from '../src/admin/AttendanceTrends';
import { AdminRequestError, requestAdmin } from '../src/admin/api';
import { downloadCsv } from '../src/ui/OfficePrint';
import { attendanceTrendsCsv } from '../src/admin/attendanceTrendsCsv';
import { filterTrends, type AttendanceTrendsReport } from '../src/admin/attendanceTrendsTypes';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(), AdminRequestError: class extends Error { constructor(readonly status: number) { super('Request failed'); } },
}));
vi.mock('../src/ui/OfficePrint', () => ({ downloadCsv: vi.fn() }));

const window = { from: '2026-10-26', to: '2026-11-22', scheduled: 4, attended: 1, rate: 25 };
const metrics = { recent: window, previous: { ...window, from: '2026-09-28', to: '2026-10-25', attended: 4, rate: 100 },
  drop: 75, absenceStreak: 3, lastAttended: '2026-10-26', daysSinceLastAttended: 27 };
function fixture(): AttendanceTrendsReport {
  const enrollment = { ...metrics, enrollmentId: 'enrollment-one', studentId: 'student-one', studentName: 'Sample Alpha', classId: 'class-one', className: 'Monday class', day: 'Monday' };
  return { asOf: '2026-11-22', historyFrom: '1900-01-01', enrollments: [
    { ...enrollment, enrollmentId: 'enrollment-two', studentId: 'student-two', studentName: 'Sample Bravo', classId: 'class-two', className: 'Tuesday class', day: 'Tuesday', drop: 10 }, enrollment,
  ], students: [{ ...metrics, studentId: 'student-one', studentName: 'Sample Alpha', fallingClasses: [{ classId: 'class-one', className: 'Monday class', drop: 75 }] }] };
}
let root: HTMLDivElement;
const onSelect = vi.fn();
const onUnauthorized = vi.fn();
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };
function show() { act(() => render(<AttendanceTrends session={session} onSelect={onSelect} onUnauthorized={onUnauthorized} />, root)); }
async function loaded() { await vi.waitFor(() => expect(root.querySelectorAll('li')).toHaveLength(2)); }
function select(label: string, value: string) {
  const element = [...root.querySelectorAll('label')].find((item) => item.textContent?.startsWith(label))?.querySelector('select');
  expect(element).toBeTruthy();
  act(() => { element!.value = value; element!.dispatchEvent(new Event('change', { bubbles: true })); });
}
function button(name: string) { return [...root.querySelectorAll('button')].find((item) => item.textContent === name)!; }
beforeEach(() => {
    clearAdminResourceCache(); // v1.14.47: Office reads are cached for the session
  root = document.createElement('div'); document.body.append(root); vi.clearAllMocks();
  vi.mocked(requestAdmin).mockImplementation(async (path) => path === 'attendance-trends/status' ? { enabled: true } : fixture());
});
afterEach(() => { act(() => render(null, root)); root.remove(); });

describe('Attendance trends screen', () => {
  it.each([
    [0, '0 enrollments', '0 students'],
    [1, '1 enrollment', '1 student'],
    [2, '2 enrollments', '2 students'],
  ] as const)('renders both status views for %i results', async (count, enrollments, students) => {
    const data = fixture();
    data.enrollments = data.enrollments.slice(0, count);
    data.students = data.enrollments.map((entry) => ({ ...data.students[0], studentId: entry.studentId, studentName: entry.studentName }));
    vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true } : data);
    show();
    await vi.waitFor(() => expect(root.querySelector('[role="status"]')?.textContent).toBe(enrollments));
    select('View', 'students');
    expect(root.querySelector('[role="status"]')?.textContent).toBe(students);
  });
  it('loads read-only data, sorts biggest drop first, filters by class/day/drop and preserves filters on student jump', async () => {
    show(); await loaded();
    expect([...root.querySelectorAll('li h3')].map((item) => item.textContent)).toEqual(['Sample Alpha', 'Sample Bravo']);
    expect(root.textContent).toContain('Down 75 points');
    select('Class', 'class-one'); select('Day', 'Monday'); select('Minimum drop', '50');
    expect(root.querySelectorAll('li')).toHaveLength(1);
    act(() => button('Sample Alpha').click());
    expect(onSelect).toHaveBeenCalledWith({ id: 'student-one', name: 'Sample Alpha', enrollmentId: 'enrollment-one' });
    expect(root.querySelectorAll('li')).toHaveLength(1);
    expect(vi.mocked(requestAdmin).mock.calls.map(([path]) => path)).toEqual(['attendance-trends/status', 'attendance-trends']);
  });
  it('shows student totals and falling classes, retaining matching enrollment filters', async () => {
    show(); await loaded(); select('Class', 'class-one'); select('View', 'students');
    expect(root.textContent).toContain('Classes with falling rates: Monday class (75 points)');
    act(() => button('Sample Alpha').click());
    expect(onSelect).toHaveBeenCalledWith({ id: 'student-one', name: 'Sample Alpha' });
    act(() => button('Download CSV').click());
    expect(downloadCsv).toHaveBeenCalledWith('attendance-trends-2026-11-22.csv', attendanceTrendsCsv(fixture(), [fixture().enrollments[1]], true));
  });
  it('downloads exactly filtered enrollments with dates and safe CSV cells', async () => {
    show(); await loaded(); select('Day', 'Monday');
    act(() => button('Download CSV').click());
    expect(downloadCsv).toHaveBeenCalledWith('attendance-trends-2026-11-22.csv', attendanceTrendsCsv(fixture(), [fixture().enrollments[1]]));
    const csv = attendanceTrendsCsv(fixture(), [{ ...fixture().enrollments[0], studentName: '=SUM(1,2)', className: 'Class, "Quoted"' }]);
    expect(csv).toContain("'=SUM(1,2)"); expect(csv).toContain('Class, ""Quoted""');
    expect(csv).not.toContain('fixture-coach');
  });
  it('shows an empty state and disables downloads for no matches', async () => {
    show(); await loaded(); select('Day', 'Friday');
    expect(root.textContent).toContain('No students match these filters.');
    expect(button('Download CSV').disabled).toBe(true);
  });
  it('distinguishes no scheduled sessions from a zero-percent rate', async () => {
    const report = fixture();
    report.enrollments[0].recent = { ...window, attended: 0, rate: 0 };
    report.enrollments[1].recent = { ...window, attended: 0, scheduled: 0, rate: null };
    report.enrollments[1].drop = null;
    vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true } : report);
    show(); await loaded();
    expect(root.textContent).toContain('No scheduled sessions'); expect(root.textContent).toContain('0 / 4 attended · 0%');
    expect(root.textContent).toContain('Not comparable');
    expect(filterTrends(report.enrollments, { classId: '', day: '', minimumDrop: 10 })).toHaveLength(1);
  });
  it('hides everything and makes no report read when the feature is off', async () => {
    vi.mocked(requestAdmin).mockResolvedValue({ enabled: false }); show();
    await vi.waitFor(() => expect(root.textContent).toBe(''));
    expect(requestAdmin).toHaveBeenCalledTimes(1);
  });
  it('shows loading and retries a failed status read', async () => {
    vi.mocked(requestAdmin).mockRejectedValueOnce(new Error('fixture failure'));
    show();
    await vi.waitFor(() => expect(root.querySelector('[aria-label="Retry attendance trends"]')).not.toBeNull());
    const retry = root.querySelector<HTMLButtonElement>('[aria-label="Retry attendance trends"]')!;
    act(() => retry.click()); await loaded(); expect(onUnauthorized).not.toHaveBeenCalled();
  });
  it('returns expired sessions to the existing Admin gate without displaying old data', async () => {
    vi.mocked(requestAdmin).mockRejectedValueOnce(new AdminRequestError(403)); show();
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
    expect(root.querySelector('li')).toBeNull();
  });
});
