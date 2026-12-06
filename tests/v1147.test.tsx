/** @vitest-environment happy-dom */
// v1.14.7 (Gabe 20 Nov 2026 3:25 PM): roster switch times, the locked-screen star menu, and the end-of-day class evaluation.
// Mock rows with made-up students; the API calls are spied (nothing is written anywhere).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, ApiError, type RosterRow } from '../src/api';
import { v15 } from '../src/config/v15';
import { zonedTimeToMs } from '../src/domain/dates';
import { switchHeld, switchNotBefore } from '../src/domain/switchTimes';
import { setClock } from '../src/lib/clock';
import { motdClaimed, motdDate, motdRows } from '../src/state/moveOfDay';
import { ratePickerFor, ratings, ratingsDate } from '../src/state/ratings';
import { activeClassId, classes, classesFor, elevation, route, selectedDate, serverRows, today } from '../src/state/store';
import { refreshModeClock, resetRosterModes, startRosterModes, switchHeldNow } from '../src/state/rosterMode';
import { ClassEvaluationStep, NO_CURRICULUM } from '../src/ui/ClassEvaluation';
import { StudentCard } from '../src/ui/StudentCard';

const at = (hhmm: string) => zonedTimeToMs(today.value, hhmm);
const MINI = 'recDemoaCMgWiuosA';
const SAMU = 'recDemoeSsMMMHDIQ';
const TABS = [
  { id: MINI, label: '3:10 Mini Ninjas' },
  { id: SAMU, label: '4:00 Samurai Squad' },
];
const row = (id: string, name: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: today.value, classId: MINI, studentId: `s-${id}`, studentName: name, firstName: name.split(' ')[0], soundsLike: null, prefers: null,
  photos: [], rank: null, role: 'student', enrollmentId: null, presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: true, absent: false, ...over,
});
let host: HTMLElement;
const draw = (v: preact.VNode<any>) => (render(null, host), render(v, host), host); // eslint-disable-line @typescript-eslint/no-explicit-any
const flush = async (n = 3) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
};
const byText = (txt: string) => [...host.querySelectorAll('button')].find((b) => b.textContent?.includes(txt)) as HTMLButtonElement;

beforeEach(() => {
  resetRosterModes();
  setClock(() => at('15:20'));
  route.value = { name: 'roster' };
  selectedDate.value = today.value;
  classes.value = TABS.map((c) => ({ ...c, rosterChangeCount: 0 }));
  classesFor.value = { date: today.value, list: classes.value };
  activeClassId.value = MINI;
  serverRows.value = [row('recADA0000000001', 'Ada Sample'), row('recBEN0000000001', 'Ben Sample'), row('recCY00000000001', 'Cy Sample', { present: false }), row('recDEE0000000001', 'Dee Sample', { classId: SAMU })];
  ratings.value = new Map();
  ratingsDate.value = null;
  ratePickerFor.value = null;
  motdRows.value = new Set();
  motdClaimed.value = new Set();
  motdDate.value = today.value;
  elevation.value = null;
  startRosterModes();
  refreshModeClock();
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  document.body.innerHTML = '';
  elevation.value = null;
  setClock();
  vi.restoreAllMocks();
});

