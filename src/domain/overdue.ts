// v1.14.2 (Gabe t309u): the 40-minute reminder. If a class's attendance is not marked completed by minute 40 after it starts,
// the iPad beeps (three microwave-style beeps) at minutes 40, 41, 42, 43 and 44. At minute 45 the roster moves on to the next
// class. Completing attendance (the class gets locked) stops the beeps at once. Pure: no clock, no audio, no state.
import { classKey, classStartMs, nextClassAfter, type ModeClass } from './rosterModes';

export const BEEP_FROM_MINUTE = 40;
export const SWITCH_AT_MINUTE = 45;

export interface OverdueState {
  /** The class to beep for now, and which minute after its start it is (40..44). null = silence. */
  beep: { classId: string; minute: number; key: string } | null;
  /** Unfinished classes at minute 45 or later, each with the class to show instead (null = it was the last class). */
  moveOn: { classId: string; nextId: string | null; key: string }[];
}

export function overdueState(p: { date: string; classes: ModeClass[]; nowMs: number; locked: ReadonlySet<string> }): OverdueState {
  let beep: OverdueState['beep'] = null;
  const moveOn: OverdueState['moveOn'] = [];
  const sorted = [...p.classes].sort((a, b) => classStartMs(p.date, a.label) - classStartMs(p.date, b.label));
  for (const c of sorted) {
    const k = classKey(p.date, c.id);
    if (p.locked.has(k)) continue; // completed: never beep, never move
    const minute = Math.floor((p.nowMs - classStartMs(p.date, c.label)) / 60_000);
    if (minute >= BEEP_FROM_MINUTE && minute < SWITCH_AT_MINUTE) beep = { classId: c.id, minute, key: `${k}|${minute}` }; // the latest class wins
    else if (minute >= SWITCH_AT_MINUTE) moveOn.push({ classId: c.id, nextId: nextClassAfter(p.date, p.classes, c.id), key: k });
  }
  return { beep, moveOn };
}
