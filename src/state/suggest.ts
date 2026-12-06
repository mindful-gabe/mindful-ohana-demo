// t292 (Gabe t292u, 19 Nov 2026): "Suggest as…" in Coach-mode Student details files a suggestion for Renee (Admin).
// It never creates an Enrollment and never writes Airtable: the server keeps suggestions in Blobs only. One suggestion per
// student + class + type per 7 days; this iPad remembers what it filed so the button reads "Suggested ✓".
// Sent straight away (not queued) with the coach session, so a duplicate shows at once.
import { adminToken } from './adminSession';
import { computed, signal } from '@preact/signals';
import { api, ApiError, NetworkError, type EnrollmentSuggestion, type RosterRow } from '../api';
import { formatShortDayYear } from '../domain/dates';
import { SUGGEST_DEDUPE_MS, suggestionKey, suggestLabelFor } from '../domain/suggest';
import { requestPin, showToast } from './store';
import { showAdminReviewConfirm } from './inbox';
import { activeReviewer } from './review';

const K_FILED = 'mima.t292.suggested';
const K_DONE = 'mima.t292.suggestions.done';

const loadMap = (k: string): Record<string, number> => {
  try {
    const v = globalThis.localStorage?.getItem(k);
    const o = v ? (JSON.parse(v) as Record<string, number>) : {};
    return o && typeof o === 'object' ? o : {};
  } catch {
    return {};
  }
};
const saveMap = (k: string, v: Record<string, number>) => {
  try {
    globalThis.localStorage?.setItem(k, JSON.stringify(v));
  } catch {
    /* private mode: memory only */
  }
};

/** key -> when this iPad filed it (ms). */
export const filedSuggestions = signal<Record<string, number>>(loadMap(K_FILED));
export const suggestSending = signal<string | null>(null);

export function wasSuggested(key: string, now = Date.now()): boolean {
  const at = filedSuggestions.value[key];
  return typeof at === 'number' && now - at < SUGGEST_DEDUPE_MS;
}

function remember(key: string) {
  const now = Date.now();
  const next: Record<string, number> = {};
  for (const [k, at] of Object.entries(filedSuggestions.value)) if (now - at < SUGGEST_DEDUPE_MS) next[k] = at;
  next[key] = now;
  filedSuggestions.value = next;
  saveMap(K_FILED, next);
}

/** The button for this row: null = no button (Regular or anything else). */
export function suggestButtonFor(row: RosterRow): { label: string; key: string; done: boolean } | null {
  const t = suggestLabelFor(row.attendanceDetail || 'Regular');
  if (!t) return null;
  const key = suggestionKey(row.studentId, row.classId, t.proposedStatus);
  return { label: t.label, key, done: wasSuggested(key) };
}

/** Tap: file it (coach session, reused if still open). Resolves true when filed (or already filed). */
export async function fileCoachSuggestion(row: RosterRow, classLabel: string, studentName: string): Promise<boolean> {
  const t = suggestLabelFor(row.attendanceDetail || 'Regular');
  if (!t || !row.studentId) return false;
  const key = suggestionKey(row.studentId, row.classId, t.proposedStatus);
  if (wasSuggested(key) || suggestSending.value) return false;
  const s = await requestPin('coach', 'Suggesting for Admin review needs the coach PIN.');
  if (!s) return false;
  const coach = activeReviewer.value?.label ?? 'a coach';
  const req = {
    classId: row.classId,
    date: row.date,
    proposedDetail: t.proposedStatus,
    studentId: row.studentId,
    newStudent: null,
    source: 'coach-view' as const,
    notes: `Suggested by ${coach} from Student details on ${classLabel}, ${formatShortDayYear(row.date)}: ${t.label}.`,
    clientRequestId: `sug_${row.id}_${t.proposedStatus.replace(/[^A-Za-z]/g, '')}_${Date.now().toString(36)}`.slice(0, 64),
    studentName,
    classLabel,
    label: t.label,
  };
  suggestSending.value = key;
  try {
    const out = await api.suggestEnrollment(req, s.token);
    remember(key);
    if (out.duplicate) showToast(`Already suggested for ${studentName} this week. Nothing new was filed.`, 'info');
    else showAdminReviewConfirm();
    return true;
  } catch (err) {
    showToast(
      err instanceof NetworkError ? 'Suggesting needs wifi. Nothing was filed.' : err instanceof ApiError && err.status === 403 ? 'The coach PIN timed out. Enter it again and retry.' : 'Could not file the suggestion. Try again.',
      'error',
      4200,
    );
    return false;
  } finally {
    suggestSending.value = null;
  }
}

// ---------------- Office › Suggestions (Renee; admin session) ----------------

export const suggestionsData = signal<EnrollmentSuggestion[] | null>(null);
export const suggestionsError = signal<string | null>(null);
export const suggestionsLoading = signal(false);
/** Renee's "Done" ticks (on this iPad only, like her walk-in marks). id -> when. */
export const suggestionsDone = signal<Record<string, number>>(loadMap(K_DONE));
export const openSuggestions = computed(() => (suggestionsData.value ?? []).filter((s) => !suggestionsDone.value[s.id]));

export async function loadSuggestions(force = false): Promise<void> {
  if (suggestionsLoading.value || (!force && suggestionsData.value)) return;
  // v1.14.38 (review): the shared Admin-session helper, so Suggestions works inside Admin (Office & settings) too
  const t = adminToken();
  if (!t) {
    suggestionsError.value = 'Admin timed out. Close Admin and open it again.';
    return;
  }
  suggestionsLoading.value = true;
  suggestionsError.value = null;
  try {
    suggestionsData.value = await api.listSuggestions(t);
  } catch (err) {
    suggestionsError.value = err instanceof NetworkError ? "Couldn't reach the server. Check the connection and try again." : "Couldn't load the suggestions.";
  } finally {
    suggestionsLoading.value = false;
  }
}

export function setSuggestionDone(id: string, done: boolean): void {
  const next = { ...suggestionsDone.value };
  if (done) next[id] = Date.now();
  else delete next[id];
  suggestionsDone.value = next;
  saveMap(K_DONE, next);
}
