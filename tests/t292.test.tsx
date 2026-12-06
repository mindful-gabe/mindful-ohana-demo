/** @vitest-environment happy-dom */
// t292 (Gabe t292u + t293u, 19 Nov 2026): role pill colours, Suggest-as labels, and the clickable type pills in Coach-mode
// Student details. Mock data only (made-up names for the Thu 3:10pm Mini Ninjas example; no real student is marked).
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/state/personal', () => ({
  requirePersonalCoach: vi.fn(async () => ({ coach: { key: 'milo', label: 'Coach Milo', title: 'Coach', first: 'Milo', head: false }, token: 'personal-token-for-tests' })),
  personalPinAsk: { value: null },
  finishPersonalAsk: () => undefined,
}));

import { api, ApiError, type CoachDetail, type RosterRow } from '../src/api';
import { BADGES, resolveDetail } from '../src/domain/attendanceDetail';
import { ROLE_BADGES, ROLE_ORDER } from '../src/domain/roles';
import { cardBadge } from '../src/domain/roster';
import { suggestLabelFor } from '../src/domain/suggest';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
import { activeClassId, classes, classesFor, elevation, pinPrompt, route, selectedDate, serverRows, today } from '../src/state/store';
import { lockedClassKeys, refreshModeClock, resetRosterModes, startRosterModes } from '../src/state/rosterMode';
import { detailChange, detailEditEnabled } from '../src/state/detailEdit';
import { clearQueue } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';
import { AttendanceCoachView, DetailChangeConfirm } from '../src/ui/AttendanceViews';
import { classKey } from '../src/domain/rosterModes';
import { gymConfig } from '../src/config/gymConfig';

// ---------------- colours ----------------

const lum = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

describe('t292 role pill colours', () => {
  it('coach = bright blue, junior assistant = grey, head coach = navy, assistant unchanged light blue; all readable (WCAG AA)', () => {
    // spec suggested #1E6FFF; that is 4.4:1 with white, so the build uses #1F6AF5 (4.7:1, still bright blue)
    expect(BADGES.COACH).toEqual({ label: 'COACH', fg: '#FFFFFF', bg: '#1F6AF5' });
    expect(BADGES.JRASSISTANT).toEqual({ label: 'JR ASSISTANT', fg: '#3F4650', bg: '#E3E6EA' });
    expect(BADGES.ASSISTANT).toEqual({ label: 'ASSISTANT', fg: '#1B4B7A', bg: '#DCE8F6' });
    expect(ROLE_BADGES.head_coach).toEqual({ label: 'HEAD COACH', fg: '#FFFFFF', bg: '#16324A' });
    expect(ROLE_BADGES.coach).toBe(BADGES.COACH);
    expect(ROLE_BADGES.junior_assistant).toBe(BADGES.JRASSISTANT);
    for (const b of [BADGES.COACH, BADGES.JRASSISTANT, BADGES.ASSISTANT, ROLE_BADGES.head_coach]) expect(contrast(b.fg, b.bg), b.label).toBeGreaterThanOrEqual(4.5);
    // the four look different from each other
    expect(new Set([BADGES.COACH.bg, BADGES.JRASSISTANT.bg, BADGES.ASSISTANT.bg, ROLE_BADGES.head_coach.bg]).size).toBe(4);
  });

  it('Thu 3:10pm Mini Ninjas (mock copy): Gabe HEAD COACH, Milo COACH, Thea ASSISTANT, Becca JR ASSISTANT once her row is Junior Assistant', () => {
    const headId = gymConfig.timeTracking?.timeClockStaff?.find((s: { role?: string }) => /head/i.test(s.role ?? ''));
    expect(headId).toBeTruthy();
    const gabe = cardBadge({ role: 'coach', attendanceDetail: 'Coach', studentName: 'Coach Gabe' });
    const milo = cardBadge({ role: 'coach', attendanceDetail: 'Coach', studentName: 'Coach Milo Hartwell' });
    const thea = cardBadge({ role: 'assistant', attendanceDetail: 'Assistant', studentName: 'Thea Test' });
    const beccaBefore = cardBadge({ role: 'student', attendanceDetail: 'See Coach Note', studentName: 'Becca Test' });
    const becca = cardBadge({ role: 'junior_assistant', attendanceDetail: 'Junior Assistant', studentName: 'Becca Test' });
    expect(gabe?.label).toBe('HEAD COACH');
    expect(gabe?.bg).toBe('#16324A');
    expect(milo).toEqual(BADGES.COACH);
    expect(thea).toEqual(BADGES.ASSISTANT);
    expect(beccaBefore?.label).toBe('SEE NOTE');
    expect(becca).toEqual(BADGES.JRASSISTANT);
  });

  it('a Junior Assistant row is staff: sorts after Assistants and is not a student in the class percentage', () => {
    expect(ROLE_ORDER.indexOf('junior_assistant')).toBe(ROLE_ORDER.indexOf('assistant') + 1);
    expect(ROLE_ORDER.indexOf('junior_assistant')).toBeLessThan(ROLE_ORDER.indexOf('student'));
    expect(resolveDetail('Junior Assistant').staff).toBe('junior_assistant');
  });
});

