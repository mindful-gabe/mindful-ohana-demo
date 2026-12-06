// v1.11.3 (self-initiated): "New student from this booking" on a placeholder-linked card (Coach mode only).
//   open -> GET /api/placeholder-convert (pre-fill + possible duplicates, read only) -> coach reviews ->
//   Create: POST /api/placeholder-convert (ONE Students create + ONE relink of this card), or
//   Relink: PATCH .../student to an existing student (the normal Change student write).
// The server flag MIMA_PLACEHOLDER_CONVERT gates the create: when it is off the action stays greyed ("Coming soon").
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type PlaceholderConvertInfo, type PlaceholderGuardianPick } from '../api';
import { addedRow, elevation, pinRosterOrder, requestPin, route, rowById, showToast } from './store';
import { coachModeOn, touchCoachSession } from './rosterMode';

export interface ConvertState {
  rowId: string;
  loading: boolean;
  info: PlaceholderConvertInfo | null;
  firstName: string;
  lastName: string;
  guardianId: string | null;
  saving: boolean;
  error: string | null;
  /** 409 possible_match: the server found the same name; creating needs the coach to confirm a different person. */
  confirmNew: boolean;
}

export const convertSheet = signal<ConvertState | null>(null);
/** null = not asked yet; true / false = the server flag. Greyed unless true. */
export const convertEnabled = signal<boolean | null>(null);

const WIFI = 'Needs wifi. Nothing was saved. Connect and try again.';
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const patch = (p: Partial<ConvertState>) => {
  if (convertSheet.value) convertSheet.value = { ...convertSheet.value, ...p };
};

/** Ask the server once per Coach session whether the flag is on (uses the Coach session already open; never prompts). */
export async function probeConvert(rowId: string): Promise<void> {
  const e = elevation.value;
  if (convertEnabled.value !== null || !e || e.expiresAt <= Date.now()) return;
  try {
    const info = await api.getPlaceholderConvert(rowId, e.token);
    convertEnabled.value = info.enabled === true;
  } catch {
    /* stays greyed */
  }
}

export async function openConvert(rowId: string): Promise<boolean> {
  const row = rowById(rowId);
  if (!row || !coachModeOn.value || convertEnabled.value !== true) return false;
  touchCoachSession();
  convertSheet.value = { rowId, loading: true, info: null, firstName: '', lastName: '', guardianId: null, saving: false, error: offline() ? WIFI : null, confirmNew: false };
  if (offline()) return true;
  const s = await requestPin('coach', 'Adding a student needs the coach PIN.');
  if (!s) {
    convertSheet.value = null;
    return false;
  }
  try {
    const info = await api.getPlaceholderConvert(rowId, s.token);
    if (!info.enabled) {
      convertEnabled.value = false;
      convertSheet.value = null;
      return false;
    }
    const g = (info.guardianMatches ?? []).find((x) => x.match === 'phone' || x.match === 'email');
    patch({ loading: false, info, firstName: info.prefill?.firstName ?? '', lastName: info.prefill?.lastName ?? '', guardianId: g ? g.id : null });
  } catch (e) {
    patch({ loading: false, error: e instanceof NetworkError ? WIFI : e instanceof ApiError && e.status === 409 ? 'This card is no longer linked to the placeholder student.' : 'Could not look that booking up.' });
  }
  return true;
}

export const closeConvert = () => (convertSheet.value = null);
export const editConvert = (p: Partial<Pick<ConvertState, 'firstName' | 'lastName' | 'guardianId'>>) => patch({ ...p, confirmNew: false, error: null });

function moved(rowId: string, saved: Awaited<ReturnType<typeof api.changeStudent>>, studentId: string, name: string) {
  const before = rowById(rowId);
  pinRosterOrder();
  if (before) addedRow({ ...before, ...saved, date: saved.date || before.date, classId: before.classId, present: before.present, absent: before.absent, studentName: saved.studentName || name, studentId: saved.studentId || studentId });
  convertSheet.value = null;
  route.value = { name: 'roster' };
  showToast(`${name} is now on this card`);
}

/** Create the student and move this one card onto them. */
export async function confirmConvert(): Promise<boolean> {
  const c = convertSheet.value;
  if (!c || c.saving || c.loading) return false;
  if (!c.firstName.trim() || !c.lastName.trim()) {
    patch({ error: 'Enter both a first and a last name.' });
    return false;
  }
  if (offline()) return patch({ error: WIFI }), false;
  const s = await requestPin('coach', 'Adding a student needs the coach PIN.');
  if (!s) return false;
  patch({ saving: true, error: null });
  try {
    const out = await api.convertPlaceholder({ rowId: c.rowId, firstName: c.firstName.trim(), lastName: c.lastName.trim(), ...(c.guardianId ? { guardianId: c.guardianId } : {}), ...(c.confirmNew ? { confirmNew: true } : {}) }, s.token);
    moved(c.rowId, out.row, out.studentId, `${c.firstName.trim()} ${c.lastName.trim()}`);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      const code = e.code;
      patch({ saving: false, confirmNew: code === 'possible_match', error: e.message || 'A student with that name already exists. Relink to them instead.' });
      return false;
    }
    if (e instanceof ApiError && e.status === 502) {
      patch({ saving: false, error: e.message || 'The student was saved, but this card was not moved. Use Change student and pick them.' });
      return false;
    }
    patch({ saving: false, error: e instanceof NetworkError ? WIFI : e instanceof ApiError && e.status === 403 ? 'Coach mode ended, or this is not turned on. Enter the coach PIN and try again.' : 'That did not save. Nothing changed.' });
    return false;
  }
}

/** Relink this card to an existing student instead (the normal Change student write: student_linked only). */
export async function relinkConvert(studentId: string, name: string): Promise<boolean> {
  const c = convertSheet.value;
  if (!c || c.saving) return false;
  if (offline()) return patch({ error: WIFI }), false;
  const s = await requestPin('coach', 'Changing the student needs the coach PIN.');
  if (!s) return false;
  patch({ saving: true, error: null });
  try {
    const saved = await api.changeStudent(c.rowId, studentId, s.token);
    moved(c.rowId, saved, studentId, name);
    return true;
  } catch (e) {
    patch({ saving: false, error: e instanceof ApiError && e.status === 409 ? 'That student already has a row for this class today.' : e instanceof NetworkError ? WIFI : 'That did not save. Nothing changed.' });
    return false;
  }
}

export type { PlaceholderGuardianPick };
