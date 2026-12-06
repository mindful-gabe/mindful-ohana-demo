// v1.14.120 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): a contractor's weekly pay statement, from their own My hours shifts.
// Work weeks run Sunday to Saturday (Contractor Welcome Kit). Totals are the server's own per-shift numbers added up (the
// app never re-does the pay maths). Shifts that are open, need a fix or are voided are listed but not counted, as in My hours.
import type { PayrollShift } from '../api/contract';
import { addDays, dateInTz, STUDIO_TZ } from './dates';

export interface StatementWeek {
  /** Sunday (YYYY-MM-DD, studio time zone). */
  start: string;
  /** Saturday. */
  end: string;
  shifts: PayrollShift[];
  minutes: number;
  payCents: number;
  /** Shifts in this week that are not counted yet (open / needs a fix / needs review). */
  notCounted: number;
  /** The week runs into another month, whose shifts are on that month's statement. */
  partial: boolean;
}

const dayIndex = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();
export const weekStart = (date: string) => addDays(date, -dayIndex(date));

/** Weeks of `month` (YYYY-MM), newest first, each with its shifts oldest first. Voided shifts are left out. */
export function statementWeeks(shifts: PayrollShift[], month: string, tz: string = STUDIO_TZ): StatementWeek[] {
  const weeks = new Map<string, StatementWeek>();
  for (const s of shifts) {
    if (s.status === 'voided') continue;
    const date = dateInTz(Date.parse(s.inAt), tz);
    const start = weekStart(date);
    const end = addDays(start, 6);
    const w = weeks.get(start) ?? { start, end, shifts: [], minutes: 0, payCents: 0, notCounted: 0, partial: start.slice(0, 7) !== month || end.slice(0, 7) !== month };
    w.shifts.push(s);
    if (s.counted) {
      w.minutes += s.roundedMinutes;
      w.payCents += s.payCents;
    } else w.notCounted++;
    weeks.set(start, w);
  }
  for (const w of weeks.values()) w.shifts.sort((a, b) => a.inAt.localeCompare(b.inAt));
  return [...weeks.values()].sort((a, b) => b.start.localeCompare(a.start));
}

/** "Nov 22 – Nov 28" */
export function weekLabel(w: Pick<StatementWeek, 'start' | 'end'>): string {
  const f = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `${f(w.start)} – ${f(w.end)}`;
}
