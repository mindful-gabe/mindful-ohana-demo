import { deviceSession } from '../state/store';
import { deviceId } from './http/httpAdapter';
import { gated } from './http/requestGate';
import type { AdminSession } from '../admin/api';

export type InboxPerson = 'gabe' | 'renee' | 'bot';
export type InboxUrgency = 'critical' | 'today' | 'week' | 'later';
export interface InboxLink {
  id?: string; threadId?: string; entryId?: string;
  type: 'student' | 'enrollment' | 'guardian' | 'comm_record' | 'inbox_entry' | 'notion' | 'url';
  ref: string; baseId?: string | null; studentId?: string; label: string; notFound?: boolean;
}
export interface InboxThread {
  id: string; kind: 'team' | 'item'; title: string; pinned: boolean; status: 'open' | 'done';
  contactId?: string; urgency?: InboxUrgency | null; priority?: 'urgent' | 'financial' | 'normal' | 'none' | null;
  actionNeeded?: string | null; actionBy?: InboxPerson | null; actionDue?: string | null;
  createdAt: string; createdBy: string; lastEntryAt: string; hidden: boolean; source: 'app' | 'bot' | 'notion';
  updateId?: string; updatedAt?: string;
  preview?: string; lastAuthor?: string; onBehalfOf?: 'gabe' | 'renee'; unread?: boolean; draftCount?: number;
}
export interface InboxEntry {
  id: string; threadId: string; author: string; kind: string; body: string; channel?: string;
  draftReply?: string; onBehalfOf?: 'gabe' | 'renee'; approvedBy?: string; approvedAt?: string;
  sentMarkedBy?: string; sentMarkedAt?: string; amountCents?: number; reference?: string;
  externalUrl?: string; supplementaryActions?: string; occurredAt: string; createdAt: string;
  idempotencyKey: string; supersedesId?: string; hidden: boolean;
}
export interface InboxContact {
  id: string; name: string; phone?: string; email?: string; students?: string; type?: string; status?: string;
  source?: string; airtableGuardianId?: string; airtableStudentIds?: string[]; notes?: string; notionPageUrl?: string;
}
export interface InboxDetail { thread: InboxThread; entries: InboxEntry[]; links: InboxLink[]; contact: InboxContact | null }
export interface InboxList { threads: InboxThread[]; reader?: string }
export interface InboxBadge { unread: number; assigned: number; total: number }
export type InboxPatch = Partial<Pick<InboxThread, 'status' | 'urgency' | 'priority' | 'actionNeeded' | 'actionBy' | 'actionDue'>>;
export interface InboxEntryInput {
  kind: string; body: string; links?: InboxLink[]; draftReply?: string; onBehalfOf?: 'gabe' | 'renee';
  idempotencyKey?: string; channel?: string; supersedesId?: string;
}
export interface InboxStudent {
  id: string; name: string;
  enrollments?: { id: string; label: string }[];
  recentEntries?: { id: string; label: string; threadId?: string }[];
}
export class OfficeInboxError extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}
export const officeInboxKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
export type OfficeInboxClient = ReturnType<typeof createOfficeInboxClient>;
export function createOfficeInboxClient(session: AdminSession) {
  async function call<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
    const device = deviceSession.peek();
    if (!device || device.expiresAt <= Date.now() || !session.personalToken || !session.coachToken) throw new OfficeInboxError(401, 'no_admin_session');
    const response = await gated(() => fetch(`/api/office-inbox${path}`, {
      method, cache: 'no-store', redirect: 'error', headers: {
        Authorization: `Bearer ${device.token}`, 'X-Coach-Token': session.coachToken,
        'X-Reviewer-Token': session.personalToken!, 'X-Mima-Device': deviceId(),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }));
    if (!response.ok) {
      const result = await response.json().catch(() => ({})) as { error?: string };
      throw new OfficeInboxError(response.status, result.error || 'request_failed');
    }
    return response.json() as Promise<T>;
  }
  const threadPath = (id: string) => `/threads/${encodeURIComponent(id)}`;
  return {
    status: () => call<{ enabled: true; baseId: string }>('/status'),
    list: () => call<InboxList>('/threads'),
    detail: (id: string) => call<InboxDetail>(threadPath(id)),
    badge: () => call<InboxBadge>('/badge'),
    contacts: (q = '') => call<{ contacts: InboxContact[] }>(`/contacts?q=${encodeURIComponent(q)}`),
    createContact: (contact: Omit<InboxContact, 'id'>, idempotencyKey = officeInboxKey()) => call<{ contact: InboxContact }>('/contacts', 'POST', { ...contact, idempotencyKey }),
    createItem: (input: InboxPatch & { title: string; contactId?: string; entry?: InboxEntryInput }, idempotencyKey = officeInboxKey()) =>
      call<{ thread: InboxThread }>('/threads', 'POST', { ...input, idempotencyKey }),
    append: (id: string, entry: InboxEntryInput) => call<{ entry: InboxEntry }>(`${threadPath(id)}/entries`, 'POST', { ...entry, idempotencyKey: entry.idempotencyKey || officeInboxKey() }),
    patch: (id: string, patch: InboxPatch) => call<{ thread: InboxThread }>(threadPath(id), 'PATCH', patch),
    markRead: (id: string) => call<unknown>(`${threadPath(id)}/read`, 'POST', {}),
    hideThread: (id: string) => call<unknown>(`${threadPath(id)}/hide`, 'POST', {}),
    entryAction: (id: string, entryId: string, action: 'approve' | 'mark-sent' | 'hide', idempotencyKey = `entry:${action}:${id}:${entryId}`) =>
      call<{ entry: InboxEntry }>(`${threadPath(id)}/entries/${encodeURIComponent(entryId)}/${action}`, 'POST', { idempotencyKey }),
  };
}
