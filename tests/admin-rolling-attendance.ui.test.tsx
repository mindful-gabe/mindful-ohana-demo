/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { RollingAttendance } from '../src/admin/RollingAttendance';
import { AdminMenu } from '../src/admin/AdminMenu';
import { requestAdmin } from '../src/admin/api';
import { downloadCsv } from '../src/ui/OfficePrint';
import type { RollingAttendanceReport } from '../src/admin/rollingAttendanceTypes';
import {
  EMPTY_ROLLING_FILTERS,
  availableRollingDetails,
  filterRollingClasses,
  filterRollingCleanup,
  filterRollingCreates,
  filterRollingPaused,
  filterRollingProtected,
  filterRollingSessions,
  rollingCleanupCsv,
  rollingCreatesCsv,
  rollingMarkdownSummary,
  spotStatusBadge,
} from '../src/domain/rollingAttendanceView';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Request failed');
    }
  },
}));
vi.mock('../src/ui/OfficePrint', () => ({ downloadCsv: vi.fn() }));

const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };
const onSelect = vi.fn();
const onUnauthorized = vi.fn();

function fixtureReport(): RollingAttendanceReport {
  return {
    asOf: '2026-11-20',
    window: { from: '2026-11-23', to: '2026-12-13', weeks: 3 },
    readOnly: true,
    calendarConfigured: false,
    generateFlagOn: false,
    warnings: ['Studio calendar (MIMA_CLOSURES_ICS_URL) is not configured: only built-in holidays and CLOSED_DATES are skipped.'],
    closed: [{ date: '2026-11-26', title: 'Thanksgiving', scope: 'studio' }],
    counts: {
      enrollments: 5,
      existingInWindow: 3,
      taggedIgnored: 1,
      expectedTotal: 6,
      create: 3,
      keptProtected: 1,
      keptUnchanged: 1,
      wouldTag: 1,
      tagCap: 10,
      overTagCap: false,
      skippedExists: 2,
      skippedClosed: 1,
      skippedPaused: 2,
      skippedBeforeFirstDay: 0,
      skippedAfterLastDay: 0,
      pausedEnrollments: 1,
      problems: 1,
    },
    classes: [
      {
        id: 'cls-mon',
        name: 'Mon 3:10pm Mini Ninjas',
        code: 'ID_01',
        day: 'Monday',
        time: '3:10 PM',
        status: 'Active: Current',
        dayOfWeek: 'Monday',
        capacity: 2,
        activeSpotCount: 3,
        leavingCount: 1,
        pausedCount: 1,
        staffCount: 1,
        openSpots: -1,
        overCapacityBy: 1,
        existingCount: 2,
        createCount: 2,
        protectedCount: 1,
        wouldTagCount: 1,
        pausedSkipCount: 2,
        closedSkipCount: 0,
      },
      {
        id: 'cls-thu',
        name: 'Thu 4:00pm Samurai Squad',
        code: 'ID_21',
        day: 'Thursday',
        time: '4:00 PM',
        status: 'Active: Current',
        dayOfWeek: 'Thursday',
        capacity: 6,
        activeSpotCount: 2,
        leavingCount: 0,
        pausedCount: 0,
        staffCount: 0,
        openSpots: 4,
        overCapacityBy: 0,
        existingCount: 1,
        createCount: 1,
        protectedCount: 0,
        wouldTagCount: 0,
        pausedSkipCount: 0,
        closedSkipCount: 1,
      },
    ],
    sessions: [
      {
        key: '2026-11-23|cls-mon',
        date: '2026-11-23',
        day: 'Monday',
        week: 'WEEK 1',
        classId: 'cls-mon',
        className: 'Mon 3:10pm Mini Ninjas',
        time: '3:10 PM',
        closedTitle: null,
        capacity: 2,
        expectedCount: 3,
        spotCount: 3,
        leavingCount: 0,
        staffCount: 0,
        specialCount: 1,
        openSpots: -1,
        overCapacityBy: 1,
        existingCount: 2,
        createCount: 1,
        protectedCount: 1,
        rows: [
          { rowId: 'row-1', studentId: 'stu-1', studentName: 'Example Koa', detail: 'Regular', source: 'existing', protectedReason: null, pauseEnd: null },
          { rowId: 'row-2', studentId: 'stu-2', studentName: 'Example Malia', detail: 'Make Up', source: 'existing', protectedReason: 'detail Make Up', pauseEnd: null },
          { rowId: null, studentId: 'stu-3', studentName: 'Example Noa', detail: 'Regular', source: 'create', protectedReason: null, pauseEnd: null },
        ],
      },
      {
        key: '2026-11-26|cls-thu',
        date: '2026-11-26',
        day: 'Thursday',
        week: 'WEEK 1',
        classId: 'cls-thu',
        className: 'Thu 4:00pm Samurai Squad',
        time: '4:00 PM',
        closedTitle: 'Thanksgiving',
        capacity: 6,
        expectedCount: 0,
        spotCount: 0,
        leavingCount: 0,
        staffCount: 0,
        specialCount: 0,
        openSpots: 6,
        overCapacityBy: 0,
        existingCount: 0,
        createCount: 0,
        protectedCount: 0,
        rows: [],
      },
      {
        key: '2026-12-03|cls-thu',
        date: '2026-12-03',
        day: 'Thursday',
        week: 'WEEK 2',
        classId: 'cls-thu',
        className: 'Thu 4:00pm Samurai Squad',
        time: '4:00 PM',
        closedTitle: null,
        capacity: 6,
        expectedCount: 1,
        spotCount: 1,
        leavingCount: 0,
        staffCount: 0,
        specialCount: 0,
        openSpots: 5,
        overCapacityBy: 0,
        existingCount: 0,
        createCount: 1,
        protectedCount: 0,
        rows: [
          { rowId: null, studentId: 'stu-5', studentName: 'Example Kai', detail: 'Regular', source: 'create', protectedReason: null, pauseEnd: null },
        ],
      },
    ],
    creates: [
      { key: 'stu-3|cls-mon|2026-11-23', studentId: 'stu-3', studentName: 'Example Noa', classId: 'cls-mon', className: 'Mon 3:10pm Mini Ninjas', date: '2026-11-23', day: 'Monday', week: 'WEEK 1', detail: 'Regular', enrollmentId: 'enr-3', pauseEnd: null },
      { key: 'stu-4|cls-mon|2026-12-07', studentId: 'stu-4', studentName: 'Example Leilani', classId: 'cls-mon', className: 'Mon 3:10pm Mini Ninjas', date: '2026-12-07', day: 'Monday', week: 'WEEK 3', detail: 'Enrolled! - Paused', enrollmentId: 'enr-4', pauseEnd: '2026-12-07' },
      { key: 'stu-5|cls-thu|2026-12-03', studentId: 'stu-5', studentName: 'Example Kai', classId: 'cls-thu', className: 'Thu 4:00pm Samurai Squad', date: '2026-12-03', day: 'Thursday', week: 'WEEK 2', detail: 'Regular', enrollmentId: 'enr-5', pauseEnd: null },
    ],
    protectedRows: [
      { rowId: 'row-2', studentId: 'stu-2', studentName: 'Example Malia', classId: 'cls-mon', className: 'Mon 3:10pm Mini Ninjas', date: '2026-11-23', day: 'Monday', week: 'WEEK 1', detail: 'Make Up', reason: 'detail Make Up' },
    ],
    cleanupCandidates: [
      { rowId: 'row-4', studentId: 'stu-8', studentName: 'Example Withdrawn', classId: 'cls-mon', className: 'Mon 3:10pm Mini Ninjas', date: '2026-11-23', day: 'Monday', week: 'WEEK 1', detail: 'Recently Withdrawn (Switched/Cancelled)', reason: 'not in plan' },
    ],
    keptSummary: { 'detail Make Up': 1 },
    tagReasonSummary: { 'not in plan': 1 },
    paused: [
      { enrollmentId: 'enr-4', studentId: 'stu-4', studentName: 'Example Leilani', classId: 'cls-mon', className: 'Mon 3:10pm Mini Ninjas', day: 'Monday', status: 'Enrolled! - Paused', pauseStarts: '2026-11-16', pauseEnds: '2026-12-07', skippedDates: ['2026-11-23', '2026-11-30'] },
    ],
    problems: [
      { enrollmentId: 'enr-9', studentId: 'stu-8', studentName: 'Example Withdrawn', classId: 'cls-mon', className: 'Mon 3:10pm Mini Ninjas', why: 'needs exactly one student and one class' },
    ],
  };
}

