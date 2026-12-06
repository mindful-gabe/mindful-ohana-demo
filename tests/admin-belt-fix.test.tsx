/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain .mjs server module
import { CLS, ENR, PICK_RANK_FIELD, SF, STU, studentRankOf, studentToPick } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs server module
import { OFFICE_STU } from '../server/office.mjs';
import { createAdminData } from '../netlify/functions/admin-app';
import { buildTrialsWaitlist, createTrialsWaitlistReader } from '../netlify/admin/trialsWaitlist';
import { buildBreakSignals } from '../netlify/admin/pauseStudent';
import { StudentDirectory } from '../src/admin/StudentDirectory';
import { EnrollmentDirectory } from '../src/admin/EnrollmentDirectory';
import { TrialsWaitlist } from '../src/admin/TrialsWaitlist';
import { PauseReturns } from '../src/admin/PauseReturns';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { requestAdmin } from '../src/admin/api';
import { RetentionPanel } from '../src/ui/Retention';
import { GuardianSharePicker, ShareChoices } from '../src/ui/GuardianSharePicker';
import { today } from '../src/state/store';
import { resetRetention, retentionGuardians, retentionStudents, retentionTab, retentionWindows } from '../src/state/retention';
import type { StudentDirectoryRow } from '../src/admin/studentDirectoryTypes';
import type { EnrollmentDirectoryRow } from '../src/admin/enrollmentDirectoryTypes';
import type { TrialsWaitlistReport } from '../src/admin/trialsWaitlistTypes';
import type { BreakSignalsReport } from '../src/admin/pauseStudentTypes';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Admin request failed');
    }
  },
}));

const STUDENT_LINK = 'fldDemoTYEQJkdOCx';
const CLASS_ID = 'recDemoNRLbfPDnRp';
const STU_A = 'recDemoJnIXPmWzXx';
const STU_B = 'recDemoOAbCWYNOzL';
const STU_EMPTY = 'recDemoMWZsuuuXWg';
const PHOTO_URL = 'https://v5.airtableusercontent.com/sample/beltfix-portrait.jpg';

let host: HTMLDivElement;

beforeEach(() => {
  today.value = '2026-11-28';
  clearAdminResourceCache();
  vi.resetAllMocks();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  host = document.createElement('div');
  document.body.append(host);
});

afterEach(async () => {
  await act(async () => render(null, host));
  host.remove();
  resetRetention();
  retentionGuardians.value = {};
  retentionTab.value = 'concerns';
  vi.unstubAllGlobals();
});

