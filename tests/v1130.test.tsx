/** @vitest-environment happy-dom */
// v1.13.0 (Gabe t291u + t294u): iPad coach view. Card icons (rating, camera), no 60-day number, the audit chip in the
// menu, the Student details wording, the iPad CSS (scrolling header, equal stack widths, 5/4 columns, square photo,
// short belt, 32px footer) and the locked footer row.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow } from '../src/api';
import { setClock } from '../src/lib/clock';
import { zonedTimeToMs } from '../src/domain/dates';
import { activeClassId, classes, classesFor, pinPrompt, route, selectedDate, serverRows, today } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startCoachSession, startRosterModes } from '../src/state/rosterMode';
import { ratePickerFor, ratings, ratingsDate } from '../src/state/ratings';
import { StudentCard } from '../src/ui/StudentCard';

const read = (p: string) => readFileSync(p, 'utf8');
const MON = 'recDemoAZKKtfkgbF';
const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: today.value, classId: MON, studentId: `s-${id}`, studentName: 'Finn Rowan',
  firstName: 'Finn', soundsLike: null, prefers: null, photos: [], rank: 'White Belt, 1 Red Stripe', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null,
  className: 'Mon 3:10pm Mini Ninjas', startedOn: '2024-08-01', ...over,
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
  serverRows.value = [row('recBIRCH0000001')];
  ratings.value = new Map();
  ratingsDate.value = null;
  ratePickerFor.value = null;
  pinPrompt.value = null;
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

