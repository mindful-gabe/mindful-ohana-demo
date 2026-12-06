// v1.9.8: Office "Class sign-in sheets": a paper backup of today's roster (Wi-Fi down, iPad dead). Pure helper over the
// roster rows the iPad already has. Names, belt and Trial / Make-up tags only: no phones, no notes, no attendance_code.
import type { ClassTab, RosterRow } from '../api/contract';
import { isMakeupDetail } from './attendanceDetail';
import { isTrialRow } from './roster';

export interface SignInLine {
  id: string;
  name: string;
  rank: string | null;
  age: string | null;
  tag: 'Trial' | 'Make-up' | '';
}
export interface SignInSheet {
  classId: string;
  label: string;
  lines: SignInLine[];
}

const isMakeup = (d: string | null) => isMakeupDetail(d) || /^\s*make[\s-]?ups?\b/i.test(d ?? '');
const TAG_ORDER = { '': 0, 'Make-up': 1, Trial: 2 } as const;

/** One sheet per class, students only (staff are left out), regulars A-Z then make-ups then trials; one line per student. */
export function buildSignInSheets(rows: Pick<RosterRow, 'id' | 'classId' | 'role' | 'studentId' | 'studentName' | 'rank' | 'age' | 'attendanceDetail'>[], classes: Pick<ClassTab, 'id' | 'label'>[]): SignInSheet[] {
  return classes.map((c) => {
    const seen = new Set<string>();
    const lines: SignInLine[] = [];
    for (const r of rows) {
      if (r.classId !== c.id || r.role !== 'student') continue;
      const key = r.studentId ?? r.id;
      if (seen.has(key)) continue; // one line per student per class
      seen.add(key);
      const tag = isTrialRow(r) ? 'Trial' : isMakeup(r.attendanceDetail) ? 'Make-up' : '';
      lines.push({ id: r.id, name: r.studentName || '(no name)', rank: r.rank ?? null, age: r.age ?? null, tag });
    }
    lines.sort((a, b) => TAG_ORDER[a.tag] - TAG_ORDER[b.tag] || a.name.localeCompare(b.name));
    return { classId: c.id, label: c.label, lines };
  });
}

// v1.9.9 (Gabe, Nov 18 2026): the sign-in sheets are NOT one print per date. One sheet per class for each day of the week
// (Mon-Sat), built from the current enrollment roster (the week's generated rows: regulars only, no trials / make-ups /
// staff), with a blank "Date: ____" line to write in. Print once a month or over a weekend and keep it on a clipboard.
export interface WeekSignInSheet extends SignInSheet {
  /** "Monday" ... "Saturday" */
  weekday: string;
}
export interface RosterDay {
  date: string;
  classes: Pick<ClassTab, 'id' | 'label'>[];
  rows: Parameters<typeof buildSignInSheets>[0];
}

/** Mon-Sat dates of the week that contains `date` (week runs Monday to Sunday). */
export function weekDaysMonSat(date: string): string[] {
  const dow = new Date(`${date}T12:00:00Z`).getUTCDay();
  const mon = new Date(`${date}T12:00:00Z`);
  mon.setUTCDate(mon.getUTCDate() - ((dow + 6) % 7));
  return [0, 1, 2, 3, 4, 5].map((i) => {
    const d = new Date(mon);
    d.setUTCDate(d.getUTCDate() + i);
    return d.toISOString().slice(0, 10);
  });
}
const NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** One sheet per class per weekday, regulars only (A-Z), same class never twice on the same weekday. */
export function buildWeekSignInSheets(days: RosterDay[]): WeekSignInSheet[] {
  const out: WeekSignInSheet[] = [];
  for (const day of days) {
    const weekday = NAMES[new Date(`${day.date}T12:00:00Z`).getUTCDay()];
    for (const sh of buildSignInSheets(day.rows, day.classes)) {
      out.push({ ...sh, weekday, lines: sh.lines.filter((l) => l.tag === '') });
    }
  }
  return out;
}
