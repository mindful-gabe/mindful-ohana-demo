/** @vitest-environment happy-dom */
// v1.7.4 (Gabe, 16 Nov 2026): app side. Age on cards and views, friendly class names, the 60-day count
// (greyed, never a fake 0), the full-size Coach view / Students' View, the why-absent / why-present swap,
// Gabe's "real or greyed" rule, and the production build wiring (no mock fixtures).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type CoachDetail, type RosterRow, type StudentFacing } from '../src/api';
import { createProductionApi, ALLOWED_CALLS } from '../src/api/impl.production';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';
import { APP_VERSION } from '../src/config';
import { zonedTimeToMs } from '../src/domain/dates';
import { nameWithAge, parseAge } from '../src/domain/names';
import { rosterCount, rosterCountShown } from '../src/domain/roster';
import { WHY_ABSENT_BUTTON, WHY_PRESENT_BUTTON, whyButtonFor } from '../src/domain/whyButton';
import { displayClassLabel, looksLikeClassCode } from '../src/domain/className';
import { setClock } from '../src/lib/clock';
import { activeClassId, classes, classesFor, elevation, route, selectedDate, serverRows, today, togglePresent } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startCoachSession, startRosterModes } from '../src/state/rosterMode';
import { clearQueue } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';
import { StudentCard } from '../src/ui/StudentCard';
import { AttendanceCoachView, AttendanceInfoView, myClassLine } from '../src/ui/AttendanceViews';
import { DisabledButton, Disabled } from '../src/ui/Disabled';
import { TabsRow } from '../src/ui/Tabs';
import { officeStatus } from '../src/state/office';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const t = () => today.value;
const MON = 'recDemoAZKKtfkgbF';

const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: t(), classId: MON, studentId: `s-${id}`, studentName: 'Finn Rowan',
  firstName: 'Finn', soundsLike: null, prefers: null, photos: [], rank: 'White Belt, 1 Red Stripe', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: null, presents60AnyClass: 3, attendanceDetail: 'Make Up', present: false, absent: false, age: null,
  className: 'Mon 3:10pm Mini Ninjas', ...over,
});

const rate = (attended: number, possible: number, makeups = 0, since: string | null = null) => ({ percent: possible ? Math.min(100, Math.round((attended / possible) * 100)) : 0, attended, possible, makeups, since });
const studentData = (over: Partial<StudentFacing> = {}): StudentFacing => ({
  row: row('recBIRCH0000001'),
  startedAttending: '2026-09-29',
  totalClassesApprox: 46,
  presents60AnyClass: 3,
  enrollments: [{ classId: 'recDemoGdXhWnfJFF', className: 'Wed 3:10pm Mini Ninjas', label: 'Wed 3:10pm Mini Ninjas', dayOfWeek: 'Wednesday', time: '', enrollmentType: '', firstDayOfClass: '2026-11-11', attendanceRate: rate(1, 1, 0, '2026-11-11') }],
  overallAttendance: rate(3, 4, 0, '2026-09-29'),
  thisClassAttendance: rate(2, 3),
  unavailable: [],
  ...over,
});
const coachData = (over: Partial<CoachDetail> = {}): CoachDetail => ({
  ...studentData(),
  thisClass: { label: 'Mon 3:10pm Mini Ninjas', presents60: null, startedOn: null },
  enrollment: null, adminNotesToCoach: null, inClassCoachNotes: '', recordCoachNote: null, notesAboutEnrollment: '', pauseEndDate: null, pauses: [],
  guardians: [{ id: 'guardian-1', name: 'Andrea', relationship: 'Mom', phone: null }],
  age: null, studentDetails: null, recordCreatedBy: null, attendanceDateFriendly: t(), className: 'Mon 3:10pm Mini Ninjas', adminReviewStatus: null,
  ...over,
});

let host: HTMLElement;
const draw = (vnode: preact.VNode<any>) => { // eslint-disable-line @typescript-eslint/no-explicit-any
  render(null, host);
  render(vnode, host);
  return host;
};
const tick = () => new Promise((r) => setTimeout(r, 0));
/** Lets the view's load effect (runs after paint) and its promise finish. */
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 10));
};
/** Preact keeps event listeners on the element (`l`); a greyed control must have none. */
const listeners = (el: Element) => (el as unknown as { l?: Record<string, unknown> }).l;

