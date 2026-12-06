// v1.10.0 (Gabe, Nov 18 2026): coach Promotions screen. Pure helpers over the /api/promotions/board read.
// The app changes only Current_Attendances.promoted? within the rank promotion flow. Airtable's
// automations log the event and set the rank from the row's promotion_to. Student of the Month goes through a
// swappable adapter: on this iPad only, or (MIMA_SOTM_WRITES, TEST base) one Rank_Promotion_Events row.
import type { PromotionBlock, PromotionBoard, PromotionPerson, PromotionRow } from '../api/contract';
import { formatTenure } from './tenure';

export const UNDO_MS = 10_000;
export const CHECK_EVERY_MS = 5_000;
export const CHECK_FOR_MS = 60_000;
/** Taps on the same button closer than this are one tap. */
export const DOUBLE_TAP_MS = 800;

export const UNDO_NEEDS_TEXT = 'Undo needs Gabe/Renee';
let undoForced: boolean | null = null;
export function undoEnabled(serverEnabled = false): boolean {
  return undoForced ?? serverEnabled;
}
/** Tests / local harness only. null = use the server flag. */
export function setUndoForced(v: boolean | null) {
  undoForced = v;
}
/** How long the app watches undo_status after asking (the N1 automations answer in seconds). */
export const UNDO_CHECK_FOR_MS = 60_000;

/** Plain words for Airtable's blocked reasons (admin_promotion_notes). */
export function undoBlockedText(reason: string | null | undefined): string {
  const r = (reason || '').toLowerCase();
  const why =
    r === 'already undone' ? 'it was already undone'
    : r === 'rank update never ran' ? "the rank update never ran, so there's nothing to undo"
    : r === 'no stored prior rank' ? "Airtable has no saved previous rank"
    : r === 'rank changed since' ? 'the rank has changed since'
    : r === 'too_old' ? 'it is more than 14 days old'
    : r === 'no source row' ? "the class row it came from is gone"
    : 'Airtable could not say why';
  return `Undo blocked: ${why}. Ask Gabe/Renee.`;
}
/** What the Undo area says for an undo_status read-back. */
export function undoOutcome(c: { status: string | null; reason: string | null; rowEvent?: string | null } | null, elapsedMs: number): { state: 'waiting' } | { state: 'undone' } | { state: 'blocked'; message: string } | { state: 'timeout'; message: string } {
  // N1b can update the event before it releases the source attendance row for re-award.
  if (c?.status === 'Undone' && (c.rowEvent === undefined || c.rowEvent === 'Promotion Undone')) return { state: 'undone' };
  if (c?.status === 'Undo Blocked') return { state: 'blocked', message: undoBlockedText(c.reason) };
  if (elapsedMs >= UNDO_CHECK_FOR_MS) return { state: 'timeout', message: "Undo was requested but Airtable hasn't answered yet. Check with Gabe/Renee." };
  return { state: 'waiting' };
}

/** Plain words for Current_Attendances.promotion_event (set by Airtable's present-triggered automation). */
export function eventStatus(ev: string | null | undefined): { label: string; rank: boolean; sotm: boolean } | null {
  const e = (ev || '').trim().toLowerCase();
  if (!e) return null;
  const sotm = /student of (the )?month/.test(e) && /nominated/.test(e);
  const rank = /nominated for rank promotion/.test(e);
  if (/^not nominated/.test(e)) return { label: 'Not nominated', rank: false, sotm: false };
  if (sotm && rank) return { label: 'Nominated: rank promotion + Student of the Month', rank, sotm };
  if (sotm) return { label: 'Nominated: Student of the Month', rank: false, sotm };
  if (rank) return { label: 'Nominated: rank promotion', rank, sotm: false };
  return { label: ev!.trim(), rank: false, sotm: false };
}

/** The 'already promoted (date)' words for a person, or null. */
export function alreadyPromotedText(p: PromotionPerson, row: PromotionRow | null, fmt: (iso: string) => string): string | null {
  if (!(p.alreadyPromoted || p.promotedOn || row?.blocked === 'already_promoted')) return null;
  const when = p.promotedOn ? fmt(p.promotedOn) : p.promotedText || (p.lastPromotion ? fmt(p.lastPromotion) : null);
  return when ? `already promoted (${when})` : 'already promoted';
}

/** Needs a promotion now: due, and its row can be ticked (or isn't in class yet). */
export function needsPromotion(l: PromotionLine): boolean {
  return !!l.person.due && !l.person.alreadyPromoted && (l.row ? l.row.blocked === null || l.row.blocked === 'not_present' : true);
}
const rankOrder = (l: PromotionLine) => (needsPromotion(l) ? 0 : l.person.due ? 1 : 2);

const NOT_NOMINATED = 'Not nominated — ask Gabe/Renee';
/** Plain words for a refused row (the button is replaced by this text). */
export function blockLabel(b: PromotionBlock): string | null {
  switch (b) {
    case null:
      return null;
    case 'already_ticked':
      return undoEnabled() ? 'Promotion awarded' : 'Promotion awarded · ' + UNDO_NEEDS_TEXT;
    case 'promoted_this_month':
      return 'Already promoted this month';
    case 'not_present':
      return 'Mark present first';
    case 'not_today':
      return "Only today's class";
    case 'month_unknown':
      return "Couldn't check this month's promotions — tap Refresh";
    case 'not_due':
      return 'No promotion due';
    case 'already_promoted':
      return 'Already promoted'; // the screen adds the date
    default:
      return NOT_NOMINATED; // promotion_to blank / NA / unknown / more than one
  }
}

export interface PromotionLine {
  person: PromotionPerson;
  /** Today's row for this student (one per class); null in "All due" when not in class today. */
  row: PromotionRow | null;
  time: string | null;
  presentsClass: number | null;
  presentsAny: number | null;
}