describe('t292 suggestLabelFor (if-then wording)', () => {
  it.each([
    ['Make Up', 'Suggest as regular class', 'Enrolled!'],
    ['Makeup', 'Suggest as regular class', 'Enrolled!'],
    ['mu - make-up', 'Suggest as regular class', 'Enrolled!'],
    ['Trial', 'Suggest as regular class', 'Enrolled!'],
    ['TRIAL', 'Suggest as regular class', 'Enrolled!'],
    ['Drop In', 'Suggest as regular class', 'Enrolled!'],
    ['Drop-in', 'Suggest as regular class', 'Enrolled!'],
    ['Assisting', 'Suggest as recurring assistant', 'Assistant'],
    ['Assistant', 'Suggest as recurring assistant', 'Assistant'],
    ['Junior Assistant', 'Suggest as recurring assistant', 'Junior Assistant'],
    ['Coach', 'Suggest as recurring coach', 'Coaching Staff'],
    ['Coaching Staff', 'Suggest as recurring coach', 'Coaching Staff'],
  ])('%s -> %s (%s)', (detail, label, status) => {
    expect(suggestLabelFor(detail)).toEqual({ label, proposedStatus: status });
  });
  it('Regular, empty and anything else: no button', () => {
    for (const d of ['Regular', '', null, 'See Coach Note', 'Observing', 'New To Class', 'Parent Enrollment', 'Something new']) expect(suggestLabelFor(d)).toBeNull();
  });
});

// ---------------- UI: Coach-mode Student details ----------------

const t = () => today.value;
const THU = 'recDemoryvkLwCcQl';
const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: t(), classId: THU, studentId: `recSTU${id.slice(-11)}`, studentName: 'Becca Test',
  firstName: 'Becca', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: null, presents60AnyClass: 3, attendanceDetail: 'See Coach Note', present: true, absent: false, age: '10yrs',
  className: 'Thu 3:10pm Mini Ninjas', ...over,
});
const coachData = (r: RosterRow): CoachDetail =>
  ({
    row: r, startedAttending: null, totalClassesApprox: null, presents60AnyClass: 3, enrollments: [], overallAttendance: null, thisClassAttendance: null, unavailable: [],
    thisClass: { label: 'Thu 3:10pm Mini Ninjas', presents60: null, startedOn: null }, enrollment: null, adminNotesToCoach: null, inClassCoachNotes: '', recordCoachNote: null,
    notesAboutEnrollment: '', pauseEndDate: null, pauses: [], guardians: [], age: null, studentDetails: null, recordCreatedBy: null, attendanceDateFriendly: t(),
    className: 'Thu 3:10pm Mini Ninjas', adminReviewStatus: null,
  }) as unknown as CoachDetail;

