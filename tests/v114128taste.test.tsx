/** @vitest-environment happy-dom */
// v1.14.128 (CALAHR on TEST 1.14.124, items e + f). (e) the bell (29) vs the Messages tile (1): the breakdown is written as a sum that
// ends with the bell's number, and the Messages tile says it is part of it. (f) roster "Member since" wording (tests/v114cards,
// v11410, v190), bigger iPad text, and the share picker's checkbox + pager row. Made-up data.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { ShareChoices } from '../src/ui/GuardianSharePicker';
import { tenureLine, tenureLineShort } from '../src/domain/tenure';

let host: HTMLElement | null = null;
afterEach(async () => { if (host) { await act(async () => render(null, host!)); host.remove(); host = null; } });

describe('(e) the open-items sum', () => {
  it('bell panel and Admin hub use the written-out sum; the Messages tile says it is part of the bell', () => {
    const state = fs.readFileSync('src/state/openItems.ts', 'utf8');
    expect(state).toMatch(/export function openItemsEquation\(\): string/);
    expect(state).toMatch(/\.join\(' \+ '\)\} = \$\{openItems\.value\.total\}/);
    expect(fs.readFileSync('src/ui/Notifications.tsx', 'utf8')).toMatch(/data-testid="bell-breakdown">\{openItemsEquation\(\)\}/);
    const hub = fs.readFileSync('src/ui/AdminHub.tsx', 'utf8');
    expect(hub).toMatch(/Open items: \{openItemsEquation\(\)\}/);
    expect(hub).toMatch(/part of the bell's \$\{openItems\.value\.total\}/);
  });
});

describe('(f) taste', () => {
  it('roster tenure says Member since (long and phone forms)', () => {
    expect(tenureLine({ role: 'student', start: '2024-08-15', today: '2026-11-28' })).toBe('Member since 2024 (2 yrs, 3 mos)');
    expect(tenureLineShort({ start: '2024-08-15', today: '2026-11-28' })).toBe('Member since 2024 (2y, 3mo)');
    expect(tenureLineShort({ start: '2026-11-27', today: '2026-11-28' })).toBe('New member');
  });
  it('iPad text is bigger (Member since 14px, % 16px, legend and bottom bar 14px+); the sheet loads last', () => {
    const css = fs.readFileSync('src/styles/v114128.css', 'utf8');
    const ipad = css.slice(css.indexOf('@media (min-width: 601px) and (min-height: 501px)'));
    expect(ipad).toMatch(/\.card__tenure \{ font-size: 14px;/);
    expect(ipad).toMatch(/\.card-rates, \.card__row \.card-rates \{ font-size: 16px; \}/);
    expect(ipad).toMatch(/\.footer \.legend \{ font-size: 14px;/);
    const main = fs.readFileSync('src/main.tsx', 'utf8');
    const imports = [...main.matchAll(/import '\.\/styles\/([^']+)'/g)].map((m) => m[1]);
    expect(imports[imports.length - 1]).toBe('v114128.css');
  });
  it('the share picker has a styled pager row and no inline tiny checkbox size', async () => {
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(ShareChoices, { options: [{ id: 'a', label: 'Lani' }], selected: [], onChange: () => {}, label: 'Search friends' }), host!));
    expect(host.querySelector('.share-pager')).not.toBeNull();
    expect(host.querySelectorAll('.share-pager button')).toHaveLength(2);
    expect(host.querySelector<HTMLInputElement>('input[type=checkbox]')!.getAttribute('style')).toBeNull();
  });
});
