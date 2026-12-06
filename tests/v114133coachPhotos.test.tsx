/** @vitest-environment happy-dom */
// v1.14.133 (Gabe 28 Nov): the coach sign-in picker shows photo tiles (name underneath, big iPad targets; initials tile when there
// is no photo). Photos come from the coach's own Students record and only go to a trusted device (the names list needs no session).
// Made-up coaches, records and URLs.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { coachPhotoFormula, coachPhotoTarget, createCoachPhotos, COACH_PHOTOS_CACHE_MS } from '../server/coachPhotos.mjs';
import { loginCoaches, loginCoachPhotos } from '../src/state/coachLogin';
import { CoachLoginPanel } from '../src/ui/CoachLogin';

const STAFF = [{ name: 'Gabe' }, { name: 'Milo Hartwell' }, { name: 'Thea Brook' }];

describe('server: where a coach photo comes from', () => {
  it('the app entry staffId first, else the configured staff member with that first name; nothing for unknown names', () => {
    expect(coachPhotoTarget({ key: 'sam', first: 'Sam', staffId: 'recDemoGmeMcRYalp' }, STAFF)).toEqual({ id: 'recDemoGmeMcRYalp' });
    expect(coachPhotoTarget({ key: 'milo', first: 'Milo', staffId: null }, STAFF)).toEqual({ name: 'Milo Hartwell' });
    expect(coachPhotoTarget({ key: 'zed', first: 'Zed', staffId: null }, STAFF)).toBeNull();
    expect(coachPhotoTarget({ key: 'x', first: 'Milo', staffId: 'not-a-record' }, STAFF)).toEqual({ name: 'Milo Hartwell' });
    expect(coachPhotoFormula([{ id: 'recDemoGmeMcRYalp' }, { name: 'Milo Hartwell' }, null, { name: 'Bad"Name' }])).toBe('OR(RECORD_ID()="recDemoGmeMcRYalp", FIND("milo hartwell", LOWER({student}&"")))'); // v1.14.137: FIND (a "Coach " prefix matches)
  });
  it('only a trusted device gets photos; cached 10 minutes; https URLs only', async () => {
    let t = 1_000;
    let reads = 0;
    const client = { searchStudents: async () => { reads++; return [
      { id: 'recDemotZpkQHRzMp', fields: { fldDemoanOklPBrtX: 'Milo Hartwell', fldDemotSFyTotrZn: [{ id: 'a', url: 'https://example.test/milo.jpg' }] } },
      { id: 'recDemoGmeMcRYalp', fields: { fldDemoanOklPBrtX: 'Sam Demo', fldDemotSFyTotrZn: [{ id: 'b', url: 'http://insecure.test/sam.jpg' }] } },
    ]; } };
    const trust = { check: async (tok: string, kind: string) => (tok === 'good-device' && kind === 'device' ? { id: 'd1' } : null) };
    const coachList = async () => [{ key: 'milo', first: 'Milo', staffId: null }, { key: 'sam', first: 'Sam', staffId: 'recDemoGmeMcRYalp' }, { key: 'zed', first: 'Zed', staffId: null }];
    const photos = createCoachPhotos({ client, coachList, trust, now: () => t });
    expect(await photos({ trust: 'stranger' })).toEqual([401, { error: 'trust_invalid' }]);
    expect(await photos({})).toEqual([400, { error: 'bad_request' }]);
    expect(await photos({ trust: 'good-device', extra: 1 })).toEqual([400, { error: 'bad_request' }]);
    expect(reads).toBe(0); // nothing is read for an untrusted device
    expect(await photos({ trust: 'good-device' })).toEqual([200, { photos: { milo: 'https://example.test/milo.jpg' } }]);
    t += COACH_PHOTOS_CACHE_MS - 1;
    await photos({ trust: 'good-device' });
    expect(reads).toBe(1);
  });
});

describe('picker tiles', () => {
  let host: HTMLElement | null = null;
  afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } loginCoaches.value = null; loginCoachPhotos.value = {}; });
  it('a photo tile for a coach with a photo, an initials tile otherwise; name and title underneath', async () => {
    loginCoaches.value = { coaches: [{ key: 'gabe', first: 'Gabe', title: 'Head Coach' }, { key: 'milo', first: 'Milo', title: 'Coach' }], pinLength: 4, suggestChange: false };
    loginCoachPhotos.value = { gabe: 'https://example.test/gabe.jpg' };
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(CoachLoginPanel, {}), host!));
    const tiles = [...host.querySelectorAll('[data-testid=coach-tile]')];
    expect(tiles).toHaveLength(2);
    expect(tiles[0].querySelector('img.coach-tile__photo')!.getAttribute('src')).toBe('https://example.test/gabe.jpg');
    expect(tiles[1].querySelector('.coach-tile__initials')!.textContent).toBe('M');
    expect(tiles.map((b) => b.querySelector('.coach-tile__name')!.textContent)).toEqual(['Gabe', 'Milo']);
  });
});
