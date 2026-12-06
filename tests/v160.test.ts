/** @vitest-environment happy-dom */
// v1.6.0 (Gabe, 16 Nov 2026): no Coach mode; card "i" (no PIN) and gear (coach PIN) views;
// "Mark attendance completed" always at the bottom; locked panel docked at the bottom with no
// automatic unlock; coach "Hide from roster" (server allowlist: attendance_detail = hidden value
// only, coach session required); "Why Present?" (search + draft, never sends).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
import {
  activeClassId,
  activeRoster,
  classes,
  classesFor,
  elevation,
  pinPrompt,
  route,
  serverRows,
  selectedDate,
  submitPrompt,
  today,
} from '../src/state/store';
import {
  answerCompleteConfirm,
  askCompleteAttendance,
  completeConfirm,
  lockedClassKeys,
  openCoachView,
  openInfoView,
  presentTapAllowed,
  refreshModeClock,
  resetRosterModes,
  rosterMode,
  startRosterModes,
  unlockAttendance,
  coachModeOn,
  touchCoachSession,
  exitCoachMode,
} from '../src/state/rosterMode';
import { clearQueue } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';
import { COACH_HIDE_DETAIL } from '../src/domain/hideRow';
import { MAKEUP_BOOKING_URL, runWhyPresentSearch, whyPresentDraftText } from '../src/domain/whyPresent';
import { inboxItems, resetInbox, reviewItemId, setInvestigationDelay, startWhyPresentSearch } from '../src/state/inbox';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const at = (date: string, hhmm: string) => zonedTimeToMs(date, hhmm);
const TABS = [
  { id: 'mini', label: '3:10 Mini Ninjas' },
  { id: 'samu', label: '4:00 Samurai Squad' },
];

