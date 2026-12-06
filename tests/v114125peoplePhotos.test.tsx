/** @vitest-environment happy-dom */
// v1.14.125 (Gabe 28 Nov, 5:22 AM): screens that list people show them like the roster. (1) Share My Contact Info: each student
// in the picker shows their photo, belt and "Member since 2024 (2 yrs, 3 mos)". (2) The "LOOK UP!" check shows a photo grid with
// names of the students about to be marked absent (tests/v1142.test.tsx covers the grid inside the full flow). Made-up students.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { memberSinceLine } from '../src/domain/tenure';
import { ShareChoices } from '../src/ui/GuardianSharePicker';
import { CompleteConfirmSheet } from '../src/ui/Tabs';
import { completeConfirm } from '../src/state/rosterMode';

let host: HTMLElement | null = null;
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } completeConfirm.value = null; });
const photo = (id: string) => [{ id, url: `https://example.test/${id}.jpg`, filename: `${id}.jpg` }] as never;

describe('Member since wording', () => {
  it('"Member since 2024 (2 yrs, 3 mos)", singulars, under a year, under a month, new, unknown', () => {
    expect(memberSinceLine('2024-08-15', '2026-11-28')).toBe('Member since 2024 (2 yrs, 3 mos)');
    expect(memberSinceLine('2025-10-01', '2026-11-28')).toBe('Member since 2025 (1 yr, 1 mo)');
    expect(memberSinceLine('2024-11-01', '2026-11-28')).toBe('Member since 2024 (2 yrs)');
    expect(memberSinceLine('2026-06-10', '2026-11-28')).toBe('Member since 2026 (5 mos)');
    expect(memberSinceLine('2026-11-10', '2026-11-28')).toBe('Member since 2026 (< 1 mo)');
    expect(memberSinceLine('2026-11-25', '2026-11-28')).toBe('New member');
    expect(memberSinceLine(null, '2026-11-28')).toBeNull();
  });
});

describe('Share My Contact Info picker', () => {
  it('each student shows a photo, a belt and Member since; guardian options (no photos) stay plain', async () => {
    host = document.createElement('div'); document.body.appendChild(host);
    const options = [
      { id: 'recSTU1', label: 'Lani', photos: photo('a'), rank: 'Gray Belt, 1 White Stripe', startedOn: '2024-08-15', today: '2026-11-28' },
      { id: 'recSTU2', label: 'Koa', photos: [], rank: null, startedOn: null, today: '2026-11-28' },
    ];
    await act(async () => render(h(ShareChoices, { options, selected: [], onChange: () => {}, label: 'Search friends' }), host!));
    const cards = host.querySelectorAll('[data-testid=share-person-card]');
    expect(cards).toHaveLength(2);
    expect(cards[0].querySelector('img.share-person__photo')).not.toBeNull();
    expect(cards[0].querySelector('.belt')).not.toBeNull();
    expect(cards[0].textContent).toMatch(/Member since 2024 \(2 yrs, 3 mos\)/);
    expect(cards[1].querySelector('.photo-initials')).not.toBeNull(); // no photo on file: initials, like the roster
    await act(async () => render(h(ShareChoices, { options: [{ id: 'g1', label: 'Pat (Mom)' }], selected: [], onChange: () => {}, label: 'Guardians' }), host!));
    expect(host.querySelector('[data-testid=share-person-card]')).toBeNull();
    expect(host.textContent).toMatch(/Pat \(Mom\)/);
  });
});

describe('LOOK UP! check', () => {
  it('shows a photo grid with the names of the students about to be marked absent', async () => {
    host = document.createElement('div'); document.body.appendChild(host);
    completeConfirm.value = { classKey: 'k', label: '4:00 Samurai Squad', blanks: 2, names: ['Ada Sample', 'Ben Sample'], people: [{ key: 'r1', name: 'Ada Sample', studentId: 'recSTU1', photos: photo('a') }, { key: 'r2', name: 'Ben Sample', studentId: null, photos: [] }], shownAt: Date.now(), step: 1, markAbsent: true, dateLabel: 'Sat, Nov 28' };
    await act(async () => render(h(CompleteConfirmSheet, {}), host!));
    const names = [...host.querySelectorAll('[data-testid=takeover-people] .complete-takeover__name')].map((n) => n.textContent);
    expect(names).toEqual(['Ada Sample', 'Ben Sample']);
    const items = host.querySelectorAll('[data-testid=takeover-people] li');
    expect(items[0].querySelector('img.complete-takeover__photo')).not.toBeNull();
    expect(items[1].querySelector('.photo-initials.complete-takeover__photo')).not.toBeNull(); // no photo: initials
  });
});

describe('the photos sit in the list (the roster card fills its photo absolutely)', () => {
  it('the list photos override position:absolute', async () => {
    const fs = await import('node:fs');
    const css = fs.readFileSync('src/styles/v114.css', 'utf8');
    expect(css).toMatch(/\.complete-takeover__photo\.photo-img, \.complete-takeover__photo\.photo-initials, \.share-person__photo\.photo-img, \.share-person__photo\.photo-initials \{ position: static;/);
  });
});
