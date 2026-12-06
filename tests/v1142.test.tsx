/** @vitest-environment happy-dom */
// v1.14.2 (Gabe t308u + t309u): the full-screen "LOOK UP!" check before blanks are marked Absent, and the 40-minute beeps.
// Mock data only (made-up students on TEST rows); a fake AudioContext and a fake beeper (no sound plays in tests).
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { zonedTimeToMs } from '../src/domain/dates';
import { setClock } from '../src/lib/clock';
import { overdueState } from '../src/domain/overdue';
import { createBeeper, installAudioUnlock, BEEP_HZ, type AudioLike } from '../src/platform/beeper';
import { activeClassId, classes, classesFor, elevation, route, selectedDate, serverRows, today } from '../src/state/store';
import { answerCompleteConfirm, askCompleteAttendance, completeAttendance, completeConfirm, lockedClassKeys, refreshModeClock, resetRosterModes, startCoachSession, startRosterModes } from '../src/state/rosterMode';
import { checkOverdue, resetOverdue, setBeeperForTests, startOverdueWatch } from '../src/state/overdue';
import { clearQueue } from '../src/sync/syncEngine';
import { setTestTool } from '../src/testTools';
import { CompleteConfirmSheet } from '../src/ui/Tabs';

const at = (date: string, hhmm: string) => zonedTimeToMs(date, hhmm);
const t = () => today.value;
const TABS = [
  { id: 'mini', label: '3:10 Mini Ninjas' },
  { id: 'samu', label: '4:00 Samurai Squad' },
];
const row = (id: string, name: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id, gymId: 'mima', isTest: true, date: t(), classId: 'mini', studentId: `s-${id}`, studentName: name, firstName: name.split(' ')[0], soundsLike: null, prefers: null,
  photos: [], rank: null, role: 'student', enrollmentId: null, presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: false, ...over,
});

function fakeAudio() {
  const oscs: { type: string; freq: number; start: number; stop: number | null }[] = [];
  const ctx: AudioLike & { resumed: number } = {
    currentTime: 0,
    resumed: 0,
    destination: {},
    resume() {
      ctx.resumed++;
    },
    createOscillator() {
      const o = { type: 'sine', frequency: { value: 440 }, connect() {}, start(t0: number) { rec.start = t0; }, stop(t1?: number) { rec.stop = t1 ?? -1; } };
      const rec = { type: '', freq: 0, start: 0, stop: null as number | null };
      oscs.push(rec);
      return new Proxy(o, { set(target, k, v) { (target as Record<string | symbol, unknown>)[k] = v; if (k === 'type') rec.type = v; return true; }, get(target, k) { if (k === 'frequency') return { set value(v: number) { rec.freq = v; }, get value() { return rec.freq; } }; return (target as Record<string | symbol, unknown>)[k]; } }) as never;
    },
    createGain() {
      return { gain: { value: 1 }, connect() {} };
    },
  };
  return { ctx, oscs };
}

beforeEach(async () => {
  setTestTool('latencyMs', 0);
  setTestTool('offline', false);
  await clearQueue();
  resetRosterModes();
  resetOverdue();
  elevation.value = null;
  route.value = { name: 'roster' };
  classes.value = TABS.map((c) => ({ ...c, rosterChangeCount: 0 }));
  classesFor.value = { date: t(), list: classes.value };
  activeClassId.value = 'mini';
  selectedDate.value = t();
  serverRows.value = [row('recA', 'Ada Sample'), row('recB', 'Ben Sample'), row('recC', 'Cy Sample', { present: true })];
  setClock(() => at(t(), '15:20'));
  startRosterModes();
  refreshModeClock();
});
afterEach(async () => {
  setClock();
  resetRosterModes();
  await clearQueue();
  vi.useRealTimers();
});

describe('1) LOOK UP! full-screen check (t308u)', () => {
  it('lists every unmarked student; buttons only after a solid 2 s; Yes marks them Absent and locks; Whoops cancels', async () => {
    startCoachSession();
    expect(await askCompleteAttendance()).toBe(true);
    expect(completeConfirm.value!.names).toEqual(['Ada Sample', 'Ben Sample']);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const host = document.createElement('div');
    document.body.appendChild(host);
    render(h(CompleteConfirmSheet, {}), host);
    expect(host.querySelector('.complete-takeover__look')!.textContent).toBe('Look Up!'); // v1.14.18: title case
    expect(host.textContent).toContain('Are you sure the following students are not here?');
    // v1.14.125 (Gabe 28 Nov): a photo grid with names (was a list of names)
    expect([...host.querySelectorAll('.complete-takeover__people .complete-takeover__name')].map((l) => l.textContent)).toEqual(['Ada Sample', 'Ben Sample']);
    expect(host.querySelectorAll('.complete-takeover__people li .complete-takeover__photo')).toHaveLength(2);
    expect(host.querySelectorAll('.complete-takeover__buttons button')).toHaveLength(0);
    expect(answerCompleteConfirm('yes')).toBe(false); // too early: ignored, still open
    expect(completeConfirm.value).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1900);
    expect(host.querySelectorAll('.complete-takeover__buttons button')).toHaveLength(0);
    setClock(() => at(t(), '15:20') + 2100);
    await vi.advanceTimersByTimeAsync(200);
    const btns = [...host.querySelectorAll('.complete-takeover__buttons button')].map((b) => b.textContent);
    expect(btns).toEqual(["Yes, I'm sure. Mark them absent", 'Whoops, cancel']);
    (host.querySelector('.complete-takeover__yes') as HTMLButtonElement).click();
    expect(completeConfirm.value).toBeNull();
    expect(lockedClassKeys.value.has(`${t()}|mini`)).toBe(true);
    render(null, host);
  });
});

