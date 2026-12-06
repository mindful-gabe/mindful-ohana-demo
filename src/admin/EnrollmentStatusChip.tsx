import { statusGroups } from './enrollmentStatus';
import type { EnrollmentDirectoryRow } from './enrollmentDirectoryTypes';

export function EnrollmentStatusChip({ row, raw = false }: { row: Pick<EnrollmentDirectoryRow, 'statusGroup' | 'status'>; raw?: boolean }) {
  return <span class="mima-admin-chip mima-admin-enrollment-chip" data-tone={statusGroups.indexOf(row.statusGroup)} title={row.status || 'Not recorded'}>{raw ? row.status || 'Not recorded' : row.statusGroup}</span>;
}
