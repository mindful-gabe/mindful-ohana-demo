/** @vitest-environment happy-dom */
// v1.14.70 (Gabe, 27 Nov 2026): the star menu with Purchase options, on the roster card, in Student details and in Student view.
// Purchase options need MIMA_STAR_MENU (TEST on, LIVE off), purchasing on (MIMA_PURCHASES) and Coach Mode.
// They only open the store on that category: nothing is charged, recorded or texted from the menu.
// Mock rows with made-up students. Nothing is written.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow } from '../src/api';
import { setClock } from '../src/lib/clock';
import { zonedTimeToMs } from '../src/domain/dates';
import { activeClassId, classes, classesFor, route, selectedDate, serverRows, today } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startCoachSession, startRosterModes } from '../src/state/rosterMode';
import { ratePickerFor, ratings, ratingsDate } from '../src/state/ratings';
import { motdRows } from '../src/state/moveOfDay';
import { officeStatus } from '../src/state/office';
import { StudentCard } from '../src/ui/StudentCard';
import { StarMenu, starPurchaseOn } from '../src/ui/StarMenu';
import { StudentsViewBody } from '../src/ui/AttendanceViews';
import { StorePicker, storePicker } from '../src/ui/StorePicker';

const MON = 'recDemoAZKKtfkgbF';
const ID = 'recDemoMslCZmouFX';
const row = (over: Partial<RosterRow> = {}): RosterRow => ({
  id: ID, gymId: 'mima', isTest: true, date: today.value, classId: MON, studentId: 'recDemoToVcDoAwpu', studentName: 'Sample Kid',
  firstName: 'Sample', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null,
  className: 'Mon 3:10pm Mini Ninjas', startedOn: '2022-07-01', ...over,
});
// v1.14.71: T-shirts and Belts have only pending items, so the star menu hides them
const CATEGORIES = ['Rentals', 'Classes', 'Uniforms', 'Other'];
let host: HTMLElement;
const draw = async (v: preact.VNode<any>) => { await act(async () => { render(null, host); render(v, host); }); return host; }; // eslint-disable-line @typescript-eslint/no-explicit-any
const click = async (el: Element | null) => { expect(el).toBeTruthy(); await act(async () => { (el as HTMLElement).click(); }); };
const opts = () => [...host.querySelectorAll('.rate-pick__opt')].map((b) => b.textContent?.trim());
const buyOpts = () => [...host.querySelectorAll('[data-testid=star-purchase] .rate-pick__opt--buy')].map((b) => b.textContent?.trim());
const flags = (f: { starMenu?: boolean; purchases?: boolean }) => (officeStatus.value = { enabled: true, ...f } as never);

beforeEach(() => {
  resetRosterModes();
  setClock(() => zonedTimeToMs(today.value, '15:20'));
  route.value = { name: 'roster' };
  selectedDate.value = today.value;
  classes.value = [{ id: MON, label: 'Mon 3:10pm Mini Ninjas', rosterChangeCount: 0 }];
  classesFor.value = { date: today.value, list: classes.value };
  activeClassId.value = MON;
  serverRows.value = [row()];
  ratings.value = new Map();
  ratingsDate.value = null;
  ratePickerFor.value = null;
  motdRows.value = new Set();
  storePicker.value = null;
  startRosterModes();
  refreshModeClock();
  host = document.createElement('div');
  document.body.appendChild(host);
  vi.spyOn(api, 'getStorePrices').mockResolvedValue({ live: false, prices: {} });
});
afterEach(async () => {
  await act(async () => render(null, host));
  document.body.innerHTML = '';
  officeStatus.value = null;
  storePicker.value = null;
  setClock();
  vi.restoreAllMocks();
});