describe('2) 40-minute beeps (t309u)', () => {
  it('domain: minutes 40-44 beep, 45 moves on, a completed class never beeps or moves', () => {
    const p = (hhmm: string, locked: string[] = []) => overdueState({ date: t(), classes: TABS, nowMs: at(t(), hhmm), locked: new Set(locked) });
    expect(p('15:49').beep).toBeNull();
    expect(p('15:50').beep).toMatchObject({ classId: 'mini', minute: 40 });
    expect(p('15:54').beep).toMatchObject({ classId: 'mini', minute: 44 });
    expect(p('15:55').beep).toBeNull();
    expect(p('15:55').moveOn).toEqual([{ classId: 'mini', nextId: 'samu', key: `${t()}|mini` }]);
    expect(p('15:52', [`${t()}|mini`])).toEqual({ beep: null, moveOn: [] });
    expect(p('16:42').beep).toMatchObject({ classId: 'samu', minute: 42 });
  });

  it('beeps three times once per minute at 40, 41, 42, 43, 44; moves to the next class at 45 (once); completing stops it', () => {
    const calls: string[] = [];
    setBeeperForTests({ unlocked: true, unlock: () => true, beep3: () => (calls.push('beep'), true), stop: () => calls.push('stop') } as never);
    startOverdueWatch();
    for (const m of ['15:49', '15:50', '15:50', '15:51', '15:52', '15:53', '15:54']) {
      setClock(() => at(t(), m) + 20_000);
      refreshModeClock(); // the 15-second roster clock calls checkOverdue
    }
    expect(calls).toEqual(['beep', 'beep', 'beep', 'beep', 'beep']);
    setClock(() => at(t(), '15:55') + 5000);
    expect(checkOverdue().movedTo).toBe('samu');
    expect(activeClassId.value).toBe('samu');
    activeClassId.value = 'mini'; // the coach taps back: not moved again
    expect(checkOverdue().movedTo).toBeNull();
    // the next class reaches minute 40, and the coach completes it: the beeps stop at once
    activeClassId.value = 'samu';
    serverRows.value = [row('recD', 'Dee Sample', { classId: 'samu', present: true })];
    setClock(() => at(t(), '16:40') + 1000);
    refreshModeClock();
    expect(calls.filter((c) => c === 'beep')).toHaveLength(6);
    startCoachSession();
    expect(completeAttendance({ markAbsent: false })).toBe(true);
    expect(calls[calls.length - 1]).toBe('stop');
    setClock(() => at(t(), '16:41') + 1000);
    refreshModeClock();
    expect(calls.filter((c) => c === 'beep')).toHaveLength(6);
  });

  it('beeper: silent until the first tap unlocks audio (iPad Safari); then three square 1800 Hz beeps; stop cuts them', () => {
    const { ctx, oscs } = fakeAudio();
    const b = createBeeper(() => ctx);
    expect(b.beep3()).toBe(false); // nobody has tapped yet
    const doc = new EventTarget() as unknown as Document;
    installAudioUnlock(b, doc);
    doc.dispatchEvent(new Event('touchend'));
    expect(b.unlocked).toBe(true);
    expect(ctx.resumed).toBe(1);
    const before = oscs.length; // the silent unlock blip
    expect(b.beep3()).toBe(true);
    const beeps = oscs.slice(before);
    expect(beeps).toHaveLength(3);
    expect(beeps.every((o) => o.type === 'square' && o.freq === BEEP_HZ)).toBe(true);
    expect(beeps[1].start).toBeGreaterThan(beeps[0].stop!);
    b.stop();
    expect(beeps.every((o) => o.stop === -1 || o.stop !== null)).toBe(true);
    // the unlock listeners are gone after the first tap
    doc.dispatchEvent(new Event('touchend'));
    expect(ctx.resumed).toBe(2); // only beep3's resume, not a second unlock
  });
});
