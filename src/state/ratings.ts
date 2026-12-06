// v1.13.0 (Gabe t291u, 19 Nov 2026): coach ratings. In Coach mode a small icon at the top left of each card's photo
// rates the student for that class on that day: Excellent (green), Poor (orange) or Unacceptable (red). Kept in the
// server's Blobs store only (server/ratings.mjs; key rating:<date>, audit ratinglog:<date>). No Airtable field, no write.
// Optimistic on the iPad; a failed save rolls back. Changing or clearing needs the coach PIN session like Move of the Day.
import { effect, signal } from '@preact/signals';
import { api, type RosterRow } from '../api';
import type { CoachRating, CoachRatingEntry } from '../api/contract';
import { elevation, requestPin, selectedDate, serverRows, showToast } from './store';

// v1.14: the third mark reads "Unacceptable behavior".
// v1.14.60 (Gabe 23 Nov, end-of-class review): the marks read "Did great today" / "Minor concern" / "Major concern". The STORED keys
// (excellent / poor / unacceptable) are unchanged, so every past rating, report and server record keeps working; only the words changed.
export const RATING_LABEL: Record<CoachRating, string> = { excellent: 'Did great today', poor: 'Minor concern', unacceptable: 'Major concern' };
export const RATING_ORDER: CoachRating[] = ['excellent', 'poor', 'unacceptable'];

const keyOf = (classId: string, studentId: string | null) => `${classId}|${studentId ?? ''}`;
const toMap = (list: CoachRatingEntry[]) => new Map(list.map((e) => [keyOf(e.classId, e.studentId), e.rating] as const));

/** "<classId>|<studentId>" -> rating, for `ratingsDate`. */
export const ratings = signal<Map<string, CoachRating>>(new Map());
export const ratingsDate = signal<string | null>(null);
/** The card whose rating picker is open (row id), or null. */
export const ratePickerFor = signal<string | null>(null);
let loading: string | null = null;

/** v1.14.7: ratings are coach-only data: read only with a coach session (never on the locked / student screen). */
const coachTok = () => {
  const e = elevation.value;
  return e && e.expiresAt > Date.now() && (e.role === 'coach' || e.role === 'admin') ? e.token : null;
};
export async function loadRatings(date: string): Promise<void> {
  const tok = coachTok();
  if (!tok || loading === date) return;
  loading = date;
  try {
    const r = await api.getRatings(date, tok);
    if (selectedDate.value === date) {
      ratings.value = toMap(r.ratings);
      ratingsDate.value = date;
    }
  } catch {
    /* not loaded: no colors shown, nothing breaks */
  } finally {
    loading = null;
  }
}

export function ratingOf(row: Pick<RosterRow, 'classId' | 'studentId'>): CoachRating | null {
  if (ratingsDate.value !== selectedDate.value || !row.studentId) return null;
  return ratings.value.get(keyOf(row.classId, row.studentId)) ?? null;
}

export async function setRating(row: RosterRow, rating: CoachRating | null): Promise<boolean> {
  if (!row.studentId) return false;
  const s = await requestPin('coach', 'Rating a student needs the coach PIN.');
  if (!s) return false;
  const k = keyOf(row.classId, row.studentId);
  const before = ratings.value;
  const next = new Map(before);
  if (rating) next.set(k, rating);
  else next.delete(k);
  ratings.value = next;
  ratingsDate.value = row.date;
  try {
    const r = await api.setRating(row.id, row.date, rating, s.token);
    ratings.value = toMap(r.ratings);
    const who = row.firstName || row.studentName;
    showToast(rating ? `${who}: ${RATING_LABEL[rating]}` : `${who}: rating cleared`);
    return true;
  } catch {
    ratings.value = before;
    showToast('The rating was not saved. Check wifi and try again.', 'warn');
    return false;
  }
}

/** Load the ratings once the day's roster is on screen (so the iPad session exists), and again when the day changes. */
let started = false;
export function startRatings(): void {
  if (started) return;
  started = true;
  effect(() => {
    const date = selectedDate.value;
    const n = serverRows.value.length;
    const coach = !!elevation.value; // v1.14.7: (re)load once a coach session exists
    if (n && coach && ratingsDate.value !== date) void loadRatings(date);
  });
}
