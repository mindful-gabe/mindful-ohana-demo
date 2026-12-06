// v1.14.2 (Gabe t309u): runs on the roster-mode clock (every 15 s). Minutes 40-44 after a class starts without "Mark attendance
// completed": three beeps, once per minute. Minute 45: if the iPad is still showing that class, it moves to the next class
// (once; the coach can tap back). Completing the class stops the beeps immediately (stopOverdueBeeps from completeAttendance).
import { overdueState } from '../domain/overdue';
import { clock } from '../lib/clock';
import { createBeeper, installAudioUnlock, type Beeper } from '../platform/beeper';
import { activeClassId, classes, selectedDate, showToast, today } from './store';
import { lockedClassKeys, onAttendanceCompleted, onModeTick, switchHeldNow, todayClassList } from './rosterMode';

let beeper: Beeper = createBeeper();
const beeped = new Set<string>();
const moved = new Set<string>();
let uninstall: (() => void) | null = null;

/** Tests: a fake beeper. */
export function setBeeperForTests(b: Beeper) {
  beeper = b;
}
export function resetOverdue() {
  beeped.clear();
  moved.clear();
}

export function startOverdueWatch() {
  if (!uninstall) uninstall = installAudioUnlock(beeper);
  onModeTick((now) => void checkOverdue(now));
  onAttendanceCompleted(stopOverdueBeeps);
}

export function stopOverdueBeeps() {
  beeper.stop();
}

/** One tick. Returns what it did (for tests). */
export function checkOverdue(nowMs = clock.now()): { beeped: string | null; movedTo: string | null } {
  const list = todayClassList.value;
  if (!list.length) return { beeped: null, movedTo: null };
  const st = overdueState({ date: today.value, classes: list, nowMs, locked: lockedClassKeys.value });
  let did: string | null = null;
  if (st.beep && !beeped.has(st.beep.key)) {
    beeped.add(st.beep.key);
    if (beeper.beep3()) did = st.beep.key;
  }
  let movedTo: string | null = null;
  if (selectedDate.value === today.value) {
    const here = st.moveOn.find((m) => m.classId === activeClassId.value && m.nextId && !moved.has(m.key));
    // v1.14.7 (Gabe 3:25 PM): never before the class's switch time (3:55 / 4:55 PM by default); it waits and tries again.
    if (here?.nextId && !switchHeldNow(here.classId, nowMs)) {
      moved.add(here.key);
      activeClassId.value = here.nextId;
      movedTo = here.nextId;
      const label = classes.value.find((c) => c.id === here.nextId)?.label ?? 'the next class';
      showToast(`Showing ${label} now. The earlier class still needs "Mark attendance completed".`, 'warn', 6000);
    }
  }
  return { beeped: did, movedTo };
}
