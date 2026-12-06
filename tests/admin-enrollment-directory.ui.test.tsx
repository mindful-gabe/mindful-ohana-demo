/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { EnrollmentDirectory } from '../src/admin/EnrollmentDirectory';
import { requestAdmin } from '../src/admin/api';
import { today } from '../src/state/store';

vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(), AdminRequestError: Error }));

it('shows student and dates, filters by both class and status, and keeps the view read-only', async () => {
  const first = { id: 'enrollment1', studentId: 'student1', studentName: 'Sample Student', classId: 'class1', className: 'Minis',
    status: 'Ended', statusGroup: 'Ended / other', rate: { present: 0, possible: 0 }, switchedFrom: [], switchedTo: [], firstDay: '2025-01-02', lastDay: '2026-03-04' };
  vi.mocked(requestAdmin).mockResolvedValueOnce([
    first, { ...first, id: 'enrollment2', status: 'Enrolled!', statusGroup: 'Active', lastDay: null },
    { ...first, id: 'enrollment3', classId: 'class2', className: 'Samurai', studentName: 'Sample Sibling' },
  ]);
  const onSelect = vi.fn();
  const root = document.createElement('div');
  document.body.append(root);
  try {
    act(() => render(<EnrollmentDirectory session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={onSelect} />, root));
    await vi.waitFor(() => expect(root.querySelector('tbody tr')).not.toBeNull());
    const cards = () => [...root.querySelectorAll('tbody tr')];
    expect(cards()).toHaveLength(3);
    expect(cards()[0].textContent).toContain('Jan 2, 2025Mar 4, 2026');
    const [scope, classSelect] = root.querySelectorAll('select');
    const select = (element: HTMLSelectElement, value: string) => act(() => {
      element.value = value;
      element.dispatchEvent(new Event('change'));
    });
    const sort = Array.from(root.querySelectorAll('select')).find((element) => element.parentElement?.textContent?.startsWith('Sort by'))!;
    select(sort, '0:true');
    expect(cards().map((row) => row.querySelector('button')?.textContent)).toEqual([
      'Sample Student', 'Sample Student', 'Sample Sibling',
    ]);
    select(sort, '0:false');
    expect(cards()[0].querySelector('button')?.textContent).toBe('Sample Sibling');
    select(sort, '');
    expect(cards()[0].querySelector('button')?.textContent).toBe('Sample Student');
    select(classSelect, 'class1');
    const status = [...root.querySelectorAll('label')].find((label) => label.textContent?.includes('Ended / other'))?.querySelector('input');
    if (!status) throw new Error('Missing status filter');
    act(() => { status.checked = true; status.dispatchEvent(new Event('change')); });
    expect(cards()).toHaveLength(1);
    expect(cards()[0].textContent).toContain('Sample Student');
    cards()[0].querySelector('button')?.click();
    expect(onSelect).toHaveBeenCalledWith({ id: 'student1', name: 'Sample Student', enrollmentId: 'enrollment1' });
    expect(requestAdmin).toHaveBeenCalledTimes(1);
    vi.mocked(requestAdmin).mockResolvedValueOnce([
      { ...first, id: 'enrollment2', status: 'Enrolled!', statusGroup: 'Active', lastDay: null },
    ]);
    select(scope, 'current');
    await vi.waitFor(() => expect(cards()).toHaveLength(1));
    expect(cards()[0].textContent).toContain('Active');
    expect(requestAdmin).toHaveBeenNthCalledWith(2, 'enrollments?scope=current', expect.anything(), expect.anything());
    expect(root.querySelector('[data-testid="person-line"]')).toBeNull();
  } finally {
    act(() => render(null, root));
    root.remove();
    vi.unstubAllGlobals();
  }
});

it('renders PersonLine with photo/initials, belt image, and Member-since when personLineEnabled is true', async () => {
  today.value = '2026-11-28';
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  vi.mocked(requestAdmin).mockResolvedValueOnce([
    {
      id: 'enr-1', studentId: 'stu-1', studentName: 'Koa Sample',
      photos: [{ id: 'att1', url: 'https://v5.airtableusercontent.com/sample/koa.jpg' }],
      rank: 'Gray Belt', startedOn: '2024-08-15',
      classId: 'class1', className: 'Minis', classCode: 'ID_01', dayOfWeek: 'Monday',
      status: 'Enrolled!', statusGroup: 'Active', firstDay: '2024-08-15', lastDay: null,
      pauseStart: null, pauseEnd: null, countsTowardSpots: true, membershipLinked: true,
      switchedFrom: [], switchedTo: [], rate: { present: 8, possible: 10 },
    },
    {
      id: 'enr-2', studentId: 'stu-2', studentName: 'Nalu Fresh',
      photos: [], rank: null, startedOn: '2026-11-25',
      classId: 'class1', className: 'Minis', classCode: 'ID_01', dayOfWeek: 'Monday',
      status: 'Enrolled!', statusGroup: 'Active', firstDay: '2026-11-25', lastDay: null,
      pauseStart: null, pauseEnd: null, countsTowardSpots: true, membershipLinked: false,
      switchedFrom: [], switchedTo: [], rate: { present: 1, possible: 1 },
    },
  ]);
  const onSelect = vi.fn();
  const root = document.createElement('div');
  document.body.append(root);
  try {
    act(() => render(<EnrollmentDirectory session={{ coachToken: '' }} onUnauthorized={() => {}} onSelect={onSelect} personLineEnabled />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('tbody tr')).toHaveLength(2));
    const rows = [...root.querySelectorAll('tbody tr')];
    expect(rows[0].querySelector('[data-testid="person-line"]')).not.toBeNull();
    const img = rows[0].querySelector<HTMLImageElement>('img.person-line__photo');
    expect(img?.getAttribute('src')).toBe('https://v5.airtableusercontent.com/sample/koa.jpg');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
    expect(rows[0].querySelector('svg.belt[aria-label="Gray Belt"]')).not.toBeNull();
    expect(rows[0].textContent).toContain('Member since 2024 (2 yrs, 3 mos)');

    expect(rows[1].querySelector('.photo-initials')?.textContent).toBe('NF');
    expect(rows[1].querySelector('.belt--none')).not.toBeNull();
    expect(rows[1].textContent).toContain('New member');

    rows[0].querySelector('button')?.click();
    expect(onSelect).toHaveBeenCalledWith({ id: 'stu-1', name: 'Koa Sample', enrollmentId: 'enr-1' });
  } finally {
    act(() => render(null, root));
    root.remove();
    vi.unstubAllGlobals();
  }
});
