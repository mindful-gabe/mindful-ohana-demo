import { deviceId } from '../api/http/httpAdapter';
import { gated } from '../api/http/requestGate';
import { deviceSession } from '../state/store';
import type { EnrollmentFullness, EnrollmentLogEntry } from '../api/enrollmentWrites';
import type { AdminSession } from './api';

export type AdminEnrollmentActionCommand =
  | { action: 'add'; studentId: string; classId: string; kind: 'enrolled' | 'waitlist'; firstDay: string }
  | { action: 'enroll'; enrollmentId: string; firstDay: string }
  | { action: 'pause'; enrollmentId: string; pauseStart: string; pauseEnd: string; holdSpot: boolean }
  | { action: 'remove'; enrollmentId: string; lastDay: string; reason: 'schedule' | 'switching' | 'reducing' | 'not-continuing' | 'other' }
  | { action: 'status'; enrollmentId: string; status: 'cancelling' | 'switching' | 'reducing'; lastDay: string }
  | { action: 'trial-outcome'; enrollmentId: string; outcome: 'not-continuing' }
  | { action: 'move'; enrollmentId: string; targetClassId: string; lastDay: string; firstDay: string }
  | { action: 'undo'; logId: string };

export interface AdminEnrollmentWriteResult {
  ok?: boolean;
  duplicate?: boolean;
  entry?: EnrollmentLogEntry;
  fromEntry?: EnrollmentLogEntry;
  fullness?: EnrollmentFullness | null;
  fromFullness?: EnrollmentFullness | null;
  error?: string;
}

export interface AdminEnrollmentWriteResponse {
  status: number;
  body: AdminEnrollmentWriteResult;
}

export function createActionRequestId(prefix = 'enr'): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  const rand = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function adminEnrollmentActionRequest(
  command: AdminEnrollmentActionCommand,
  requestId: string,
  pin: string,
): { path: string; body: Record<string, unknown> } {
  const { action, ...rest } = command;
  const enrollmentId = 'enrollmentId' in command ? command.enrollmentId : undefined;
  const payload = Object.fromEntries(
    Object.entries({ ...rest, requestId, pin }).filter(([key]) => key !== 'enrollmentId'),
  );
  return {
    path: `enrollment-actions/${enrollmentId ? `${enrollmentId}/` : ''}${action}`,
    body: payload,
  };
}

export async function postAdminEnrollmentAction(
  command: AdminEnrollmentActionCommand,
  requestId: string,
  pin: string,
  { coachToken, personalToken }: AdminSession,
): Promise<AdminEnrollmentWriteResponse> {
  const device = deviceSession.peek();
  if (!device || !coachToken || device.expiresAt <= Date.now()) {
    return { status: 401, body: { error: 'session_expired' } };
  }
  const headers: Record<string, string> = {
    Authorization: `Bearer ${device.token}`,
    'X-Coach-Token': coachToken,
    'X-Mima-Device': deviceId(),
    'Content-Type': 'application/json',
  };
  if (personalToken) headers['X-Reviewer-Token'] = personalToken;
  const req = adminEnrollmentActionRequest(command, requestId, pin);
  const response = await gated(() =>
    fetch(`/admin-api/${req.path}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(req.body),
      cache: 'no-store',
      redirect: 'error',
    }),
  );
  let body: AdminEnrollmentWriteResult;
  try {
    body = (await response.json()) as AdminEnrollmentWriteResult;
  } catch {
    body = { error: 'enrollment_unavailable' };
  }
  return { status: response.status, body };
}
