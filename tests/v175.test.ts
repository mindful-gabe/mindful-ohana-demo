/** @vitest-environment happy-dom */
// v1.7.5 (Gabe, 16 Nov 2026): app side. The raw attended count next to the capped %, the "i" attendance
// pop-up (X of Y classes possible attended, make-ups owed, missed dates, make-up dates, parent-friendly),
// and identical photo marks in every view (one component, one class).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type AttendanceRate, type CoachDetail, type RosterRow, type StudentFacing } from '../src/api';
import { APP_VERSION } from '../src/config';
import { zonedTimeToMs } from '../src/domain/dates';
import { dateLine, extraLabel, extraMakeups, owedLine, possibleAttendedLine, shownAttended, windowText } from '../src/domain/rateDisplay';
import { setClock } from '../src/lib/clock';
import { activeClassId, classes, classesFor, elevation, route, selectedDate, serverRows, today } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startRosterModes } from '../src/state/rosterMode';
import { clearQueue } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';
import { StudentCard } from '../src/ui/StudentCard';
import { StudentSection } from '../src/ui/StudentSection';
import { AttendanceCoachView, AttendanceInfoView, myClassLine } from '../src/ui/AttendanceViews';
import { PHOTO_MARK_CLASS, photoMarkClass } from '../src/ui/PhotoMarks';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const t = () => today.value;
const MON = 'recDemoAZKKtfkgbF';
const ID = 'recDemoVJXijrfbuR';

const row = (over: Partial<RosterRow> = {}): RosterRow => ({
  id: ID, gymId: 'mima', isTest: true, date: t(), classId: MON, studentId: 'recDemoqAYeEIirxz', studentName: 'Finn Rowan',
  firstName: 'Finn', soundsLike: null, prefers: null, photos: [], rank: 'White Belt, 0 Stripes', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: null, presents60AnyClass: 3, attendanceDetail: 'Make Up', present: false, absent: false, age: null,
  className: 'Mon 3:10pm Mini Ninjas', ...over,
});

const MONC = 'Mon 3:10pm Mini Ninjas';
const WEDC = 'Wed 3:10pm Mini Ninjas';
// Finn's real TEST numbers (see tests/v175server.test.ts).
const thisClass: AttendanceRate = {
  percent: 50, attended: 3, possible: 6, makeups: 1, since: null, regularAttended: 2, extra: 0, owed: 3, windowStart: '2026-09-18',
  missed: ['2026-09-21', '2026-09-28', '2026-10-19', '2026-10-26'].map((date) => ({ date, className: MONC })),
  makeupDates: [{ date: '2026-11-16', className: MONC }],
};
const allClasses: AttendanceRate = {
  percent: 57, attended: 4, possible: 7, makeups: 2, since: '2026-09-29', regularAttended: 2, extra: 0, owed: 3, windowStart: '2026-09-18',
  missed: [...thisClass.missed!, { date: '2026-11-11', className: WEDC }],
  makeupDates: [{ date: '2026-11-04', className: WEDC }, { date: '2026-11-16', className: MONC }],
};
const studentData = (over: Partial<StudentFacing> = {}): StudentFacing => ({
  row: row(), startedAttending: '2026-09-29', totalClassesApprox: 7, presents60AnyClass: 3,
  enrollments: [{ classId: 'recDemoGdXhWnfJFF', className: WEDC, label: WEDC, dayOfWeek: 'Wednesday', time: '', enrollmentType: '', firstDayOfClass: '2026-11-11', attendanceRate: { percent: 0, attended: 0, possible: 1, makeups: 0, since: '2026-11-11', extra: 0, owed: 1 } }],
  overallAttendance: allClasses, thisClassAttendance: thisClass, unavailable: [], ...over,
});
const coachData = (): CoachDetail => ({
  ...studentData(), thisClass: { label: MONC, presents60: null, startedOn: null }, enrollment: null, adminNotesToCoach: null, inClassCoachNotes: '',
  recordCoachNote: null, notesAboutEnrollment: '', pauseEndDate: null, pauses: [], guardians: [{ id: 'guardian-1', name: 'Andrea', relationship: 'Mom', phone: null }],
  age: null, studentDetails: null, recordCreatedBy: null, attendanceDateFriendly: t(), className: MONC, adminReviewStatus: null,
});

