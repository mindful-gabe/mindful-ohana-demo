/** @vitest-environment happy-dom */
// v1.14: roster cards. Mock rows with made-up students (plus the configured staff names the HEAD COACH
// and tenure lines key on). Nothing is written.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { setClock } from '../src/lib/clock';
import { zonedTimeToMs } from '../src/domain/dates';
import { tenureLine } from '../src/domain/tenure';
import { configuredStaffStart } from '../src/domain/roster';
import { activeClassId, classes, classesFor, route, selectedDate, serverRows, today } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startCoachSession, startRosterModes } from '../src/state/rosterMode';
import { ratePickerFor, ratings, ratingsDate } from '../src/state/ratings';
import { motdDate, motdRows } from '../src/state/moveOfDay';
import { StudentCard } from '../src/ui/StudentCard';
import { KEEP_OLD_PHOTO_TEXT } from '../src/ui/PhotoMenu';

const MON = 'recDemoAZKKtfkgbF';
const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: today.value, classId: MON, studentId: `s-${id}`, studentName: 'Sample Kid',
  firstName: 'Sample', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null,
  className: 'Mon 3:10pm Mini Ninjas', startedOn: '2022-07-01', ...over,
});
let host: HTMLElement;
const draw = (v: preact.VNode<any>) => { render(null, host); render(v, host); return host; }; // eslint-disable-line @typescript-eslint/no-explicit-any
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  resetRosterModes();
  setClock(() => zonedTimeToMs(today.value, '15:20'));
  route.value = { name: 'roster' };
  selectedDate.value = today.value;
  classes.value = [{ id: MON, label: 'Mon 3:10pm Mini Ninjas', rosterChangeCount: 0 }];
  classesFor.value = { date: today.value, list: classes.value };
  activeClassId.value = MON;
  serverRows.value = [row('recDemoMslCZmouFX')];
  ratings.value = new Map();
  ratingsDate.value = null;
  ratePickerFor.value = null;
  motdRows.value = new Set();
  startRosterModes();
  refreshModeClock();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  document.body.innerHTML = '';
  setClock();
  vi.restoreAllMocks();
});

