/** @vitest-environment happy-dom */
// v1.14.83 (CALAHR 3:15 PM item 5: Clay's card showed "CH" while his details showed the photo). The roster card, Student details
// and the Students' View draw a photo the same way: the saved copy if there is one, otherwise the photo's own address at once
// (a slow or stuck save can't leave initials); initials only with no photo, or when the image really fails to load.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { PhotoImg } from '../src/ui/Photo';
import { StudentCard } from '../src/ui/StudentCard';
import { StudentsViewBody } from '../src/ui/AttendanceViews';
import { activeClassId, classes, classesFor, selectedDate, serverRows, today } from '../src/state/store';

const URL1 = 'https://v5.airtableusercontent.com/fixture/clay.jpg';
const row = (over: Partial<RosterRow> = {}): RosterRow => ({
  id: 'recDemoCECyvsZdPY', gymId: 'mima', isTest: true, date: today.value, classId: 'recDemoKoyFYhEdqr', studentId: 'recDemoToVcDoAwpu', studentName: 'Clay Hale',
  firstName: 'Clay', soundsLike: null, prefers: null, photos: [{ id: 'attDemo0000000001', url: URL1 }], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null, className: 'Mon 3:10pm', startedOn: '2024-03-01', ...over,
});
let host: HTMLElement | null = null;
const draw = async (v: preact.VNode<any>) => { host = document.createElement('div'); document.body.appendChild(host); await act(async () => render(v, host!)); return host; }; // eslint-disable-line @typescript-eslint/no-explicit-any
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('item 5: card and details show the same photo', () => {
  it('while the photo cache is still busy (download never answers), the card AND the details show the photo, never initials', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {}))); // a download that never answers
    selectedDate.value = today.value;
    classes.value = [{ id: 'recDemoKoyFYhEdqr', label: 'Mon 3:10pm', rosterChangeCount: 0 }];
    classesFor.value = { date: today.value, list: classes.value };
    activeClassId.value = 'recDemoKoyFYhEdqr';
    serverRows.value = [row()];
    const card = await draw(h(StudentCard, { row: row() }));
    expect(card.querySelector('.card__photo img.photo-img')!.getAttribute('src')).toBe(URL1);
    expect(card.querySelector('.card__photo .photo-initials')).toBeNull();
    await act(async () => render(null, host!));
    await act(async () => render(h(StudentsViewBody, { row: row(), data: null, loading: false }), host!));
    expect(host!.querySelector('.sv2__photo img.photo-img')!.getAttribute('src')).toBe(URL1);
  });
  it('no photo: initials in both; a photo that fails to load (and no saved copy): initials, not a broken image', async () => {
    const none = await draw(h(PhotoImg, { photos: [], name: 'Clay Hale' }));
    expect(none.querySelector('.photo-initials')!.textContent).toBe('CH');
    await act(async () => render(null, host!));
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 410 })));
    await act(async () => render(h(PhotoImg, { photos: [{ id: 'attDemoMissing001', url: 'https://example.invalid/gone.jpg' }], name: 'Clay Hale' }), host!));
    const img = host!.querySelector('img.photo-img')!;
    await act(async () => { img.dispatchEvent(new Event('error')); await new Promise((r) => setTimeout(r, 20)); });
    expect(host!.querySelector('.photo-initials')!.textContent).toBe('CH');
    expect(host!.querySelector('img.photo-img')).toBeNull();
  });
});
