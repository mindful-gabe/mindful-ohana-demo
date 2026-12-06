// Enrollment references for All enrollments rows that would otherwise look identical
// (pre-merge review 1.14.141 Low; re-reviews 1128). Display only: no reads, no writes.
// Rule: a ref appears only when everything staff can see for the row in that layout matches another row, action
// buttons included, and a shown ref never changes when a filter, sort, page or Scope hides another row.
import { gymConfig } from '../config/gymConfig';
import { beltShapes, resolveBelt } from '../domain/belt';
import { memberSinceLine } from '../domain/tenure';
import { pickPhoto } from '../ui/Photo';
import { formatAdminDate } from './adminDates';
import { availableRowActions } from './enrollmentActionsHelpers';
import {
  distinctRawStatus, enrollmentDateSummary, membershipText, pauseWindowText, rateText, spotsText, switchedText,
} from './enrollmentDisplay';
import type { EnrollmentDirectoryRow } from './enrollmentDirectoryTypes';

/** Both layouts render every row; CSS shows the table on wide screens and the compact cards on narrow/short ones. */
export type EnrollmentLayout = 'table' | 'card';
/**
 * personLine: person lines are on. actions: the row action bar is on (EnrollmentActionsContext.enabled).
 * openCards: enrollmentRowKeys of the cards whose "Enrollment details" are open (card layout only).
 */
export type LookOptions = { personLine: boolean; today: string; actions?: boolean; openCards?: ReadonlySet<string> };

/** The key the table and the compact card use for a row (both layouts key rows this way). */
export const enrollmentRowKey = (row: Pick<EnrollmentDirectoryRow, 'id' | 'studentId'>) => `${row.id}:${row.studentId}`;

/** The belt bar as drawn (the same resolver and shapes BeltBar uses). Every rank that draws no belt shares one value. */
export function beltLook(rank: string | null | undefined): string {
  const system = gymConfig.beltSystem;
  const render = resolveBelt(rank || null, system);
  return render ? JSON.stringify(beltShapes(render, system.geometry)) : 'none';
}

/** Person-line cues (photo or initials, drawn belt, "Member since" line) when person lines are on. */
function personCues(row: EnrollmentDirectoryRow, { personLine, today }: LookOptions): unknown[] {
  if (!personLine) return [];
  return [pickPhoto(row.photos ?? [])?.id ?? '', beltLook(row.rank), memberSinceLine(row.startedOn ?? null, today)];
}

/** The row's action buttons, in order, when the action bar is on (both layouts render the same EnrollmentActionBar). */
function actionCues(row: EnrollmentDirectoryRow, { actions }: LookOptions): unknown[] {
  return actions ? [availableRowActions(row)] : [];
}

/** What AdminValue paints for a value: the dash for null (or a literal dash), otherwise the value. */
const painted = (value: string | null) => (value == null || value === '—' ? '—' : value);

/**
 * The values an open card's "Enrollment details" list paints, in order, from the same formatters the list renders:
 * Airtable status, first day, last day, pause window, counts toward spots, membership, present / possible, switched.
 */
export function cardDetailValues(row: EnrollmentDirectoryRow): string[] {
  return [
    row.status || 'Not recorded',
    painted(formatAdminDate(row.firstDay)), painted(formatAdminDate(row.lastDay)), painted(pauseWindowText(row)),
    painted(spotsText(row)), painted(membershipText(row)), rateText(row), painted(switchedText(row)),
  ];
}

/**
 * What a row shows in one layout, built from the formatters that layout renders:
 * - card: student name, class, status chip (status group), distinct raw status, date summary. While that card's
 *   "Enrollment details" are open, also the open state and every value the details list paints (cardDetailValues).
 *   Collapsed details are not counted.
 * - table: student name, class, status chip, distinct raw status, first day, last day, pause window, counts toward
 *   spots, membership, present / possible, switched from / to.
 * - both: person cues when person lines are on, and the ordered action buttons when the action bar is on.
 */
export function enrollmentLookKey(row: EnrollmentDirectoryRow, layout: EnrollmentLayout, options: LookOptions): string {
  const shared = [row.studentName.trim(), row.className.trim(), row.statusGroup, distinctRawStatus(row) ?? ''];
  const shown = layout === 'card'
    ? [enrollmentDateSummary(row.firstDay, row.lastDay),
      ...(options.openCards?.has(enrollmentRowKey(row)) ? ['details open', ...cardDetailValues(row)] : [])]
    : [formatAdminDate(row.firstDay), formatAdminDate(row.lastDay), pauseWindowText(row), spotsText(row), membershipText(row),
      rateText(row), switchedText(row)];
  return JSON.stringify([...shared, ...shown, ...personCues(row, options), ...actionCues(row, options)]);
}

/**
 * The ref a record shows: its Airtable record id without the "rec" prefix. A function of the record alone, so it is
 * the same in All records and Current only and whatever else is loaded, filtered, sorted or paged, and two records
 * always show different refs (a shorter suffix could be shared by two ids and would need other rows to resolve).
 */
export function enrollmentRef(id: string): string {
  return id.replace(/^rec/, '');
}

/**
 * Refs (by enrollmentRowKey) for the rows that look identical to at least one other row in `rows` (every row matching
 * the current filters, across pages) in the given layout. Rows that layout already tells apart get none.
 */
export function lookalikeEnrollmentRefs(rows: readonly EnrollmentDirectoryRow[], layout: EnrollmentLayout, options: LookOptions): Map<string, string> {
  const groups = new Map<string, EnrollmentDirectoryRow[]>();
  for (const row of rows) {
    const key = enrollmentLookKey(row, layout, options);
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  const refs = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    for (const row of group) refs.set(enrollmentRowKey(row), enrollmentRef(row.id));
  }
  return refs;
}
