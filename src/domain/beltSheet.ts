// v1.9.9: Office "Belt review sheets": one print page per class so coaches can pick who to look at for the next belt.
// Pure helper over the roster rows the iPad already has. Belt, time training and the last-60-day presents only:
// no phones, no notes, no billing, no attendance_code. Trials and staff are left out. Nothing is written.
import type { ClassTab, RosterRow } from '../api/contract';
import { isTrialRow } from './roster';
import { formatTenure } from './tenure';

export interface BeltLine {
  id: string;
  name: string;
  age: string | null;
  rank: string | null;
  /** "2y, 3mo" / "5mo" / "New"; null when the start date is unknown (never made up). */
  time: string | null;
  presentsClass: number | null;
  presentsAny: number | null;
}
export interface BeltSheet {
  classId: string;
  label: string;
  lines: BeltLine[];
}

type Row = Pick<RosterRow, 'id' | 'classId' | 'role' | 'studentId' | 'studentName' | 'rank' | 'age' | 'attendanceDetail' | 'startedOn' | 'presents60ThisEnrollment' | 'presents60AnyClass'>;

/** One sheet per class: students only (no staff, no trials), one line each, most classes in the last 60 days first, then A-Z. */
export function buildBeltSheets(rows: Row[], classes: Pick<ClassTab, 'id' | 'label'>[], today: string): BeltSheet[] {
  return classes.map((c) => {
    const seen = new Set<string>();
    const lines: BeltLine[] = [];
    for (const r of rows) {
      if (r.classId !== c.id || r.role !== 'student' || isTrialRow(r)) continue;
      const key = r.studentId ?? r.id;
      if (seen.has(key)) continue;
      seen.add(key);
      lines.push({
        id: r.id,
        name: r.studentName || '(no name)',
        age: r.age ?? null,
        rank: r.rank ?? null,
        time: formatTenure(r.startedOn, today, 'short'),
        presentsClass: r.presents60ThisEnrollment ?? null,
        presentsAny: r.presents60AnyClass ?? null,
      });
    }
    lines.sort((a, b) => (b.presentsAny ?? -1) - (a.presentsAny ?? -1) || a.name.localeCompare(b.name));
    return { classId: c.id, label: c.label, lines };
  });
}
