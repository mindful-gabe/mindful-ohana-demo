import { deviceId } from '../api/http/httpAdapter';
import { deviceSession } from '../state/store';
import { busyWait, gated } from '../api/http/requestGate';
import { adminDemo } from '@mima/api-impl';

export class AdminRequestError extends Error {
  constructor(readonly status: number) {
    super('Admin request failed');
  }
}

export interface AdminSession {
  coachToken: string;
  personalToken?: string;
}

/** Pauses before retrying a busy /admin-api read (ms, each spread by +/-25%). Tests may empty it. */
export const ADMIN_BUSY_RETRY_MS: number[] = [1_200, 3_000];

export async function requestAdmin<T>(path: string, { coachToken, personalToken }: AdminSession, options?: {
  signal?: AbortSignal;
}): Promise<T> {
  const device = deviceSession.peek();
  if (!device || !coachToken || device.expiresAt <= Date.now()) {
    throw new AdminRequestError(401);
  }
  if (adminDemo) {
    const result = await adminDemo.readAdminDemo(path, personalToken);
    if (result.status !== 200) throw new AdminRequestError(result.status);
    return result.data as T;
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${device.token}`,
    'X-Coach-Token': coachToken,
    // Gemini review of v1.14.44 (2.1): the same device id as /api/* calls, so the server's per-device brake applies.
    'X-Mima-Device': deviceId(),
  };
  if (personalToken) headers['X-Reviewer-Token'] = personalToken;
  // Gemini review of v1.14.44 (2.1): a busy answer (429 / 503) is retried twice, with a random spread so a screen's parallel
  // reads do not all come back at the same moment; a closed screen (abort) stops the retries.
  for (let attempt = 0; ; attempt++) {
    // v1.14.52 (CALAHR round 4, item 1): through the same request gate as /api/* (a few at a time, paced).
    const response = await gated(() => fetch(`/admin-api/${path}`, {
      method: 'GET',
      headers,
      cache: 'no-store',
      redirect: 'error',
      signal: options?.signal,
    }));
    if (response.ok) return response.json() as Promise<T>;
    const pause = ADMIN_BUSY_RETRY_MS[attempt];
    if (!(response.status === 429 || response.status === 503) || pause === undefined || options?.signal?.aborted) {
      throw new AdminRequestError(response.status);
    }
    await busyWait(Math.round(pause * (0.75 + Math.random() * 0.5)));
    if (options?.signal?.aborted) throw new AdminRequestError(response.status);
  }
}
