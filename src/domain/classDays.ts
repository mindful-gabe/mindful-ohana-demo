// v1.14.18 (Gabe, 22 Nov 2026): swiping the date (or Left/Right) skips days with no classes.
// v1.14.19 (Gabe 21 Nov 9:08 PM item 2): "On open, go to today if it has classes, otherwise the NEXT date with classes.
// Swiping back goes straight to the previous date with classes. Never land on a date with no classes, on open or on swipe."
// Sources, strongest first:
//   1. what the iPad saw: a date loaded with classes is a class day; a date loaded with none is not (trusted up to
//      `knownUntil`, since rows further out may not be generated yet);
//   2. closures (built-in holidays + the studio calendar) and the configured break weeks;
//   3. the server's schedule: the weekdays that have classes (GET /api/schedule);
//   4. without a schedule: weekdays only ever seen empty are skipped, anything unknown is shown.
// The store adds the last safety net: a date reached on open or by a swipe that loads with no classes moves on again.
import { addDays } from './dates';

export type DayDir = 'next' | 'prev';
export interface BreakWeek {
  start: string;
  end: string;
}
export interface ClassSchedule {
  /** weekdays with classes, 0 = Sunday; empty = unknown */
  weekdays: number[];
  /** closed dates (YYYY-MM-DD) */
  closures: string[];
}
export interface ClassDayOpts {
  schedule?: ClassSchedule | null;
  breakWeeks?: BreakWeek[];
  knownUntil?: string;
  maxSteps?: number;
}

const weekday = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay();

/** Weekdays seen with classes, and weekdays seen ONLY empty, from the known date -> class count map. */
export function learnWeekdays(counts: Record<string, number>): { withClasses: Set<number>; onlyEmpty: Set<number> } {
  const withClasses = new Set<number>();
  const seen = new Set<number>();
  for (const [d, n] of Object.entries(counts)) {
    const w = weekday(d);
    seen.add(w);
    if (n > 0) withClasses.add(w);
  }
  return { withClasses, onlyEmpty: new Set([...seen].filter((w) => !withClasses.has(w))) };
}

/** Is `d` a date with classes, as far as the iPad can tell? */
export function isClassDay(d: string, counts: Record<string, number>, opts: ClassDayOpts = {}): boolean {
  const n = counts[d];
  if (n > 0) return true;
  if (n === 0 && (!opts.knownUntil || d <= opts.knownUntil)) return false;
  if (opts.schedule?.closures.includes(d)) return false;
  if ((opts.breakWeeks ?? []).some((b) => d >= b.start && d <= b.end)) return false;
  if (opts.schedule && opts.schedule.weekdays.length) return opts.schedule.weekdays.includes(weekday(d));
  return !learnWeekdays(counts).onlyEmpty.has(weekday(d));
}

/** The next (or previous) date with classes. Nothing within `maxSteps` days (default 60): one day, as before. */
export function nextClassDay(from: string, dir: DayDir, counts: Record<string, number>, opts: ClassDayOpts = {}): string {
  const step = dir === 'next' ? 1 : -1;
  const max = opts.maxSteps ?? 60;
  for (let i = 1; i <= max; i++) {
    const d = addDays(from, step * i);
    if (isClassDay(d, counts, opts)) return d;
  }
  return addDays(from, step);
}

/** Where the app opens: today when it has classes, otherwise the next date with classes. */
export function openingDate(today: string, counts: Record<string, number>, opts: ClassDayOpts = {}): string {
  return isClassDay(today, counts, opts) ? today : nextClassDay(today, 'next', counts, opts);
}
