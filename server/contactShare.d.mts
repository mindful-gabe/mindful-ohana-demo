import type { ContactShareBody, ContactShareCommand, ContactSharePerson, ContactShareRequest } from '../src/api/contactShare';
import type { ProposedMessage } from '../src/state/messages';
export const CONTACT_SHARE_KEY: 'contact-share-v1';
export const CONTACT_SHARE_TTL_MS: number;
export interface ContactShareCoach { r: 'reviewer'; s: string }
export interface ContactShareStudent { studentId: string; firstName: string; photoRef?: string | null; currentlyEnrolled: boolean; placeholder: boolean }
export interface ContactShareGuardian { guardianId: string; name: string | null; phone: string | null; email: string | null; optedOut?: boolean }
export interface ContactShareReply { requestId: string; guardianId: string; decision: 'approved' | 'declined' }
export interface ContactShareDeps {
  env: Record<string, string | undefined>; baseId: string;
  store: { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> };
  /** Cross-worker exclusive lock, held until callback settles. Missing/failed lock must fail closed. */
  withLock<T>(key: string, run: () => Promise<T>): Promise<T>;
  listStudents(): Promise<{ students: ContactShareStudent[]; complete: boolean }>;
  guardiansForStudent(studentId: string): Promise<ContactShareGuardian[]>;
  /** Atomic durable insert-if-absent by message id. Never sends or replaces a reviewed draft. */
  enqueueDrafts(requestId: string, drafts: ProposedMessage[]): Promise<void>;
  /** Trusted read-only reply adapter: authenticates sender, correlates request, rejects ambiguous YES. */
  readGuardianDecision(request: ContactShareRequest): Promise<ContactShareReply | null>;
  /** v1.14.71: slot ids ("guardian-1") -> Guardian record ids. */
  resolveGuardianIds?(studentId: string, ids: string[]): Promise<string[]>;
  /** v1.14.71: the consent-ask drafts for a new request (one per picked guardian). Drafts only; never sent. */
  askDrafts?(request: ContactShareRequest): Promise<ProposedMessage[]>;
  listDrafts?(): Promise<ProposedMessage[]>;
  claimDraft?(id: string, actor: string): Promise<ProposedMessage | null>;
  now?: () => number;
}
export function contactShareEnabled(env?: Record<string, string | undefined>): boolean;
export function createContactShareService(deps: ContactShareDeps): {
  directory(requesterStudentId: string, session: ContactShareCoach | null): Promise<ContactSharePerson[]>;
  createRequest(input: ContactShareCommand, session: ContactShareCoach | null): Promise<ContactShareRequest>;
  getRequest(requestId: string, session: ContactShareCoach | null): Promise<ContactShareRequest>;
  decide(requestId: string, reply: ContactShareReply): Promise<ContactShareRequest>;
  listForStudent(requesterStudentId: string, session: ContactShareCoach | null): Promise<ContactShareRequest[]>;
  checkOpen(session: ContactShareCoach | null, reader: ContactShareDeps['readGuardianDecision']): Promise<{ checked: number; changed: number }>;
};
export function handleContactShare(req: {
  method: string; path: string; body?: unknown; query?: URLSearchParams; coachSession?: ContactShareCoach | null;
}, deps: ContactShareDeps): Promise<{ status: number; body: ContactShareBody }>;
