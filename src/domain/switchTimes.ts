// v1.14.7 (Gabe 20 Nov 2026 3:25 PM): "the attendance app must NOT switch to showing the next class until 3:55 PM for the first
// class and 4:55 PM for the second (per-class configurable)". Pure helper: the earliest time (epoch ms, studio time) the roster
// may AUTOMATICALLY move away from a class. null = no hold.
import { zonedTimeToMs } from './dates';

export interface SwitchTimes {
  defaults: string[];
  byClass: Record<string, string>;
}
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

/** classes = the day's classes in start order ({ id, label }). */
export function switchNotBefore(date: string, classes: { id: string; label: string }[], classId: string, cfg: SwitchTimes): number | null {
  const i = classes.findIndex((c) => c.id === classId);
  if (i < 0) return null;
  const c = classes[i];
  const t = cfg.byClass[c.id] ?? cfg.byClass[c.label] ?? cfg.defaults[i] ?? null;
  return t && HHMM.test(t) ? zonedTimeToMs(date, t) : null;
}

/** true while an automatic switch away from `classId` must wait. */
export function switchHeld(date: string, classes: { id: string; label: string }[], classId: string, nowMs: number, cfg: SwitchTimes): boolean {
  const t = switchNotBefore(date, classes, classId, cfg);
  return t !== null && nowMs < t;
}
