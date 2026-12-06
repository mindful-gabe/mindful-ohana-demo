import type { InboxThread, InboxEntry, InboxLink, InboxContact, InboxDetail, InboxBadge } from '../src/api/officeInbox';
export interface InboxBlobStore {
  get(key: string, options: { type: 'json' }): Promise<any>;
  getWithMetadata?(key: string, options: { type: 'json' }): Promise<{ data: any; etag: string } | null>;
  set?(key: string, value: string, options?: { onlyIfMatch?: string; onlyIfNew?: boolean }): Promise<any>;
  setJSON?(key: string, value: any, options?: { onlyIfMatch?: string; onlyIfNew?: boolean }): Promise<any>;
  list(options: { prefix: string; cursor?: string }): Promise<{ blobs: { key: string }[]; cursor?: string }>;
}
export const OFFICE_INBOX_STORE: string;
export const OFFICE_INBOX_STORE_OPTIONS: { readonly name: string; readonly consistency: 'strong' };
export function inboxId(ms?: number): string;
export class InboxError extends Error { code: string; status: number; constructor(code: string, status?: number) }
export interface OfficeInboxRepository {
  threadsEnsureTeam(): Promise<InboxThread>;
  threadsList(reader?: string): Promise<InboxThread[]>;
  threadsGet(id: string): Promise<InboxThread>;
  threadsDetail(id: string, since?: string | null): Promise<InboxDetail>;
  threadsInsert(data: Partial<InboxThread>, actor: string, id?: string): Promise<InboxThread>;
  threadsUpdate(id: string, patch: Partial<InboxThread>, actor: string): Promise<InboxThread>;
  entriesList(threadId: string): Promise<InboxEntry[]>;
  entriesGet(threadId: string, entryId: string): Promise<InboxEntry>;
  entriesInsert(threadId: string, data: Partial<InboxEntry> & { links?: InboxLink[] }, actor: string, id?: string): Promise<InboxEntry>;
  entriesRevise(threadId: string, entryId: string, patch: Partial<InboxEntry>, actor: string, key: string, revisionId?: string): Promise<InboxEntry>;
  contactsInsert(data: Partial<InboxContact>, actor: string, id?: string): Promise<InboxContact>;
  contactsList(q?: string): Promise<InboxContact[]>;
  readsUpsert(threadId: string, reader: string): Promise<{ threadId: string; reader: string; lastReadAt: string }>;
  badgeCount(reader: string): Promise<InboxBadge>;
  auditInsert(actor: string, action: string, target: string, before: unknown, after: unknown): Promise<unknown>;
  idempotencyRun<T extends object>(actor: string, key: string, operation: string, work: (id: string) => Promise<T>): Promise<T & { duplicate: boolean }>;
}
export function createOfficeInboxStore(store: InboxBlobStore, options?: { now?: () => number; baseId?: string | null }): OfficeInboxRepository;
