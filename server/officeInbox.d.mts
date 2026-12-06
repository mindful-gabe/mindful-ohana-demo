import type { InboxBlobStore, OfficeInboxRepository } from './officeInboxStore.mjs';
import type { InboxLink } from '../src/api/officeInbox';
export interface OfficeInboxContext {
  cfg: { baseId: string }; env?: Record<string, string | undefined>; store?: InboxBlobStore; repo?: OfficeInboxRepository;
  now?: () => number;
  verifySession?: (token: string) => { r: string; s?: string } | null | Promise<{ r: string; s?: string } | null>;
  isRevoked?: (session: { r: string; s?: string }) => boolean | Promise<boolean>;
  ipAllow?: (key: string, limit: number, windowMs: number) => boolean;
  notifications?: { put(staffKey: string, item: { id: string; type: string; text: string; threadId: string }): Promise<unknown> };
  resolveLink?: (link: InboxLink) => Promise<{ label: string; baseId?: string } | null>;
  headers?: Record<string, string>; log?: (line: string) => void;
}
export function officeInboxEnabled(env?: Record<string, string | undefined>): boolean;
export function maskInboxPhones(value: unknown): string;
export function createInboxLimiter(now?: () => number): (key: string, limit: number, windowMs?: number) => boolean;
export function createOfficeInboxRoutes(ctx: OfficeInboxContext): (req: Request, path?: string, method?: string) => Promise<Response | null>;
