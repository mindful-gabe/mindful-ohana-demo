/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StudentDirectory } from '../src/admin/StudentDirectory';
import { EnrollmentDirectory } from '../src/admin/EnrollmentDirectory';
import { TrialsWaitlist } from '../src/admin/TrialsWaitlist';
import { PauseReturns } from '../src/admin/PauseReturns';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { requestAdmin } from '../src/admin/api';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
import { today } from '../src/state/store';
import type { StudentDirectoryRow } from '../src/admin/studentDirectoryTypes';
import type { EnrollmentDirectoryRow } from '../src/admin/enrollmentDirectoryTypes';
import type { TrialsWaitlistReport } from '../src/admin/trialsWaitlistTypes';

vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(), AdminRequestError: Error }));

const PHOTO_URL = 'https://v5.airtableusercontent.com/sample/student-portrait.jpg';

const sampleStudents: StudentDirectoryRow[] = [
  {
    id: 'recDemoToVcDoAwpu',
    name: 'Lani Sample',
    lastName: 'Sample',
    age: 8,
    birthMonth: '2018-05',
    dobMissing: false,
    enrolled: true,
    types: ['active student'],
    rank: 'Gray Belt',
    photos: [{ id: 'attLani01', url: PHOTO_URL }],
    startedOn: '2024-08-15',
    enrollmentCount: 2,
    guardians: ['Pat Sample'],
    enrollments: [{ id: 'recENR01', classId: 'recCLS01', className: 'Mon 4:00pm Samurai', firstDay: '2024-08-15', lastDay: null }],
  },
  {
    id: 'recDemodamvpYDXrZ',
    name: 'Koa Newbie',
    lastName: 'Newbie',
    age: 6,
    birthMonth: '2020-02',
    dobMissing: false,
    enrolled: true,
    types: ['active student'],
    rank: 'White Belt',
    photos: [],
    startedOn: '2026-11-24',
    enrollmentCount: 1,
    guardians: ['Chris Newbie'],
    enrollments: [{ id: 'recENR02', classId: 'recCLS02', className: 'Tue 3:10pm Minis', firstDay: '2026-11-24', lastDay: null }],
  },
  {
    id: 'recDemoLRCSxHAMwf',
    name: 'Malia Minimal',
    lastName: 'Minimal',
    age: null,
    birthMonth: null,
    dobMissing: true,
    enrolled: true,
    types: [],
    rank: '',
    photos: [],
    startedOn: null,
    enrollmentCount: 1,
    guardians: [],
    enrollments: [{ id: 'recENR03', classId: 'recCLS01', className: 'Mon 4:00pm Samurai', firstDay: null, lastDay: null }],
  },
];

const sampleEnrollments: EnrollmentDirectoryRow[] = [
  {
    id: 'recENR01',
    studentId: 'recDemoToVcDoAwpu',
    studentName: 'Lani Sample',
    photos: [{ id: 'attLani01', url: PHOTO_URL }],
    rank: 'Gray Belt',
    startedOn: '2024-08-15',
    classId: 'recCLS01',
    className: 'Mon 4:00pm Samurai',
    classCode: 'ID_01',
    dayOfWeek: 'Monday',
    status: 'Enrolled!',
    statusGroup: 'Active',
    firstDay: '2024-08-15',
    lastDay: null,
    pauseStart: null,
    pauseEnd: null,
    countsTowardSpots: true,
    membershipLinked: true,
    switchedFrom: [],
    switchedTo: [],
    rate: { present: 10, possible: 12 },
  },
  {
    id: 'recENR03',
    studentId: 'recDemoLRCSxHAMwf',
    studentName: 'Malia Minimal',
    photos: [],
    rank: null,
    startedOn: null,
    classId: 'recCLS01',
    className: 'Mon 4:00pm Samurai',
    classCode: 'ID_01',
    dayOfWeek: 'Monday',
    status: 'Enrolled!',
    statusGroup: 'Active',
    firstDay: null,
    lastDay: null,
    pauseStart: null,
    pauseEnd: null,
    countsTowardSpots: true,
    membershipLinked: false,
    switchedFrom: [],
    switchedTo: [],
    rate: { present: 0, possible: 0 },
  },
];

