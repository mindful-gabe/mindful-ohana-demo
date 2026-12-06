/** @vitest-environment happy-dom */
// Family photos P1 UI (FAMILY_FLAG_PHOTOS). Made-up fixture children; the photos API is stubbed (no network, no R2).
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { photos, type PhotoTile } from '../../src/family/api';
import { me, screen } from '../../src/family/store';
import { ClassmateScreen, PhotoScreen, PhotosScreen } from '../../src/family/Photos';

const tile = (i: number, over: Partial<PhotoTile> = {}): PhotoTile => ({ id: `ph_test${String(i).padStart(6, '0')}`, takenOn: '2026-11-19', uploader: 'Gabe', likes: 0, liked: false, thumb: `memory://photos/t${i}`, ...over });
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  me.value = {
    familyId: 'f1', via: 'phone', today: '2026-11-19', guardians: [{ firstName: 'Leilani' }], contactPrefs: { smsPromos: false, smsSurveys: false }, possibleDuplicate: false,
    children: [
      { id: 'recDemoSTUmiaXXXX', firstName: 'Mia', lastName: 'Meadow', photoUrl: null, rank: null, firstDay: '2024-09-01', classes60: 8, enrollments: [], history: [] },
      { id: 'recDemoSTUkaiXXXX', firstName: 'Kai', lastName: 'Meadow', photoUrl: null, rank: null, firstDay: '2025-02-01', classes60: 4, enrollments: [], history: [] },
    ],
  } as never;
  vi.spyOn(photos, 'bell').mockResolvedValue({ unread: true, items: [{ id: 'nt_1', type: 'photos_added', childId: 'recDemoSTUmiaXXXX', text: 'Gabe added 3 photos of Mia', createdAt: '2026-11-19T20:00:00Z', read: false }] });
  vi.spyOn(photos, 'classmates').mockResolvedValue({ classmates: [] });
  vi.spyOn(photos, 'settings').mockResolvedValue({ childId: 'recDemoSTUmiaXXXX', settings: { profileVisible: false, academyPhotoOptOut: false, allowParentUploadsOfMyChild: false } });
});
afterEach(() => {
  render(null, host);
  host.remove();
  vi.restoreAllMocks();
});

describe('own profile (no feed)', () => {
  it('first child by default, chips to switch, three blocks in order, 24-per-page Older/Newer, tiles show date + uploader + like', async () => {
    const profile = vi.spyOn(photos, 'profile').mockImplementation(async (_c, block, page = 0) => ({
      child: { id: 'recDemoSTUmiaXXXX', firstName: 'Mia' }, block, page,
      items: block === 'tagged' ? Array.from({ length: page ? 2 : 24 }, (_, i) => tile(page * 24 + i)) : block === 'academy' ? [tile(99, { uploader: 'Renee' })] : [],
      older: block === 'tagged' && page === 0, newer: block === 'tagged' && page > 0,
    }));
    render(h(PhotosScreen, { id: undefined }), host);
    await flush();
    expect(host.querySelector('.ph-header h1')!.textContent).toBe('Mia Meadow');
    expect([...host.querySelectorAll('.ph-chips button')].map((b) => b.textContent)).toEqual(['Mia', 'Kai']);
    expect([...host.querySelectorAll('.ph-block h2')].map((x) => x.textContent)).toEqual(['Photos of Mia', 'Photos you uploaded', 'All academy photos']);
    const tagged = host.querySelectorAll('.ph-block')[0];
    expect(tagged.querySelectorAll('.ph-tile')).toHaveLength(24);
    expect(tagged.querySelector('figcaption')!.textContent).toContain('Gabe');
    ([...tagged.querySelectorAll('button')].find((b) => b.textContent === 'Older') as HTMLButtonElement).click();
    await flush();
    expect(profile).toHaveBeenCalledWith('recDemoSTUmiaXXXX', 'tagged', 1);
    expect(host.querySelectorAll('.ph-block')[0].querySelectorAll('.ph-tile')).toHaveLength(2);
    expect(host.textContent).toContain('No photos yet.'); // uploads block
    // no infinite scroll: nothing loads on scroll, only on the buttons
    const calls = profile.mock.calls.length;
    window.dispatchEvent(new Event('scroll'));
    await flush();
    expect(profile.mock.calls.length).toBe(calls);
  });

  it('like toggles one per family; settings save one field at a time', async () => {
    vi.spyOn(photos, 'profile').mockImplementation(async (_c, block) => ({ child: { id: 'recDemoSTUmiaXXXX', firstName: 'Mia' }, block, page: 0, items: block === 'tagged' ? [tile(1)] : [], older: false, newer: false }));
    const like = vi.spyOn(photos, 'like').mockResolvedValue({ likes: 1, liked: true });
    const save = vi.spyOn(photos, 'saveSettings').mockResolvedValue({ childId: 'recDemoSTUmiaXXXX', settings: { profileVisible: true, academyPhotoOptOut: false, allowParentUploadsOfMyChild: false } });
    render(h(PhotosScreen, { id: undefined }), host);
    await flush();
    (host.querySelector('.ph-like') as HTMLButtonElement).click();
    await flush();
    expect(like).toHaveBeenCalledWith('ph_test000001', true);
    expect(host.querySelector('.ph-like')!.textContent).toBe('♥ 1');
    const box = host.querySelector('.ph-settings input') as HTMLInputElement;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await flush();
    expect(save).toHaveBeenCalledWith('recDemoSTUmiaXXXX', { profileVisible: true });
  });

  it('the bell: a dot (no number), opening an item marks it read and opens that child; Mark all read', async () => {
    vi.spyOn(photos, 'profile').mockResolvedValue({ child: { id: 'x', firstName: 'Mia' }, block: 'tagged', page: 0, items: [], older: false, newer: false });
    const read = vi.spyOn(photos, 'read').mockResolvedValue({ ok: true, marked: 1 });
    render(h(PhotosScreen, { id: undefined }), host);
    await flush();
    expect(host.querySelector('.ph-bell .f-dot')).not.toBeNull(); // Ohana D2.9
    expect(host.querySelector('.ph-bell .f-badge')).toBeNull();
    (host.querySelector('.ph-bell__btn') as HTMLButtonElement).click();
    await flush();
    expect(host.querySelector('.ph-bell__item')!.textContent).toContain('Gabe added 3 photos of Mia');
    ([...host.querySelectorAll('.ph-bell button')].find((b) => b.textContent === 'Mark all read') as HTMLButtonElement).click();
    await flush();
    expect(read).toHaveBeenCalledWith({ all: true });
    // the panel stays open after "Mark all read"
    (host.querySelector('.ph-bell__item') as HTMLButtonElement).click();
    await flush();
    expect(read).toHaveBeenCalledWith({ ids: ['nt_1'] });
    expect(screen.value).toEqual({ name: 'photos', id: 'recDemoSTUmiaXXXX' });
  });
});

