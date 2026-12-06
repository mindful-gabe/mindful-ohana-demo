import { deviceId } from '../api/http/httpAdapter';
import { gated } from '../api/http/requestGate';
import { deviceSession } from '../state/store';
import type { BillingJob } from '../shared/billingJobs';
import type { AdminSession } from './api';

export interface BillingJobsStatus {
  enabled: boolean;
  writable: boolean;
  dryRun: boolean;
  profile: string;
  webhookConfigured: boolean;
}

export interface BillingJobsListResponse {
  jobs: BillingJob[];
  dryRun: boolean;
  writable: boolean;
}

export interface BillingJobDraftResponse {
  job: BillingJob;
  duplicate: boolean;
}

export interface BillingJobActionResponse {
  job: BillingJob;
  webhookNudged?: boolean;
}

export class BillingJobsActionError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly payload: Record<string, unknown> | null = null,
  ) {
    super(
      typeof payload?.message === 'string' && payload.message
        ? payload.message
        : code || 'Billing job request failed',
    );
    this.name = 'BillingJobsActionError';
  }
}

export function createBillingRequestId(): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `bjreq_${Date.now().toString(36)}_${rand}`;
}

export async function postBillingJobAction<T>(
  path: string,
  body: Record<string, unknown>,
  { coachToken, personalToken }: AdminSession,
): Promise<T> {
  const device = deviceSession.peek();
  if (!device || !coachToken || device.expiresAt <= Date.now()) {
    throw new BillingJobsActionError(401, 'unauthorized');
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${device.token}`,
    'X-Coach-Token': coachToken,
    'X-Mima-Device': deviceId(),
    'Content-Type': 'application/json',
  };
  if (personalToken) headers['X-Reviewer-Token'] = personalToken;

  const response = await gated(() =>
    fetch(`/admin-api/billing-jobs/${path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      cache: 'no-store',
      redirect: 'error',
    }),
  );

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
  throw new BillingJobsActionError(response.status, code, parsed);
}
