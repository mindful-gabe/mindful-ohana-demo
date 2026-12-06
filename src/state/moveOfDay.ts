// v1.12.0 (Gabe t268u, 18 Nov 2026): Move of the Day. One tap in Coach mode (the star on the card, or the button in
// Coach view) marks a student; everyone sees a gold star on the card. Kept in the server's PENDING store (no Airtable
// field exists yet). Optimistic on the iPad; a failed save rolls back.
import { effect, signal } from '@preact/signals';
import { api, type RosterRow } from '../api';
import { requestPin, selectedDate, serverRows, showToast } from './store';

/** Row ids marked Move of the Day for `motdDate`. */
export const motdRows = signal<Set<string>>(new Set());
export const motdDate = signal<string | null>(null);
/** v1.14.7: marks students claimed themselves (locked screen) that no coach has confirmed yet. */
export const motdClaimed = signal<Set<string>>(new Set());
const apply = (r: { rowIds: string[]; claimed?: string[] }) => {
  motdRows.value = new Set(r.rowIds);
  motdClaimed.value = new Set(r.claimed ?? []);
};
let loading: string | null = null;

export async function loadMoveOfDay(date: string): Promise<void> {
  if (loading === date) return;
  loading = date;
  try {
    const r = await api.getMoveOfDay(date);
    if (selectedDate.value === date) {
      apply(r);
      motdDate.value = date;
    }
  } catch {
    /* not loaded: no stars shown, nothing breaks */
  } finally {
    loading = null;
  }
}

export function isMoveOfDay(rowId: string): boolean {
  return motdDate.value === selectedDate.value && motdRows.value.has(rowId);
}

export async function toggleMoveOfDay(row: RosterRow): Promise<boolean> {
  const s = await requestPin('coach', 'Move of the Day needs the coach PIN.');
  if (!s) return false;
  const on = !isMoveOfDay(row.id);
  const before = motdRows.value;
  const next = new Set(before);
  if (on) next.add(row.id);
  else next.delete(row.id);
  motdRows.value = next;
  motdDate.value = row.date;
  try {
    const r = await api.setMoveOfDay(row.id, row.date, on, s.token);
    apply(r);
    showToast(on ? `★ Move of the Day: ${row.firstName || row.studentName}` : 'Move of the Day removed.');
    return true;
  } catch {
    motdRows.value = before;
    showToast('Move of the Day was not saved. Check wifi and try again.', 'warn');
    return false;
  }
}

/**
 * v1.14.7 (Gabe 20 Nov 2026 3:25 PM): on the LOCKED / student screen a student taps "Achieved Move of the Day" themselves (no
 * PIN), after the last activity before the mindful moment. The gold badge shows at once; a coach confirms or removes it in the
 * end-of-day review. Tapping again takes back the student's own unconfirmed claim.
 */
export async function claimMoveOfDay(row: RosterRow): Promise<boolean> {
  const on = !isMoveOfDay(row.id);
  if (!on && !motdClaimed.value.has(row.id)) {
    showToast('A coach already confirmed this Move of the Day.', 'warn');
    return false;
  }
  const before = { rows: motdRows.value, claimed: motdClaimed.value };
  const next = new Set(before.rows);
  const nextClaims = new Set(before.claimed);
  if (on) (next.add(row.id), nextClaims.add(row.id));
  else (next.delete(row.id), nextClaims.delete(row.id));
  motdRows.value = next;
  motdClaimed.value = nextClaims;
  motdDate.value = row.date;
  try {
    apply(await api.claimMoveOfDay(row.id, row.date, on));
    showToast(on ? `★ Move of the Day: ${row.firstName || row.studentName}. A coach will confirm it.` : 'Move of the Day taken back.');
    return true;
  } catch {
    motdRows.value = before.rows;
    motdClaimed.value = before.claimed;
    showToast('Move of the Day was not saved. Ask a coach.', 'warn');
    return false;
  }
}

/** v1.14.7: the coach confirms (keep) or removes a student's claim in the end-of-day review. */
export async function decideMotdClaim(rowId: string, date: string, keep: boolean): Promise<boolean> {
  const s = await requestPin('coach', 'Confirming Move of the Day needs the coach PIN.');
  if (!s) return false;
  try {
    apply(await api.setMoveOfDay(rowId, date, keep, s.token));
    return true;
  } catch {
    showToast('That was not saved. Check wifi and try again.', 'warn');
    return false;
  }
}
/** v1.14.7: set Move of the Day on/off from the class evaluation (coach session already checked by the caller). */
export async function setMotdWithToken(rowId: string, date: string, on: boolean, token: string): Promise<void> {
  apply(await api.setMoveOfDay(rowId, date, on, token));
  motdDate.value = date;
}

/** Load the marks once the day's roster is on screen (so the iPad session exists), and again when the day changes. */
let started = false;
export function startMoveOfDay(): void {
  if (started) return;
  started = true;
  effect(() => {
    const date = selectedDate.value;
    const n = serverRows.value.length;
    if (n && motdDate.value !== date) void loadMoveOfDay(date);
  });
}
