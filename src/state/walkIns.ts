// v1.9.6: Office › "Added by hand" state. One READ (admin session). Renee's marks (Reviewed / Follow up /
// Dismiss) stay on THIS iPad (localStorage), like her other Office marks. "Follow up" also adds one of her own
// Requests (on this iPad). Nothing writes to Airtable and nothing is texted from here.
import { computed, signal } from '@preact/signals';
import { api, ApiError, NetworkError, type OfficeWalkIns } from '../api';
import { newRequest, officeStatus } from './office';
import { buildWalkInCards, requestDetailsFor, type WalkInCard } from '../domain/walkIns';

export type WalkInMarkStatus = 'reviewed' | 'followup' | 'dismissed';
export interface WalkInMark {
  status: WalkInMarkStatus;
  at: string;
  requestId?: string;
}
const K_MARKS = 'mima.v196.office.walkins';
const load = (): Record<string, WalkInMark> => {
  try {
    const v = globalThis.localStorage?.getItem(K_MARKS);
    return v ? (JSON.parse(v) as Record<string, WalkInMark>) : {};
  } catch {
    return {};
  }
};

export const walkInsData = signal<OfficeWalkIns | null>(null);
export const walkInsError = signal<string | null>(null);
export const walkInsLoading = signal(false);
export const walkInMarks = signal<Record<string, WalkInMark>>(load());
export const walkInsShowDone = signal(false);

export const walkInsOn = () => !!officeStatus.value?.walkIns;

// v1.14.36 (item 8): the shared Admin-session helper (Admin elevation, or Office unlocked inside Admin)
import { adminToken } from './adminSession';

export async function loadWalkIns(force = false): Promise<void> {
  if (walkInsLoading.value || (!force && walkInsData.value)) return;
  const t = adminToken();
  if (!t) {
    walkInsError.value = 'Admin timed out. Close Admin and open it again.';
    return;
  }
  walkInsLoading.value = true;
  walkInsError.value = null;
  try {
    walkInsData.value = await api.getOfficeWalkIns(t);
  } catch (e) {
    walkInsError.value = e instanceof NetworkError ? "Couldn't reach Airtable. Check the connection and try again." : e instanceof ApiError ? e.message : "Couldn't load the rows added by hand.";
  } finally {
    walkInsLoading.value = false;
  }
}

export const walkInCards = computed<WalkInCard[]>(() => (walkInsData.value ? buildWalkInCards(walkInsData.value) : []));
/** Cards Renee hasn't marked yet. */
export const openWalkIns = computed(() => walkInCards.value.filter((c) => !walkInMarks.value[c.key]));
export const followupWalkIns = computed(() => walkInCards.value.filter((c) => walkInMarks.value[c.key]?.status === 'followup'));
export const doneWalkIns = computed(() => walkInCards.value.filter((c) => {
  const m = walkInMarks.value[c.key];
  return m && m.status !== 'followup';
}));

function setMarks(v: Record<string, WalkInMark>) {
  walkInMarks.value = v;
  try {
    globalThis.localStorage?.setItem(K_MARKS, JSON.stringify(v));
  } catch {
    /* private mode: memory only */
  }
}

export function markWalkIn(card: WalkInCard, status: WalkInMarkStatus): void {
  const prev = walkInMarks.value[card.key];
  let requestId = prev?.requestId;
  if (status === 'followup' && !requestId) {
    requestId = newRequest({ type: 'other', studentName: card.name, studentId: card.studentId, details: requestDetailsFor(card) }).id;
  }
  setMarks({ ...walkInMarks.value, [card.key]: { status, at: new Date().toISOString(), ...(requestId ? { requestId } : {}) } });
}

export function unmarkWalkIn(key: string): void {
  const next = { ...walkInMarks.value };
  delete next[key];
  setMarks(next);
}
