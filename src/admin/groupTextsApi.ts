import { deviceId } from '../api/http/httpAdapter';
import { gated } from '../api/http/requestGate';
import { deviceSession } from '../state/store';
import type { AdminSession } from './api';

export class GroupTextsActionError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly payload: Record<string, unknown> | null = null,
  ) {
    super(code || 'Request failed');
    this.name = 'GroupTextsActionError';
  }
}

/**
 * Submits JSON actions to `/admin-api/group-texts/*` only (save, approve, dry-run).
 * Never contacts any external messaging transport or Airtable write route.
 */
export async function submitGroupTextsAction<T>(
  action: 'save' | 'approve' | 'dry-run',
  body: Record<string, unknown>,
  { coachToken, personalToken }: AdminSession,
): Promise<T> {
  const device = deviceSession.peek();
  if (!device || !coachToken || device.expiresAt <= Date.now()) {
    throw new GroupTextsActionError(401, 'unauthorized');
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${device.token}`,
    'X-Coach-Token': coachToken,
    'X-Mima-Device': deviceId(),
    'Content-Type': 'application/json',
  };
  if (personalToken) headers['X-Reviewer-Token'] = personalToken;

  const response = await gated(() => fetch(`/admin-api/group-texts/${action}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
  }));

  let parsed: Record<string, unknown> | null = null;
  try {
    const data = await response.json();
    if (data && typeof data === 'object' && !Array.isArray(data)) {
      parsed = data as Record<string, unknown>;
    }
  } catch {
    parsed = null;
  }

  if (response.ok) return (parsed ?? {}) as T;
  const code = typeof parsed?.error === 'string' ? parsed.error : 'admin_request_failed';
  throw new GroupTextsActionError(response.status, code, parsed);
}