let root: HTMLDivElement;

beforeEach(() => {
  today.value = '2026-11-28';
  clearAdminResourceCache();
  vi.resetAllMocks();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  root = document.createElement('div');
  document.body.append(root);
});

afterEach(() => {
  act(() => render(null, root));
  root.remove();
  vi.unstubAllGlobals();
});

describe('MIMA_ADMIN_PERSON_LINE: Students directory', () => {
  it('flag OFF leaves Students directory unchanged (no PersonLine, no belt image, no Member since)', async () => {
    vi.mocked(requestAdmin).mockResolvedValueOnce(sampleStudents);
    const onSelect = vi.fn();
    act(() => render(<StudentDirectory session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={onSelect} personLineEnabled={false} />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('.mima-admin-student-card')).toHaveLength(3));

    expect(root.querySelector('[data-testid="person-line"]')).toBeNull();
    expect(root.querySelector('.belt')).toBeNull();
    expect(root.textContent).not.toContain('Member since');
    expect(root.textContent).not.toContain('New member');

    root.querySelector<HTMLButtonElement>('.mima-admin-student-card .mima-admin-link')?.click();
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'recDemoToVcDoAwpu', name: 'Lani Sample' }));
  });

  it('flag ON renders photo/initials, belt image, Member-since / New member, and degrades calmly when missing', async () => {
    vi.mocked(requestAdmin).mockResolvedValueOnce(sampleStudents);
    const onSelect = vi.fn();
    act(() => render(<StudentDirectory session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={onSelect} personLineEnabled />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('.mima-admin-student-card')).toHaveLength(3));

    const cards = [...root.querySelectorAll('.mima-admin-student-card')];
    expect(cards.every((c) => c.querySelector('[data-testid="person-line"]') !== null)).toBe(true);

    // 1. Photo + belt + Member since
    const laniImg = cards[0].querySelector<HTMLImageElement>('img.person-line__photo');
    expect(laniImg?.getAttribute('src')).toBe(PHOTO_URL);
    expect(laniImg?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(cards[0].querySelector('svg.belt[aria-label="Gray Belt"]')).not.toBeNull();
    expect(cards[0].querySelector('.person-line__since')?.textContent).toBe('Member since 2024 (2 yrs, 3 mos)');

    // 2. Initials + belt + New member (first week)
    expect(cards[1].querySelector('img.person-line__photo')).toBeNull();
    expect(cards[1].querySelector('.photo-initials')?.textContent).toBe('KN');
    expect(cards[1].querySelector('svg.belt[aria-label="White Belt"]')).not.toBeNull();
    expect(cards[1].querySelector('.person-line__since')?.textContent).toBe('New member');

    // 3. Missing photo, rank, and start date degrades calmly (never invents a date)
    expect(cards[2].querySelector('.photo-initials')?.textContent).toBe('MM');
    expect(cards[2].querySelector('.belt--none[aria-label="No rank on file"]')).not.toBeNull();
    expect(cards[2].querySelector('.person-line__since')).toBeNull();
    expect(cards[2].textContent).not.toContain('Member since');
    expect(cards[2].textContent).not.toContain('New member');

    // Search + tap-through still work
    const search = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => {
      search.value = 'Lani';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(root.querySelectorAll('.mima-admin-student-card')).toHaveLength(1);
    root.querySelector<HTMLButtonElement>('.mima-admin-student-card .mima-admin-link')?.click();
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'recDemoToVcDoAwpu', name: 'Lani Sample' }));
  });

  it('falls back to initials when a student photo fails to load', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 410 })));
    vi.mocked(requestAdmin).mockResolvedValueOnce([
      { ...sampleStudents[0], photos: [{ id: 'attBroken01', url: 'https://v5.airtableusercontent.com/sample/expired.jpg' }] },
    ]);
    act(() => render(<StudentDirectory session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, root));
    await vi.waitFor(() => expect(root.querySelector('img.person-line__photo')).not.toBeNull());

    const img = root.querySelector<HTMLImageElement>('img.person-line__photo')!;
    await act(async () => {
      img.dispatchEvent(new Event('error'));
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
    expect(root.querySelector('img.person-line__photo')).toBeNull();
    expect(root.querySelector('.photo-initials')?.textContent).toBe('LS');
  });
});