describe('v1.6.0 roster: no Coach mode', () => {
  const t = () => today.value;
  const row = (id: string, over: Partial<RosterRow> = {}): RosterRow => ({
    id, gymId: 'mima', isTest: true, date: t(), classId: 'samu', studentId: `s-${id}`, studentName: `Kid ${id}`,
    firstName: 'Kid', soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
    presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: false, ...over,
  });
  const pin = async (code = '1234') => {
    for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
    expect(pinPrompt.value).not.toBeNull();
    return submitPrompt(code);
  };

  beforeEach(async () => {
    setTestTool('latencyMs', 0);
    setTestTool('offline', false);
    await clearQueue();
    resetRosterModes();
    elevation.value = null;
    route.value = { name: 'roster' };
    classes.value = TABS.map((c) => ({ ...c, rosterChangeCount: 0 }));
    classesFor.value = { date: t(), list: classes.value };
    activeClassId.value = 'samu';
    serverRows.value = [row('recA'), row('recB', { present: true })];
    setClock(() => at(t(), '15:50'));
    startRosterModes();
    refreshModeClock();
  });
  afterEach(async () => {
    setClock();
    resetRosterModes();
    resetInbox();
    await clearQueue();
  });

  it('the roster is never in Coach mode; there is no mode banner', () => {
    expect(rosterMode.value).toBe('student');
    expect(read('src/ui/Header.tsx')).not.toMatch(/<ModeBanner \/>/);
    expect(read('src/ui/StudentCard.tsx')).toMatch(/openInfoView[\s\S]*openCoachView/);
  });

  it('"i" opens the info view with no PIN', () => {
    openInfoView(serverRows.value[0]);
    expect(pinPrompt.value).toBeNull();
    expect(route.value).toEqual({ name: 'student', rowId: 'recA' });
  });

  const waitPin = async () => {
    for (let i = 0; i < 50 && !pinPrompt.value; i++) await new Promise((r) => setTimeout(r, 1));
  };

  it('v1.6.1 gear: coach PIN once starts Coach mode; other gears open with no PIN; cancel stays on the roster', async () => {
    const p = openCoachView(serverRows.value[0]);
    await waitPin();
    pinPrompt.value!.resolve(null);
    expect(await p).toBe(false);
    expect(route.value).toEqual({ name: 'roster' });
    expect(coachModeOn.value).toBe(false);
    const ok = openCoachView(serverRows.value[0]);
    expect((await pin()).ok).toBe(true);
    expect(await ok).toBe(true);
    expect(route.value).toEqual({ name: 'coach', rowId: 'recA' });
    expect(coachModeOn.value).toBe(true);
    expect(rosterMode.value).toBe('coach');
    route.value = { name: 'roster' };
    expect(await openCoachView(serverRows.value[1])).toBe(true);
    expect(pinPrompt.value).toBeNull();
    expect(route.value).toEqual({ name: 'coach', rowId: 'recB' });
    // "i" never needs a PIN
    openInfoView(serverRows.value[0]);
    expect(pinPrompt.value).toBeNull();
  });

  it('v1.6.1 Coach mode ends after 5 idle minutes (taps push it out) and by the Coach Mode button', async () => {
    const ok = openCoachView(serverRows.value[0]);
    await pin();
    await ok;
    setClock(() => at(t(), '15:54'));
    touchCoachSession();
    setClock(() => at(t(), '15:58'));
    refreshModeClock();
    expect(coachModeOn.value).toBe(true); // 4 min after the last tap
    setClock(() => at(t(), '16:00'));
    refreshModeClock();
    expect(coachModeOn.value).toBe(false); // 6 min after the last tap
    expect(route.value).toEqual({ name: 'roster' });
    expect(rosterMode.value).toBe('student');
    expect(elevation.value).toBeNull();
    // manual exit
    const again = openCoachView(serverRows.value[0]);
    await pin();
    await again;
    exitCoachMode();
    expect(coachModeOn.value).toBe(false);
    expect(route.value).toEqual({ name: 'roster' });
    const hdr = read('src/ui/Header.tsx');
    expect(hdr).toMatch(/<CoachModeButton \/>/);
    expect(hdr).toMatch(/<b>\{label\}<\/b>/); // v1.14.19 (Gabe item 3e): "Coach Mode - Gabe" (coachModeLabel)
  });

  it('v1.14.2 (t308u) Mark attendance completed from Student view needs the PIN; one LOOK UP! check; "Whoops, cancel" changes nothing', async () => {
    const p = askCompleteAttendance();
    expect((await pin()).ok).toBe(true);
    expect(await p).toBe(true);
    expect(coachModeOn.value).toBe(true);
    expect(completeConfirm.value).toMatchObject({ step: 1, blanks: 1, names: [expect.any(String)] });
    expect(answerCompleteConfirm('cancel')).toBe(false);
    expect(completeConfirm.value).toBeNull();
    expect(rosterMode.value).toBe('coach');
    expect(activeRoster.value.find((r) => r.id === 'recA')!.absent).toBe(false);
  });

  it('v1.14.2 (t308u) "Yes" counts only after 2 s; then it marks the unmarked Absent and locks; in Coach mode no PIN', async () => {
    const p = askCompleteAttendance();
    await pin();
    await p;
    expect(answerCompleteConfirm('yes')).toBe(false); // the buttons are not on screen yet
    expect(completeConfirm.value).not.toBeNull();
    expect(answerCompleteConfirm('cancel')).toBe(false);
    expect(completeConfirm.value).toBeNull();
    expect(rosterMode.value).toBe('coach');
    expect(await askCompleteAttendance()).toBe(true); // Coach mode: no PIN
    expect(pinPrompt.value).toBeNull();
    setClock(() => at(t(), '15:50') + 2100);
    expect(answerCompleteConfirm('yes')).toBe(true);
    expect(coachModeOn.value).toBe(false); // v1.6.2: finishing ends Coach mode
    expect(elevation.value).toBeNull();
    await new Promise((r) => setTimeout(r, 5));
    activeClassId.value = 'samu';
    expect(rosterMode.value).toBe('locked');
    expect(activeRoster.value.find((r) => r.id === 'recA')!.absent).toBe(true);
  });

  it('v1.6.1 locked: taps refused, views open, no auto unlock; Coach unlock needs the PIN outside Coach mode', async () => {
    const p = askCompleteAttendance();
    await pin();
    await p;
    setClock(() => at(t(), '15:50') + 2100);
    answerCompleteConfirm('yes');
    exitCoachMode();
    activeClassId.value = 'samu';
    expect(presentTapAllowed(serverRows.value[0])).toBe(false);
    openInfoView(serverRows.value[0]);
    expect(route.value.name).toBe('student');
    setClock(() => at(t(), '23:59'));
    refreshModeClock();
    activeClassId.value = 'samu';
    expect(rosterMode.value).toBe('locked');
    const u = unlockAttendance();
    expect((await pin()).ok).toBe(true);
    expect(await u).toBe(true);
    expect(rosterMode.value).toBe('coach');
    expect(lockedClassKeys.value.size).toBe(0);
  });

  it('v1.7.2 future dates cannot be completed; v1.14.19 (Gabe 9:09 PM): a tap goes on to the coach PIN + "Are you sure?"', async () => {
    const { addDays } = await import('../src/domain/dates');
    const fut = addDays(t(), 3);
    selectedDate.value = fut;
    serverRows.value = [row('recF', { date: fut })];
    expect(rosterMode.value).toBe('student');
    expect(await askCompleteAttendance()).toBe(false);
    expect(completeConfirm.value).toBeNull();
    expect(presentTapAllowed(serverRows.value[0])).toBe(true);
    expect(rosterMode.value).not.toBe('locked');
    selectedDate.value = t();
  });

  it('the locked panel is docked at the bottom (static, under the roster) with no "will unlock" text', () => {
    const header = read('src/ui/Header.tsx');
    expect(header).toMatch(/export function LockedDock/);
    expect(header).not.toMatch(/automatically unlock|unlockAtText/);
    const css = read('src/styles/app.css');
    expect(css).toMatch(/\.locked-dock \{\s*flex: none;/);
    expect(css).not.toMatch(/\.locked-dock[^{]*\{[^}]*position: fixed/);
    expect(read('src/ui/Tabs.tsx')).toMatch(/v15\.modeLabels\.complete/);
  });
});

describe('v1.6.0 Hide from roster: app (mock)', () => {
  it('after the coach PIN the row leaves the roster; nothing is deleted', async () => {
    const { mockApi } = await import('../src/api');
    await mockApi.reset();
    const { loadRoster, hideRowFromRoster, selectedDate } = await import('../src/state/store');
    selectedDate.value = today.value;
    await loadRoster();
    const before = activeRoster.value.length;
    const target = activeRoster.value.find((r) => r.isTest && r.role === 'student');
    expect(target).toBeTruthy();
    elevation.value = { token: 'coach-test', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 60_000 };
    expect(await hideRowFromRoster(target!.id)).toBe(true);
    expect(activeRoster.value.find((r) => r.id === target!.id)).toBeUndefined();
    expect(activeRoster.value.length).toBe(before - 1);
    expect(serverRows.value.find((r) => r.id === target!.id)?.attendanceDetail).toBe(COACH_HIDE_DETAIL);
  });
});

describe('v1.6.0 Why Present?', () => {
  afterEach(() => resetInbox());
  it('draft asks the family to book make-ups online, with the link and code', () => {
    const d = whyPresentDraftText({ parentName: 'Nora Linden', studentName: 'Owen' });
    expect(d).toContain('Aloha Nora');
    expect(d).toContain('Owen');
    expect(d).toContain(MAKEUP_BOOKING_URL);
    expect(d).toContain('MAKE-UP');
    expect(d).toMatch(/streamline in-class attendance/);
  });
  it('production: no search is made, and the findings say so', () => {
    const r = runWhyPresentSearch({ studentName: 'Owen', classLabel: '#01_Mon_3pm', date: '2026-11-16' }, { connected: false });
    expect(r.checks.map((c) => c.id)).toEqual(['quo-texts', 'gmail']);
    for (const c of r.checks) expect(c.summary).toMatch(/^Not searched/);
  });
  it('opens findings + draft in the review sheet; never calls the network', async () => {
    const f = vi.spyOn(globalThis, 'fetch');
    setInvestigationDelay(0);
    const id = startWhyPresentSearch({ studentName: 'Owen', classLabel: '3:10 Mini Ninjas', date: '2026-11-16' }, { connected: true });
    expect(reviewItemId.value).toBe(id);
    await new Promise((r) => setTimeout(r, 5));
    const item = inboxItems.value.find((i) => i.id === id)!;
    expect(item.status).toBe('ready');
    expect(item.result?.checks).toHaveLength(2);
    expect(item.draftText).toContain(MAKEUP_BOOKING_URL);
    expect(f).not.toHaveBeenCalled();
    f.mockRestore();
    setInvestigationDelay(1400);
  });
});