function lineOf(board: PromotionBoard, person: PromotionPerson, row: PromotionRow | null): PromotionLine {
  return {
    person,
    row,
    time: formatTenure(row?.startedOn ?? person.startedOn, board.today, 'short'),
    presentsClass: row?.presents60Class ?? null,
    presentsAny: row?.presents60Any ?? person.presents60Any ?? null,
  };
}

const personFor = (board: PromotionBoard, row: PromotionRow): PromotionPerson =>
  board.people[row.studentId] ?? { id: row.studentId, name: row.name, firstName: row.name.split(/\s+/)[0] || null, rank: row.rank, due: null, nextRank: null, lastPromotion: null, startedOn: row.startedOn, presents60Any: row.presents60Any };

/** Today's classes: every student row, due students first, then A-Z. */
export function todayGroups(board: PromotionBoard): { classId: string; label: string; lines: PromotionLine[] }[] {
  return board.classes
    .map((c) => {
      const lines = board.rows.filter((r) => r.classId === c.id).map((r) => lineOf(board, personFor(board, r), r));
      lines.sort((a, b) => rankOrder(a) - rankOrder(b) || a.person.name.localeCompare(b.person.name));
      return { classId: c.id, label: c.label, lines };
    })
    .filter((g) => g.lines.length);
}

/** All students due (filled and not "NO…"), with today's row when they're in class. A-Z. */
export function dueLines(board: PromotionBoard): PromotionLine[] {
  return board.due
    .map((id) => board.people[id])
    .filter((p): p is PromotionPerson => !!p && !!p.due)
    .map((p) => {
      const rows = board.rows.filter((r) => r.studentId === p.id);
      const row = rows.find((r) => r.blocked === null) ?? rows[0] ?? null;
      return lineOf(board, p, row);
    })
    .sort((a, b) => rankOrder(a) - rankOrder(b) || a.person.name.localeCompare(b.person.name));
}

/** "Award 3 Yellow (GW) to Leilani?" — the rank is the row's promotion_to (what the automation will set). */
export function confirmText(line: Pick<PromotionLine, 'person' | 'row'>): string {
  const rank = line.row?.promotionTo || line.person.nextRank || 'the next rank';
  return `Award ${rank} to ${line.person.firstName || line.person.name}?`;
}

export type CheckOutcome = { state: 'confirmed' } | { state: 'waiting' } | { state: 'alert'; message: string };
/** Read-back after a tick: both the event row and the rank change (to promotion_to) within 60 s, else an alert. */
export function checkOutcome(c: { eventFound: boolean; rankMatches: boolean; rankChanged: boolean; rankText: string | null; expectedRank: string | null } | null, elapsedMs: number): CheckOutcome {
  if (c && c.eventFound && c.rankMatches) return { state: 'confirmed' };
  if (c && c.rankChanged && !c.rankMatches) return { state: 'alert', message: `Rank changed to "${c.rankText ?? 'blank'}", not ${c.expectedRank ?? 'the nominated rank'}. Tell Gabe or Renee now.` };
  if (elapsedMs < CHECK_FOR_MS) return { state: 'waiting' };
  const missing = [!c?.eventFound && 'no promotion event row', !c?.rankMatches && 'rank not updated'].filter(Boolean).join(' and ');
  return { state: 'alert', message: `Ticked, but after a minute Airtable shows ${missing || 'no change'}. Tell Gabe or Renee (the app won't try again).` };
}

// ---------------- Student of the Month: swappable adapter ----------------
export interface SotmAdapter {
  readonly kind: 'device' | 'airtable';
  /** Student IDs marked this month on this adapter. */
  marked(month: string): string[];
  mark(studentId: string, month: string): void;
  /** Only the on-device adapter can un-mark; an Airtable event is reversed by Gabe or Renee. */
  unmark?(studentId: string, month: string): void;
}

export const SOTM_STORAGE_KEY = 'mima.sotm.v1';
type Store = Pick<Storage, 'getItem' | 'setItem'>;

/** On this iPad only (localStorage). Nothing leaves the device. */
export function deviceSotmAdapter(store: Store | null = typeof localStorage !== 'undefined' ? localStorage : null): SotmAdapter {
  const read = (): Record<string, string[]> => {
    try {
      const v = JSON.parse(store?.getItem(SOTM_STORAGE_KEY) || '{}');
      return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
    } catch {
      return {};
    }
  };
  const write = (v: Record<string, string[]>) => {
    try {
      store?.setItem(SOTM_STORAGE_KEY, JSON.stringify(v));
    } catch {
      /* private mode: kept for this session only */
    }
  };
  return {
    kind: 'device',
    marked: (month) => (Array.isArray(read()[month]) ? read()[month] : []),
    mark(studentId, month) {
      const v = read();
      v[month] = [...new Set([...(v[month] || []), studentId])];
      write(v);
    },
    unmark(studentId, month) {
      const v = read();
      v[month] = (v[month] || []).filter((x) => x !== studentId);
      write(v);
    },
  };
}

/** Airtable (server writes one Rank_Promotion_Events row); this only remembers what was written this session. */
export function airtableSotmAdapter(seed: { studentId: string; date: string | null }[] = []): SotmAdapter {
  const done = new Map<string, Set<string>>();
  for (const e of seed) if (e.date) (done.get(e.date.slice(0, 7)) ?? done.set(e.date.slice(0, 7), new Set()).get(e.date.slice(0, 7))!).add(e.studentId);
  return {
    kind: 'airtable',
    marked: (month) => [...(done.get(month) ?? [])],
    mark(studentId, month) {
      (done.get(month) ?? done.set(month, new Set()).get(month)!).add(studentId);
    },
  };
}
