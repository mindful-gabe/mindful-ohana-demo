// t282u (Gabe 18 Nov 2026): "Find the booked student" on a placeholder booking card (Coach mode).
//   open -> GET /api/placeholder-resolve (ranked existing students, closest first; READ only, always on)
//   tap one -> confirm screen (warns when that student already has a row for this class + date) ->
//   Link: coach PIN (fresh) -> POST /api/placeholder-resolve = relink of ONLY this card's student_linked.
// The relink is behind the server flag MIMA_PLACEHOLDER_RESOLVE (off by default on live sites): with it off the
// list still shows, and Link is greyed "Coming soon".
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type PlaceholderCandidate, type PlaceholderResolveInfo } from '../api';
import { addedRow, pinRosterOrder, requestPin, route, rowById, showToast } from './store';
import { coachModeOn, touchCoachSession } from './rosterMode';

export interface ResolveState {
  rowId: string;
  loading: boolean;
  info: PlaceholderResolveInfo | null;
  /** The suggestion the coach tapped (confirm screen), or null for the list. */
  picked: PlaceholderCandidate | null;
  saving: boolean;
  error: string | null;
  /** The server said "duplicate" for the picked student (it already has a row for this class + date). */
  duplicate: boolean;
}

export const resolveSheet = signal<ResolveState | null>(null);

const WIFI = 'Needs wifi. Nothing was saved. Connect and try again.';
const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const patch = (p: Partial<ResolveState>) => {
  if (resolveSheet.value) resolveSheet.value = { ...resolveSheet.value, ...p };
};

export async function openResolve(rowId: string): Promise<boolean> {
  const row = rowById(rowId);
  if (!row || !coachModeOn.value) return false;
  touchCoachSession();
  resolveSheet.value = { rowId, loading: true, info: null, picked: null, saving: false, error: offline() ? WIFI : null, duplicate: false };
  if (offline()) return true;
  const s = await requestPin('coach', 'Finding the booked student needs the coach PIN.');
  if (!s) {
    resolveSheet.value = null;
    return false;
  }
  try {
    const info = await api.getPlaceholderResolve(rowId, s.token);
    patch({ loading: false, info });
  } catch (e) {
    patch({ loading: false, error: e instanceof NetworkError ? WIFI : e instanceof ApiError && e.status === 409 ? 'This card is no longer linked to the placeholder student.' : 'Could not look that booking up.' });
  }
  return true;
}

export const closeResolve = () => (resolveSheet.value = null);
export const pickCandidate = (c: PlaceholderCandidate) => patch({ picked: c, duplicate: !!c.alreadyOnClassRowId, error: null });
export const backToList = () => patch({ picked: null, duplicate: false, error: null });

/** Link this one card to the picked student (coach PIN, fresh). A duplicate is refused by the server; there is no "link anyway". */
export async function confirmResolve(): Promise<boolean> {
  const c = resolveSheet.value;
  if (!c || !c.picked || c.saving || !c.info?.enabled || c.duplicate || c.picked.alreadyOnClassRowId) return false;
  if (offline()) return patch({ error: WIFI }), false;
  const s = await requestPin('coach', `Linking this booking to ${c.picked.name} needs the coach PIN.`, { fresh: true });
  if (!s) return false;
  patch({ saving: true, error: null });
  const picked = c.picked;
  try {
    const out = await api.resolvePlaceholder({ rowId: c.rowId, studentId: picked.id }, s.token);
    const before = rowById(c.rowId);
    pinRosterOrder();
    if (before) addedRow({ ...before, ...out.row, date: out.row.date || before.date, classId: before.classId, present: before.present, absent: before.absent, studentName: picked.name, firstName: picked.name.split(' ')[0], studentId: picked.id }); // the lookup can lag the relink
    resolveSheet.value = null;
    route.value = { name: 'roster' };
    showToast(`${picked.name} is now on this card`);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && e.code === 'duplicate') return patch({ saving: false, duplicate: true, error: null }), false;
    patch({
      saving: false,
      error:
        e instanceof NetworkError
          ? WIFI
          : e instanceof ApiError && e.status === 409
            ? 'This card is no longer linked to the placeholder student. Nothing changed.'
            : e instanceof ApiError && e.status === 403
              ? e.code === 'placeholder_resolve_off'
                ? 'Linking from the iPad is not turned on yet. Nothing changed.'
                : 'Coach mode ended. Enter the coach PIN and try again.'
              : 'That did not save. Nothing changed.',
    });
    return false;
  }
}
