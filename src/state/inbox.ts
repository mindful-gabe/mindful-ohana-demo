// In-app notification inbox (TEST) and, from v1.5.0-dev, the coach approval
// queue for suggested parent texts. Investigation runs in the background so
// the coach can close the Add student dialog; completed drafts show as
// "Message ready for review". Drafts only: Approve marks a draft approved on
// this iPad and NEVER sends (no Quo, SMS, email, or proxy call). Phase 2 would
// hand an approved draft to the proxy, which does any checks and the send.
import { signal } from '@preact/signals';
import {
  runMockMakeupInvestigation,
  type MakeupInvestigationInput,
  type MakeupInvestigationResult,
} from '../domain/makeupInvestigation';
import { runWhyPresentSearch, type WhyPresentInput } from '../domain/whyPresent';
import { randomId } from '../lib/sha256';

export type InboxItemStatus = 'investigating' | 'ready' | 'held' | 'approved' | 'skipped';

/** message-review = make-up investigation; check-in = why absent?; trial-invite = Invite to Join Class. */
export type InboxItemKind = 'message-review' | 'check-in' | 'trial-invite' | 'why-present';

export const KIND_LABEL: Record<InboxItemKind, string> = {
  'message-review': 'Make-up text',
  'check-in': 'Check in (why absent?)',
  'trial-invite': 'Invite to Join Class',
  'why-present': 'Why present?',
};

export interface InboxItem {
  id: string;
  kind: InboxItemKind;
  title: string;
  studentName: string;
  classLabel: string;
  date: string;
  status: InboxItemStatus;
  startedAt: number;
  result: MakeupInvestigationResult | null;
  draftText: string;
  /** TEST note shown after Approve / Skip. (Named sentNote for v1.4 compatibility; nothing is ever sent.) */
  sentNote: string | null;
  /** v1.5: who the draft is for (shown in the queue). */
  guardianName?: string | null;
  rowId?: string | null;
  studentId?: string | null;
  approvedAt?: number | null;
}

export const inboxItems = signal<InboxItem[]>([]);
export const inboxOpen = signal(false);
export const reviewItemId = signal<string | null>(null);
export const confirmCard = signal<{ title: string; body: string } | null>(null);

/** Only "ready" items count on the bell badge. */
export function inboxBadgeCount(items: InboxItem[] = inboxItems.value): number {
  return items.filter((i) => i.status === 'ready').length;
}

export function reviewItem(): InboxItem | null {
  const id = reviewItemId.value;
  return id ? (inboxItems.value.find((i) => i.id === id) ?? null) : null;
}

let investigationDelayMs = 1400;
const timers = new Map<string, ReturnType<typeof setTimeout>>();

/** Test hook: make the mock investigation finish immediately (or slower). */
export function setInvestigationDelay(ms: number) {
  investigationDelayMs = ms;
}

function patch(id: string, upd: Partial<InboxItem>) {
  inboxItems.value = inboxItems.value.map((i) => (i.id === id ? { ...i, ...upd } : i));
}

export function startMakeupInvestigation(input: MakeupInvestigationInput): string {
  const id = randomId('inv');
  const item: InboxItem = {
    id,
    kind: 'message-review',
    title: 'Investigating make-up…',
    studentName: input.studentName.trim() || 'this student',
    classLabel: input.classLabel,
    date: input.date,
    status: 'investigating',
    startedAt: Date.now(),
    result: null,
    draftText: '',
    sentNote: null,
  };
  inboxItems.value = [item, ...inboxItems.value];
  const t = setTimeout(() => {
    timers.delete(id);
    const result = runMockMakeupInvestigation(input);
    patch(id, {
      status: 'ready',
      title: 'Message ready for review',
      result,
      draftText: result.draftText,
    });
  }, investigationDelayMs);
  timers.set(id, t);
  return id;
}

/**
 * v1.6.0: Why Present? Runs the texts/email checks in the background (same pattern as the
 * make-up investigation), then opens the findings + proposed guardian text. Never sends.
 */