describe('v1.13.0 cards', () => {
  it('Student mode: no rating, no 60-day number; v1.14.58: the camera shows (PIN first)', () => {
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    // v1.14.7: students get their own star (Move of the Day claim), but never a rating colour or label.
    expect(host.querySelector('.card__rate:not(.card__mark--student)')).toBeNull();
    expect(host.querySelector('.card__rate-label')).toBeNull();
    expect(host.querySelector('.card__camera .photo-cam')).not.toBeNull(); // v1.14.58 (Gabe 3:11 PM)
    expect(host.querySelector('.count60')).toBeNull();
  });
  it('v1.14.58: Student mode camera asks for a coach PIN first, then opens the menu; stays in Student mode; never marks present', async () => {
    const { elevation } = await import('../src/state/store');
    const { coachModeOn } = await import('../src/state/rosterMode');
    elevation.value = null;
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    (host.querySelector('.card__camera .photo-cam') as HTMLButtonElement).click();
    await flush();
    expect(pinPrompt.value?.lede).toMatch(/photo needs a coach PIN/);
    expect(host.querySelector('.photo-menu')).toBeNull(); // nothing opens before the PIN
    pinPrompt.value!.resolve({ token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never);
    await flush(); await flush();
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    (host.querySelector('.card__camera .photo-cam') as HTMLButtonElement).click(); // unlocked for 5 min: no second PIN
    await flush();
    expect(pinPrompt.value).toBeNull();
    expect([...host.querySelectorAll('.photo-menu__item')].some((b) => b.textContent === 'Take new photo')).toBe(true);
    expect(coachModeOn.value).toBe(false);
    expect(elevation.value).toBeNull(); // the PIN was for this photo only
    expect(host.querySelector('.card--present')).toBeNull();
  });
  it('v1.14.58: cancelling the PIN opens nothing', async () => {
    draw(h(StudentCard, { row: row('recBIRCH0000002', { studentId: 's-other' }) }));
    (host.querySelector('.card__camera .photo-cam') as HTMLButtonElement).click();
    await flush();
    pinPrompt.value!.resolve(null);
    await flush();
    expect(host.querySelector('.photo-menu')).toBeNull();
  });
  it('Coach mode: star (coach marks) top left of the photo, eye on the photo bottom right, photo menu in the row, percentages kept', () => {
    startCoachSession();
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    // v1.14
    expect(host.querySelector('.card__photowrap > .card__rate.card__mark')).not.toBeNull();
    expect(host.querySelector('.card__photowrap > .card__eye--photo')).not.toBeNull();
    expect(host.querySelector('.card__photowrap > .card__camera--photo .photo-cam')).not.toBeNull(); // v1.14.21: on the photo, bottom-left (both devices)
    const file = host.querySelector('input[type="file"]') as HTMLInputElement;
    expect(file.getAttribute('accept')).toBe('image/*');
    expect(file.getAttribute('capture')).toBe('environment'); // v1.14 (spec C1): the camera opens directly
    expect(host.querySelector('.card-rates')).toBeNull(); // v1.14.21: no data yet = no empty "— / —" (design review item 9)
    expect(host.querySelector('.count60')).toBeNull();
  });
  it('the photo menu (no photo yet: Take new photo opens the camera) never marks the student present', async () => {
    startCoachSession();
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    const file = host.querySelector('input[type="file"]') as HTMLInputElement;
    const click = vi.spyOn(file, 'click').mockImplementation(() => {});
    (host.querySelector('.card__camera .photo-cam') as HTMLButtonElement).click();
    await flush();
    const take = [...host.querySelectorAll('.photo-menu__item')].find((b) => b.textContent === 'Take new photo') as HTMLButtonElement;
    take.click();
    expect(click).toHaveBeenCalledTimes(1);
    expect(host.querySelector('.card--present')).toBeNull();
  });
  it('no rating / camera on the placeholder student; no rating for coaches', () => {
    startCoachSession();
    draw(h(StudentCard, { row: row('recBIRCH0000001', { studentId: 'recDemoADzdQshCgM' }) }));
    expect(host.querySelector('.card__rate')).toBeNull();
    expect(host.querySelector('.card__camera')).toBeNull();
    draw(h(StudentCard, { row: row('recBIRCH0000001', { role: 'coach' }) }));
    expect(host.querySelector('.card__rate')).toBeNull();
  });
  it('picking a rating saves it (coach PIN session) and colors the card', async () => {
    startCoachSession();
    const spy = vi.spyOn(api, 'setRating').mockResolvedValue({ date: today.value, pending: true, ratings: [{ classId: MON, studentId: 's-recBIRCH0000001', rowId: 'recBIRCH0000001', rating: 'unacceptable' }] });
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    (host.querySelector('.card__rate') as HTMLButtonElement).click();
    await flush();
    const opts = [...host.querySelectorAll('.rate-pick__opt')].map((b) => b.textContent);
    expect(opts).toEqual(['Did great today', 'Minor concern', 'Major concern', 'Move of the Day']); // v1.14.60 wording
    (host.querySelector('.rate-pick__opt--unacceptable') as HTMLButtonElement).click();
    for (let i = 0; i < 5 && !spy.mock.calls.length; i++) {
      if (pinPrompt.value) pinPrompt.value.resolve({ role: 'coach', token: 'tok', expiresAt: Date.now() + 60_000 } as never);
      await flush();
    }
    expect(spy).toHaveBeenCalledWith('recBIRCH0000001', today.value, 'unacceptable', expect.any(String));
    await flush();
    expect(host.querySelector('.card')!.classList.contains('card--rate-unacceptable')).toBe(true);
    expect(host.querySelector('.card__rate--unacceptable')).not.toBeNull();
  });
});

describe('v1.13.0 wiring', () => {
  it('the "This iPad\'s changes" chip lives in the coach menu now', () => {
    expect(read('src/ui/RosterScreen.tsx')).not.toMatch(/AuditLogButton/);
    expect(read('src/ui/CoachMenu.tsx')).toMatch(/<AuditLogTile \/>/);
  });
  it('the gear is gone from the card; one eye opens Coach view / Student details', () => {
    const card = read('src/ui/StudentCard.tsx');
    expect(card).not.toMatch(/GearMenu|class="gear/);
    expect(card.match(/class="card__eye card__eye--photo"/g)).toHaveLength(1);
  });
  it('ratings: client allow-list + route; server keeps them in Blobs, never Airtable', () => {
    expect(read('src/api/impl.production.ts')).toMatch(/'getRatings', 'setRating'/);
    const srv = read('server/ratings.mjs');
    expect(srv).toMatch(/rating:\$\{date\}/);
    expect(srv).toMatch(/ratinglog:\$\{date\}/);
    expect(srv).not.toMatch(/updateRecord|patch|createRecord/i);
  });
  it('iPad CSS: scrolling header, one-width stack, 5 / 4 columns, square photo, 12px belt, 32px footer; loaded last', () => {
    const css = read('src/styles/v1130-ipad.css');
    expect(css).toMatch(/@media \(min-width: 601px\) and \(min-height: 501px\) \{/);
    expect(css).toMatch(/\.app > \.roster \{ flex: none; overflow: visible; \}/);
    expect(css).toMatch(/grid-template-columns: repeat\(5, minmax\(0, 1fr\)\) !important/);
    expect(css).toMatch(/grid-template-columns: repeat\(4, minmax\(0, 1fr\)\) !important/);
    expect(css).toMatch(/\.card__photo \{ aspect-ratio: 1 \/ 1 !important/);
    expect(css).toMatch(/height: 12px/);
    expect(css).toMatch(/--footer-h: 32px/);
    const main = read('src/main.tsx');
    const imports = [...main.matchAll(/import '\.\/styles\/([^']+)'/g)].map((m) => m[1]);
    expect(imports[imports.length - 6]).toBe('v1130-ipad.css'); // v1.14.128: + v114128.css last // v1.14.70: v11470.css (star menu) last; // v1.14.63: v11463.css after v11460.css; // v1.14.19: then v11419.css (design round 2)
  });
  it('t294u: the locked label + Coach unlock render in the footer row, not a separate dock', () => {
    expect(read('src/ui/Footer.tsx')).toMatch(/<LockedDock variant="footer" \/>/);
    expect(read('src/ui/RosterScreen.tsx')).not.toMatch(/<LockedDock/);
  });
});