describe('photo view', () => {
  it('shows the display image, other children as "a classmate", Download only for own child; a hidden photo says so', async () => {
    vi.spyOn(photos, 'photo').mockResolvedValueOnce({ ...tile(1), display: 'memory://photos/d1', tags: ['Mia', 'a classmate'], canDownload: true });
    render(h(PhotoScreen, { id: 'ph_test000001' }), host);
    await flush();
    expect(host.querySelector('figcaption')!.textContent).toContain('Mia, a classmate');
    expect(host.querySelector('a[download]')).not.toBeNull();
    const { ApiError } = await import('../../src/family/api');
    vi.spyOn(photos, 'photo').mockRejectedValueOnce(new ApiError(404, 'not_found', 'Not found.'));
    render(null, host);
    render(h(PhotoScreen, { id: 'ph_test000002' }), host);
    await flush();
    expect(host.textContent).toContain("This photo isn't available.");
  });
});

describe('flag wiring', () => {
  it('App renders the photo screens only with flags.photos and lands there at sign-in', async () => {
    const { readFileSync } = await import('node:fs');
    const app = readFileSync('src/family/App.tsx', 'utf8');
    expect(app).toMatch(/s\.name === 'photos' && config\.value\?\.flags\.photos \? <PhotosScreen/);
    expect(app).toMatch(/if \(signedIn && config\.value\?\.flags\.photos && screen\.value\.name === 'tab'\) screen\.value = \{ name: 'photos' \};/);
  });
});

describe('Classmates (P1)', () => {
  it('lists sharing classmates under the profile and opens one with only first name + last initial', async () => {
    vi.spyOn(photos, 'profile').mockImplementation(async (_c, block, page = 0) => ({ child: { id: 'recDemoSTUmiaXXXX', firstName: 'Mia' }, block, page, items: [], older: false, newer: false }));
    vi.spyOn(photos, 'classmates').mockResolvedValue({ classmates: [{ id: 'recDemoSTUpuaXXXX', label: 'Pualani M.' }] });
    const one = vi.spyOn(photos, 'classmate').mockResolvedValue({ child: { id: 'recDemoSTUpuaXXXX', label: 'Pualani M.' }, items: [tile(1, { uploader: 'A parent' })], page: 0, older: false, newer: false });
    render(h(PhotosScreen, { id: undefined }), host);
    await flush();
    const sec = host.querySelector('.ph-classmates')!;
    expect(sec.textContent).toContain('Pualani M.');
    (sec.querySelector('button') as HTMLButtonElement).click();
    expect(screen.value).toEqual({ name: 'classmate', id: 'recDemoSTUpuaXXXX', back: 'recDemoSTUmiaXXXX' });
    render(h(ClassmateScreen, { id: 'recDemoSTUpuaXXXX', back: 'recDemoSTUmiaXXXX' }), host);
    await flush();
    expect(one).toHaveBeenCalledWith('recDemoSTUpuaXXXX', 0);
    expect(host.querySelector('h1')!.textContent).toBe('Pualani M.');
    expect(host.querySelectorAll('.ph-tile')).toHaveLength(1);
    expect(host.textContent).not.toMatch(/Marsh|% of classes|Attending/);
  });
  it('no section when the flag is off or nobody shares; a profile that stopped sharing says so', async () => {
    vi.spyOn(photos, 'profile').mockImplementation(async (_c, block, page = 0) => ({ child: { id: 'recDemoSTUmiaXXXX', firstName: 'Mia' }, block, page, items: [], older: false, newer: false }));
    vi.spyOn(photos, 'classmates').mockRejectedValue(new Error('404'));
    vi.spyOn(photos, 'classmate').mockRejectedValue(new Error('404'));
    render(h(PhotosScreen, { id: undefined }), host);
    await flush();
    expect(host.querySelector('.ph-classmates')).toBeNull();
    render(h(ClassmateScreen, { id: 'recDemoSTUpuaXXXX' }), host);
    await flush();
    expect(host.textContent).toContain("This profile isn't shared right now.");
  });
});