describe('C2 tenure line', () => {
  it('years and months; Head coach / Coach / Student', () => {
    expect(tenureLine({ role: 'coach', headCoach: true, start: '2018-08-01', today: '2026-08-15' })).toBe('Member since 2018 (8 yrs)');
    expect(tenureLine({ role: 'coach', start: '2025-09-01', today: '2026-11-19' })).toBe('Member since 2025 (1 yr, 2 mos)');
    expect(tenureLine({ role: 'student', start: '2022-07-01', today: '2026-11-19' })).toBe('Member since 2022 (4 yrs, 4 mos)');
    expect(tenureLine({ role: 'student', start: '2026-03-01', today: '2026-11-19' })).toBe('Member since 2026 (8 mos)');
    // v1.14.10 (Gabe): the same words for every role; under a week
    expect(tenureLine({ role: 'assistant', start: '2026-11-17', today: '2026-11-19' })).toBe('New member');
    expect(tenureLine({ role: 'student', start: null, today: '2026-11-19' })).toBeNull();
    expect(configuredStaffStart('Coach Gabe')).toBe('2018-08-01');
  });
  it('on the card: Gabe from the config start (August 2018), students from their start date', () => {
    draw(h(StudentCard, { row: row('recDemobkCkvhDLcS', { studentName: 'Gabe', role: 'coach', attendanceDetail: 'Coach', startedOn: '2023-01-01' }) }));
    expect(host.querySelector('.card__tenure-long')!.textContent).toMatch(/^Member since \d{4} \(\d+ yrs/);
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX') }));
    expect(host.querySelector('.card__tenure-long')!.textContent).toMatch(/^Member since \d{4} \(\d+ yrs?/);
  });
});

describe('C4/C5 eye on the photo, REGULAR pill', () => {
  it('the eye is on the photo (bottom right) in both modes; regular students get a REGULAR pill', () => {
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX') }));
    expect(host.querySelector('.card__photowrap > .card__eye--photo')).not.toBeNull();
    expect(host.querySelector('.card__row')).toBeNull(); // Student mode: the freed row is gone
    expect(host.querySelector('.badge')!.textContent).toBe('REGULAR');
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX', { attendanceDetail: 'Trial' }) }));
    expect(host.querySelector('.badge')!.textContent).toBe('TRIAL');
  });
});

describe('C6 photo states', () => {
  it('card classes per mark, and the CSS: blank = grayscale, absent = 50% darker + black border, present = bold bright green border', () => {
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX') }));
    expect(host.querySelector('.card')!.classList.contains('card--mark-blank')).toBe(true);
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX', { absent: true }) }));
    expect(host.querySelector('.card')!.classList.contains('card--absent')).toBe(true);
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX', { present: true }) }));
    expect(host.querySelector('.card')!.classList.contains('card--present')).toBe(true);
    const css = readFileSync('src/styles/v114.css', 'utf8');
    expect(css).toMatch(/card--mark-blank:not\(\.card--planned\) \.photo-img,[\s\S]*?filter: grayscale\(1\) !important/);
    expect(css).toMatch(/card--absent \.photo-img,[\s\S]*?filter: brightness\(0\.5\) !important/);
    // v1.14.2: the borders are drawn on an overlay above the photo (::after), so a real <img> can't hide them
    expect(css).toMatch(/card--absent \.card__photo::after \{ box-shadow: inset 0 0 0 4px #000; \}/);
    expect(css).toMatch(/card--present \.card__photo::after \{ box-shadow: inset 0 0 0 6px #00E676/);
  });
  it('C3: belts 50% taller (18 px iPad, 15 px phone; were 12 and 10)', () => {
    const css = readFileSync('src/styles/v114.css', 'utf8');
    expect(css).toMatch(/\.grid \.card \.card__belt, \.grid \.card \.belt \{ height: 18px;/);
    expect(css).toMatch(/\.grid \.card \.card__belt, \.grid \.card \.belt \{ height: 15px; \}/);
  });
});

describe('C7 the star: coach marks + Move of the Day', () => {
  it('Coach mode only; the menu has Excellent / Poor / Unacceptable behavior and Move of the Day; the star shows both', async () => {
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX') }));
    expect(host.querySelector('.card__mark:not(.card__mark--student)')).toBeNull(); // v1.14.7: the student star is a different menu
    startCoachSession();
    motdRows.value = new Set(['recDemoMslCZmouFX']);
    motdDate.value = today.value;
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX') }));
    const star = host.querySelector('.card__mark') as HTMLButtonElement;
    expect(star.classList.contains('card__mark--motd')).toBe(true);
    star.click();
    await flush();
    const opts = [...host.querySelectorAll('.rate-pick__opt')].map((b) => b.textContent);
    expect(opts).toEqual(['Did great today', 'Minor concern', 'Major concern', 'Move of the Day']);
    expect(host.querySelector('.rate-pick__opt--motd')!.getAttribute('aria-checked')).toBe('true');
    // the old row star is gone
    expect(host.querySelector('.card__star')).toBeNull();
  });  it('v1.14.3 (Gabe t320u): the top-left button is a STAR (no three circles) with the accessible name "Rate"', () => {
    startCoachSession();
    draw(h(StudentCard, { row: row('recDemoMslCZmouFX') }));
    const btn = host.querySelector('.card__mark') as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('Rate');
    expect(btn.querySelectorAll('circle')).toHaveLength(0);
    expect(btn.querySelector('svg path')!.getAttribute('d')).toMatch(/^M12 3\.2l2\.7 5\.6/); // the StarIcon path
  });
});

describe('C1 photo menu', () => {
  const withPhoto = () => row('recDemoMslCZmouFX', { photos: [{ id: 'att1', url: 'blob:x' }] });
  it('with a photo: Take new photo first says the old photo is kept; Continue opens the camera, Cancel does not', async () => {
    startCoachSession();
    draw(h(StudentCard, { row: withPhoto() }));
    const file = host.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(file, 'click').mockImplementation(() => {});
    const open = async () => {
      (host.querySelector('.card__camera .photo-cam') as HTMLButtonElement).click();
      await flush();
      ([...host.querySelectorAll('.photo-menu__item')].find((b) => b.textContent === 'Take new photo') as HTMLButtonElement).click();
      await flush();
    };
    await open();
    expect(host.querySelector('.photo-menu__note')!.textContent).toBe(KEEP_OLD_PHOTO_TEXT);
    // the open menu's card is lifted above its neighbours (the next card's eye covered "Take new photo" on a phone)
    expect(host.querySelector('.card')!.classList.contains('card--menu-open')).toBe(true);
    expect(KEEP_OLD_PHOTO_TEXT).toBe("The previous photo will be saved in the student's records and won't be lost.");
    expect(click).not.toHaveBeenCalled();
    ([...host.querySelectorAll('.photo-menu__item')].find((b) => b.textContent === 'Cancel') as HTMLButtonElement).click();
    await flush();
    expect(click).not.toHaveBeenCalled();
    await open();
    ([...host.querySelectorAll('.photo-menu__item')].find((b) => b.textContent === 'Continue') as HTMLButtonElement).click();
    expect(click).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.card--present')).toBeNull();
  });
});