beforeEach(async () => {
  setTestTool('latencyMs', 0);
  setTestTool('offline', false);
  await clearQueue();
  resetRosterModes();
  elevation.value = { token: 'coach-token-for-tests', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 };
  route.value = { name: 'roster' };
  selectedDate.value = t();
  classes.value = [{ id: MON, label: 'Mon 3:10pm Mini Ninjas', rosterChangeCount: 0 }];
  classesFor.value = { date: t(), list: classes.value };
  activeClassId.value = MON;
  serverRows.value = [row('recBIRCH0000001')];
  setClock(() => zonedTimeToMs(t(), '15:20'));
  startRosterModes();
  refreshModeClock();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(async () => {
  officeStatus.value = null;
  vi.restoreAllMocks();
  render(null, host);
  document.body.innerHTML = '';
  setClock();
  resetRosterModes();
  elevation.value = null;
  setTestTool('offline', false);
  await clearQueue();
});

describe('v1.7.4 version', () => {
  it('is the current version (1.14.62) everywhere v1.7.3 was', () => {
    expect(APP_VERSION).toBe('1.14.152');
    expect(JSON.parse(read('package.json')).version).toBe('1.14.152');
    expect(read('vite.config.ts')).toMatch(/cacheId: PRODUCTION \? 'mima-attendance-1\.14\.152-live-1' : 'mima-attendance-1\.14\.152'/);
    expect(read('netlify.toml')).toMatch(/v1\.14\.152/);
    expect(read('server/secure.mjs')).toMatch(/env\.MIMA_VERSION \|\| '1\.14\.152'/);
  });
});

describe('v1.7.4 age on roster cards', () => {
  it('"7yrs" -> "Finn Rowan, 7yo"; no DOB ("NaNyrs") -> just the name, no comma, no NaN, no yo', () => {
    expect(parseAge('7yrs')).toBe('7');
    expect(parseAge('NaNyrs')).toBeNull();
    expect(nameWithAge('Finn Rowan', '7')).toBe('Finn Rowan, 7yo');
    expect(nameWithAge('Finn Rowan', null)).toBe('Finn Rowan');
    expect(nameWithAge('Finn Rowan', 'NaN')).toBe('Finn Rowan');
    draw(h(StudentCard, { row: row('recBIRCH0000001', { age: null }) }));
    const name = host.querySelector('.card__name')!.textContent;
    expect(name).toBe('Finn Rowan');
    expect(host.textContent).not.toMatch(/NaN|, yo|yo\b/);
    draw(h(StudentCard, { row: row('recBIRCH0000001', { age: '7' }) }));
    expect(host.querySelector('.card__name')!.textContent).toBe('Finn Rowan, 7yo');
  });
});

describe('v1.7.4 60-day count on the card', () => {
  // v1.9.0: the 60-day count is a Coach-mode number now; Student mode shows tenure instead.
  const coachOn = () => {
    selectedDate.value = today.value;
    startCoachSession();
  };
  it("v1.13.0 (Gabe t291u: 'we don't need that number next to them'): no 60-day number on the Coach-mode card", () => {
    coachOn();
    draw(h(StudentCard, { row: row('recBIRCH0000001') }));
    expect(host.querySelector('.count60')).toBeNull();
    expect(host.querySelector('.card-rates')).toBeNull(); // v1.14.21: no data yet = no "— / —" (design review item 9); the percentages stay
  });
  it('a count the proxy could not read is a greyed "—", never 0', () => {
    expect(rosterCount({ role: 'student', attendanceDetail: 'Make Up', presents60ThisEnrollment: null, presents60AnyClass: null }).value).toBe(0); // old helper unchanged
    expect(rosterCountShown({ role: 'student', attendanceDetail: 'Make Up', presents60ThisEnrollment: null, presents60AnyClass: null })).toEqual({ value: null, scope: 'anyClass' });
    expect(rosterCountShown({ role: 'student', attendanceDetail: 'Regular', presents60ThisEnrollment: 5, presents60AnyClass: null })).toEqual({ value: 5, scope: 'thisEnrollment' });
  });
});

describe('v1.7.4 class names on tabs', () => {
  it('never shows the raw "#01_Mon_3pm" code, even from an older cached roster', () => {
    classes.value = [{ id: MON, label: '#01_Mon_3pm', rosterChangeCount: 0 }];
    draw(h('div', null, h(TabsRow, null)));
    const tab = host.querySelector('.tab')!.textContent!;
    expect(tab).toMatch(/^Mon 3pm/);
    expect(tab).not.toMatch(/#0/);
    expect(looksLikeClassCode('#01_Mon_3pm')).toBe(true);
    expect(looksLikeClassCode('Mon 3:10pm Mini Ninjas')).toBe(false);
    expect(displayClassLabel('ID_07 - Wed 3:10pm - Mini Ninjas')).toBe('Wed 3:10pm Mini Ninjas');
  });
});

describe('v1.7.4 status-dependent button (why absent / why present)', () => {
  it('Absent -> why absent; Present -> why present; not marked -> neither', () => {
    expect(whyButtonFor('absent')).toBe('why-absent');
    expect(whyButtonFor('present')).toBe('why-present');
    expect(whyButtonFor('blank')).toBeNull();
  });

  it('switches with the row mark in the Coach view, including a tap queued while offline', async () => {
    vi.spyOn(api, 'getCoachDetail').mockResolvedValue(coachData());
    const view = () => draw(h(AttendanceCoachView, { rowId: 'recBIRCH0000001' }));
    const why = () => [...host.querySelectorAll('.cv-why')].map((e) => ({ text: e.textContent, hidden: e.getAttribute('aria-hidden') }));
    // not marked: the slot keeps its space, nothing to read
    view();
    expect(why()).toEqual([{ text: '', hidden: 'true' }]);
    expect(host.textContent).not.toContain(WHY_ABSENT_BUTTON);
    expect(host.textContent).not.toContain(WHY_PRESENT_BUTTON);
    // marked Absent (same store signal the roster card reads)
    serverRows.value = [row('recBIRCH0000001', { absent: true })];
    view();
    expect(why().map((w) => w.text)).toEqual([WHY_ABSENT_BUTTON]);
    // marked Present
    serverRows.value = [row('recBIRCH0000001', { present: true })];
    view();
    expect(why().map((w) => w.text)).toEqual([WHY_PRESENT_BUTTON]);
    // back to blank, then a tap while offline: the queued mark flips it to Present -> why present
    serverRows.value = [row('recBIRCH0000001')];
    setTestTool('offline', true);
    await togglePresent('recBIRCH0000001');
    await tick();
    view();
    expect(why().map((w) => w.text)).toEqual([WHY_PRESENT_BUTTON]);
    // only one at a time; v1.8.0: live (files a proposed text in Messages)
    expect(host.querySelectorAll('button.cv-why')).toHaveLength(1);
  });

  it('a tap on the Coach view photo changes the mark and the button follows', async () => {
    vi.spyOn(api, 'getCoachDetail').mockResolvedValue(coachData());
    draw(h(AttendanceCoachView, { rowId: 'recBIRCH0000001' }));
    const photo = host.querySelector('button.cv-top__photo') as HTMLButtonElement;
    expect(photo).not.toBeNull();
    photo.click();
    for (let i = 0; i < 20; i++) await tick();
    draw(h(AttendanceCoachView, { rowId: 'recBIRCH0000001' }));
    expect(host.querySelector('.cv-why')!.textContent).toBe(WHY_PRESENT_BUTTON);
  });
});

describe("v1.7.4 Gabe's rule: real or greyed", () => {
  it('the shared wrapper: aria-disabled, disabled, no handler', () => {
    draw(h('div', null, h(DisabledButton, { class: 'x' }, 'Call'), h(Disabled, { class: 'y' }, h('span', null, 'Membership'))));
    const b = host.querySelector('button.x')!;
    expect(b.getAttribute('aria-disabled')).toBe('true');
    expect((b as HTMLButtonElement).disabled).toBe(true);
    expect(b.classList.contains('is-disabled')).toBe(true);
    expect(listeners(b)).toBeUndefined();
    const d = host.querySelector('div.y')!;
    expect(d.getAttribute('aria-disabled')).toBe('true');
    expect(d.textContent).toContain('Coming soon');
  });

  it('Coach view: Call/Text, Suggest as Enrollment, Created by Mistake, Coach Notes, Membership and Purchase are greyed; the working actions are not', async () => {
    vi.spyOn(api, 'getCoachDetail').mockResolvedValue(coachData());
    serverRows.value = [row('recBIRCH0000001', { absent: true })];
    draw(h(AttendanceCoachView, { rowId: 'recBIRCH0000001' }));
    await settle();
    draw(h(AttendanceCoachView, { rowId: 'recBIRCH0000001' }));
    const text = host.textContent!;
    // top section, with real data
    expect(text).toContain('Finn Rowan');
    expect(text).not.toMatch(/NaN/);
    expect(text).toContain('Mon 3:10pm Mini Ninjas');
    expect(text).not.toMatch(/#0\d_/);
    expect(host.querySelector('.cv-guardian__name')!.textContent).toMatch(/Andrea\s*Mom/);
    expect(text).not.toMatch(/\(\d{3}\) \d{3}-\d{4}/); // no phone numbers
    expect([...host.querySelectorAll('.rate-tile b')].map((e) => e.textContent)).toEqual(['67%', '75%']);
    expect(text).toContain('2 of 3 classes');
    expect(text).toContain('3 of 4 classes');
    const greyed = (label: RegExp) => [...host.querySelectorAll('button')].filter((b) => label.test(b.textContent || ''));
    // t292 (Gabe t292u): the old greyed "Suggest as Enrollment" is replaced by "Suggest as…" (no button on a Regular row).
    expect(text).not.toContain('Suggest as Enrollment');
    for (const label of [/^\s*Call/, /^\s*Text/]) {
      const found = greyed(label);
      expect(found.length, String(label)).toBeGreaterThan(0);
      for (const b of found) {
        expect(b.getAttribute('aria-disabled'), String(label)).toBe('true');
        expect(listeners(b), String(label)).toBeUndefined();
      }
    }
    // every greyed control in the view: aria-disabled and no handler
    for (const el of host.querySelectorAll('.is-disabled')) {
      expect(el.getAttribute('aria-disabled'), el.outerHTML.slice(0, 80)).toBe('true');
      expect(listeners(el), el.outerHTML.slice(0, 80)).toBeUndefined();
    }
    // Details is the default panel: Change student and Hide from roster work, Created by Mistake is greyed
    const btn = (re: RegExp) => [...host.querySelectorAll('.cv-detail-actions button')].find((b) => re.test(b.textContent || ''))!;
    expect(btn(/Change student/).getAttribute('aria-disabled')).toBeNull();
    expect(listeners(btn(/Change student/))).toBeDefined();
    expect(btn(/Hide from roster/).getAttribute('aria-disabled')).toBeNull();
    expect(btn(/Created by Mistake/).getAttribute('aria-disabled')).toBe('true');
    expect(text).toContain('Member since') // v1.14.136: the roster's words;
    expect(text).toContain('Member since Sep 2026'); // v1.14.136: 'Member since Sep 2026 (1 mo)' (was '(since Sep 2026)')
    // the list switches panels; those panels are greyed placeholders (no fake numbers or names)
    const nav = (label: string) => [...host.querySelectorAll('.cv-nav__item')].find((b) => b.textContent === label) as HTMLButtonElement;
    // v1.14.40: no Purchase item while purchasing is off; with it on, Purchase is the last item.
    expect([...host.querySelectorAll('.cv-nav__item')].map((b) => b.textContent)).toEqual(['Membership', 'Coach Notes', 'Details', "Students' View"]);
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, purchases: true };
    await tick();
    // v1.14.69: Purchase also needs Coach Mode on (the Coach view is only opened in it)
    expect([...host.querySelectorAll('.cv-nav__item')].map((b) => b.textContent)).not.toContain('Purchase');
    startCoachSession();
    refreshModeClock();
    await tick();
    expect([...host.querySelectorAll('.cv-nav__item')].map((b) => b.textContent)).toEqual(['Membership', 'Coach Notes', 'Details', "Students' View", 'Purchase']);
    // v1.12.x (Gabe t266u): Coach Notes is real now (writes only the notes fields, server side).
    nav('Coach Notes').click();
    await tick();
    expect(host.querySelector('.cv-pane .cv-panel')!.getAttribute('aria-disabled')).toBeNull();
    expect(host.querySelector('.cv-pane')!.textContent).toContain('Save note');
    // v1.12.x: Purchase opens the store and checkout (personal PIN; off on LIVE until Gabe turns it on).
    nav('Purchase').click();
    await tick();
    expect(host.querySelector('.cv-pane')!.textContent).toContain('confirm with your PIN');
    nav('Membership').click();
    await tick();
    const pane = host.querySelector('.cv-pane')!;
    expect(pane.querySelector('.cv-membership')!.getAttribute('aria-disabled')).toBe('true');
    expect(pane.textContent).toContain(myClassLine('Wed 3:10pm Mini Ninjas', rate(1, 1, 0, '2026-11-11'))); // real My classes
    expect(pane.textContent).not.toMatch(/\$\d/); // no fake price
  });

  it('no guardian on file: one greyed placeholder card', async () => {
    vi.spyOn(api, 'getCoachDetail').mockResolvedValue(coachData({ guardians: [] }));
    draw(h(AttendanceCoachView, { rowId: 'recBIRCH0000001' }));
    await settle();
    draw(h(AttendanceCoachView, { rowId: 'recBIRCH0000001' }));
    const cards = host.querySelectorAll('.cv-guardian');
    expect(cards).toHaveLength(1);
    expect(cards[0].getAttribute('aria-disabled')).toBe('true');
  });

  it('the Coach view read sends the coach token', async () => {
    const spy = vi.spyOn(api, 'getCoachDetail').mockResolvedValue(coachData());
    draw(h(AttendanceCoachView, { rowId: 'recBIRCH0000001' }));
    for (let i = 0; i < 50 && !spy.mock.calls.length; i++) await new Promise((r) => setTimeout(r, 5)); // effects run after paint
    expect(spy).toHaveBeenCalledWith('recBIRCH0000001', 'coach-token-for-tests');
  });
});

describe("v1.7.4 Students' View", () => {
  const fixtureToday = '2026-11-16';
  let previousToday: string;

  beforeEach(() => {
    previousToday = today.value;
    today.value = fixtureToday;
  });

  afterEach(() => {
    today.value = previousToday;
  });

  it('real numbers, gated Share / Purchase, the cheer line, Close info; no phones or notes', async () => {
    vi.spyOn(api, 'getStudentFacing').mockResolvedValue(studentData());
    draw(h(AttendanceInfoView, { rowId: 'recBIRCH0000001' }));
    await settle();
    draw(h(AttendanceInfoView, { rowId: 'recBIRCH0000001' }));
    const text = host.textContent!;
    expect(host.querySelector('button[aria-label="Close info"]')).not.toBeNull();
    expect(host.querySelector('.sv2__name')!.textContent).toBe('Finn Rowan');
    expect(text).toContain('Member since Sep 2026 (1 mo)');
    expect(text).toContain('Approx. 50'); // 46 -> nearest 10
    expect(text).toContain('Wed 3:10pm Mini Ninjas: 100% (1 of 1) since Nov 11');
    expect(text).toContain('Keep going, Finn.');
    // Job P: sharing is hidden until MIMA_CONTACT_SHARE status is explicitly on.
    expect([...host.querySelectorAll('button')].some((x) => x.textContent === 'Share My Contact Info')).toBe(false);
    // v1.14.62 showed Purchase in Student mode too; v1.14.69: only in Coach Mode
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, purchases: true };
    await settle();
    expect([...host.querySelectorAll('button')].some((x) => x.textContent === 'Purchase')).toBe(false);
    expect(text).not.toMatch(/Coach notes|Admin notes|\(\d{3}\)|Mom/);
  });

  it('possible = 0 shows a greyed "—" and "No classes yet", never "0%"; unread parts are greyed', async () => {
    vi.spyOn(api, 'getStudentFacing').mockResolvedValue(
      studentData({ thisClassAttendance: rate(1, 0, 1), overallAttendance: rate(1, 0, 1), totalClassesApprox: null, startedAttending: null, unavailable: ['lifetime'] }),
    );
    draw(h(AttendanceInfoView, { rowId: 'recBIRCH0000001' }));
    await settle();
    draw(h(AttendanceInfoView, { rowId: 'recBIRCH0000001' }));
    const tiles = [...host.querySelectorAll('.rate-tile')];
    expect(tiles.map((e) => e.querySelector('b')!.textContent)).toEqual(['—', '—']);
    for (const e of tiles) {
      expect(e.textContent).toContain('No classes yet');
      expect(e.getAttribute('aria-disabled')).toBe('true');
    }
    expect(host.textContent).toContain('+ 1 extra make-up'); // v1.7.5 wording: a make-up with nothing possible is extra
    expect(host.textContent).not.toMatch(/\b0%/);
    const facts = [...host.querySelectorAll('.sv2__tiles .fact__value')];
    expect(facts.map((f) => f.textContent)).toEqual(['—', '—']);
    expect(facts.every((f) => f.querySelector('[aria-disabled="true"]'))).toBe(true);
  });
});

describe('v1.7.4 production build wiring', () => {
  it('the two read-only view calls are allowed; the Coach view call carries X-Coach-Token', async () => {
    expect(ALLOWED_CALLS).toContain('getStudentFacing');
    expect(ALLOWED_CALLS).toContain('getCoachDetail');
    const seen: { url: string; headers: Record<string, string> }[] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      seen.push({ url, headers: init.headers as Record<string, string> });
      return Promise.resolve(new Response(JSON.stringify(coachData()), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    });
    const prod = createProductionApi(new HttpProxyAdapter('', 'mima'));
    await prod.getStudentFacing('recBIRCH0000001');
    await prod.getCoachDetail('recBIRCH0000001', 'coach-tok');
    await expect(prod.getCoachDetail('recBIRCH0000001')).rejects.toMatchObject({ status: 403 });
    expect(seen.map((s) => s.url)).toEqual(['/api/attendance/recBIRCH0000001/student', '/api/attendance/recBIRCH0000001/coach']);
    expect(seen[0].headers['X-Coach-Token']).toBeUndefined();
    expect(seen[1].headers['X-Coach-Token']).toBe('coach-tok');
    vi.unstubAllGlobals();
  });

  it('the production views never import mock fixtures, and the bundle check looks for them', () => {
    for (const f of ['src/ui/AttendanceViews.tsx', 'src/ui/Disabled.tsx', 'src/domain/className.ts', 'src/domain/whyButton.ts', 'src/api/impl.production.ts']) {
      const imports = read(f).split('\n').filter((l) => /^\s*import\b|\bfrom '/.test(l)).join('\n');
      expect(imports, f).not.toMatch(/api\/mock|mockAdapter|fixtures/);
    }
    const check = read('scripts/check-prod-bundle.mjs');
    expect(check).toMatch(/mock fixture record ids/);
    expect(check).toMatch(/mock fixture phone numbers/);
    expect(check).toMatch(/MockProxyAdapter/);
  });

  it('PATCH / POST are unchanged: the production adapter still refuses anything but present/absent', async () => {
    const patch = vi.fn().mockResolvedValue({});
    const http = new HttpProxyAdapter('', 'mima');
    (http as unknown as { patchAttendance: typeof patch }).patchAttendance = patch;
    const prod = createProductionApi(http);
    await expect(prod.patchAttendance('rec1', { inClassCoachNotes: 'x' } as never)).rejects.toMatchObject({ status: 403 });
    await expect(prod.addToRoster({} as never)).rejects.toMatchObject({ status: 501 });
    expect(patch).not.toHaveBeenCalled();
  });
});