describe('v1.14.7 roster switch times', () => {
  it('defaults 3:55 PM for the first class and 4:55 PM for the second; per class by id or label; bad times ignored', () => {
    expect(v15.rosterSwitchTimes.defaults).toEqual(['15:55', '16:55']);
    const d = today.value;
    const cfg = { defaults: ['15:55', '16:55'], byClass: {} };
    expect(switchNotBefore(d, TABS, MINI, cfg)).toBe(at('15:55'));
    expect(switchNotBefore(d, TABS, SAMU, cfg)).toBe(at('16:55'));
    expect(switchNotBefore(d, [...TABS, { id: 'x', label: '5:00 Teens' }], 'x', cfg)).toBeNull();
    expect(switchNotBefore(d, TABS, MINI, { ...cfg, byClass: { [MINI]: '15:50' } })).toBe(at('15:50'));
    expect(switchNotBefore(d, TABS, SAMU, { ...cfg, byClass: { '4:00 Samurai Squad': '17:05' } })).toBe(at('17:05'));
    expect(switchNotBefore(d, TABS, MINI, { ...cfg, byClass: { [MINI]: '3:55pm' } })).toBeNull();
    expect(switchHeld(d, TABS, MINI, at('15:54') + 59_000, cfg)).toBe(true);
    expect(switchHeld(d, TABS, MINI, at('15:55'), cfg)).toBe(false);
  });

  it('the roster keeps showing the first class until 3:55 PM, then moves on by itself', () => {
    for (const m of ['15:40', '15:45', '15:50', '15:54']) {
      setClock(() => at(m) + 5000);
      refreshModeClock();
      expect(activeClassId.value, m).toBe(MINI);
      expect(switchHeldNow(MINI)).toBe(true);
    }
    setClock(() => at('15:55') + 5000);
    refreshModeClock();
    expect(switchHeldNow(MINI)).toBe(false);
    expect(activeClassId.value).toBe(SAMU);
  });

  it('a coach can still tap the next class early (the hold is for automatic switches only)', () => {
    setClock(() => at('15:45'));
    refreshModeClock();
    activeClassId.value = SAMU;
    refreshModeClock();
    expect(activeClassId.value).toBe(SAMU);
  });

  it('past or future days are never held', () => {
    selectedDate.value = '2026-01-05';
    expect(switchHeldNow(MINI, at('15:00'))).toBe(false);
  });
});

