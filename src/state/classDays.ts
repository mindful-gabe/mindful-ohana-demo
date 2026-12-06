// v1.14.18: what the iPad has learned about which dates have classes (see src/domain/classDays.ts). Kept on this iPad.
// v1.14.19 (Gabe item 2): plus the server's schedule (class weekdays + closed dates), cached on this device too.
import { signal } from '@preact/signals';
import type { ClassDayOpts, ClassSchedule } from '../domain/classDays';
import { addDays } from '../domain/dates';
import { gymConfig } from '../config/gymConfig';

const KEY = 'mima.v11418.classDayCounts';
const SCHEDULE_STORAGE = 'mima.v11419.schedule';
const KEEP = 400;

function loadJson<T>(key: string, fallback: T): T {
  try {
    const v = JSON.parse(globalThis.localStorage?.getItem(key) || 'null');
    return v && typeof v === 'object' ? (v as T) : fallback;
  } catch {
    return fallback;
  }
}
function saveJson(key: string, v: unknown) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(v));
  } catch {
    // private mode: memory only
  }
}

export const classDayCounts = signal<Record<string, number>>(loadJson(KEY, {}));

/** Called whenever a roster loads: that date had `n` classes. */
export function recordClassCount(date: string, n: number) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || classDayCounts.value[date] === n) return;
  const next = { ...classDayCounts.value, [date]: n };
  const keys = Object.keys(next).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) delete next[k];
  classDayCounts.value = next;
  saveJson(KEY, next);
}

function validSchedule(v: unknown): ClassSchedule | null {
  const s = v as ClassSchedule | null;
  if (!s || !Array.isArray(s.weekdays) || !Array.isArray(s.closures)) return null;
  const weekdays = s.weekdays.filter((w) => Number.isInteger(w) && w >= 0 && w <= 6);
  const closures = s.closures.filter((d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d));
  return weekdays.length ? { weekdays, closures } : null;
}

/** The server's schedule (null = not known yet / not readable: the learned rules apply). */
export const classSchedule = signal<ClassSchedule | null>(validSchedule(loadJson(SCHEDULE_STORAGE, null)));

/** Store a schedule answer from GET /api/schedule (only a complete one replaces the saved copy). */
export function setClassSchedule(r: { weekdays: number[]; closures: string[]; complete: boolean }) {
  if (!r.complete) return;
  const s = validSchedule(r);
  if (!s) return;
  classSchedule.value = s;
  saveJson(SCHEDULE_STORAGE, s);
}

/** The options every class-day decision uses (schedule, break weeks, how far out an empty roster is trusted). */
export function classDayOpts(today: string): ClassDayOpts {
  return { schedule: classSchedule.value, breakWeeks: gymConfig.dates.breakWeeks ?? [], knownUntil: addDays(today, 21) };
}