let host: HTMLElement;
const draw = () => {
  render(null, host);
  render(h('div', null, h(AttendanceCoachView, { rowId: ROW }), h(DetailChangeConfirm, {})), host);
};
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 10));
};
const btn = (text: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === text) as HTMLButtonElement | undefined;
const ROW = 'recBECCA00000001';
/** Answer the coach PIN pad as soon as it opens. */
const answerPin = () => {
  const p = pinPrompt.value;
  if (p) p.resolve({ token: 'fresh-coach-token', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 });
};

beforeEach(async () => {
  setTestTool('latencyMs', 0);
  setTestTool('offline', false);
  await clearQueue();
  resetRosterModes();
  elevation.value = { token: 'coach-token-for-tests', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 };
  route.value = { name: 'roster' };
  selectedDate.value = t();
  classes.value = [{ id: THU, label: 'Thu 3:10pm Mini Ninjas', rosterChangeCount: 0 }];
  classesFor.value = { date: t(), list: classes.value };
  activeClassId.value = THU;
  serverRows.value = [row(ROW)];
  setClock(() => zonedTimeToMs(t(), '15:30'));
  startRosterModes();
  refreshModeClock();
  detailEditEnabled.value = null;
  detailChange.value = null;
  vi.spyOn(api, 'getCoachDetail').mockImplementation(async () => coachData(serverRows.value[0]));
  vi.spyOn(api, 'getDetailEdit').mockResolvedValue({ enabled: true, options: [] });
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  host.remove();
  vi.restoreAllMocks();
  pinPrompt.value = null;
});

describe('t292 clickable type pills', () => {
  it('main row is real buttons; More opens Junior assistant … Parent enrollment; the current type is marked', async () => {
    draw();
    await settle();
    draw();
    for (const l of ['Regular', 'Make-up', 'Trial', 'Drop-in', 'Assisting', 'Coaching']) {
      const b = btn(l);
      expect(b, l).toBeTruthy();
      expect(b!.getAttribute('aria-disabled'), l).toBeNull();
    }
    // See coach note lives in the More row, so More starts open (showing the current type); Less / More toggle it
    expect(btn('Less')).toBeTruthy();
    btn('Less')!.click();
    await settle();
    expect(btn('Junior assistant')).toBeUndefined();
    btn('More')!.click();
    await settle();
    for (const l of ['Junior assistant', 'Assistant', 'Coaching staff', 'New to class', 'Observing', 'Parent enrollment']) expect(btn(l), l).toBeTruthy();
    // See coach note is the current type: shown as the "on" chip, not a button
    expect(host.querySelector('.cv-chips--more .chip--on')?.textContent).toBe('See coach note');
    expect(host.textContent).not.toMatch(/Zapier|Hidden|Withdrawn|DEPRECATED/);
  });

  it('tap Junior assistant -> confirm -> fresh coach PIN + personal PIN -> pill and card badge update; only attendance_detail is sent', async () => {
    // the server's answer: the same row with only the type changed (the role comes from the type, server/mapping.mjs)
    const spy = vi.spyOn(api, 'setAttendanceDetail').mockImplementation(async (id, detail) => ({ ...row(id), attendanceDetail: detail, role: 'junior_assistant' }));
    draw();
    await settle();
    draw();
    btn('Junior assistant')!.click(); // the More row is open: the current type (See coach note) is in it
    await settle();
    expect(host.textContent).toContain('Change Becca to Junior assistant for today?');
    const p = (async () => {
      btn('Change')!.click();
    })();
    await settle();
    expect(pinPrompt.value?.role).toBe('coach'); // fresh: asked even though a coach session is open
    answerPin();
    await p;
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0].slice(0, 2)).toEqual([ROW, 'Junior Assistant']);
    expect(spy.mock.calls[0][2]).toBe('fresh-coach-token');
    expect(spy.mock.calls[0][3]).toBe('personal-token-for-tests');
    const saved = serverRows.value.find((r) => r.id === ROW)!;
    expect(saved.attendanceDetail).toBe('Junior Assistant');
    expect(saved.role).toBe('junior_assistant');
    expect(cardBadge(saved)).toEqual(BADGES.JRASSISTANT);
    draw();
    await settle();
    expect(host.querySelector('.cv-chips--more .chip--on')?.textContent).toBe('Junior assistant');
    // the Suggest-as button follows the new type
    expect(btn('Suggest as recurring assistant')).toBeTruthy();
  });

  it('a refusal rolls the pill and badge back with a toast', async () => {
    vi.spyOn(api, 'setAttendanceDetail').mockRejectedValue(new ApiError(409, 'placeholder', 'This card is still a placeholder booking. Nothing changed.'));
    draw();
    await settle();
    draw();
    btn('Trial')!.click();
    await settle();
    const p = (async () => btn('Change')!.click())();
    await settle();
    answerPin();
    await p;
    await settle();
    expect(serverRows.value[0].attendanceDetail).toBe('See Coach Note');
    expect(serverRows.value[0].role).toBe('student');
  });

  it('Cancel changes nothing and asks for no PIN', async () => {
    const spy = vi.spyOn(api, 'setAttendanceDetail');
    draw();
    await settle();
    draw();
    btn('Coaching')!.click();
    await settle();
    btn('Cancel')!.click();
    await settle();
    expect(pinPrompt.value).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    expect(serverRows.value[0].attendanceDetail).toBe('See Coach Note');
  });

  it('greyed on a completed (locked) class, and when the server flag is off', async () => {
    lockedClassKeys.value = new Set([classKey(t(), THU)]);
    draw();
    await settle();
    draw();
    expect(btn('Trial')?.getAttribute('aria-disabled')).toBe('true');
    expect(host.textContent).toMatch(/marked completed/);
    lockedClassKeys.value = new Set();
    vi.spyOn(api, 'getDetailEdit').mockResolvedValue({ enabled: false, options: [] });
    detailEditEnabled.value = null;
    draw();
    await settle();
    draw();
    expect(btn('Trial')?.getAttribute('aria-disabled')).toBe('true');
    expect(host.textContent).toMatch(/isn't turned on yet/);
  });
});