describe('1. Shared rank helper & Admin server payloads (PICK_RANK_FIELD with fallback)', () => {
  it('studentRankOf shares the picker source and falls back to SF.rank only when requested and PICK_RANK_FIELD is empty', () => {
    expect(PICK_RANK_FIELD).toBe('fldDemoLYmoHsCiGR');
    const both = { [PICK_RANK_FIELD]: ['Gray Belt, 1 White Stripe'], [SF.rank]: '1 White (G)' };
    const oldOnly = { [SF.rank]: 'White Belt, 2 Yellow Stripes' };
    const empty = { [PICK_RANK_FIELD]: [], [SF.rank]: '   ' };

    expect(studentRankOf(both)).toBe('Gray Belt, 1 White Stripe');
    expect(studentToPick({ id: STU_A, fields: both }).rank).toBe('Gray Belt, 1 White Stripe');
    expect(studentRankOf(oldOnly)).toBeNull();
    expect(studentRankOf(oldOnly, { fallbackToText: true })).toBe('White Belt, 2 Yellow Stripes');
    expect(studentRankOf(both, { fallbackToText: true })).toBe('Gray Belt, 1 White Stripe');
    expect(studentRankOf(empty, { fallbackToText: true })).toBeNull();
  });

  it('studentDirectory and enrollmentDirectory read PICK_RANK_FIELD first, fall back to SF.rank, and leave empty ranks blank/null', async () => {
    const studentRecords = [
      { id: STU_A, fields: { [SF.name]: 'Koa Picker', [SF.last]: 'Picker', [SF.enrolled]: 'yes', [PICK_RANK_FIELD]: ['Gray Belt, 1 White Stripe'], [SF.rank]: '1 White (G)', [STU.firstDayCurrent]: ['2024-08-15'] } },
      { id: STU_B, fields: { [SF.name]: 'Nalu Fallback', [SF.last]: 'Fallback', [SF.enrolled]: 'yes', [SF.rank]: 'White Belt, 2 Yellow Stripes' } },
      { id: STU_EMPTY, fields: { [SF.name]: 'Malia Empty', [SF.last]: 'Empty', [SF.enrolled]: 'yes' } },
    ];
    const adminStudents = vi.fn(async (_fields: string[]) => ({ complete: true, records: studentRecords }));
    const studentNames = vi.fn(async (_ids: string[], _fields?: string[]) => studentRecords);
    const db = createAdminData({
      adminStudents,
      studentNames,
      adminClasses: async () => ({ complete: true, records: [{ id: CLASS_ID, fields: { [CLS.name]: 'ID_01 - Mon 4pm - Samurai' } }] }),
      adminEnrollments: async () => ({
        complete: true,
        records: [
          { id: 'recDemoAFDbRLBPkQ', fields: { [STUDENT_LINK]: [STU_A], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2024-08-15' } },
          { id: 'recDemomMPzksbSGp', fields: { [STUDENT_LINK]: [STU_B], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2025-01-10' } },
          { id: 'recDemoIilOdrnFnX', fields: { [STUDENT_LINK]: [STU_EMPTY], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2026-10-01' } },
        ],
      }),
      adminGuardians: async () => ({ complete: true, records: [] }),
      rowsBetween: async () => ({ complete: true, records: [] }),
    } as unknown as Parameters<typeof createAdminData>[0], '');

    const students = await db.studentDirectory('2026-11-28');
    expect(adminStudents.mock.calls[0][0]).toContain(PICK_RANK_FIELD);
    expect(students.find((s) => s.id === STU_A)?.rank).toBe('Gray Belt, 1 White Stripe');
    expect(students.find((s) => s.id === STU_B)?.rank).toBe('White Belt, 2 Yellow Stripes');
    expect(students.find((s) => s.id === STU_EMPTY)?.rank).toBe('');

    const enrollments = await db.enrollmentDirectory('2026-11-28', 'all');
    expect(studentNames).not.toHaveBeenCalled(); // the directory already loaded the same rank fields
    expect(enrollments.find((e) => e.studentId === STU_A)?.rank).toBe('Gray Belt, 1 White Stripe');
    expect(enrollments.find((e) => e.studentId === STU_B)?.rank).toBe('White Belt, 2 Yellow Stripes');
    expect(enrollments.find((e) => e.studentId === STU_EMPTY)?.rank).toBeNull();
  });

  it('trialsWaitlist and pauseStudent break signals read PICK_RANK_FIELD first with SF.rank fallback', async () => {
    const classes = [{ id: CLASS_ID, fields: { [CLS.name]: 'ID_01 - Mon 4pm - Samurai', [CLS.day]: 'Monday', [CLS.active]: 'Active: Current' } }];
    const students = [
      { id: STU_A, fields: { [SF.name]: 'Koa Picker', [PICK_RANK_FIELD]: ['Gray Belt, 1 White Stripe'], [SF.rank]: '1 White (G)', [OFFICE_STU.actionNeeded]: 'Asked for a break in Dec', [STU.firstDayCurrent]: ['2024-08-15'] } },
      { id: STU_B, fields: { [SF.name]: 'Nalu Fallback', [SF.rank]: 'White Belt, 2 Yellow Stripes', [OFFICE_STU.actionNeeded]: 'Taking a vacation next week' } },
      { id: STU_EMPTY, fields: { [SF.name]: 'Malia Empty', [OFFICE_STU.actionNeeded]: 'Hold spot during trip' } },
    ];
    const waitlistEnrollments = [
      { id: 'recDemonUHgrioggG', fields: { [STUDENT_LINK]: [STU_A], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Waitlisted' } },
      { id: 'recDemoegaSUinrvC', fields: { [STUDENT_LINK]: [STU_B], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Waitlisted' } },
      { id: 'recDemobpIpkdAGLR', fields: { [STUDENT_LINK]: [STU_EMPTY], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Waitlisted' } },
    ];
    const studentNames = vi.fn(async (_ids: string[], _fields?: string[]) => students);
    const reader = createTrialsWaitlistReader({
      adminClasses: async () => ({ complete: true, records: classes }),
      adminEnrollments: async () => ({ complete: true, records: waitlistEnrollments }),
      studentNames,
    } as never);
    const waitlist = await reader('2026-11-28');
    expect(studentNames.mock.calls[0][1]).toContain(PICK_RANK_FIELD);
    expect(waitlist.classes[0].enrollments.find((r) => r.studentId === STU_A)?.rank).toBe('Gray Belt, 1 White Stripe');
    expect(waitlist.classes[0].enrollments.find((r) => r.studentId === STU_B)?.rank).toBe('White Belt, 2 Yellow Stripes');
    expect(waitlist.classes[0].enrollments.find((r) => r.studentId === STU_EMPTY)?.rank).toBeNull();

    const directWaitlist = buildTrialsWaitlist({ today: '2026-11-28', classes, enrollments: waitlistEnrollments, students });
    expect(directWaitlist.classes[0].enrollments.find((r) => r.studentId === STU_A)?.rank).toBe('Gray Belt, 1 White Stripe');

    const activeEnrollments = [
      { id: 'recDemoxPJQpeDgmY', fields: { [STUDENT_LINK]: [STU_A], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2024-08-15' } },
      { id: 'recDemoOpNTOJzGPd', fields: { [STUDENT_LINK]: [STU_B], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2025-01-10' } },
      { id: 'recDemoNZKzRjDpoR', fields: { [STUDENT_LINK]: [STU_EMPTY], [ENR.classLink]: [CLASS_ID], [ENR.status]: 'Enrolled!', [ENR.firstDay]: '2026-10-01' } },
    ];
    const signals = buildBreakSignals({
      today: '2026-11-28',
      classes,
      enrollments: activeEnrollments,
      students,
      currentRows: [],
      absentField: 'fldDemokyOGSvrdpy',
    });
    expect(signals.items.find((i) => i.studentId === STU_A)?.rank).toBe('Gray Belt, 1 White Stripe');
    expect(signals.items.find((i) => i.studentId === STU_B)?.rank).toBe('White Belt, 2 Yellow Stripes');
    expect(signals.items.find((i) => i.studentId === STU_EMPTY)?.rank).toBeNull();
  });

  it('draws real belt SVG from picker rank and shows No rank on file placeholder when empty across all four Admin screens', async () => {
    const pickerRank = 'Gray Belt, 1 White Stripe';

    // 1. Students
    const studentRows: StudentDirectoryRow[] = [
      { id: STU_A, name: 'Koa Picker', lastName: 'Picker', age: 8, birthMonth: '2018-04', dobMissing: false, enrolled: true, types: ['active student'], rank: pickerRank, photos: [{ id: 'p1', url: PHOTO_URL }], startedOn: '2024-08-15', enrollmentCount: 1, guardians: [], enrollments: [{ id: 'recENR1', classId: CLASS_ID, className: 'Mon 4pm Samurai', firstDay: '2024-08-15', lastDay: null }] },
      { id: STU_EMPTY, name: 'Malia Empty', lastName: 'Empty', age: 7, birthMonth: '2019-06', dobMissing: false, enrolled: true, types: ['active student'], rank: '', photos: [], startedOn: null, enrollmentCount: 1, guardians: [], enrollments: [{ id: 'recENR2', classId: CLASS_ID, className: 'Mon 4pm Samurai', firstDay: null, lastDay: null }] },
    ];
    vi.mocked(requestAdmin).mockResolvedValueOnce(studentRows);
    act(() => render(<StudentDirectory session={{ coachToken: 'c' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, host));
    await vi.waitFor(() => expect(host.querySelectorAll('.mima-admin-student-card')).toHaveLength(2));
    expect(host.querySelector(`svg.belt[aria-label="${pickerRank}"]`)).not.toBeNull();
    expect(host.querySelector('.belt--none[aria-label="No rank on file"]')).not.toBeNull();

    // 2. All enrollments
    clearAdminResourceCache();
    const enrRows: EnrollmentDirectoryRow[] = [
      { id: 'recENR1', studentId: STU_A, studentName: 'Koa Picker', photos: [], rank: pickerRank, startedOn: '2024-08-15', classId: CLASS_ID, className: 'Mon 4pm Samurai', classCode: 'ID_01', dayOfWeek: 'Monday', status: 'Enrolled!', statusGroup: 'Active', firstDay: '2024-08-15', lastDay: null, pauseStart: null, pauseEnd: null, countsTowardSpots: true, membershipLinked: true, switchedFrom: [], switchedTo: [], rate: { present: 5, possible: 5 } },
      { id: 'recENR2', studentId: STU_EMPTY, studentName: 'Malia Empty', photos: [], rank: null, startedOn: null, classId: CLASS_ID, className: 'Mon 4pm Samurai', classCode: 'ID_01', dayOfWeek: 'Monday', status: 'Enrolled!', statusGroup: 'Active', firstDay: null, lastDay: null, pauseStart: null, pauseEnd: null, countsTowardSpots: true, membershipLinked: false, switchedFrom: [], switchedTo: [], rate: { present: 0, possible: 0 } },
    ];
    vi.mocked(requestAdmin).mockResolvedValueOnce(enrRows);
    act(() => render(<EnrollmentDirectory session={{ coachToken: 'c' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, host));
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(2));
    expect(host.querySelector(`tbody svg.belt[aria-label="${pickerRank}"]`)).not.toBeNull();
    expect(host.querySelector('tbody .belt--none[aria-label="No rank on file"]')).not.toBeNull();

    // 3. Trials & waitlist
    clearAdminResourceCache();
    const waitlistReport: TrialsWaitlistReport = {
      asOf: '2026-11-28',
      week: { from: '2026-11-23', to: '2026-11-29' },
      totals: { trialsThisWeek: 0, waitlisted: 2, classesWithOpenSpots: 1 },
      classes: [{
        id: CLASS_ID, name: 'Mon 4pm Samurai', code: 'ID_01', status: 'Active: Current', dayOfWeek: 'Monday', day: 'Monday', time: '4:00 PM',
        capacity: 10, filled: 8, available: 2, readyToOffer: true,
        enrollments: [
          { enrollmentId: 'recENRw1', studentId: STU_A, studentName: 'Koa Picker', photos: [], rank: pickerRank, startedOn: '2024-08-15', status: 'Waitlisted', enrollmentStatus: 'Waitlisted', startDate: null, createdDate: '2026-11-10', waitingSince: '2026-11-10', daysWaiting: 18, age: 8, birthMonth: '2018-04' },
          { enrollmentId: 'recENRw2', studentId: STU_EMPTY, studentName: 'Malia Empty', photos: [], rank: null, startedOn: null, status: 'Waitlisted', enrollmentStatus: 'Waitlisted', startDate: null, createdDate: '2026-11-20', waitingSince: '2026-11-20', daysWaiting: 8, age: 7, birthMonth: '2019-06' },
        ],
      }],
    };
    vi.mocked(requestAdmin).mockImplementation(async (path) => (path === 'trials-waitlist/status' ? { enabled: true } : waitlistReport));
    act(() => render(<TrialsWaitlist session={{ coachToken: 'c' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, host));
    await vi.waitFor(() => expect(host.querySelectorAll('.mima-admin-waitlist-students li')).toHaveLength(2));
    expect(host.querySelector(`.mima-admin-waitlist-students svg.belt[aria-label="${pickerRank}"]`)).not.toBeNull();
    expect(host.querySelector('.mima-admin-waitlist-students .belt--none[aria-label="No rank on file"]')).not.toBeNull();

    // 4. Pause returns (Returning soon + Break asked for)
    clearAdminResourceCache();
    const pausedRows: EnrollmentDirectoryRow[] = [
      { ...enrRows[0], id: 'recENRpaused1', status: 'Enrolled! - Paused', statusGroup: 'Paused (spot held)', pauseStart: '2026-11-15', pauseEnd: '2026-12-05' },
      { ...enrRows[1], id: 'recENRpaused2', status: 'Enrolled! - Paused', statusGroup: 'Paused (spot held)', pauseStart: '2026-11-01', pauseEnd: null },
    ];
    const breakReport: BreakSignalsReport = {
      asOf: '2026-11-28',
      horizonDays: 28,
      counts: { total: 1, actionNeeded: 1, missedAndNote: 0 },
      items: [{
        studentId: STU_A, studentName: 'Koa Picker', photos: [], rank: pickerRank, startedOn: '2024-08-15',
        reason: 'action_needed', reasonLabel: 'Break in Do today action', snippet: 'Family trip in Dec',
        actionNeededBy: '2026-11-28', missedInRow: 0,
        activeEnrollments: [{ id: 'recENR1', classId: CLASS_ID, className: 'Mon 4pm Samurai', day: 'Monday' }],
      }],
    };
    vi.mocked(requestAdmin).mockImplementation(async (path) => {
      if (path === 'pause-student/status') return { enabled: true, canWrite: true };
      if (path === 'pause-student/signals') return breakReport;
      return pausedRows;
    });
    act(() => render(<PauseReturns session={{ coachToken: 'c' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, host));
    await vi.waitFor(() => expect(host.querySelectorAll('.mima-pause-signal-card')).toHaveLength(1));
    expect(host.querySelector(`.mima-pause-signal-card svg.belt[aria-label="${pickerRank}"]`)).not.toBeNull();
    expect(host.querySelector(`.mima-admin-pause-list svg.belt[aria-label="${pickerRank}"]`)).not.toBeNull();
    expect(host.querySelector('.mima-admin-pause-list .belt--none[aria-label="No rank on file"]')).not.toBeNull();
  });
});

describe('2. All enrollments duplicate prevention & distinguishing genuine multiple records', () => {
  it('deduplicates repeated enrollment record IDs or duplicate student links while preserving genuinely distinct enrollment records', async () => {
    const dupRecord = {
      id: 'recDemoBkTSvrtJPZ',
      fields: {
        [STUDENT_LINK]: [STU_A, STU_A],
        [ENR.classLink]: [CLASS_ID],
        [ENR.status]: 'Enrolled!',
        [ENR.firstDay]: '2025-09-01',
      },
    };
    const distinctRecord = {
      id: 'recDemoJlWgwIQfCJ',
      fields: {
        [STUDENT_LINK]: [STU_A],
        [ENR.classLink]: [CLASS_ID],
        [ENR.status]: 'Enrolled! - For Summer',
        [ENR.firstDay]: '2024-06-01',
        [ENR.lastDay]: '2024-08-15',
      },
    };
    const db = createAdminData({
      adminEnrollments: async () => ({ complete: true, records: [dupRecord, dupRecord, distinctRecord] }),
      adminClasses: async () => ({ complete: true, records: [{ id: CLASS_ID, fields: { [CLS.name]: 'ID_01 - Mon 4pm - Samurai' } }] }),
      studentNames: async () => [{ id: STU_A, fields: { [SF.name]: 'Koa Sample', [PICK_RANK_FIELD]: ['Gray Belt, 1 White Stripe'] } }],
      rowsBetween: async () => ({ complete: true, records: [] }),
    } as unknown as Parameters<typeof createAdminData>[0], '');

    const rows = await db.enrollmentDirectory('2026-11-28', 'all');
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.id)).toEqual(['recDemoBkTSvrtJPZ', 'recDemoJlWgwIQfCJ']);
  });

  it('shows raw status and dates on genuine multiple enrollment records so they are distinguishable in table and cards', async () => {
    const twoRows: EnrollmentDirectoryRow[] = [
      { id: 'recENR1', studentId: STU_A, studentName: 'Koa Sample', photos: [], rank: 'Gray Belt, 1 White Stripe', startedOn: '2024-06-01', classId: CLASS_ID, className: 'Mon 4pm Samurai', classCode: 'ID_01', dayOfWeek: 'Monday', status: 'Enrolled!', statusGroup: 'Active', firstDay: '2025-09-01', lastDay: null, pauseStart: null, pauseEnd: null, countsTowardSpots: true, membershipLinked: true, switchedFrom: [], switchedTo: [], rate: { present: 8, possible: 9 } },
      { id: 'recENR2', studentId: STU_A, studentName: 'Koa Sample', photos: [], rank: 'Gray Belt, 1 White Stripe', startedOn: '2024-06-01', classId: CLASS_ID, className: 'Mon 4pm Samurai', classCode: 'ID_01', dayOfWeek: 'Monday', status: 'Enrolled! - For Summer', statusGroup: 'Active', firstDay: '2024-06-01', lastDay: '2024-08-15', pauseStart: null, pauseEnd: null, countsTowardSpots: true, membershipLinked: true, switchedFrom: [], switchedTo: [], rate: { present: 6, possible: 6 } },
    ];
    vi.mocked(requestAdmin).mockResolvedValueOnce(twoRows);
    act(() => render(<EnrollmentDirectory session={{ coachToken: 'c' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, host));
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(2));

    const tableRows = [...host.querySelectorAll('tbody tr')];
    expect(tableRows[0].textContent).toContain('Enrolled!');
    expect(tableRows[1].textContent).toContain('Enrolled! - For Summer');

    const cards = [...host.querySelectorAll('.mima-admin-enrollment-card')];
    expect(cards[0].querySelector('.mima-admin-enrollment-card-meta')?.textContent).toContain('From Sep 1, 2025');
    expect(cards[1].querySelector('.mima-admin-enrollment-card-meta')?.textContent).toContain('Enrolled! - For Summer');
    expect(cards[1].querySelector('.mima-admin-enrollment-card-meta')?.textContent).toContain('Jun 1, 2024 – Aug 15, 2024');
  });
});

describe('3. "We miss you" cards hide repeated belt text and show "Rank not set" only when empty', () => {
  it('draws the belt image without repeating rank text in meta, and shows Rank not set when rank is missing', async () => {
    const rankedRank = 'White Belt, 4 Gray Stripes';
    retentionTab.value = 'concerns';
    retentionStudents.value = {
      today: '2026-11-28',
      complete: true,
      windows: 1,
      students: [
        {
          id: STU_A, name: 'Koa Ranked', firstName: 'Koa', gender: null, age: '8', photos: [], rank: rankedRank,
          lastPromotion: '2026-08-01', presents60: 2, startedOn: '2025-01-15', active: true,
        },
        {
          id: STU_EMPTY, name: 'Malia Unranked', firstName: 'Malia', gender: null, age: '7', photos: [], rank: null,
          lastPromotion: null, presents60: 1, startedOn: '2026-06-01', active: true,
        },
      ],
      enrollments: [
        { id: 'recENR1', studentId: STU_A, classId: CLASS_ID, className: 'Mon 4pm Samurai', status: 'Enrolled!', paused: false, firstDay: '2025-01-15', lastDay: null, pauseStart: null, pauseEnd: null, current: true },
        { id: 'recENR2', studentId: STU_EMPTY, classId: CLASS_ID, className: 'Mon 4pm Samurai', status: 'Enrolled!', paused: false, firstDay: '2026-06-01', lastDay: null, pauseStart: null, pauseEnd: null, current: true },
      ],
    };
    retentionWindows.value = [{
      w: 0,
      from: '2026-09-29',
      to: '2026-11-28',
      presentOnly: false,
      complete: true,
      events: {
        [STU_A]: [
          ['2026-10-15', 'r', 1, 0, CLASS_ID],
          ['2026-11-16', 'r', 0, 1, CLASS_ID],
          ['2026-11-23', 'r', 0, 1, CLASS_ID],
        ],
        [STU_EMPTY]: [
          ['2026-10-15', 'r', 1, 0, CLASS_ID],
          ['2026-11-16', 'r', 0, 1, CLASS_ID],
          ['2026-11-23', 'r', 0, 1, CLASS_ID],
        ],
      },
    }];
    retentionGuardians.value = {
      [STU_A]: [{ name: 'Pat Ranked', phone: '202-555-0111' }],
      [STU_EMPTY]: [{ name: 'Sam Unranked', phone: '202-555-0112' }],
    };

    await act(async () => render(<RetentionPanel />, host));
    const cards = [...host.querySelectorAll('article.ret-card')];
    expect(cards).toHaveLength(2);

    const rankedCard = cards.find((c) => c.textContent?.includes('Koa Ranked'))!;
    const unrankedCard = cards.find((c) => c.textContent?.includes('Malia Unranked'))!;

    expect(rankedCard.querySelector(`svg.belt[aria-label="${rankedRank}"]`)).not.toBeNull();
    expect(rankedCard.querySelector('.follow__meta')?.textContent).not.toContain(rankedRank);
    expect(rankedCard.querySelector('.follow__meta')?.textContent).not.toContain('Rank not set');

    expect(unrankedCard.querySelector('.belt--none[aria-label="No rank on file"]')).not.toBeNull();
    expect(unrankedCard.querySelector('.follow__meta')?.textContent).toContain('Rank not set');
  });
});

describe('4. Pause returns empty "Break asked for, no pause set" section has no skeletons', () => {
  it('shows a calm empty state (and zero skeleton rows) when count is 0, and never shows count 0 with skeletons while loading', async () => {
    let resolveSignals!: (value: BreakSignalsReport) => void;
    const signalsPromise = new Promise<BreakSignalsReport>((resolve) => { resolveSignals = resolve; });

    vi.mocked(requestAdmin).mockImplementation(async (path) => {
      if (path === 'enrollments?scope=current') return [];
      if (path === 'pause-student/status') return { enabled: true, canWrite: true };
      if (path === 'pause-student/signals') return signalsPromise;
      throw new Error(`Unexpected path: ${path}`);
    });

    await act(async () => {
      render(<PauseReturns session={{ coachToken: 'c', personalToken: 'p' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, host);
    });

    // Wait for status to turn the section on while signals is still pending
    await vi.waitFor(() => expect(host.querySelector('[data-testid="break-signals-section"]')).not.toBeNull());
    const section = host.querySelector('[data-testid="break-signals-section"]')!;
    expect(section.querySelector('.mima-admin-skeleton')).toBeNull();
    expect(section.querySelector('[data-testid="break-signals-count"]')).toBeNull();

    // Now resolve signals with 0 items
    await act(async () => {
      resolveSignals({ asOf: '2026-11-28', horizonDays: 28, items: [], counts: { total: 0, actionNeeded: 0, missedAndNote: 0 } });
      await signalsPromise;
    });

    await vi.waitFor(() => expect(section.querySelector('[data-testid="break-signals-count"]')?.textContent).toBe('0'));
    expect(section.querySelector('.mima-admin-skeleton')).toBeNull();
    expect(section.querySelector('.mima-admin-loading')).toBeNull();
    expect(section.querySelector('[data-testid="break-signals-empty"]')?.textContent).toContain('No unpaused break requests right now.');
  });
});

describe('5. Contact-share picker search box has a placeholder', () => {
  it('renders placeholder="Search by name" on both GuardianSharePicker and ShareChoices search inputs', async () => {
    await act(async () => {
      render(
        <div>
          <GuardianSharePicker
            enabled
            guardians={[{ id: 'g1', name: 'Pat Example', relationship: 'Parent' }]}
            onContinue={() => {}}
          />
          <ShareChoices
            options={[{ id: STU_A, label: 'Koa', photos: [], rank: 'Gray Belt, 1 White Stripe', startedOn: '2024-08-15', today: '2026-11-28' }]}
            selected={[]}
            onChange={() => {}}
            label="Search friends"
          />
        </div>,
        host,
      );
    });

    const inputs = [...host.querySelectorAll<HTMLInputElement>('input[type="search"]')];
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      expect(input.getAttribute('placeholder')).toBe('Search by name');
    }
  });
});