describe('v1.14.7 locked-screen star', () => {
  it('in student mode the star opens two options and never shows a performance label', async () => {
    const r = row('recADA0000000001', 'Ada Sample');
    ratings.value = new Map([[`${MINI}|s-recADA0000000001`, 'excellent']]);
    ratingsDate.value = today.value;
    draw(h(StudentCard, { row: r }));
    const star = host.querySelector('.card__mark--student') as HTMLButtonElement;
    expect(star.getAttribute('aria-label')).toBe('Rate');
    expect(host.textContent).not.toMatch(/Excellent|Poor|Unacceptable/);
    star.click();
    await flush();
    const opts = [...host.querySelectorAll('.rate-pick--student .rate-pick__opt')].map((b) => b.textContent?.trim());
    expect(opts).toEqual(['Achieved Move of the Day', 'Assign performance rating']);
    expect(host.textContent).not.toMatch(/Excellent|Poor|Unacceptable/);
  });

  it('"Achieved Move of the Day" needs no PIN; the gold star shows; the claim goes to the server as a claim', async () => {
    const claim = vi.spyOn(api, 'claimMoveOfDay').mockResolvedValue({ date: today.value, rowIds: ['recADA0000000001'], claimed: ['recADA0000000001'], pending: true });
    draw(h(StudentCard, { row: row('recADA0000000001', 'Ada Sample') }));
    (host.querySelector('.card__mark--student') as HTMLButtonElement).click();
    await flush();
    byText('Achieved Move of the Day').click();
    await flush();
    expect(claim).toHaveBeenCalledWith('recADA0000000001', today.value, true);
    expect(motdRows.value.has('recADA0000000001')).toBe(true);
    expect(motdClaimed.value.has('recADA0000000001')).toBe(true);
  });

  it('no student star on placeholder rows or other days', () => {
    draw(h(StudentCard, { row: row('recADA0000000001', 'Ada Sample', { date: '2026-01-05' }) }));
    expect(host.querySelector('.card__mark--student')).toBeNull();
  });

  it('the star CSS has no rating colours for the student star', () => {
    const css = readFileSync('src/styles/v1147.css', 'utf8');
    expect(css).not.toMatch(/card__mark--student[^{]*\{[^}]*(#1f8a4c|#d97a00|#c0392b)/);
  });
});

describe('v1.14.7 end-of-day class evaluation', () => {
  const coach = () => (elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never);

  it('asks about each student-claimed Move of the Day; Yes keeps it, Remove takes it off', async () => {
    coach();
    vi.spyOn(api, 'getEvaluations').mockResolvedValue({ date: today.value, evaluations: [] });
    const set = vi.spyOn(api, 'setMoveOfDay').mockResolvedValue({ date: today.value, rowIds: ['recADA0000000001'], claimed: [], pending: true });
    motdRows.value = new Set(['recADA0000000001', 'recBEN0000000001']);
    motdClaimed.value = new Set(['recADA0000000001', 'recBEN0000000001']);
    draw(h(ClassEvaluationStep, {}));
    await flush();
    const asks = [...host.querySelectorAll('[data-testid="motd-claim"]')].map((e) => e.querySelector('span')!.textContent);
    expect(asks[0]).toMatch(/^Looks like Ada got Move of the Day.*is that right\?$/);
    expect(asks).toHaveLength(2);
    (host.querySelectorAll('[data-testid="motd-claim"]')[0].querySelector('.msg-btn--primary') as HTMLButtonElement).click();
    await flush();
    expect(set).toHaveBeenCalledWith('recADA0000000001', today.value, true, 'coach-tok');
    expect(host.querySelectorAll('[data-testid="motd-claim"]')).toHaveLength(0); // the reply has no claims left
  });

  it('one card per class taught; no curriculum on file; local picks without the AI key; nothing saves until Approve', async () => {
    coach();
    vi.spyOn(api, 'getEvaluations').mockResolvedValue({ date: today.value, evaluations: [] });
    const ai = vi.spyOn(api, 'aiEvaluation').mockRejectedValue(new ApiError(503, 'ai_not_configured', 'no key'));
    const save = vi.spyOn(api, 'saveEvaluation').mockImplementation(async (input) => ({ ok: true, date: input.date, evaluations: [{ classId: input.classId, transcript: input.transcript, curriculum: { planned: null, status: input.curriculum.status, note: input.curriculum.note ?? null }, by: 'coach', at: new Date().toISOString() }] }));
    const rate = vi.spyOn(api, 'setRating').mockResolvedValue({ date: today.value, ratings: [], pending: true });
    const motd = vi.spyOn(api, 'setMoveOfDay').mockResolvedValue({ date: today.value, rowIds: ['recBEN0000000001'], claimed: [], pending: true });
    vi.spyOn(api, 'getRatings').mockResolvedValue({ date: today.value, ratings: [], pending: true });
    draw(h(ClassEvaluationStep, {}));
    await flush();
    const cards = [...host.querySelectorAll('[data-testid="eval-card"]')];
    expect(cards.map((c) => c.getAttribute('data-class'))).toEqual([MINI, SAMU]);
    const mini = cards[0];
    expect(mini.querySelector('[data-testid="eval-plan"]')!.textContent).toContain(NO_CURRICULUM);
    // only Present students (Cy was not here)
    expect([...mini.querySelectorAll('[data-testid="eval-student"]')].map((e) => e.getAttribute('data-row'))).toEqual(['recADA0000000001', 'recBEN0000000001']);
    const ta = mini.querySelector('textarea') as HTMLTextAreaElement;
    ta.value = 'We did the planned curriculum and added a balance game. Ada was excellent. Ben got move of the day.';
    ta.dispatchEvent(new Event('input'));
    await flush();
    (mini.querySelector('.eval-row .msg-btn--primary') as HTMLButtonElement).click();
    await flush(5);
    expect(ai).toHaveBeenCalled();
    expect(ai.mock.calls[0][0].students).toEqual([{ rowId: 'recADA0000000001', name: 'Ada Sample' }, { rowId: 'recBEN0000000001', name: 'Ben Sample' }]);
    expect(mini.textContent).toContain('Picks made on the iPad (AI is not set up yet)');
    const ada = mini.querySelector('[data-row="recADA0000000001"]')!;
    expect(ada.querySelector('.eval-rate--excellent')!.getAttribute('aria-checked')).toBe('true');
    expect(mini.querySelector('[data-row="recBEN0000000001"] .eval-motd')!.getAttribute('aria-pressed')).toBe('true');
    expect(mini.querySelector('.eval-cur [aria-checked="true"]')!.textContent).toBe('Added to it');
    // the coach changes a pick by hand: Ben Poor
    (mini.querySelector('[data-row="recBEN0000000001"] .eval-rate--poor') as HTMLButtonElement).click();
    await flush();
    expect(save).not.toHaveBeenCalled();
    expect(rate).not.toHaveBeenCalled();
    byText('Approve and save').click();
    await flush(6);
    expect(rate.mock.calls.map((c) => [c[0], c[2]])).toEqual([
      ['recADA0000000001', 'excellent'],
      ['recBEN0000000001', 'poor'],
    ]);
    expect(motd).toHaveBeenCalledWith('recBEN0000000001', today.value, true, 'coach-tok');
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ date: today.value, classId: MINI, curriculum: expect.objectContaining({ status: 'added', planned: null }) }), 'coach-tok');
    expect(host.querySelector(`[data-class="${MINI}"] .eval-card__state`)!.textContent).toMatch(/^Saved /);
  });

  it('a spoken edit without the AI key says to type the change instead (the transcript is not touched)', async () => {
    coach();
    vi.spyOn(api, 'getEvaluations').mockResolvedValue({ date: today.value, evaluations: [] });
    vi.spyOn(api, 'aiEvaluation').mockRejectedValue(new ApiError(503, 'ai_not_configured', 'no key'));
    draw(h(ClassEvaluationStep, {}));
    await flush();
    const mini = host.querySelector('[data-testid="eval-card"]')!;
    const ta = mini.querySelector('textarea') as HTMLTextAreaElement;
    ta.value = 'Ada was poor.';
    ta.dispatchEvent(new Event('input'));
    const ed = mini.querySelector('.eval-edit') as HTMLInputElement;
    ed.value = 'change Ada to excellent';
    ed.dispatchEvent(new Event('input'));
    await flush();
    byText('Apply edit').click();
    await flush(5);
    expect(mini.textContent).toContain('AI is not set up yet: make the change in the transcript by typing');
    expect((mini.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Ada was poor.');
  });

  it('Dictate without speech recognition says so (type instead)', async () => {
    coach();
    vi.spyOn(api, 'getEvaluations').mockResolvedValue({ date: today.value, evaluations: [] });
    draw(h(ClassEvaluationStep, {}));
    await flush();
    byText('Dictate').click();
    await flush();
    expect(host.textContent).toContain("Dictation isn't available on this device");
  });

  it('the review sheet shows the evaluation step after Lost & Found and after the absence / check-in texts', () => {
    const src = readFileSync('src/ui/Messages.tsx', 'utf8');
    expect(src).toMatch(/<LeftBehindReviewCard\b[^]*?open\.filter\(isAbsenceOrCheckinCard\)[^]*?<ClassEvaluationStep \/>/); // GDB-25: the card takes a renderCard prop
  });
});

describe('v1.14.7 review details', () => {
  it('a saved evaluation reopens with its saved words once it loads', async () => {
    elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    vi.spyOn(api, 'getEvaluations').mockResolvedValue({ date: today.value, evaluations: [{ classId: MINI, transcript: 'We did the plan.', curriculum: { planned: null, status: 'did', note: null }, by: 'coach', at: new Date().toISOString() }] });
    draw(h(ClassEvaluationStep, {}));
    await flush(5);
    const mini = host.querySelector(`[data-class="${MINI}"]`)!;
    expect(mini.querySelector('.eval-card__state')!.textContent).toMatch(/^Saved /);
    (mini.querySelector('.eval-card__head') as HTMLButtonElement).click();
    await flush();
    expect((host.querySelector(`[data-class="${MINI}"] textarea`) as HTMLTextAreaElement).value).toBe('We did the plan.');
    expect(host.querySelector(`[data-class="${MINI}"] .eval-cur [aria-checked="true"]`)!.textContent).toBe('Did the plan');
  });
  it('the claim question uses the full name when two students share a first name', async () => {
    const { clearName } = await import('../src/ui/ClassEvaluation');
    const a = row('recADA0000000001', 'Ada Sample');
    const b = row('recADA0000000002', 'Ada Other');
    expect(clearName(a, [a, b])).toBe('Ada Sample');
    expect(clearName(a, [a])).toBe('Ada');
  });
});
