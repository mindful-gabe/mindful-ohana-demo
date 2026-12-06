// v1.14.71 (Gabe via Claude Bot): contact share, end to end, on TEST and (with MIMA_CONTACT_SHARE=1) LIVE. Every call needs the
// device session AND a coach's own PIN session (the server checks again). Nothing here sends a text: the server turns the request
// into consent-ask drafts and, after a guardian's own reply SHARE, into release drafts. This module only pulls those drafts into
// this iPad's review queue (taking each one once, so two iPads never both hold it); a coach reads and sends each one by hand.
import { signal } from '@preact/signals';
import { createContactShareClient, type ContactShareCommand, type ContactShareRequest, type ContactShareResponse } from '../api/contactShare';
import { deviceId } from '../api/http/httpAdapter';
import { gated } from '../api/http/requestGate';
import { deviceSession } from './store';
import { reviewerToken } from './review';
import { requirePersonalCoach } from './personal';
import { adoptDraft } from './messages';
import { guardianShareOn } from './guardianShare';

export const shareRequests = signal<ContactShareRequest[]>([]);
export const shareBusy = signal(false);
export const shareError = signal<string | null>(null);

const ERRORS: Record<string, string> = {
  personal_coach_required: 'Sign in with your own coach PIN first.',
  no_reviewer_session: 'Sign in with your own coach PIN first.',
  guardian_has_open_request: 'That guardian already has a share request waiting for an answer. Wait for it (or 72 hours).',
  selected_offering_guardian_required: 'Pick a guardian of this student.',
  ineligible_student: 'Only currently enrolled students can be picked.',
  incomplete_directory: "Couldn't read the whole student list. Try again.",
  contact_share_rate: 'Too many tries. Wait a minute.',
  route: 'Contact sharing is off on this site.',
};
export const shareErrorText = (r: ContactShareResponse) => ERRORS[r.body.error ?? ''] ?? "That didn't work. Check the connection and try again.";

function client() {
  return createContactShareClient(() => {
    const device = deviceSession.peek();
    const personal = reviewerToken();
    return {
      ...(device && device.expiresAt > Date.now() ? { Authorization: `Bearer ${device.token}` } : {}),
      ...(personal ? { 'X-Reviewer-Token': personal } : {}),
      'X-Mima-Device': deviceId(),
    };
  }, ((input: RequestInfo | URL, init?: RequestInit) => gated(() => fetch(input, { ...init, redirect: 'error' }))) as typeof fetch);
}

/** Take every waiting draft into this iPad's review queue (once each). Returns how many were added. */
export async function pullShareDrafts(): Promise<number> {
  if (!guardianShareOn.value || !reviewerToken()) return 0;
  const c = client();
  const r = await c.drafts().catch(() => null);
  if (!r || r.status !== 200) return 0;
  let added = 0;
  for (const d of r.body.drafts ?? []) {
    const got = await c.claimDraft(d.id).catch(() => null);
    if (got?.status === 200 && got.body.draft && adoptDraft(got.body.draft)) added += 1;
  }
  return added;
}

/** Read the guardians' Quo replies for every open request (read only), then pull any new drafts. Called when Messages opens. */
export async function refreshContactShares(): Promise<number> {
  if (!guardianShareOn.value || !reviewerToken()) return 0;
  await client().checkAll().catch(() => null);
  return pullShareDrafts();
}

export async function loadShareRequests(studentId: string): Promise<void> {
  shareRequests.value = [];
  if (!guardianShareOn.value || !reviewerToken()) return;
  const r = await client().listForStudent(studentId).catch(() => null);
  if (r?.status === 200) shareRequests.value = r.body.requests ?? [];
}

/** Send the request (own PIN first). The consent asks then wait in the review queue for a coach to send by hand. */
export async function sendShareRequest(cmd: ContactShareCommand): Promise<ContactShareRequest | null> {
  if (shareBusy.value) return null;
  shareError.value = null;
  const me = await requirePersonalCoach('to start a contact share');
  if (!me) return null;
  shareBusy.value = true;
  try {
    const r = await client().createRequest(cmd);
    if (r.status !== 200 || !r.body.request) {
      shareError.value = shareErrorText(r);
      return null;
    }
    await pullShareDrafts();
    await loadShareRequests(cmd.requesterStudentId);
    return r.body.request;
  } catch {
    shareError.value = 'No wifi: this needs the internet.';
    return null;
  } finally {
    shareBusy.value = false;
  }
}

/** "Check replies" in the share sheet: reads Quo for this request's guardians; an approval makes release drafts (never sent). */
export async function checkShareReplies(studentId: string): Promise<void> {
  if (shareBusy.value) return;
  shareBusy.value = true;
  try {
    await refreshContactShares();
    await loadShareRequests(studentId);
  } finally {
    shareBusy.value = false;
  }
}