let host: HTMLElement;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const draw = (vnode: preact.VNode<any>) => {
  render(null, host);
  render(vnode, host);
  return host;
};
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 10));
};

beforeEach(async () => {
  setTestTool('latencyMs', 0);
  setTestTool('offline', false);
  await clearQueue();
  resetRosterModes();
  elevation.value = { token: 'coach-token-for-tests', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 };
  route.value = { name: 'roster' };
  selectedDate.value = t();
  classes.value = [{ id: MON, label: MONC, rosterChangeCount: 0 }];
  classesFor.value = { date: t(), list: classes.value };
  activeClassId.value = MON;
  serverRows.value = [row()];
  setClock(() => zonedTimeToMs(t(), '15:20'));
  startRosterModes();
  refreshModeClock();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(async () => {
  vi.restoreAllMocks();
  render(null, host);
  document.body.innerHTML = '';
  setClock();
  resetRosterModes();
  elevation.value = null;
  await clearQueue();
});

describe('current version', () => {
  it('is 1.14.62', () => {
    expect(APP_VERSION).toBe('1.14.152');
    expect(JSON.parse(read('package.json')).version).toBe('1.14.152');
    expect(read('vite.config.ts')).toMatch(/cacheId: PRODUCTION \? 'mima-attendance-1\.14\.152-live-1' : 'mima-attendance-1\.14\.152'/);
    expect(read('server/secure.mjs')).toMatch(/env\.MIMA_VERSION \|\| '1\.14\.152'/);
  });
});

describe('v1.7.5 how the numbers read', () => {
  it('capped at 100% with the raw count kept: "6 of 6 classes possible attended (100%) + 1 extra make-up"', () => {
    const r = { percent: 100, attended: 7, possible: 6, makeups: 1, since: null, extra: 1 };
    expect(shownAttended(r)).toBe(6);
    expect(extraMakeups(r)).toBe(1);
    expect(extraLabel(1)).toBe('+ 1 extra make-up');
    expect(extraLabel(2)).toBe('+ 2 extra make-ups');
    expect(extraLabel(0)).toBeNull();
    expect(possibleAttendedLine(r)).toBe('6 of 6 classes possible attended (100%) + 1 extra make-up');
    expect(possibleAttendedLine(thisClass)).toBe('3 of 6 classes possible attended (50%)');
    expect(myClassLine(MONC, { ...r, since: '2026-09-29' })).toBe('Mon 3:10pm Mini Ninjas: 100% (6 of 6) + 1 extra make-up since Sep 29');
    expect(owedLine(3)).toBe('Make-up classes still owed: 3');
    expect(owedLine(0)).toBe('No make-up classes owed');
    expect(dateLine({ date: '2026-11-04', className: WEDC })).toBe('Wed, Nov 4 · Wed 3:10pm Mini Ninjas');
    expect(dateLine({ date: '2026-11-16', className: MONC }, MONC)).toBe('Mon, Nov 16');
    expect(windowText('2026-09-18', '2026-11-16')).toBe('Fri, Sep 18 – Mon, Nov 16');
  });

  it('the tiles show the capped count and the extra make-ups', async () => {
    vi.spyOn(api, 'getStudentFacing').mockResolvedValue(studentData({ thisClassAttendance: { ...thisClass, attended: 7, possible: 6, percent: 100, extra: 1 } }));
    draw(h(AttendanceInfoView, { rowId: ID }));
    await settle();
    draw(h(AttendanceInfoView, { rowId: ID }));
    const tiles = [...host.querySelectorAll('.rate-tile')].map((e) => e.textContent);
    expect(tiles[0]).toContain('100%');
    expect(tiles[0]).toContain('6 of 6 classes');
    expect(tiles[0]).toContain('+ 1 extra make-up');
    expect(tiles[1]).toContain('4 of 7 classes');
    expect(tiles[1]).not.toContain('extra');
  });
});

describe('v1.7.5 the "i" attendance pop-up', () => {
  // The fixtures are Finn's TEST rows as of Mon 16 Nov 2026: pin "today" so the 60-day window text is stable.
  let realToday = '';
  beforeEach(() => {
    realToday = today.value;
    today.value = '2026-11-16';
  });
  afterEach(() => {
    today.value = realToday;
  });
  const openPopup = async (view: 'info' | 'coach') => {
    if (view === 'info') vi.spyOn(api, 'getStudentFacing').mockResolvedValue(studentData());
    else vi.spyOn(api, 'getCoachDetail').mockResolvedValue(coachData());
    const C = view === 'info' ? AttendanceInfoView : AttendanceCoachView;
    draw(h(C, { rowId: ID }));
    await settle();
    draw(h(C, { rowId: ID }));
    (host.querySelector('.rate-duo .info-btn') as HTMLButtonElement).click();
    await settle();
    return host.querySelector('[role="dialog"][aria-label="Attendance details"]')!;
  };

  for (const view of ['info', 'coach'] as const) {
    it(`${view === 'info' ? "Students' View / Info" : 'Coach view'}: X of Y possible, make-ups owed, missed dates, make-up dates`, async () => {
      const dlg = await openPopup(view);
      expect(dlg).not.toBeNull();
      const parts = [...dlg.querySelectorAll('.ainfo__part')];
      expect(parts.map((p) => p.querySelector('h3')!.textContent)).toEqual(['This class · Mon 3:10pm Mini Ninjas', 'All classes']);
      expect(parts[0].textContent).toContain('3 of 6 classes possible attended (50%)');
      expect(parts[0].textContent).toContain('Make-up classes still owed: 3');
      expect([...parts[0].querySelectorAll('.ainfo__lists > div:first-child li')].map((l) => l.textContent)).toEqual(['Mon, Sep 21', 'Mon, Sep 28', 'Mon, Oct 19', 'Mon, Oct 26']);
      expect([...parts[0].querySelectorAll('.ainfo__lists > div:last-child li')].map((l) => l.textContent)).toEqual(['Mon, Nov 16 · Mon 3:10pm Mini Ninjas']);
      expect(parts[1].textContent).toContain('4 of 7 classes possible attended (57%)');
      expect([...parts[1].querySelectorAll('.ainfo__lists > div:first-child li')].map((l) => l.textContent)).toContain('Wed, Nov 11 · Wed 3:10pm Mini Ninjas');
      expect([...parts[1].querySelectorAll('.ainfo__lists > div:last-child li')].map((l) => l.textContent)).toEqual(['Wed, Nov 4 · Wed 3:10pm Mini Ninjas', 'Mon, Nov 16 · Mon 3:10pm Mini Ninjas']);
      // parent-friendly: window in words, no internal codes or record ids
      const text = dlg.textContent!;
      expect(text).toContain('The last 60 days (Fri, Sep 18 – Mon, Nov 16)');
      expect(text).toMatch(/a make-up that was missed\s+doesn't count against it/i);
      expect(text).not.toMatch(/#0\d|ID_\d|rec[A-Za-z0-9]{14}|attendance_code|CREDIT|Regular|enrollment/);
      (dlg.querySelector('button[aria-label="Close attendance details"]') as HTMLButtonElement).click();
      await settle();
      expect(host.querySelector('[aria-label="Attendance details"][role="dialog"]')).toBeNull();
    });
  }

  it('nothing owed and no lists yet (older replies): counts only, never a made-up date', async () => {
    vi.spyOn(api, 'getStudentFacing').mockResolvedValue(studentData({ thisClassAttendance: { percent: 100, attended: 1, possible: 1, makeups: 0, since: null }, overallAttendance: { percent: 100, attended: 1, possible: 1, makeups: 0, since: null, owed: 0, missed: [], makeupDates: [] } }));
    draw(h(AttendanceInfoView, { rowId: ID }));
    await settle();
    draw(h(AttendanceInfoView, { rowId: ID }));
    (host.querySelector('.rate-duo .info-btn') as HTMLButtonElement).click();
    await settle();
    const parts = [...host.querySelectorAll('.ainfo__part')];
    expect(parts[0].querySelector('.ainfo__lists')).toBeNull();
    expect(parts[1].textContent).toContain('No make-up classes owed');
    expect(parts[1].querySelectorAll('.ainfo__none')).toHaveLength(2);
  });
});

describe('v1.7.5 photo marks are identical in every view', () => {
  const markOf = (el: Element | null) => {
    expect(el, 'photo box').not.toBeNull();
    return {
      cls: [...el!.classList].filter((c) => c.startsWith(PHOTO_MARK_CLASS)).join(' '),
      mark: el!.querySelector(':scope > .present-check, :scope > .photo-absent-badge')?.outerHTML ?? null,
    };
  };
  const views = async (r: RosterRow) => {
    serverRows.value = [r];
    vi.spyOn(api, 'getStudentFacing').mockResolvedValue(studentData({ row: r }));
    vi.spyOn(api, 'getCoachDetail').mockResolvedValue(coachData());
    const out: Record<string, ReturnType<typeof markOf>> = {};
    draw(h(StudentCard, { row: r }));
    out.card = markOf(host.querySelector('.card__photo'));
    draw(h(AttendanceCoachView, { rowId: ID }));
    out.coach = markOf(host.querySelector('.cv-top__photo'));
    draw(h(AttendanceInfoView, { rowId: ID }));
    out.info = markOf(host.querySelector('.sv2__photo'));
    draw(h(StudentSection, { row: r, data: null }));
    out.demoStudents = markOf(host.querySelector('.sv__photo'));
    vi.restoreAllMocks();
    return out;
  };

  for (const [mark, over] of [['present', { present: true }], ['absent', { absent: true }], ['blank', {}]] as const) {
    it(`${mark}: same class and same mark element on the roster card, Coach view, Students' View / Info`, async () => {
      const out = await views(row(over));
      const want = photoMarkClass(mark);
      for (const [view, got] of Object.entries(out)) {
        expect(got.cls, view).toBe(want);
        expect(got.mark, view).toBe(out.card.mark);
      }
      if (mark === 'present') expect(out.card.mark).toMatch(/^<svg class="present-check"/);
      if (mark === 'absent') expect(out.card.mark).toMatch(/^<span class="photo-absent-badge"[^>]*>ABSENT<\/span>$/); // v1.14.63: centred ABSENT badge
      if (mark === 'blank') expect(out.card.mark).toBeNull();
    });
  }

  it('every view uses the shared PhotoMarks component; none draws a check of its own', () => {
    for (const f of ['src/ui/StudentCard.tsx', 'src/ui/AttendanceViews.tsx', 'src/ui/CoachView.tsx', 'src/ui/StudentSection.tsx']) {
      const src = read(f);
      expect(src, f).toMatch(/import \{ PhotoMarks, photoMarkClass \} from '\.\/PhotoMarks';/);
      expect(src, f).toMatch(/<PhotoMarks mark=\{/);
      expect(src, f).toMatch(/photoMarkClass\(/);
      expect(src, f).not.toMatch(/<PresentCheck|<AbsentMark/);
    }
    const uses = ['src/ui/PhotoMarks.tsx'].map(read).join('');
    expect(uses).toMatch(/return <PresentCheck \/>/);
  });

  it('one small 30px top-right check for every view, loaded after app.css', () => {
    const css = read('src/styles/v175.css');
    expect(css).toMatch(/\.photo-mark \.present-check \{[^}]*top: 6px !important; right: 6px !important;[^}]*width: 30px !important; height: 30px !important;/);
    expect(css).toMatch(/\.photo-mark--absent \.photo-img, \.photo-mark--absent \.photo-initials \{ filter: grayscale\(0\.85\) brightness\(0\.86\) contrast\(0\.92\) !important; opacity: 0\.82; \}/);
    expect(css).toMatch(/\.photo-mark--blank \.photo-img, \.photo-mark--blank \.photo-initials \{ filter: brightness\(0\.88\) saturate\(0\.82\) contrast\(0\.97\); \}/);
    // same values as the roster card's own rules in app.css
    const app = read('src/styles/app.css');
    expect(app).toMatch(/\.card__photo \.present-check \{[^}]*width: 30px !important; height: 30px !important;/);
    expect(app).toMatch(/\.card--absent \.photo-img, \.card--absent \.photo-initials \{ filter: grayscale\(0\.85\) brightness\(0\.86\) contrast\(0\.92\) !important; opacity: 0\.82; \}/);
    const main = read('src/main.tsx');
    expect(main.indexOf("import './styles/v175.css'")).toBeGreaterThan(main.indexOf("import './styles/app.css'"));
  });
});
