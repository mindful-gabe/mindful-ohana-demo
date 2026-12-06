/** @vitest-environment happy-dom */
// v1.14.137 (CALAHR on TEST 1.14.135: BLOCKER + Gabe's priority). (1) Every Add student result showed the hatched "No rank on file"
// bar: the picker read Students "rank as a text field", which the belt drawing can't parse; it now reads the roster's own rank
// (long_rank_name_belt_color_first) and draws it with the roster's BeltBar. (2) "Who are you?" showed initials and names: every
// coach picker now shows photo tiles, the roster's own staff photo first (initials when none). Made-up data.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { PICK_RANK_FIELD, studentToPick } from '../server/mapping.mjs';
import { PersonLine } from '../src/ui/PersonLine';
import { CoachTile, coachPhotoUrl } from '../src/ui/CoachFace';
import { loginCoachPhotos } from '../src/state/coachLogin';
import { serverRows } from '../src/state/store';
import { walkInWhenLabel } from '../src/domain/dates';

let host: HTMLElement | null = null;
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } serverRows.value = []; loginCoachPhotos.value = {}; });

describe('(1) BLOCKER: the Add student search draws the real belt', () => {
  it('the pick carries the roster’s rank (long name), never the text field', () => {
    const rec = { id: 'recDemohltQcFuLhq', fields: { fldDemoanOklPBrtX: 'Kai Reed', [PICK_RANK_FIELD]: ['White Belt, 2 Yellow Stripes'], fldDemoKTfdDOUabq: '2 Yellow (W)' } };
    expect(PICK_RANK_FIELD).toBe('fldDemoLYmoHsCiGR');
    expect(studentToPick(rec).rank).toBe('White Belt, 2 Yellow Stripes');
    expect(studentToPick({ id: 'recDemofjghEDjdZu', fields: { fldDemoKTfdDOUabq: '2 Yellow (W)' } }).rank).toBeNull();
  });
  it('a result with that rank shows a drawn belt, not the hatched "No rank on file" bar', async () => {
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(PersonLine, { size: 'sm', name: 'Kai Reed', photos: [], rank: 'White Belt, 2 Yellow Stripes', startedOn: '2025-10-01' }), host!));
    const belt = host.querySelector('.belt')!;
    expect(belt.classList.contains('belt--none')).toBe(false);
    expect(belt.getAttribute('aria-label')).not.toBe('No rank on file');
    await act(async () => render(h(PersonLine, { size: 'sm', name: 'No Rank', photos: [], rank: '2 Yellow (W)', startedOn: null }), host!));
    expect(host.querySelector('.belt--none')).not.toBeNull(); // the old text field could not be drawn: this was the bug
  });
});

describe('(2) coach pickers show photos', () => {
  it('the roster’s staff photo first, then the server photo, then initials', async () => {
    serverRows.value = [{ id: 'r1', role: 'coach', studentName: 'Coach Milo Hartwell', photos: [{ id: 'p', url: 'https://example.test/milo-roster.jpg' }] } as never,
      { id: 'r2', role: 'student', studentName: 'Milo Student', photos: [{ id: 's', url: 'https://example.test/kid.jpg' }] } as never];
    loginCoachPhotos.value = { milo: 'https://example.test/milo-server.jpg', gabe: 'https://example.test/gabe-server.jpg' };
    expect(coachPhotoUrl({ key: 'milo', first: 'Milo', title: 'Coach' })).toBe('https://example.test/milo-roster.jpg');
    expect(coachPhotoUrl({ key: 'gabe', first: 'Gabe', title: 'Head Coach' })).toBe('https://example.test/gabe-server.jpg');
    expect(coachPhotoUrl({ key: 'sam', first: 'Sam', title: 'Coach' })).toBeNull();
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h('div', null, h(CoachTile, { coach: { key: 'milo', first: 'Milo', title: 'Coach' }, onPick: () => {} }), h(CoachTile, { coach: { key: 'sam', first: 'Sam', title: 'Coach' }, onPick: () => {} })), host!));
    const tiles = host.querySelectorAll('[data-testid=coach-tile]');
    expect(tiles[0].querySelector('img')!.getAttribute('src')).toBe('https://example.test/milo-roster.jpg');
    expect(tiles[1].querySelector('.coach-tile__initials')!.textContent).toBe('S');
  });
  it('"Who are you?", "Who is reviewing?" and the lock screen all use the tile', () => {
    for (const f of ['src/ui/PersonalPinSheet.tsx', 'src/ui/Messages.tsx', 'src/ui/CoachLogin.tsx']) expect(fs.readFileSync(f, 'utf8')).toMatch(/<CoachTile key=\{\w+\.key\} coach=\{\w+\}/);
  });
});

describe('(3, 5, 7) small fixes', () => {
  it('a planned date is "(planned)", not "(past date)"', () => {
    expect(walkInWhenLabel('2026-11-30', '2026-11-28')).toBe('Mon, Nov 30 (planned)');
    expect(walkInWhenLabel('2026-11-26', '2026-11-28')).toBe('Thu, Nov 26 (past date)');
  });
  it('Belt check has no rank text next to the belt image; no camera in Student Mode on a locked past date', () => {
    expect(fs.readFileSync('src/ui/Retention.tsx', 'utf8')).toMatch(/\{!s\.student\.rank && <span>Rank not set<\/span>\}/);
    expect(fs.readFileSync('src/ui/StudentCard.tsx', 'utf8')).toMatch(/!\(locked && selectedMode\.value === 'past'\)/);
    expect(fs.readFileSync('src/ui/StudentSection.tsx', 'utf8')).toMatch(/<BeltBar rank=\{row\.rank\} class="sv__belt" \/>/);
  });
});