describe('MIMA_ADMIN_PERSON_LINE: Enrollments directory', () => {
  it('flag OFF leaves Enrollments directory unchanged', async () => {
    vi.mocked(requestAdmin).mockResolvedValueOnce(sampleEnrollments);
    act(() => render(<EnrollmentDirectory session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled={false} />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('tbody tr')).toHaveLength(2));

    expect(root.querySelector('[data-testid="person-line"]')).toBeNull();
    expect(root.querySelector('.belt')).toBeNull();
    expect(root.textContent).not.toContain('Member since');
  });

  it('flag ON renders PersonLine in both table rows and mobile cards and degrades calmly when missing', async () => {
    vi.mocked(requestAdmin).mockResolvedValueOnce(sampleEnrollments);
    const onSelect = vi.fn();
    act(() => render(<EnrollmentDirectory session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={onSelect} personLineEnabled />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('tbody tr')).toHaveLength(2));

    const tableRows = [...root.querySelectorAll('tbody tr')];
    const cards = [...root.querySelectorAll('.mima-admin-enrollment-card')];
    expect(cards).toHaveLength(2);

    // Table row 0: photo + belt + Member since
    expect(tableRows[0].querySelector('img.person-line__photo')?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(tableRows[0].querySelector('svg.belt[aria-label="Gray Belt"]')).not.toBeNull();
    expect(tableRows[0].querySelector('.person-line__since')?.textContent).toBe('Member since 2024 (2 yrs, 3 mos)');

    // Table row 1: missing photo, rank, start date -> initials, empty belt band, no tenure line
    expect(tableRows[1].querySelector('.photo-initials')?.textContent).toBe('MM');
    expect(tableRows[1].querySelector('.belt--none')).not.toBeNull();
    expect(tableRows[1].querySelector('.person-line__since')).toBeNull();

    // Mobile cards also render PersonLine
    expect(cards[0].querySelector('[data-testid="person-line"]')).not.toBeNull();
    expect(cards[0].querySelector('.person-line__since')?.textContent).toBe('Member since 2024 (2 yrs, 3 mos)');
    expect(cards[1].querySelector('.photo-initials')?.textContent).toBe('MM');
    expect(cards[1].querySelector('.person-line__since')).toBeNull();

    // Tap-through on mobile card opens student detail
    cards[0].querySelector<HTMLButtonElement>('.mima-admin-link')?.click();
    expect(onSelect).toHaveBeenCalledWith({ id: 'recDemoToVcDoAwpu', name: 'Lani Sample', enrollmentId: 'recENR01' });
  });
});

describe('MIMA_ADMIN_PERSON_LINE: Trials & Waitlist and Pause Returns', () => {
  const waitlistData: TrialsWaitlistReport = {
    asOf: '2026-11-28',
    week: { from: '2026-11-23', to: '2026-11-29' },
    totals: { trialsThisWeek: 1, waitlisted: 1, classesWithOpenSpots: 1 },
    classes: [{
      id: 'recCLS01',
      name: 'Mon 4:00pm Samurai',
      code: 'ID_01',
      status: 'Active: Current',
      dayOfWeek: 'Monday',
      day: 'Monday',
      time: '4:00 PM',
      capacity: 8,
      filled: 6,
      available: 2,
      readyToOffer: true,
      enrollments: [
        {
          enrollmentId: 'recENRw1',
          studentId: 'recDemoToVcDoAwpu',
          studentName: 'Lani Sample',
          photos: [{ id: 'attLani01', url: PHOTO_URL }],
          rank: 'Gray Belt',
          startedOn: '2024-08-15',
          status: 'Waitlisted',
          enrollmentStatus: 'Waitlisted',
          startDate: null,
          createdDate: '2026-11-01',
          waitingSince: '2026-11-01',
          daysWaiting: 27,
          age: 8,
          birthMonth: '2018-05',
        },
        {
          enrollmentId: 'recENRw2',
          studentId: 'recDemoLRCSxHAMwf',
          studentName: 'Malia Minimal',
          photos: [],
          rank: null,
          startedOn: null,
          status: 'Trial',
          enrollmentStatus: 'Onboarding/Trial',
          startDate: '2026-11-28',
          createdDate: '2026-11-25',
          waitingSince: '2026-11-25',
          daysWaiting: 3,
          age: null,
          birthMonth: null,
        },
      ],
    }],
  };

  it('Trials & Waitlist: flag OFF unchanged; flag ON shows PersonLine with calm fallback', async () => {
    vi.mocked(requestAdmin).mockImplementation(async (path) =>
      path === 'trials-waitlist/status' ? { enabled: true } : waitlistData);

    act(() => render(<TrialsWaitlist session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled={false} />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('.mima-admin-waitlist-students li')).toHaveLength(2));
    expect(root.querySelector('[data-testid="person-line"]')).toBeNull();

    act(() => render(<TrialsWaitlist session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('[data-testid="person-line"]')).toHaveLength(2));
    const items = [...root.querySelectorAll('.mima-admin-waitlist-students li')];
    expect(items[0].querySelector('img.person-line__photo')?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(items[0].querySelector('svg.belt[aria-label="Gray Belt"]')).not.toBeNull();
    expect(items[0].querySelector('.person-line__since')?.textContent).toBe('Member since 2024 (2 yrs, 3 mos)');
    expect(items[1].querySelector('.photo-initials')?.textContent).toBe('MM');
    expect(items[1].querySelector('.belt--none')).not.toBeNull();
    expect(items[1].querySelector('.person-line__since')).toBeNull();
  });

  it('Pause Returns: flag OFF unchanged; flag ON shows PersonLine with photo/initials, belt, and tenure', async ({ onTestFinished }) => {
    // Pause Returns reads the studio clock directly. Keep its date aligned with the tenure fixture.
    const fixtureNow = zonedTimeToMs(today.value, '12:00');
    setClock(() => fixtureNow);
    onTestFinished(() => setClock());

    const pausedRows: EnrollmentDirectoryRow[] = [
      {
        ...sampleEnrollments[0],
        id: 'recENRpaused1',
        status: 'Enrolled! - Paused',
        statusGroup: 'Paused (spot held)',
        pauseStart: '2026-11-01',
        pauseEnd: '2026-12-05',
      },
      {
        ...sampleEnrollments[1],
        id: 'recENRpaused2',
        status: 'Enrolled! - Paused',
        statusGroup: 'Paused (spot held)',
        pauseStart: '2026-10-01',
        pauseEnd: null,
      },
    ];
    vi.mocked(requestAdmin).mockImplementation(async (path) => {
      if (path === 'pause-student/status') return { enabled: false };
      return pausedRows;
    });

    act(() => render(<PauseReturns session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled={false} />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('.mima-admin-pause-list li')).toHaveLength(2));
    expect(root.querySelector('[data-testid="person-line"]')).toBeNull();

    act(() => render(<PauseReturns session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={() => {}} personLineEnabled />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('[data-testid="person-line"]')).toHaveLength(2));
    const items = [...root.querySelectorAll('.mima-admin-pause-list li')];
    expect(items[0].querySelector('img.person-line__photo')?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(items[0].querySelector('svg.belt[aria-label="Gray Belt"]')).not.toBeNull();
    expect(items[0].querySelector('.person-line__since')?.textContent).toBe('Member since 2024 (2 yrs, 3 mos)');
    expect(items[1].querySelector('.photo-initials')?.textContent).toBe('MM');
    expect(items[1].querySelector('.belt--none')).not.toBeNull();
    expect(items[1].querySelector('.person-line__since')).toBeNull();
  });
});
