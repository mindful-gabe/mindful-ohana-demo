// The text All enrollments shows for a row, shared by the table, the compact card and the enrollment-ref look keys
// (so "looks identical" is decided from exactly what each layout renders).
import { formatAdminDate } from './adminDates';
import type { EnrollmentDirectoryRow } from './enrollmentDirectoryTypes';

type Row = EnrollmentDirectoryRow;

/** The raw Airtable status when it says more than the status chip (the chip shows the status group). */
export function distinctRawStatus(row: Pick<Row, 'status' | 'statusGroup'>): string | null {
  const raw = row.status?.trim();
  if (!raw) return null;
  return raw.toLowerCase() === row.statusGroup.trim().toLowerCase() ? null : raw;
}
/** The compact card's one-line date summary. */
export function enrollmentDateSummary(firstDay: string | null, lastDay: string | null): string | null {
  const start = formatAdminDate(firstDay, '');
  const end = formatAdminDate(lastDay, '');
  if (start && end) return `${start} – ${end}`;
  if (start) return `From ${start}`;
  if (end) return `Until ${end}`;
  return null;
}
/** Table cells after Status (also the card's collapsed details). null renders as the empty-value dash. */
export const pauseWindowText = (row: Pick<Row, 'pauseStart' | 'pauseEnd'>) =>
  row.pauseStart || row.pauseEnd ? `${formatAdminDate(row.pauseStart)} to ${formatAdminDate(row.pauseEnd)}` : null;
export const spotsText = (row: Pick<Row, 'countsTowardSpots'>) => (row.countsTowardSpots ? 'Yes' : null);
export const membershipText = (row: Pick<Row, 'membershipLinked'>) => (row.membershipLinked ? 'Linked' : null);
export const rateText = (row: Pick<Row, 'rate'>) => `${row.rate.present} / ${row.rate.possible}`;
export const switchedText = (row: Pick<Row, 'switchedFrom' | 'switchedTo'>) => (row.switchedFrom.length || row.switchedTo.length
  ? `${row.switchedFrom.join(', ') || '—'} → ${row.switchedTo.join(', ') || '—'}` : null);
