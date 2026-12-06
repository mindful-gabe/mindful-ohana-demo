// t292 (Gabe t292u, 19 Nov 2026): the attendance-type pills in Coach-mode Student details are clickable.
// Tap a pill -> confirm line ("Change Becca to Junior assistant for today?") -> fresh coach PIN -> personal coach PIN
// (reused for its 30 minutes) -> optimistic pill + card badge -> POST /api/attendance/:id/detail. A refusal rolls back
// with a toast. Only today or past rows, never a completed/locked class (the same rule as marking attendance).
// The server writes attendance_detail only and is OFF unless MIMA_DETAIL_EDIT=1 (then the pills stay greyed).
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type RosterRow } from '../api';
import { chipLabel, DETAIL_EDIT_OPTIONS } from '../domain/attendanceDetail';
import { roleFromLabel } from '../domain/roles';
import { auditDirect } from '../platform/auditLog';
import { modeOf, putRow, requestPin, rowById, rowWritable, showToast } from './store';
import { classLocked, isPastDate } from './rosterMode';
import { requirePersonalCoach } from './personal';

/** null = not asked yet; false = the server flag is off (pills greyed). */
export const detailEditEnabled = signal<boolean | null>(null);
/** The open confirm line. */
export const detailChange = signal<{ rowId: string; name: string; detail: string } | null>(null);
/** A change in flight (the pills are disabled meanwhile). */
export const detailSaving = signal<string | null>(null);

let probing: Promise<void> | null = null;
export function probeDetailEdit(): Promise<void> {
  if (detailEditEnabled.value !== null) return Promise.resolve();
  probing ??= api
    .getDetailEdit()
    .then((s) => {
      detailEditEnabled.value = !!s.enabled;
    })
    .catch(() => {
      detailEditEnabled.value = false;
    })
    .finally(() => {
      probing = null;
    });
  return probing;
}

/** Why this row's type can't be changed now (null = it can). */
export function detailLockReason(row: RosterRow): string | null {
  const mode = modeOf(row.date);
  if (mode === 'future') return 'Planned rosters are view-only.';
  // v1.14.24: the same lock as the roster (past dates are locked unless a coach unlocked that class in the last 5 minutes)
  if (classLocked(row.date, row.classId)) return isPastDate(row.date) ? 'This past class is locked. Coach unlock on the roster opens it for 5 minutes.' : 'This class is marked completed (locked).';
  return null;
}

/** The pill tap: opens the confirm line (nothing is written yet). */
export function askDetailChange(row: RosterRow, detail: string, name: string): void {
  if (!DETAIL_EDIT_OPTIONS.includes(detail) || detail === (row.attendanceDetail || 'Regular')) return;
  const why = detailLockReason(row);
  if (why) {
    showToast(`${why} Nothing changed.`, 'warn');
    return;
  }
  detailChange.value = { rowId: row.id, name, detail };
}

export function cancelDetailChange(): void {
  detailChange.value = null;
}

/** The role the card shows straight away (the server's row replaces it a moment later). */
export function optimisticRole(row: RosterRow, detail: string): RosterRow['role'] {
  const next = roleFromLabel(detail === 'Regular' ? null : detail);
  if (next && next !== 'head_coach') return next;
  // The old role came from the old type: back to student. A role from the enrollment stays.
  return roleFromLabel(row.attendanceDetail) ? 'student' : row.role;
}

/** Server refusals whose message is written for the coach. */
const SERVER_SAYS = ['future_date', 'placeholder', 'hidden', 'personal_pin_required', 'field_not_allowed', 'no_date'];

/** [Change]: PINs, optimistic update, the write, rollback on refusal. Resolves true when the server saved it. */
export async function confirmDetailChange(): Promise<boolean> {
  const c = detailChange.value;
  if (!c) return false;
  detailChange.value = null;
  const row = rowById(c.rowId);
  if (!row || !rowWritable(row)) return false;
  const why = detailLockReason(row);
  if (why) {
    showToast(`${why} Nothing changed.`, 'warn');
    return false;
  }
  const label = chipLabel(c.detail);
  const s = await requestPin('coach', `Changing ${c.name} to ${label} needs the coach PIN.`, { fresh: true });
  if (!s) return false;
  const me = await requirePersonalCoach(`to change ${c.name} to ${label}`);
  if (!me) return false;
  const before = rowById(c.rowId) ?? row;
  putRow({ ...before, attendanceDetail: c.detail, role: optimisticRole(before, c.detail) });
  detailSaving.value = c.rowId;
  try {
    const saved = await api.setAttendanceDetail(c.rowId, c.detail, s.token, me.token);
    putRow(saved);
    showToast(`${c.name} is now ${label} for this class.`);
    auditDirect(row.studentName, `Attendance type: ${label}`, 'synced');
    return true;
  } catch (err) {
    putRow(before);
    const msg =
      err instanceof NetworkError
        ? 'Changing the type needs wifi. Nothing changed.'
        : err instanceof ApiError && err.code === 'detail_edit_off'
          ? 'Changing the type is not turned on yet. Nothing changed.'
          : err instanceof ApiError && SERVER_SAYS.includes(err.code) && err.message
            ? err.message
            : err instanceof ApiError && err.status === 403
              ? 'The coach PIN timed out. Enter it again and retry. Nothing changed.'
            : 'Could not change the type. Nothing changed.';
    if (err instanceof ApiError && err.code === 'detail_edit_off') detailEditEnabled.value = false;
    showToast(msg, 'error', 4500);
    auditDirect(row.studentName, `Attendance type: ${label}`, 'failed', msg);
    return false;
  } finally {
    detailSaving.value = null;
  }
}
