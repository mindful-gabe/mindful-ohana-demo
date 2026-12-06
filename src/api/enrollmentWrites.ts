/** P2 contract shared by HTTP and offline UI work. Credentials are transient arguments only. */
export type EnrollmentCommand =
  | { action: 'add'; studentId: string; classId: string; kind: 'enrolled' | 'waitlist'; firstDay: string }
  | { action: 'remove'; enrollmentId: string; lastDay: string; reason: 'schedule' | 'switching' | 'reducing' | 'not-continuing' | 'other' }
  | { action: 'status'; enrollmentId: string; status: 'cancelling' | 'switching' | 'reducing'; lastDay: string }
  | { action: 'pause'; enrollmentId: string; pauseStart: string; pauseEnd: string; holdSpot: boolean }
  | { action: 'enroll'; enrollmentId: string; firstDay: string }
  | { action: 'trial-outcome'; enrollmentId: string; outcome: 'not-continuing' }
  | { action: 'undo'; logId: string };
export interface EnrollmentRecord { id: string; fields: Record<string, unknown> }
export interface EnrollmentClass { id: string; day: string; capacity: number | null }
export interface EnrollmentFullness { count: number; capacity: number | null; available: number | null; overCapacity: boolean; label: string }
export interface EnrollmentLogEntry {
  id: string; actor: string; action: string; at: string; enrollmentId: string | null; classId: string | null;
  before: Record<string, unknown> | null; after: Record<string, unknown>; observedAfter?: Record<string, unknown>;
  created: boolean; result: 'pending' | 'applied' | 'uncertain'; undoOf?: string; undoneBy?: string;
}
export interface EnrollmentWriteResult { ok?: boolean; duplicate?: boolean; entry?: EnrollmentLogEntry; fullness?: EnrollmentFullness | null; error?: string }
export interface EnrollmentWriteResponse { status: number; body: EnrollmentWriteResult }
export interface EnrollmentWriteAdapter {
  write(command: EnrollmentCommand, requestId: string, pin: string): Promise<EnrollmentWriteResponse>;
  log(requestId: string): Promise<EnrollmentWriteResponse>;
}
export function enrollmentCommandRequest(command: EnrollmentCommand, requestId: string, pin: string) {
  const { action, ...fields } = command;
  const enrollmentId = 'enrollmentId' in command ? command.enrollmentId : undefined;
  const body: Record<string, unknown> = { ...fields, requestId, pin };
  // Explicitly omit this route parameter from the wire body without mutating the caller's command.
  const input = Object.fromEntries(Object.entries(body).filter(([key]) => key !== 'enrollmentId'));
  return { path: `/api/enrollments/${enrollmentId ? `${enrollmentId}/` : ''}${action}`, body: input };
}
/** Sessions come from the existing app. This adapter neither signs in nor caches confirmations. */
export function createEnrollmentHttpAdapter(headers: () => Record<string, string>, fetchImpl: typeof fetch = fetch): EnrollmentWriteAdapter {
  async function request(path: string, body?: object): Promise<EnrollmentWriteResponse> {
    const response = await fetchImpl(path, { method: body ? 'POST' : 'GET', cache: 'no-store',
      headers: { ...headers(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json() as EnrollmentWriteResult };
  }
  return {
    write(command, requestId, pin) { const r = enrollmentCommandRequest(command, requestId, pin); return request(r.path, r.body); },
    log(requestId) { return request(`/api/enrollments/log?requestId=${encodeURIComponent(requestId)}`); },
  };
}
