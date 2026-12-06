import type { ContactShareDeps } from './contactShare.mjs';
export const CONTACT_SHARE_STORE_OPTIONS: { readonly name: string; readonly consistency: 'strong' };
export const CONTACT_SHARE_LOCK_MS: number;
export class ContactShareStoreError extends Error {}
export interface RawCasBlobs {
  getWithMetadata(key: string, opts?: { type: 'json' }): Promise<{ data: unknown; etag?: string | null } | null>;
  setJSON(key: string, value: unknown, opts?: { onlyIfNew?: boolean; onlyIfMatch?: string }): Promise<{ modified?: boolean } | void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix?: string; cursor?: string }): Promise<{ blobs?: { key: string }[]; cursor?: string }>;
}
export function createContactShareBlobs(raw: RawCasBlobs | null, opts?: { now?: () => number; sleepFn?: (ms: number) => Promise<void> }): {
  get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void>; insertIfAbsent(key: string, value: unknown): Promise<boolean>;
  list(prefix: string): Promise<string[]>; withLock<T>(key: string, run: () => Promise<T>): Promise<T>;
};
export function createMemoryCasBlobs(): RawCasBlobs & { get(key: string): Promise<unknown> };
export function shareCode(requestId: string): string;
export function classifyShareReply(text: string, code: string): 'approved' | 'declined' | null;
export function consentAskText(input: { guardianName: string | null; studentFirst: string; friendFirsts: string[]; code: string }): string;
export function createContactShareDeps(input: Record<string, unknown>): ContactShareDeps & Required<Pick<ContactShareDeps, 'resolveGuardianIds' | 'askDrafts' | 'listDrafts' | 'claimDraft'>>;
