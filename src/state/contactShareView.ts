// Nov 27, 2026: Item 3 (MIMA_CONTACT_SHARE_VIEW + MIMA_CONTACT_SHARE) — client state and
// 5-minute per-student coach PIN unlock (matching unlockStudentPhoto's pinFirst pattern).
import { computed, signal } from '@preact/signals';
import { createContactShareViewClient, type ContactShareViewResponse } from '../api/contactShareView';
import { deviceId } from '../api/http/httpAdapter';
import { gated } from '../api/http/requestGate';
import { officeStatus } from './office';
import { reviewerSession } from './review';
import { deviceSession, elevation, requestPin } from './store';

/** Requires BOTH MIMA_CONTACT_SHARE and MIMA_CONTACT_SHARE_VIEW on. Missing status fails closed. */
export const contactShareViewOn = computed(
  () => officeStatus.value?.contactShare === true && officeStatus.value?.contactShareView === true,
);

/** 5-minute per-student unlock (same duration and isolation rules as PHOTO_UNLOCK_MS). */
export const SHARED_VIEW_UNLOCK_MS = 5 * 60_000;
export const sharedViewUnlock = signal<{ studentId: string; token: string; until: number } | null>(null);

export function clearSharedViewUnlock() {
  sharedViewUnlock.value = null;
}

/** Active coach token for viewing details of `studentId` (Coach Mode session, or 5-minute unlock for this student). */
export function sharedViewCoachToken(studentId: string, now = Date.now()): string | null {
  const e = elevation.value;
  if (e && e.expiresAt > now && e.role !== 'device') return e.token;
  const u = sharedViewUnlock.value;
  if (u && u.studentId === studentId && u.until > now) return u.token;
  return null;
}

/**
 * Ask for a coach PIN to unlock shared contact details for THIS student for 5 minutes.
 * Preserves Student Mode (does not leave Coach Mode or personal coach sessions elevated).
 */
export async function unlockSharedWithYou(studentId: string): Promise<string | null> {
  const existing = sharedViewCoachToken(studentId);
  if (existing) return existing;
  const prevElevation = elevation.value;
  const prevReviewer = reviewerSession.value;
  try {
    const s = await requestPin('coach', 'Viewing shared contact details needs a coach PIN.', { fresh: true });
    if (!s || s.role === 'device') return null;
    sharedViewUnlock.value = { studentId, token: s.token, until: Date.now() + SHARED_VIEW_UNLOCK_MS };
    return s.token;
  } finally {
    elevation.value = prevElevation;
    reviewerSession.value = prevReviewer;
  }
}

export async function fetchSharedWithYou(
  studentId: string,
  coachToken: string | null = null,
): Promise<ContactShareViewResponse> {
  const client = createContactShareViewClient(
    () => {
      const device = deviceSession.peek();
      return {
        ...(device && device.expiresAt > Date.now() ? { Authorization: `Bearer ${device.token}` } : {}),
        ...(coachToken ? { 'X-Coach-Token': coachToken } : {}),
        'X-Mima-Device': deviceId(),
      };
    },
    ((input: RequestInfo | URL, init?: RequestInit) => gated(() => fetch(input, { ...init, redirect: 'error' }))) as typeof fetch,
  );
  return client.list(studentId, Boolean(coachToken));
}
