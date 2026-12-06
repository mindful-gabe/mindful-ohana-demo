/** @vitest-environment happy-dom */
// v1.14.129 (CALAHR on TEST 1.14.124, item f): Check-ins, Messages and Action items show each student like the roster: photo,
// belt and "Member since 2024 (2 yrs, 3 mos)". The server's Check-ins list now carries the student's main_photo. Made-up data.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { RET_STU, retentionStudentOf } from '../server/retention.mjs';
import { peopleIndex, personFace } from '../src/state/people';
import { retentionStudents } from '../src/state/retention';
import { serverRows, today } from '../src/state/store';
import { PersonLine } from '../src/ui/PersonLine';

let host: HTMLElement | null = null;
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } retentionStudents.value = null; serverRows.value = []; });

describe('server: the Check-ins list carries the student photo', () => {
  it('reads Students.main_photo and keeps only id, url and filename of the latest one', () => {
    expect(RET_STU.photo).toBe('fldDemotSFyTotrZn');
    const rec = { id: 'recDemoMwRdYDXNQQ', fields: { [RET_STU.name]: 'Lani Demo', [RET_STU.photo]: [{ id: 'att1', url: 'https://example.test/old.jpg', filename: 'old.jpg', thumbnails: {} }, { id: 'att2', url: 'https://example.test/new.jpg', filename: 'new.jpg', size: 9 }] } };
    expect(retentionStudentOf(rec).photos).toEqual([{ id: 'att2', url: 'https://example.test/new.jpg', filename: 'new.jpg' }]);
    expect(retentionStudentOf({ id: 'recDemoiGViXlPJjH', fields: {} }).photos).toEqual([]);
  });
});

describe('one lookup of faces from what is already loaded', () => {
  it('Check-ins students first, today’s roster fills in; unknown student = null', () => {
    retentionStudents.value = { today: '2026-11-28', complete: true, windows: 2, enrollments: [], students: [{ id: 'recSTU1', name: 'Lani Demo', firstName: 'Lani', gender: null, rank: 'Gray Belt', age: null, presents60: 5, lastPromotion: null, startedOn: '2024-08-15', active: true, photos: [{ id: 'a', url: 'https://example.test/a.jpg' }] }] };
    serverRows.value = [{ id: 'row1', studentId: 'recSTU2', studentName: 'Koa Demo', photos: [{ id: 'b', url: 'https://example.test/b.jpg' }], rank: 'White Belt', startedOn: '2025-10-01' } as never];
    expect(personFace('recSTU1')).toMatchObject({ name: 'Lani Demo', rank: 'Gray Belt', startedOn: '2024-08-15' });
    expect(personFace('recSTU2')?.photos[0].url).toBe('https://example.test/b.jpg');
    expect(personFace('recNOPE')).toBeNull();
    expect(peopleIndex.value.size).toBe(2);
  });
});

describe('PersonLine and where it is used', () => {
  it('shows photo, belt and Member since', async () => {
    today.value = '2026-11-28';
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(PersonLine, { name: 'Lani Demo', photos: [{ id: 'a', url: 'https://example.test/a.jpg' }], rank: 'Gray Belt', startedOn: '2024-08-15' }), host!));
    expect(host.querySelector('img.person-line__photo')).not.toBeNull();
    expect(host.querySelector('.belt')).not.toBeNull();
    expect(host.textContent).toMatch(/Member since 2024 \(2 yrs, 3 mos\)/);
  });
  it('Check-ins card, Action item rows and the Messages card use it', () => {
    expect(fs.readFileSync('src/ui/Retention.tsx', 'utf8')).toMatch(/<PersonLine name=\{s\.student\.name\} photos=\{s\.student\.photos \?\? \[\]\}/);
    expect(fs.readFileSync('src/ui/ActionItems.tsx', 'utf8')).toMatch(/faces\.map\(\(f\) => <PersonLine key=\{f\.id\} size="sm"/);
    expect(fs.readFileSync('src/ui/Messages.tsx', 'utf8')).toMatch(/\{face && <PersonLine size="sm"/);
  });
});