describe('t292 Suggest as… button', () => {
  it('files once for Admin (no Airtable field ids, never an Enrollment), then reads "Suggested ✓"', async () => {
    serverRows.value = [row(ROW, { attendanceDetail: 'Trial' })];
    const spy = vi.spyOn(api, 'suggestEnrollment').mockResolvedValue({ id: 'sug_1', status: 'queued' });
    draw();
    await settle();
    draw();
    btn('Suggest as regular class')!.click();
    await settle();
    expect(spy).toHaveBeenCalledTimes(1);
    const [req, token] = spy.mock.calls[0];
    expect(token).toBe('coach-token-for-tests');
    expect(req).toMatchObject({ classId: THU, proposedDetail: 'Enrolled!', source: 'coach-view', studentName: 'Becca Test', label: 'Suggest as regular class' });
    expect(req.notes).toMatch(/^Suggested by .+ from Student details on Thu 3:10pm Mini Ninjas, .+: Suggest as regular class\.$/);
    expect(JSON.stringify(req)).not.toMatch(/\bfld[A-Za-z0-9]{14}\b/);
    draw();
    await settle();
    const done = btn('Suggested ✓');
    expect(done).toBeTruthy();
    expect(done!.disabled).toBe(true);
  });
  it('Regular: no button, the space is kept', async () => {
    serverRows.value = [row(ROW, { attendanceDetail: 'Regular', studentId: 'recDemoJbDVShnEsV' })];
    draw();
    await settle();
    draw();
    expect(host.querySelector('.cv-suggest--none')).toBeTruthy();
    expect(host.textContent).not.toMatch(/Suggest as/);
  });
});
