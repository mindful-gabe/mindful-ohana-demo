// Pure helpers for the family app (tested in tests/family/domain.test.ts).
import type { BeltSystem } from '../config/gymConfig';
import { findBelt, parseRankName } from '../domain/belt';

/** Whole months between two YYYY-MM-DD dates (day-of-month aware). */
export function monthsBetween(from: string, to: string): number {
  const [fy, fm, fd] = from.split('-').map(Number);
  const [ty, tm, td] = to.split('-').map(Number);
  let m = (ty - fy) * 12 + (tm - fm);
  if (td < fd) m -= 1;
  return Math.max(0, m);
}

export interface Tenure {
  years: number;
  months: number;
  /** "2y, 3mo" */
  short: string;
  /** "2 years, 3 months" */
  long: string;
}

/** Gabe (18 Nov 2026): tenure is the number students care about. "2y, 3mo"; under a month -> "New this month". */
export function tenure(firstDay: string | null | undefined, today: string): Tenure | null {
  if (!firstDay || !/^\d{4}-\d{2}-\d{2}/.test(firstDay) || firstDay.slice(0, 10) > today) return null;
  const total = monthsBetween(firstDay.slice(0, 10), today);
  const years = Math.floor(total / 12);
  const months = total % 12;
  if (total === 0) return { years: 0, months: 0, short: 'New this month', long: 'New this month' };
  const s: string[] = [];
  const l: string[] = [];
  if (years) {
    s.push(`${years}y`);
    l.push(`${years} year${years === 1 ? '' : 's'}`);
  }
  if (months) {
    s.push(`${months}mo`);
    l.push(`${months} month${months === 1 ? '' : 's'}`);
  }
  return { years, months, short: s.join(', '), long: l.join(', ') };
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** SOP rule 8 tenure wording: "Member since 2024 (2 yrs 3 mo)", under 1 yr: "Member since Aug 2026 (3 mo)", new this week: "New member". */
export function memberSince(firstDay: string | null | undefined, today: string): string | null {
  if (!firstDay || !/^\d{4}-\d{2}-\d{2}/.test(firstDay) || firstDay.slice(0, 10) > today) return null;
  const start = firstDay.slice(0, 10);
  const days = Math.round((Date.parse(today + 'T12:00:00Z') - Date.parse(start + 'T12:00:00Z')) / 86400_000);
  if (days < 7) return 'New member';
  const [fy, fm] = start.split('-').map(Number);
  const t = tenure(start, today);
  if (!t) return null;
  if (t.years === 0) return t.months === 0 ? `Member since ${MON[fm - 1]} ${fy} (< 1 mo)` : `Member since ${MON[fm - 1]} ${fy} (${t.months} mo)`;
  const yr = `${t.years} ${t.years === 1 ? 'yr' : 'yrs'}`;
  return t.months ? `Member since ${fy} (${yr} ${t.months} mo)` : `Member since ${fy} (${yr})`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function addDays(date: string, n: number): string {
  return new Date(Date.parse(date + 'T12:00:00Z') + n * 86400_000).toISOString().slice(0, 10);
}
export function dayOf(date: string): string {
  return DAYS[new Date(date + 'T12:00:00Z').getUTCDay()];
}
export function prettyDate(date: string, opts: { weekday?: boolean } = { weekday: true }): string {
  return new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { ...(opts.weekday ? { weekday: 'short' } : {}), month: 'short', day: 'numeric', timeZone: 'UTC' });
}
/** "4pm" / "3:10pm" -> minutes after midnight. */
export function timeMinutes(t: string | null | undefined): number {
  const m = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(String(t ?? '').trim());
  if (!m) return 24 * 60;
  let h = Number(m[1]) % 12;
  if (/pm/i.test(m[3])) h += 12;
  return h * 60 + Number(m[2] ?? 0);
}

export interface ClassRef {
  classId: string;
  className: string | null;
  day: string | null;
  time: string | null;
}
export interface NextClass extends ClassRef {
  date: string;
  /** "Today", "Tomorrow", "Thu, Nov 19" */
  when: string;
}

/** Next class among the enrollments, skipping paused dates. nowMinutes = HST minutes past midnight today. */
export function nextClass(
  enrollments: (ClassRef & { pause?: { start: string | null; end: string | null } | null })[],
  today: string,
  nowMinutes = 0,
): NextClass | null {
  let best: NextClass | null = null;
  for (const e of enrollments) {
    if (!e.day) continue;
    for (let i = 0; i < 21; i++) {
      const d = addDays(today, i);
      if (dayOf(d) !== e.day) continue;
      if (i === 0 && timeMinutes(e.time) + 60 <= nowMinutes) continue;
      const p = e.pause;
      if (p && p.start && d > p.start && (!p.end || d < p.end)) continue;
      const key = d + String(timeMinutes(e.time)).padStart(4, '0');
      const bestKey = best ? best.date + String(timeMinutes(best.time)).padStart(4, '0') : 'z';
      if (key < bestKey) best = { ...e, date: d, when: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : prettyDate(d) };
      break;
    }
  }
  return best;
}

export interface BeltProgress {
  beltLabel: string;
  stripes: number;
  slots: number;
  stripeColor: string;
  /** 0..1 through the current belt. */
  fraction: number;
  /** "Next: 4th red stripe", "Next: Gray-White belt" */
  next: string;
  stepsDone: number;
  stepsTotal: number;
}

const ORD = ['1st', '2nd', '3rd', '4th', '5th', '6th'];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Kids: 4 stripes per color step (white belt: yellow, white, red, gray), then the next belt. Adults: 4 white stripes. */
export function beltProgress(rank: string | null | undefined, system: BeltSystem): BeltProgress | null {
  const parsed = parseRankName(rank, system);
  if (!parsed) return null;
  const belt = findBelt(system, parsed.beltKey)!;
  const slots = system.geometry.slots;
  const cycle = parsed.named && belt.stripeCycle ? belt.stripeCycle : [parsed.stripeColor];
  let idx = cycle.indexOf(parsed.stripeColor);
  if (idx < 0) idx = cycle.length - 1;
  const stepsTotal = cycle.length * slots;
  const stepsDone = parsed.count === 0 ? 0 : idx * slots + parsed.count;
  const nextBelt = belt.next ? findBelt(system, belt.next) : null;
  let next: string;
  if (stepsDone >= stepsTotal) next = nextBelt ? `Next: ${nextBelt.label} belt` : 'Top of the chart';
  else if (parsed.count >= slots || parsed.count === 0) {
    const color = parsed.count === 0 ? cycle[0] : cycle[idx + 1];
    next = `Next: 1st ${color === 'white' && !parsed.named ? '' : color + ' '}stripe`.replace('  ', ' ');
  } else next = `Next: ${ORD[parsed.count]} ${parsed.named ? parsed.stripeColor + ' ' : ''}stripe`;
  return {
    beltLabel: `${belt.label} belt`,
    stripes: parsed.count,
    slots,
    stripeColor: parsed.stripeColor,
    fraction: Math.min(1, stepsDone / stepsTotal),
    next: cap(next),
    stepsDone,
    stepsTotal,
  };
}

/** Rank order index (higher = more senior) for sorting children (Gabe's convention: students by rank). */
export function rankScore(rank: string | null | undefined, system: BeltSystem): number {
  const parsed = parseRankName(rank, system);
  if (!parsed) return -1;
  const bi = system.belts.findIndex((b) => b.key === parsed.beltKey);
  const p = beltProgress(rank, system);
  return bi * 100 + (p ? p.stepsDone : 0);
}

/** Attendance streak + rate from history (newest first or any order). */
export function attendanceSummary(history: { date: string; present: boolean; unmarked?: boolean }[], today: string, days = 60) {
  history = history.filter((h) => !h.unmarked); // unmarked days are unknown: not a miss, not a streak
  const from = addDays(today, -days);
  const inWin = history.filter((h) => h.date >= from && h.date < today);
  const present = inWin.filter((h) => h.present).length;
  const sorted = [...history].filter((h) => h.date < today).sort((a, b) => b.date.localeCompare(a.date));
  let streak = 0;
  for (const h of sorted) {
    if (!h.present) break;
    streak++;
  }
  return { present, total: inWin.length, rate: inWin.length ? Math.round((present / inWin.length) * 100) : null, streak };
}

/** Upcoming class dates for one class (for the make-up picker). */
export function upcomingDates(day: string | null, today: string, count = 4, nowMinutes = 0, time?: string | null): string[] {
  if (!day) return [];
  const out: string[] = [];
  for (let i = 0; out.length < count && i < 60; i++) {
    const d = addDays(today, i);
    if (dayOf(d) !== day) continue;
    if (i === 0 && timeMinutes(time) <= nowMinutes) continue;
    out.push(d);
  }
  return out;
}

export function greeting(nowMinutes: number): string {
  return nowMinutes < 11 * 60 ? 'Good morning' : nowMinutes < 17 * 60 ? 'Good afternoon' : 'Good evening';
}
