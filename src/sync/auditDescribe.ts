// Platform phase 2: one short line per queued op for the local write log (src/platform/auditLog.ts).
import type { QueueOp } from './queue';

const FIELD_LABEL: Record<string, string> = {
  attendanceDetail: 'Changed attendance type',
  inClassCoachNotes: 'Edited in-class note',
  notesAboutEnrollment: 'Edited enrollment note',
};

export function describeOp(op: QueueOp): string {
  switch (op.kind) {
    case 'present':
      return op.value ? 'Marked Present' : 'Cleared Present';
    case 'mark':
      return op.value === 'present' ? 'Marked Present' : op.value === 'absent' ? 'Marked Absent' : 'Cleared mark';
    case 'field':
      return FIELD_LABEL[op.field] ?? 'Edited a field';
    case 'coachNote':
      return `Coach note: ${op.value}`.slice(0, 80);
    case 'photo':
      return 'Profile photo';
    case 'suggestion':
      return 'Suggested enrollment (for Admin)';
    case 'timeEntry':
      return op.entry.clock_out_at ? 'Clock out' : 'Clock in';
  }
}

/** Fallback name when the roster cannot say who it was. */
export function fallbackName(op: QueueOp): string {
  if (op.kind === 'timeEntry') return op.entry.staff_name || 'Staff';
  if (op.kind === 'suggestion') return op.request.newStudent?.fullName || 'Student';
  return 'Student';
}
