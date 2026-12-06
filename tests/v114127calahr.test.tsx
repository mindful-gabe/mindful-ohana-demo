/** @vitest-environment happy-dom */
// v1.14.127 (CALAHR on TEST 1.14.124, 28 Nov): (c) a hard reload jumped to Mon Nov 30 (planned): a reload now comes back to the date
// the tab was viewing (same studio day); a new tab / new day still opens on Gabe's class-date rule. (d) the coach menu "More" closed
// the whole menu on a tap (Preact re-rendered between the button's click and the list's bubbling click); More / Back now stop the
// click. (a) and (b) are in tests/pastEditSession.ui.test.tsx. Made-up data.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { openOnClassDate, selectedDate, today, VIEWED_DATE_KEY, viewedDateForReload } from '../src/state/store';
import { officeStatus } from '../src/state/office';
import { CoachMenu } from '../src/ui/CoachMenu';

let host: HTMLElement | null = null;
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  sessionStorage.clear();
  officeStatus.value = null;
});

describe('(c) a reload keeps the viewed date', () => {
  it('same day: back to the date the tab was showing; another day or nothing saved: the class-date rule', () => {
    today.value = '2026-11-28';
    sessionStorage.setItem(VIEWED_DATE_KEY, JSON.stringify({ date: '2026-11-26', on: '2026-11-28' }));
    expect(viewedDateForReload('2026-11-28')).toBe('2026-11-26');
    openOnClassDate();
    expect(selectedDate.value).toBe('2026-11-26');
    // saved yesterday: not used (a new day opens on today / the next class date)
    sessionStorage.setItem(VIEWED_DATE_KEY, JSON.stringify({ date: '2026-11-26', on: '2026-11-27' }));
    expect(viewedDateForReload('2026-11-28')).toBeNull();
    sessionStorage.setItem(VIEWED_DATE_KEY, '{broken');
    expect(viewedDateForReload('2026-11-28')).toBeNull();
  });
  it('the viewed date is saved as the coach moves (stamped with the day it was chosen)', () => {
    today.value = '2026-11-28';
    openOnClassDate();
    selectedDate.value = '2026-11-25';
    expect(JSON.parse(sessionStorage.getItem(VIEWED_DATE_KEY)!)).toEqual({ date: '2026-11-25', on: '2026-11-28' });
  });
});

describe('(d) coach menu More opens on a tap', () => {
  it('More and Back stop their click from reaching the menu list (which closes the menu on an item tap)', async () => {
    const src = fs.readFileSync('src/ui/CoachMenu.tsx', 'utf8');
    expect(src).toMatch(/onClick=\{\(e\) => \{ e\.stopPropagation\(\); openMore\(\); \}\}/);
    expect(src).toMatch(/onClick=\{\(e\) => \{ e\.stopPropagation\(\); backToRoot\(\); \}\}/);
    officeStatus.value = { coachMenuNested: true } as never;
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(CoachMenu, {}), host!));
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-testid=coach-menu]')!.click());
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-testid=coach-menu-more]')!.click());
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(host.querySelector('.coach-menu__list')?.getAttribute('data-menu-level')).toBe('more');
    await act(async () => host!.querySelector<HTMLButtonElement>('[data-testid=coach-menu-back]')!.click());
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(host.querySelector('.coach-menu__list')?.getAttribute('data-menu-level')).toBe('root');
  });
});
