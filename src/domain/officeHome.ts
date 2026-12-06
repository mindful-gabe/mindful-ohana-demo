// v1.9.5 (Gabe, Nov 18 2026): Office "Today" home for Renee: pure summaries of data the app already loads.
// READ only. Nothing here writes, texts or queues anything.
import type { ClassTab, LostFoundItem, OfficeItem, RetentionStudents, RosterRow } from '../api/contract';
import { addDays } from './dates';
import { isTrialRow } from './roster';
import { isMakeupDetail } from './attendanceDetail';
import type { StudentSignals } from './retention';

/** Make Up and its aliases, plus plain "Make-up" spellings. */
const isMakeupRow = (d: string | null) => isMakeupDetail(d) || /^\s*make[\s-]?ups?\b/i.test(d ?? '');

export interface ClassSummary {
  id: string;
  label: string;
  /** v1.14.52 (CALAHR round 4, item 9): every student card on the class tab (the same number as the tab count). */
  total: number;
  enrolled: number;
  trials: number;
  makeups: number;
  present: number;
  absent: number;
}

/** Students only (staff cards are left out). Trial and make-up cards are counted apart from regular enrolled ones. */
export function classSummaries(rows: Pick<RosterRow, 'classId' | 'role' | 'attendanceDetail' | 'present' | 'absent'>[], classes: Pick<ClassTab, 'id' | 'label'>[]): ClassSummary[] {
  return classes.map((c) => {
    const mine = rows.filter((r) => r.classId === c.id && r.role === 'student');
    const trials = mine.filter((r) => isTrialRow(r)).length;
    const makeups = mine.filter((r) => !isTrialRow(r) && isMakeupRow(r.attendanceDetail)).length;
    return {
      id: c.id,
      label: c.label,
      total: mine.length,
      enrolled: mine.length - trials - makeups,
      trials,
      makeups,
      present: mine.filter((r) => r.present).length,
      absent: mine.filter((r) => r.absent).length,
    };
  });
}

/** Monday..Sunday of the week holding `today` (YYYY-MM-DD). */
export function weekOf(today: string): { from: string; to: string } {
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay(); // 0 = Sunday
  const from = addDays(today, -((dow + 6) % 7));
  return { from, to: addDays(from, 6) };
}

const inWeek = (d: string | null | undefined, w: { from: string; to: string }) => !!d && d.slice(0, 10) >= w.from && d.slice(0, 10) <= w.to;

/** People in Office with a trial date this week (any stage), soonest first. */
export function trialsThisWeek(items: OfficeItem[], today: string): OfficeItem[] {
  const w = weekOf(today);
  return items.filter((i) => inWeek(i.trialDate, w)).sort((a, b) => String(a.trialDate).localeCompare(String(b.trialDate)) || a.name.localeCompare(b.name));
}

export interface Onboarding {
  studentId: string;
  name: string;
  firstDay: string;
  className: string | null;
}
/** Students whose first day in a current enrollment (or first day at the studio) falls this week. One line per student. */
export function onboardingThisWeek(rs: RetentionStudents | null, today: string): Onboarding[] {
  if (!rs) return [];
  const w = weekOf(today);
  const byId = new Map(rs.students.map((s) => [s.id, s]));
  const out = new Map<string, Onboarding>();
  for (const e of rs.enrollments) {
    if (!e.studentId || !inWeek(e.firstDay, w)) continue;
    const s = byId.get(e.studentId);
    if (!s) continue;
    const prev = out.get(s.id);
    if (!prev || e.firstDay! < prev.firstDay) out.set(s.id, { studentId: s.id, name: s.name, firstDay: e.firstDay!.slice(0, 10), className: e.className });
  }
  for (const s of rs.students) if (!out.has(s.id) && inWeek(s.startedOn, w)) out.set(s.id, { studentId: s.id, name: s.name, firstDay: s.startedOn!.slice(0, 10), className: null });
  return [...out.values()].sort((a, b) => a.firstDay.localeCompare(b.firstDay) || a.name.localeCompare(b.name));
}

/** Not paused, and 2+ scheduled classes missed since the last class they came to. Most missed first. */
export function missedTwoPlus(signals: StudentSignals[]): StudentSignals[] {
  return signals.filter((s) => !s.pausedNow && s.missedSinceLast >= 2).sort((a, b) => b.missedSinceLast - a.missedSinceLast || a.student.name.localeCompare(b.student.name));
}

export function lostSummary(items: LostFoundItem[] | null): { open: number; claims: number } | null {
  if (!items) return null;
  const open = items.filter((i) => i.status === 'unclaimed');
  return { open: open.length, claims: open.reduce((s, i) => s + (i.claimCount ?? i.claims?.length ?? 0), 0) };
}

export function reviewCounts(msgs: { status: string }[]): { waiting: number; approved: number } {
  return { waiting: msgs.filter((m) => m.status === 'proposed').length, approved: msgs.filter((m) => m.status === 'approved').length };
}
