// v1.7.5 (Gabe, 16 Nov 2026): how the 60-day attendance numbers read in the app (and, later, the guardian
// portal). The proxy does the counting (server/mapping.mjs rateFor):
//   possible = regularly scheduled classes in the window; attended = regular classes attended + make-ups
//   attended; a missed make-up adds nothing; the % is capped at 100 but the raw count stays visible.
//   v1.7.7: make-ups count only toward "all classes"; one class's rate is its own scheduled classes only.
// Parent-friendly wording: friendly class names, no internal codes.
import type { AttendanceRate } from '../api/contract';
import { formatShortDay } from './dates';

/** The "X" in "X of Y classes": attended, capped at the possible classes so it never reads "7 of 6". */
export function shownAttended(r: Pick<AttendanceRate, 'attended' | 'possible'>): number {
  return r.possible > 0 ? Math.min(r.attended, r.possible) : r.attended;
}

/** Make-ups attended beyond the classes possible (shown as "+ 1 extra make-up"). */
export function extraMakeups(r: Pick<AttendanceRate, 'attended' | 'possible'> & { extra?: number }): number {
  return typeof r.extra === 'number' ? r.extra : Math.max(0, r.attended - r.possible);
}

export function extraLabel(n: number): string | null {
  if (n <= 0) return null;
  return n === 1 ? '+ 1 extra make-up' : `+ ${n} extra make-ups`;
}

/** "3 of 6 classes possible attended (50%)" / "6 of 6 classes possible attended (100%) + 1 extra make-up". */
export function possibleAttendedLine(r: AttendanceRate & { extra?: number }): string {
  if (r.possible === 0) return 'No classes scheduled in this window yet';
  const extra = extraLabel(extraMakeups(r));
  return `${shownAttended(r)} of ${r.possible} classes possible attended (${r.percent}%)${extra ? ` ${extra}` : ''}`;
}

/** "Make-up classes still owed: 2" or "No make-up classes owed". */
export function owedLine(owed: number | undefined): string | null {
  if (owed === undefined) return null;
  if (owed <= 0) return 'No make-up classes owed';
  return `Make-up classes still owed: ${owed}`;
}

/** "Mon, Nov 16 · Mon 3:10pm Mini Ninjas" (class name left out when it is the class the section is about). */
export function dateLine(d: { date: string; className?: string | null }, sameClass?: string | null): string {
  const day = formatShortDay(d.date);
  return d.className && d.className !== sameClass ? `${day} · ${d.className}` : day;
}

/** "Sep 18 – Nov 16" style window text from the window's first date and today. */
export function windowText(start: string | undefined, today: string): string | null {
  if (!start) return null;
  return `${formatShortDay(start)} – ${formatShortDay(today)}`;
}