describe('rollingAttendanceView pure filters, spots, CSV, and Markdown draft', () => {
  it('filters classes, sessions, creates, protected, cleanup, and paused across week/day/class/detail/spots/search', () => {
    const r = fixtureReport();
    expect(availableRollingDetails(r)).toEqual(['Enrolled! - Paused', 'Make Up', 'Recently Withdrawn (Switched/Cancelled)', 'Regular']);
    expect(filterRollingClasses(r.classes, { ...EMPTY_ROLLING_FILTERS, spots: 'over' }).map((c) => c.id)).toEqual(['cls-mon']);
    expect(filterRollingClasses(r.classes, { ...EMPTY_ROLLING_FILTERS, spots: 'open' }).map((c) => c.id)).toEqual(['cls-thu']);
    expect(filterRollingSessions(r.sessions, { ...EMPTY_ROLLING_FILTERS, week: 'WEEK 2' }).map((s) => s.key)).toEqual(['2026-12-03|cls-thu']);
    expect(filterRollingSessions(r.sessions, { ...EMPTY_ROLLING_FILTERS, detail: 'Make Up' }).map((s) => s.key)).toEqual(['2026-11-23|cls-mon']);
    expect(filterRollingCreates(r.creates, { ...EMPTY_ROLLING_FILTERS, week: 'WEEK 3' }).map((c) => c.studentName)).toEqual(['Example Leilani']);
    expect(filterRollingCreates(r.creates, { ...EMPTY_ROLLING_FILTERS, day: 'Thursday' }).map((c) => c.studentName)).toEqual(['Example Kai']);
    expect(filterRollingProtected(r.protectedRows, { ...EMPTY_ROLLING_FILTERS, search: 'make up' })).toHaveLength(1);
    expect(filterRollingCleanup(r.cleanupCandidates, { ...EMPTY_ROLLING_FILTERS, search: 'not in plan' })).toHaveLength(1);
    expect(filterRollingPaused(r.paused, { ...EMPTY_ROLLING_FILTERS, day: 'Thursday' })).toHaveLength(0);
    expect(filterRollingPaused(r.paused, { ...EMPTY_ROLLING_FILTERS, day: 'Monday' })).toHaveLength(1);

    expect(spotStatusBadge(2, 3, -1, 1)).toEqual({ label: '3 / 2 · Over by 1', tone: 'over' });
    expect(spotStatusBadge(6, 6, 0, 0)).toEqual({ label: '6 / 6 · Full', tone: 'full' });
    expect(spotStatusBadge(6, 2, 4, 0)).toEqual({ label: '2 / 6 · 4 spots open', tone: 'open' });
    expect(spotStatusBadge(null, 2, null, 0)).toEqual({ label: '2 expected · capacity not set', tone: 'unknown' });
  });

  it('neutralizes CSV formulas and builds a read-only Markdown dry-run summary draft', () => {
    const r = fixtureReport();
    r.creates[0].studentName = '=SUM(1,2)';
    r.cleanupCandidates[0].studentName = '+cmd';
    const cCsv = rollingCreatesCsv(r);
    const kCsv = rollingCleanupCsv(r);
    expect(cCsv).toContain("'=SUM(1,2)");
    expect(kCsv).toContain("'+cmd");
    const md = rollingMarkdownSummary(r);
    expect(md).toContain('# Rolling 3-Week Attendance Dry Run (2026-11-23 to 2026-12-13)');
    expect(md).toContain('Over by 1');
    expect(md).toContain('1 leaving soon (not counted)');
    expect(md).toContain('Thanksgiving');
    expect(md).toContain('not in plan: 1');
  });
});