describe('roster card star: Purchase options', () => {
  it('Coach Mode + purchasing on + MIMA_STAR_MENU: ratings, Move of the Day, then one Purchase option per store category with something to sell', async () => {
    flags({ starMenu: true, purchases: true });
    startCoachSession();
    await draw(h(StudentCard, { row: row() }));
    await click(host.querySelector('.card__mark'));
    expect(opts().slice(0, 4)).toEqual(['Did great today', 'Minor concern', 'Major concern', 'Move of the Day']);
    expect(host.querySelector('[data-testid=star-purchase] .rate-pick__label')!.textContent).toBe('Purchase');
    expect(buyOpts()).toEqual(CATEGORIES);
    expect(host.querySelector('[data-testid=star-purchase]')!.textContent).toMatch(/nothing is charged here/);
  });
  it('a Purchase option opens the store for this student on that category and closes the menu; nothing is recorded or sent', async () => {
    flags({ starMenu: true, purchases: true });
    startCoachSession();
    const sale = vi.spyOn(api, 'recordSale');
    await draw(h('div', null, h(StudentCard, { row: row() }), h(StorePicker, {})));
    await click(host.querySelector('.card__mark'));
    await click(host.querySelector('[data-category=uniforms]'));
    expect(storePicker.value).toMatchObject({ studentName: 'Sample Kid', studentId: 'recDemoToVcDoAwpu', rowId: ID, category: 'uniforms', date: today.value });
    expect(ratePickerFor.value).toBeNull();
    expect(host.querySelector('.rate-pick')).toBeNull();
    expect(host.querySelector('.store__nav .cv-nav__item--on')!.textContent).toBe('Uniforms');
    expect(sale).not.toHaveBeenCalled();
  });
  it('Student Mode (v1.14.68): the locked-screen star menu has NO Purchase options, even with purchasing on', async () => {
    flags({ starMenu: true, purchases: true });
    expect(starPurchaseOn.value).toBe(false);
    await draw(h(StudentCard, { row: row() }));
    await click(host.querySelector('.card__mark--student'));
    expect(opts()).toEqual(['Achieved Move of the Day', 'Assign performance rating']);
    expect(host.querySelector('[data-testid=star-purchase]')).toBeNull();
  });
  it('purchasing off (MIMA_PURCHASES, LIVE): no Purchase options; MIMA_STAR_MENU off (LIVE): the card menu is exactly as before', async () => {
    startCoachSession();
    for (const f of [{ starMenu: true, purchases: false }, { starMenu: false, purchases: true }, {}]) {
      flags(f);
      ratePickerFor.value = null;
      await draw(h(StudentCard, { row: row() }));
      await click(host.querySelector('.card__mark'));
      expect(opts()).toEqual(['Did great today', 'Minor concern', 'Major concern', 'Move of the Day']);
      expect(host.querySelector('[data-testid=star-purchase]')).toBeNull();
    }
  });
  it('a past (locked) card in Coach Mode gets a Purchase-only star; no ratings there', async () => {
    flags({ starMenu: true, purchases: true });
    startCoachSession();
    const past = row({ date: '2026-11-02' });
    selectedDate.value = '2026-11-02';
    await draw(h(StudentCard, { row: past }));
    const star = host.querySelector('.card__mark--buy');
    expect(star!.getAttribute('aria-label')).toBe('Star menu');
    await click(star);
    expect(host.querySelector('.rate-pick__opt--excellent')).toBeNull();
    expect(buyOpts()).toEqual(CATEGORIES);
  });
});

