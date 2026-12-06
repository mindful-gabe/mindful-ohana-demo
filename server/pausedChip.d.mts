export const PAUSE_END_DATE_FIELD: 'fldDemoUgJECQnmHI';
export const PAUSE_ENROLL_FIELDS: readonly string[];
export function validIsoDate(raw: unknown): string | null;
export function pauseInfoForEnrollment(
  today: string,
  opts?: { status?: string | null; pauseStart?: unknown; pauseEnd?: unknown; attendanceDetail?: string | null },
): { paused: boolean; pausedUntil: string | null };
export function enrichRosterPaused<T extends { rows: Array<{ id: string; attendanceDetail?: string | null; paused?: boolean; pausedUntil?: string | null }> }>(
  roster: T,
  records: Array<{ id?: string; fields?: Record<string, unknown> }>,
  opts?: { today?: string; enabled?: boolean },
): T;
export function enrichViewPaused<T extends { row?: { enrollmentId?: string | null; classId?: string; attendanceDetail?: string | null; paused?: boolean; pausedUntil?: string | null }; pauseEndDate?: string | null }>(
  client: { enrollmentPauseRecords?: (ids: string[]) => Promise<Array<{ id: string; fields?: Record<string, unknown> }>> } | null | undefined,
  view: T,
  opts?: { today?: string; enabled?: boolean; log?: (msg: string) => void },
): Promise<T>;