export function startWhyPresentSearch(input: WhyPresentInput, opts: { connected: boolean; guardianName?: string | null; rowId?: string | null }): string {
  const id = randomId('wp');
  const item: InboxItem = {
    id,
    kind: 'why-present',
    title: 'Searching texts and email…',
    studentName: input.studentName.trim() || 'this student',
    classLabel: input.classLabel,
    date: input.date,
    status: 'investigating',
    startedAt: Date.now(),
    result: null,
    draftText: '',
    sentNote: null,
    guardianName: opts.guardianName ?? input.guardianName ?? null,
    rowId: opts.rowId ?? null,
    studentId: input.studentId ?? null,
  };
  inboxItems.value = [item, ...inboxItems.value];
  reviewItemId.value = id;
  const t = setTimeout(() => {
    timers.delete(id);
    const result = runWhyPresentSearch(input, { connected: opts.connected });
    patch(id, { status: 'ready', title: 'Why present?: ready for review', result, draftText: result.draftText });
  }, opts.connected ? investigationDelayMs : 0);
  timers.set(id, t);
  return id;
}

export function updateDraft(id: string, text: string) {
  patch(id, { draftText: text });
}

export function holdMessage(id: string) {
  patch(id, { status: 'held', title: 'Held for later' });
  if (reviewItemId.value === id) reviewItemId.value = null;
}

export const APPROVED_NOTE = 'TEST: approved only. No text was sent; the draft was only marked approved on this iPad.';

/** v1.5: add a ready-to-approve draft to the queue (Check in, Trial invite). Never sends. */
export function addDraft(d: {
  kind: Exclude<InboxItemKind, 'message-review'>;
  title?: string;
  studentName: string;
  classLabel: string;
  date: string;
  draftText: string;
  guardianName?: string | null;
  rowId?: string | null;
  studentId?: string | null;
}): string {
  const id = randomId('drf');
  const item: InboxItem = {
    id,
    kind: d.kind,
    title: d.title ?? `${KIND_LABEL[d.kind]}: ready for approval`,
    studentName: d.studentName.trim() || 'this student',
    classLabel: d.classLabel,
    date: d.date,
    status: 'ready',
    startedAt: Date.now(),
    result: null,
    draftText: d.draftText,
    sentNote: null,
    guardianName: d.guardianName ?? null,
    rowId: d.rowId ?? null,
    studentId: d.studentId ?? null,
    approvedAt: null,
  };
  inboxItems.value = [item, ...inboxItems.value];
  return id;
}

/**
 * TEST only — marks the draft approved. It never sends: no Quo/SMS/email and no
 * proxy call happen here or anywhere in the queue (v15.approveSends is false).
 */
export function approveDraft(id: string) {
  const item = inboxItems.value.find((i) => i.id === id);
  if (!item || item.status === 'investigating') return;
  patch(id, {
    status: 'approved',
    title: 'Approved (TEST · not sent)',
    sentNote: APPROVED_NOTE,
    approvedAt: Date.now(),
  });
}

/** Skip: nothing is sent; the draft stays in the list as skipped. */
export function skipDraft(id: string) {
  const item = inboxItems.value.find((i) => i.id === id);
  if (!item || item.status === 'investigating') return;
  patch(id, { status: 'skipped', title: 'Skipped (not sent)', sentNote: 'Skipped. Nothing was sent.' });
  if (reviewItemId.value === id) reviewItemId.value = null;
}

/** v1.4 name kept for compatibility. From v1.5 it only approves; it never sends. */
export function sendMessage(id: string) {
  approveDraft(id);
}

/** Drafts waiting for the coach (the bell badge). */
export function pendingApprovals(items: InboxItem[] = inboxItems.value): InboxItem[] {
  return items.filter((i) => i.status === 'ready');
}

export function openReview(id: string) {
  reviewItemId.value = id;
  inboxOpen.value = false;
}

export function closeReview() {
  reviewItemId.value = null;
}

export function showAdminReviewConfirm() {
  confirmCard.value = {
    title: 'Suggested for admin review.',
    body: 'No enrollment was created.',
  };
}

export function dismissConfirmCard() {
  confirmCard.value = null;
}

/** Clear in-flight timers (tests). */
export function resetInbox() {
  for (const t of timers.values()) clearTimeout(t);
  timers.clear();
  inboxItems.value = [];
  inboxOpen.value = false;
  reviewItemId.value = null;
  confirmCard.value = null;
}