describe('Student view / Student details star', () => {
  it('Student view (Student Mode, today): star at the photo\'s top left; Move of the Day + Assign rating, no Purchase; a centred sheet', async () => {
    flags({ starMenu: true, purchases: true });
    await draw(h(StudentsViewBody, { row: row(), data: null, loading: false }));
    const star = host.querySelector('.sv2__pichost > .dstar [data-testid=details-star]');
    expect(star).toBeTruthy();
    await click(star);
    const menu = host.querySelector('.rate-pick')!;
    expect(menu.classList.contains('rate-pick--sheet')).toBe(true);
    expect(opts()).toEqual(['Achieved Move of the Day', 'Assign performance rating', 'Close']);
    expect(host.querySelector('[data-testid=star-purchase]')).toBeNull();
    await click(host.querySelector('.rate-pick__close'));
    expect(host.querySelector('.rate-pick')).toBeNull();
  });
  it('Coach Mode + purchasing on: the details star lists the ratings and the Purchase options; a category opens the store there', async () => {
    flags({ starMenu: true, purchases: true });
    startCoachSession();
    await draw(h('div', null, h(StudentsViewBody, { row: row(), data: null, loading: false }), h(StorePicker, {})));
    await click(host.querySelector('[data-testid=details-star]'));
    expect(opts().slice(0, 4)).toEqual(['Did great today', 'Minor concern', 'Major concern', 'Move of the Day']);
    expect(buyOpts()).toEqual(CATEGORIES);
    await click(host.querySelector('[data-category=classes]'));
    expect(storePicker.value).toMatchObject({ studentId: 'recDemoToVcDoAwpu', category: 'classes' });
    expect(host.querySelector('.store__nav .cv-nav__item--on')!.textContent).toMatch(/^Classes/);
  });
  it('MIMA_STAR_MENU off (LIVE): no star in Student view / Student details', async () => {
    flags({ starMenu: false, purchases: true });
    startCoachSession();
    await draw(h(StudentsViewBody, { row: row(), data: null, loading: false }));
    expect(host.querySelector('[data-testid=details-star]')).toBeNull();
    officeStatus.value = null; // status not loaded = off
    await draw(h(StudentsViewBody, { row: row(), data: null, loading: false }));
    expect(host.querySelector('[data-testid=details-star]')).toBeNull();
  });
  it('Coach details and its Students\' View tab each have their own star: opening one never opens the other (or the card\'s)', async () => {
    flags({ starMenu: true, purchases: true });
    startCoachSession();
    await draw(h('div', null, h(StudentCard, { row: row() }), h(StarMenu, { row: row(), name: 'Sample Kid', where: 'details', slot: 'coach' }), h(StarMenu, { row: row(), name: 'Sample Kid', where: 'details', slot: 'student' })));
    const stars = host.querySelectorAll('[data-testid=details-star]');
    expect(stars).toHaveLength(2);
    await click(stars[0]);
    expect(host.querySelectorAll('.rate-pick')).toHaveLength(1);
    expect(ratePickerFor.value).toBe(`details:coach:${ID}`);
  });
  it('the stars are wired into Student details (Coach Mode) and Student view, outside the clipping photo boxes', () => {
    const src = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    const coach = src.slice(src.indexOf('export function AttendanceCoachView'), src.indexOf('export function HideConfirmSheet'));
    expect(coach).toMatch(/<div class="cv-top__picwrap">[\s\S]{0,300}<StarMenu row=\{row\} name=\{name\} where="details" slot="coach" \/>\s*<div class=\{`cv-top__pic/);
    const view = src.slice(src.indexOf('export function StudentsViewBody'), src.indexOf('export function AttendanceInfoView'));
    expect(view).toMatch(/<div class="sv2__pichost">\s*<StarMenu row=\{row\} name=\{name\} where="details" slot="student" \/>\s*<div class="sv2__pic">/);
    const css = readFileSync('src/styles/v11470.css', 'utf8');
    expect(css).toMatch(/\.dstar \{ position: absolute; top: 8px; left: 8px; \}/);
    expect(readFileSync('src/main.tsx', 'utf8')).toMatch(/import '\.\/styles\/v11470\.css';/);
  });
});

describe('v1.14.71: no empty store from the star menu', () => {
  it('a category whose items are all pending (T-shirts, Belts) is not offered; every offered category has a sellable item', async () => {
    const { PURCHASE_CATEGORIES, itemsIn, sellableCategories, hasSellableItems } = await import('../src/domain/purchaseCatalog');
    expect(hasSellableItems('tshirts')).toBe(false);
    expect(hasSellableItems('belts')).toBe(false);
    for (const c of sellableCategories()) expect(itemsIn(c.id).some((i) => !i.pending)).toBe(true);
    for (const c of PURCHASE_CATEGORIES.filter((x) => !sellableCategories().includes(x))) expect(itemsIn(c.id).every((i) => i.pending)).toBe(true);
    flags({ starMenu: true, purchases: true });
    startCoachSession();
    await draw(h(StudentCard, { row: row() }));
    await click(host.querySelector('.card__mark'));
    expect(host.querySelector('[data-category=tshirts]')).toBeNull();
    expect(host.querySelector('[data-category=belts]')).toBeNull();
  });
});
