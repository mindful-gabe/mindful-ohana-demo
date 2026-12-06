/** @vitest-environment happy-dom */
// v1.14.63: the three photo states on EVERY date (past, today, Planned) and in every view:
// not marked = full grayscale (Planned days too), Absent = darker + a centred ABSENT badge, Present = full colour + green ring.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { RosterRow } from '../src/api';
import { setClock } from '../src/lib/clock';
import { addDays, zonedTimeToMs } from '../src/domain/dates';
import { activeClassId, classes, classesFor, route, selectedDate, serverRows, today } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startRosterModes } from '../src/state/rosterMode';
import { ratePickerFor, ratings, ratingsDate } from '../src/state/ratings';
import { motdRows } from '../src/state/moveOfDay';
import { StudentCard } from '../src/ui/StudentCard';
import { PhotoMarks, photoMarkClass } from '../src/ui/PhotoMarks';

const CLS = 'recDemoAZKKtfkgbF';
const TODAY = '2026-11-23';
const DATES = { past: addDays(TODAY, -4), today: TODAY, planned: addDays(TODAY, 7) } as const;
const MARKS = { unmarked: {}, present: { present: true }, absent: { absent: true } } as const;
const row = (date: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id: 'recDemoMslCZmouFX', gymId: 'mima', isTest: true, date, classId: CLS, studentId: 's-1', studentName: 'Sample Kid',
  firstName: 'Sample', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null,
  className: 'Mon 3:10pm Mini Ninjas', startedOn: '2022-07-01', ...over,
}) as RosterRow;
let host: HTMLElement;
const show = (date: string, over: Partial<RosterRow>) => {
  selectedDate.value = date;
  classes.value = [{ id: CLS, label: 'Mon 3:10pm Mini Ninjas', rosterChangeCount: 0 }] as never;
  classesFor.value = { date, list: classes.value };
  activeClassId.value = CLS;
  const r = row(date, over);
  serverRows.value = [r];
  refreshModeClock();
  render(null, host);
  render(h(StudentCard, { row: r }), host);
  return host.querySelector('.card')!;
};

beforeEach(() => {
  resetRosterModes();
  today.value = TODAY;
  setClock(() => zonedTimeToMs(TODAY, '15:20'));
  route.value = { name: 'roster' };
  ratings.value = new Map();
  ratingsDate.value = null;
  ratePickerFor.value = null;
  motdRows.value = new Set();
  startRosterModes();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  document.body.innerHTML = '';
  setClock();
});

describe('roster cards: the same three states on past, today and Planned dates', () => {
  for (const [when, date] of Object.entries(DATES)) {
    for (const [state, over] of Object.entries(MARKS)) {
      it(`${when}, ${state}`, () => {
        const card = show(date, over);
        const mark = state === 'unmarked' ? 'blank' : state;
        expect(card.classList.contains(`card--mark-${mark}`), card.className).toBe(true);
        expect(card.querySelector('.card__photo')!.classList.contains(`photo-mark--${mark}`)).toBe(true);
        if (when === 'planned') expect(card.classList.contains('card--planned')).toBe(true);
        const badge = card.querySelector('.card__photo .photo-absent-badge');
        if (state === 'absent') expect(badge?.textContent).toBe('ABSENT');
        else expect(badge).toBeNull();
        expect(card.querySelector('.card__photo .present-check') !== null).toBe(state === 'present');
      });
    }
  }
});

describe('the details pages use the same marks (Student details, Coach details, Coach view)', () => {
  it('PhotoMarks: a centred ABSENT badge for absent, the check for present, nothing for unmarked', () => {
    render(h('div', { class: photoMarkClass('absent') }, h(PhotoMarks, { mark: 'absent' })), host);
    expect(host.querySelector('.photo-mark--absent .photo-absent-badge')?.textContent).toBe('ABSENT');
    render(h('div', { class: photoMarkClass('blank') }, h(PhotoMarks, { mark: 'blank' })), host);
    expect(host.querySelector('.photo-mark--blank')!.children).toHaveLength(0);
    render(h('div', { class: photoMarkClass('present') }, h(PhotoMarks, { mark: 'present' })), host);
    expect(host.querySelector('.photo-absent-badge')).toBeNull();
  });
  it('every details photo box puts photoMarkClass on the box and renders <PhotoMarks> in it', () => {
    const views = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    expect(views).toMatch(/class=\{`sv2__photo \$\{photoMarkClass\(markOf\(row\)\)\}`\}/);
    expect(views).toMatch(/class=\{`cv-top__photo \$\{photoMarkClass\(mark\)\} is-\$\{mark\}`\}/);
    expect(readFileSync('src/ui/CoachView.tsx', 'utf8')).toMatch(/class=\{`essentials__photo \$\{photoMarkClass\(markOf\(row\)\)\}/);
  });
});

describe('the CSS (src/styles/v11463.css, loaded last)', () => {
  const css = readFileSync('src/styles/v11463.css', 'utf8');
  const rule = (sel: RegExp) => {
    const m = css.match(new RegExp(`${sel.source}[^{]*\\{([^}]*)\\}`));
    return m ? m[1] : '';
  };
  it('unmarked = full grayscale for the card AND every details photo, with no Planned-day exception', () => {
    const block = rule(/\.grid \.card\.card--mark-blank \.card__photo\.photo-mark \.photo-img/);
    expect(block).toMatch(/filter: grayscale\(1\) !important/);
    for (const box of ['sv2__photo', 'cv-top__photo', 'essentials__photo']) expect(css).toContain(`.${box}.photo-mark.photo-mark--blank .photo-img`);
    expect(css).not.toMatch(/card--planned/);
  });
  it('absent = darker, present = full colour; the ABSENT badge is centred over the photo', () => {
    expect(rule(/\.grid \.card\.card--absent \.card__photo\.photo-mark \.photo-img/)).toMatch(/filter: grayscale\(1\) brightness\(0\.5\) !important/); // v1.14.66: true grayscale, darker
    expect(rule(/\.grid \.card\.card--present \.card__photo\.photo-mark \.photo-img/)).toMatch(/filter: none !important/);
    const badge = rule(/\.photo-absent-badge/);
    expect(badge).toMatch(/top: 50%; left: 50%/);
    expect(badge).toMatch(/transform: translate\(-50%, -50%\)/);
  });
  it('beats the older locked-roster rule (it had 5 classes + !important): our selectors carry 6', () => {
    const classesIn = (sel: string) => (sel.match(/\.[a-z][\w-]*/g) || []).length;
    expect(classesIn('.grid .card.card--mark-blank .card__photo.photo-mark .photo-img')).toBe(6);
    expect(classesIn('.roster--locked .card:not(.card--present):not(.card--absent) .photo-img')).toBe(5);
  });
  it('is imported after every older stylesheet (v1.14.70: only the star menu file comes after it)', () => {
    const imports = [...readFileSync('src/main.tsx', 'utf8').matchAll(/import '\.\/styles\/([^']+)'/g)].map((m) => m[1]);
    expect(imports.slice(-3)).toEqual(['v11463.css', 'v11470.css', 'v114128.css']); // v1.14.128: taste file last
  });
});
