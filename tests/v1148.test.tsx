/** @vitest-environment happy-dom */
// v1.14.8: the end-of-day banner and the review show what is still open in the class evaluation (follow-up to v1.14.7).
// Mock rows with made-up students; API calls spied; nothing is written or sent.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow } from '../src/api';
import { claimsToConfirm, classesToEvaluate, evalSaved, loadEvaluationStatus, setEvalSaved, taughtClassIds } from '../src/state/evaluationStatus';
import { messages, messagesOpen } from '../src/state/messages';
import { motdClaimed, motdDate, motdRows } from '../src/state/moveOfDay';
import { endOfDayPrompt } from '../src/state/review';
import { classes, elevation, selectedDate, serverRows, today } from '../src/state/store';
import { ClassEvaluationStep } from '../src/ui/ClassEvaluation';
import { EndOfDayBanner } from '../src/ui/Messages';

const MINI = 'recDemoaCMgWiuosA';
const SAMU = 'recDemoeSsMMMHDIQ';
const EVE = 'recDemofKOnisuXCB';
const row = (id: string, name: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: today.value, classId: MINI, studentId: `s-${id}`, studentName: name, firstName: name.split(' ')[0], soundsLike: null, prefers: null,
  photos: [], rank: null, role: 'student', enrollmentId: null, presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: true, absent: false, ...over,
});
const flush = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
};
let host: HTMLElement;
const text = () => host.querySelector('[data-testid="eod-text"]')?.textContent ?? '';
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  selectedDate.value = today.value;
  classes.value = [
    { id: MINI, label: '3:10 Mini Ninjas', rosterChangeCount: 0 },
    { id: SAMU, label: '4:00 Samurai Squad', rosterChangeCount: 0 },
    { id: EVE, label: '5:00 Teens', rosterChangeCount: 0 },
  ];
  // Mini and Samurai were taught (Present students); nobody came to the 5:00 class.
  serverRows.value = [row('recADA0000000001', 'Ada Sample'), row('recBEN0000000001', 'Ben Sample', { classId: SAMU }), row('recCY00000000001', 'Cy Sample', { classId: EVE, present: false })];
  messages.value = [];
  messagesOpen.value = false;
  motdRows.value = new Set();
  motdClaimed.value = new Set();
  motdDate.value = today.value;
  evalSaved.value = null;
  elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
  endOfDayPrompt.value = { date: today.value, count: 0 };
});
afterEach(() => {
  render(null, host);
  host.remove();
  endOfDayPrompt.value = null;
  elevation.value = null;
  vi.restoreAllMocks();
});

describe('v1.14.8 what is still open', () => {
  it('counts classes taught (Present students only), saved evaluations and student claims', () => {
    expect(taughtClassIds(today.value)).toEqual([MINI, SAMU]);
    expect(classesToEvaluate(today.value)).toBeNull(); // not loaded yet
    setEvalSaved(today.value, [MINI]);
    expect(classesToEvaluate(today.value)).toBe(1);
    expect(classesToEvaluate('2026-01-05')).toBeNull(); // another day: unknown, never a stale count
    motdRows.value = new Set(['recADA0000000001']);
    motdClaimed.value = new Set(['recADA0000000001']);
    expect(claimsToConfirm(today.value)).toBe(1);
  });

  it('reads the saved evaluations only with a coach session', async () => {
    const get = vi.spyOn(api, 'getEvaluations').mockResolvedValue({ date: today.value, evaluations: [{ classId: SAMU, transcript: 't', curriculum: { planned: null, status: 'did', note: null }, by: 'coach', at: '' }] });
    elevation.value = null;
    await loadEvaluationStatus(today.value);
    expect(get).not.toHaveBeenCalled();
    expect(evalSaved.value).toBeNull();
    elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    await loadEvaluationStatus(today.value);
    expect(get).toHaveBeenCalledWith(today.value, 'coach-tok');
    expect(classesToEvaluate(today.value)).toBe(1);
  });
});

describe('v1.14.8 last-class banner', () => {
  it('shows even with 0 texts when classes were taught; says which parts are waiting', () => {
    setEvalSaved(today.value, []);
    motdRows.value = new Set(['recADA0000000001']);
    motdClaimed.value = new Set(['recADA0000000001']);
    render(h(EndOfDayBanner, {}), host);
    expect(text()).toBe('That was the last class today. Waiting for a coach: 2 classes to evaluate, 1 Move of the Day claim to confirm.');
  });
  it('before the saved list loads it names the step without a number; when everything is done it just invites the review', () => {
    render(h(EndOfDayBanner, {}), host);
    expect(text()).toContain('Waiting for a coach: the class evaluation.');
    setEvalSaved(today.value, [MINI, SAMU]);
    render(null, host);
    render(h(EndOfDayBanner, {}), host);
    expect(text()).toContain('That was the last class today. Time for the end-of-day review.');
  });
  it('no banner on a day with no class taught, no texts, no claims (and Lost & Found off)', () => {
    serverRows.value = [];
    render(h(EndOfDayBanner, {}), host);
    expect(host.querySelector('.eod-banner')).toBeNull();
  });
});

describe('v1.14.8 review progress line', () => {
  it('"1 of 2 saved" under Class evaluation; the banner count follows the review', async () => {
    vi.spyOn(api, 'getEvaluations').mockResolvedValue({ date: today.value, evaluations: [{ classId: MINI, transcript: 'We did the plan.', curriculum: { planned: null, status: 'did', note: null }, by: 'coach', at: new Date().toISOString() }] });
    render(h(ClassEvaluationStep, {}), host);
    await flush();
    expect(host.querySelector('[data-testid="eval-progress"]')!.textContent).toBe(' · 1 of 2 saved');
    expect(classesToEvaluate(today.value)).toBe(1);
  });
});

describe('v1.14.8 banner count right after the last class', () => {
  it('uses the token captured at completion (Coach mode has already ended, so the session is gone)', async () => {
    const get = vi.spyOn(api, 'getEvaluations').mockResolvedValue({ date: today.value, evaluations: [] });
    elevation.value = null;
    await loadEvaluationStatus(today.value, 'done-tok');
    expect(get).toHaveBeenCalledWith(today.value, 'done-tok');
    expect(classesToEvaluate(today.value)).toBe(2);
  });
});
