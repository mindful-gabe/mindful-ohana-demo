import { deviceId } from '../api/http/httpAdapter';
import { deviceSession } from '../state/store';
import { AdminRequestError, requestAdmin, type AdminSession } from './api';
import { useAdminResource } from './useAdminResource';
import type {
  BreakSignalsReport,
  PauseApplyRequest,
  PauseApplyResponse,
  PausePreviewResponse,
  PauseStudentStatusResponse,
  PauseUndoResponse,
} from './pauseStudentTypes';

export class PauseStudentPostError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export function usePauseStudentStatus(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<PauseStudentStatusResponse>('pause-student/status', session, revision, onUnauthorized);
}

export function usePauseBreakSignals(
  session: AdminSession,
  enabled: boolean,
  onUnauthorized: () => void,
  revision = 0,
) {
  return useAdminResource<BreakSignalsReport>(
    enabled ? 'pause-student/signals' : null,
    session,
    revision,
    onUnauthorized,
    true,
  );
}

export async function fetchPausePreview(
  session: AdminSession,
  params: {
    studentId: string;
    after?: string;
    until?: string;
    enrollmentIds?: string[];
  },
  options?: { signal?: AbortSignal },
): Promise<PausePreviewResponse> {
  const qs = new URLSearchParams({ student: params.studentId });
  if (params.after) qs.set('after', params.after);
  if (params.until) qs.set('until', params.until);
  if (params.enrollmentIds && params.enrollmentIds.length > 0) {
    qs.set('enrollments', params.enrollmentIds.join(','));
  }
  return requestAdmin<PausePreviewResponse>(`pause-student/preview?${qs.toString()}`, session, options);
}

async function postPauseAdmin<T>(
  path: string,
  { coachToken, personalToken }: AdminSession,
  body: Record<string, unknown>,
): Promise<T> {
  const device = deviceSession.peek();
  if (!device || !coachToken || device.expiresAt <= Date.now()) {
    throw new AdminRequestError(401);
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${device.token}`,
    'X-Coach-Token': coachToken,
    'X-Mima-Device': deviceId(),
    'Content-Type': 'application/json',
  };
  if (personalToken) headers['X-Reviewer-Token'] = personalToken;

  const response = await fetch(`/admin-api/${path}`, {
    method: 'POST',
    headers,
    cache: 'no-store',
    redirect: 'error',
    body: JSON.stringify(body),
  });

  let payload: Record<string, unknown> = {};
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    /* ignore */
  }
  if (!response.ok) {
    const code = typeof payload.error === 'string' ? payload.error : 'pause_request_failed';
    const message = typeof payload.message === 'string' ? payload.message : 'Could not save pause.';
    throw new PauseStudentPostError(response.status, code, message, payload);
  }
  return payload as T;
}

export function applyPauseStudent(session: AdminSession, request: PauseApplyRequest): Promise<PauseApplyResponse> {
  return postPauseAdmin<PauseApplyResponse>('pause-student', session, { ...request });
}

export function undoPauseStudent(
  session: AdminSession,
  request: { requestId: string; pin: string },
): Promise<PauseUndoResponse> {
  return postPauseAdmin<PauseUndoResponse>('pause-student/undo', session, { ...request });
}

export function makePauseRequestId(): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `pause-${Date.now().toString(36)}-${rand}`;
}
