import type { EnrollmentFieldMap } from './enrollmentRules.mjs';
import type { EnrollmentClass, EnrollmentRecord, EnrollmentWriteResult } from '../api/enrollmentWrites';
export interface EnrollmentDataAdapter {
  listEnrollments(): Promise<{ records: EnrollmentRecord[]; complete: boolean }>;
  getEnrollment(id: string): Promise<EnrollmentRecord | null>;
  classRecord(id: string): Promise<EnrollmentClass | null>;
  studentExists(id: string): Promise<boolean>;
  createEnrollment(fields: Record<string, unknown>): Promise<EnrollmentRecord>;
  patchEnrollment(id: string, fields: Record<string, unknown>, options?: { restore?: boolean }): Promise<EnrollmentRecord>;
}
export interface EnrollmentStore { get(key: string): Promise<unknown>; set(key: string, value: unknown): Promise<void> }
export interface EnrollmentRouteInput {
  method: string; path: string; body?: unknown; actor?: { r: string; s?: string } | null; query?: URLSearchParams;
}
export const ENROLL_PATH: RegExp;
export function createEnrollmentWriteEngine(cfg: { enabled: boolean; fields?: EnrollmentFieldMap }, deps: {
  adapter: EnrollmentDataAdapter; store: EnrollmentStore; confirmPin(pin: string, actor: string): Promise<boolean>;
  now?: () => number; today?: () => string;
}): (input: EnrollmentRouteInput) => Promise<[number, EnrollmentWriteResult]>;