let root: HTMLDivElement;

beforeEach(() => {
  clearAdminResourceCache();
  root = document.createElement('div');
  document.body.append(root);
  vi.clearAllMocks();
  vi.mocked(requestAdmin).mockImplementation(async (path) => (path.endsWith('/status') ? { enabled: true } : fixtureReport()));
});

afterEach(() => {
  act(() => render(null, root));
  root.remove();
});

function select(label: string, value: string) {
  const el = root.querySelector<HTMLSelectElement>(`select[aria-label="${label}"]`)!;
  act(() => {
    el.value = value;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  });
}

function clickButton(match: RegExp) {
  const btn = [...root.querySelectorAll('button')].find((b) => match.test(b.textContent ?? ''))!;
  expect(btn).toBeTruthy();
  act(() => btn.click());
}

describe('RollingAttendance Admin screen', () => {
  it('renders totals, closures, per-class spots (incl. Over by N), filters, all tabs, roster expand, student jump, and CSV/Markdown drafts with zero send links', async () => {
    act(() => render(<RollingAttendance session={session} onSelect={onSelect} onUnauthorized={onUnauthorized} />, root));
    await vi.waitFor(() => expect(root.querySelector('[data-testid="rolling-active-count"]')?.textContent).toBe('2 classes · 3 sessions'));

    // Totals & warnings & closures
    expect(root.querySelector('[aria-label="Rolling 3-week totals"]')?.textContent).toContain('To create3');
    expect(root.textContent).toContain('3 / 2 · Over by 1');
    expect(root.textContent).toContain('1 leaving soon (not counted toward fullness)');
    expect(root.textContent).toContain('Thanksgiving');
    // No send links anywhere
    expect(root.querySelectorAll('a[href^="tel:"], a[href^="sms:"], a[href^="mailto:"]')).toHaveLength(0);

    // Expand session roster and click student
    clickButton(/View roster \(3\)/);
    expect(root.textContent).toContain('Protected: detail Make Up');
    clickButton(/^Example Koa$/);
    expect(onSelect).toHaveBeenCalledWith({ id: 'stu-1', name: 'Example Koa' });

    // Spots filter -> Over capacity only
    select('Class spots', 'over');
    expect(root.querySelector('[data-testid="rolling-active-count"]')?.textContent).toBe('1 class · 1 session');
    clickButton(/^Clear filters$/);
    expect(root.querySelector('[data-testid="rolling-active-count"]')?.textContent).toBe('2 classes · 3 sessions');

    // Switch through all tabs
    clickButton(/^To create \(3\)$/);
    expect(root.querySelector('[data-testid="rolling-active-count"]')?.textContent).toBe('3 rows to create');
    select('Week', 'WEEK 3');
    expect(root.querySelector('[data-testid="rolling-active-count"]')?.textContent).toBe('1 row to create');
    expect(root.textContent).toContain('Example Leilani');
    clickButton(/^Clear filters$/);

    clickButton(/^Protected \(1\)$/);
    expect(root.textContent).toContain('Kept: detail Make Up');

    clickButton(/^Cleanup dry run \(1\)$/);
    expect(root.textContent).toContain('Would tag: not in plan');
    expect(root.textContent).toContain('KEEP_UNCHANGED');

    clickButton(/^Paused & problems \(2\)$/);
    expect(root.textContent).toContain('Example Leilani');
    expect(root.textContent).toContain('needs exactly one student and one class');

    // Markdown draft preview & CSV exports
    clickButton(/^Show Markdown draft$/);
    const textarea = root.querySelector<HTMLTextAreaElement>('textarea[aria-label="Dry-run Markdown summary"]')!;
    expect(textarea.value).toContain('# Rolling 3-Week Attendance Dry Run');

    clickButton(/^Download creates CSV$/);
    expect(downloadCsv).toHaveBeenCalledWith('rolling-creates-2026-11-20.csv', expect.stringContaining('Example Noa'));
    clickButton(/^Download cleanup CSV$/);
    expect(downloadCsv).toHaveBeenCalledWith('rolling-cleanup-dryrun-2026-11-20.csv', expect.stringContaining('not in plan'));
  });

  it('flag off = no change: renders nothing when status is disabled and hides menu item', async () => {
    vi.mocked(requestAdmin).mockResolvedValueOnce({ enabled: false });
    act(() => render(<RollingAttendance session={session} onSelect={onSelect} onUnauthorized={onUnauthorized} />, root));
    await vi.waitFor(() => expect(root.textContent).toBe(''));
    expect(vi.mocked(requestAdmin).mock.calls.map(([p]) => p)).toEqual(['rolling-attendance/status']);

    const menuHost = document.createElement('div');
    document.body.append(menuHost);
    act(() => render(<AdminMenu onSelect={vi.fn()} rollingAttendanceEnabled={false} />, menuHost));
    expect(menuHost.textContent).not.toContain('Rolling 3-week attendance');
    act(() => render(<AdminMenu onSelect={vi.fn()} rollingAttendanceEnabled={true} />, menuHost));
    expect(menuHost.textContent).toContain('Rolling 3-week attendance');
    act(() => render(null, menuHost));
    menuHost.remove();
  });
});
