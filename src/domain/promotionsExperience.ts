// Job M: helpers used only when the server enables the Promotions rehearsal rollout.
import type { PromotionBoard, PromotionRow } from '../api/contract';
import { isPlaceholderRow } from './placeholder';
import { dueLines, todayGroups, UNDO_MS, type PromotionLine } from './promotions';

export const UNDO_24H_MS = 24 * 60 * 60 * 1000;
export const PROMOTION_UNDO_RULE = 'Un-tick within 24 hours with a PIN. For older promotions, ask Gabe or Renee.';
export const PROMOTION_CONFIRM_COPY = `The promotion saves after ${UNDO_MS / 1000} seconds. You can cancel before then. ${PROMOTION_UNDO_RULE}`;

export function realPromotionStudent(studentId: string | null | undefined, name: string | null | undefined, detail?: string | null): boolean {
  return !!studentId && !isPlaceholderRow({ studentId }) && !!name?.trim()
    && !/^(student|unknown|unnamed|placeholder|Ω[.\s]*placeholder student)$/i.test(name.trim())
    && !/placeholder|deprecated/i.test(detail ?? '');
}

/** Filter all surfaces, including counts and historical SOTM. Never invent a missing student's name. */
export function cleanPromotionBoard(board: PromotionBoard): PromotionBoard {
  const people = Object.fromEntries(Object.entries(board.people).filter(([id, p]) => realPromotionStudent(id, p.name)));
  return { ...board, people,
    due: board.due.filter((id) => !!people[id]),
    promotedThisMonth: board.promotedThisMonth?.filter((id) => !!people[id]) ?? null,
    rows: board.rows.filter((r) => realPromotionStudent(r.studentId, r.name, r.detail) && (!board.people[r.studentId] || !!people[r.studentId])),
    pastSotm: board.pastSotm.filter((e) => realPromotionStudent(e.studentId, e.name)),
  };
}

export function promotionUndoRecent(recordedAt: string | undefined, now = Date.now()): boolean {
  // A date-only award field cannot establish an elapsed 24-hour window. Fail closed.
  if (!recordedAt || !/^\d{4}-\d{2}-\d{2}T/.test(recordedAt)) return false;
  const age = now - Date.parse(recordedAt);
  return Number.isFinite(age) && age >= 0 && age <= UNDO_24H_MS;
}

export function groupedDue(board: PromotionBoard, search = ''): { classId: string; label: string; lines: PromotionLine[] }[] {
  const query = search.trim().toLocaleLowerCase();
  const lines = dueLines(board);
  const groups = new Map<string, { classId: string; label: string; lines: PromotionLine[] }>();
  for (const line of lines) {
    const matching = board.rows.filter((r) => r.studentId === line.person.id);
    // One entry per class; a student enrolled in two classes appears in each.
    const rows = [...new Map(matching.map((r) => [r.classId, r])).values()];
    for (const row of rows.length ? rows : [null]) {
      const classId = row?.classId ?? 'unassigned';
      const label = board.classes.find((c) => c.id === classId)?.label ?? row?.className ?? 'Not in today’s classes';
      const group = groups.get(classId) ?? { classId, label, lines: [] };
      group.lines.push({ ...line, row });
      groups.set(classId, group);
    }
  }
  const actionable = (l: PromotionLine) => l.row?.blocked === null && !l.row.promoted && board.writes;
  for (const group of groups.values()) {
    group.lines = group.lines.filter((l) => !query || `${l.person.name} ${group.label}`.toLocaleLowerCase().includes(query));
    group.lines.sort((a, b) => Number(actionable(b)) - Number(actionable(a)) || a.person.name.localeCompare(b.person.name));
  }
  return [...groups.values()].filter((g) => g.lines.length).sort((a, b) => Number(b.lines.some(actionable)) - Number(a.lines.some(actionable)) || a.label.localeCompare(b.label));
}

/** Find the most recent non-empty class date, not the next scheduled day. Bounded read-only lookback. */
export async function lastClassBoard(board: PromotionBoard, read: (date: string) => Promise<PromotionBoard>): Promise<PromotionBoard | null> {
  if (todayGroups(board).length) return board;
  for (let days = 1; days <= 28; days++) {
    const date = new Date(Date.parse(`${board.today}T12:00:00Z`) - days * 86400_000).toISOString().slice(0, 10);
    const previous = cleanPromotionBoard(await read(date));
    if (todayGroups(previous).length) return { ...previous, people: { ...board.people, ...previous.people }, due: board.due, viewDate: date, writes: false };
  }
  return null; // All due is the useful fallback when no recent class day exists.
}

export function promotionStatus(line: PromotionLine): string {
  return line.row?.promoted || line.person.alreadyPromoted || line.row?.blocked === 'already_promoted' ? 'Already promoted'
    : !line.person.due || /^promotion_to_/.test(line.row?.blocked ?? '') ? 'Not nominated' : 'Due';
}
export function undoRow(board: PromotionBoard, rowId: string): PromotionRow | undefined {
  return board.rows.find((row) => row.rowId === rowId);
}
