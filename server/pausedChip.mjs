// Nov 27, 2026: Item 1 (MIMA_PAUSED_CHIP) — enrich roster rows and Student/Coach details with
// current-class pause status from existing pause fields (Current_Attendances.pause_end_date,
// attendance_detail, and Enrollments status/pauseStart/pauseEnd). Read only; never exposes
// pause reason text or start date; never changes any attendance % or fullness math.
import { ENROLL_FIELDS } from './enrollmentRules.mjs';
import { ENR, isRecId, linkIds } from './mapping.mjs';

/** Existing Current_Attendances.pause_end_date field (see rollingAttendance.mjs). */
export const PAUSE_END_DATE_FIELD = 'fldDemoUgJECQnmHI';

export const PAUSE_ENROLL_FIELDS = Object.freeze([
  ENR.classLink,
  ENR.status,
  ENROLL_FIELDS.pauseStart,
  ENROLL_FIELDS.pauseEnd,
]);

const textOf = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x == null) return null;
  return typeof x === 'object' ? String(x.name ?? '') : String(x);
};

export function validIsoDate(raw) {
  const s = textOf(raw)?.trim().slice(0, 10) ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || s.startsWith('0000-')) return null;
  const ms = Date.parse(`${s}T12:00:00Z`);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === s ? s : null;
}

/**
 * Determine if this class's enrollment is currently paused on `today` (YYYY-MM-DD, HST),
 * matching the repo's `isCurrentlyPaused` rule:
 *   - status or attendanceDetail contains "paused" (case-insensitive), OR
 *   - both pauseStart and pauseEnd are present and pauseStart <= today <= pauseEnd, OR
 *   - pauseEnd >= today when no pauseStart is set.
 * Returns { paused, pausedUntil } where pausedUntil is only set when paused && end >= today.
 */
export function pauseInfoForEnrollment(today, { status = null, pauseStart = null, pauseEnd = null, attendanceDetail = null } = {}) {
  const start = validIsoDate(pauseStart);
  const end = validIsoDate(pauseEnd);
  const statusPaused = (!!status && /paused/i.test(String(status))) || (!!attendanceDetail && /paused/i.test(String(attendanceDetail)));
  const inRange = !!start && !!end && start <= today && today <= end;
  const endOnlyPaused = !start && !!end && end >= today;
  const paused = statusPaused || inRange || endOnlyPaused;
  if (!paused) return { paused: false, pausedUntil: null };
  return { paused: true, pausedUntil: end && end >= today ? end : null };
}

/**
 * Enrich roster rows from the already-fetched Current_Attendances records (zero extra Airtable requests).
 * Uses Current_Attendances.pause_end_date (fldDemoUgJECQnmHI) and attendance_detail.
 * When `enabled` is false, returns `roster` untouched.
 */
export function enrichRosterPaused(roster, records, { today, enabled = false } = {}) {
  if (!enabled || !roster || !Array.isArray(roster.rows) || !today) return roster;
  const recById = new Map();
  for (const rec of records || []) if (rec?.id) recById.set(rec.id, rec);
  for (const row of roster.rows) {
    const rec = recById.get(row.id);
    const info = pauseInfoForEnrollment(today, {
      pauseEnd: rec?.fields?.[PAUSE_END_DATE_FIELD] ?? null,
      attendanceDetail: row.attendanceDetail,
    });
    if (info.paused) {
      row.paused = true;
      row.pausedUntil = info.pausedUntil;
    }
  }
  return roster;
}

/**
 * Enrich Student/Coach detail view row from THIS class's Enrollments pause start/end + status.
 * When `enabled` is false, returns `view` untouched without reading Airtable.
 * Degrades gracefully on read errors.
 */
export async function enrichViewPaused(client, view, { today, enabled = false, log = () => {} } = {}) {
  if (!enabled || !view?.row || !today) return view;
  const row = view.row;
  let enr = null;
  if (isRecId(row.enrollmentId) && typeof client?.enrollmentPauseRecords === 'function') {
    try {
      const recs = await client.enrollmentPauseRecords([row.enrollmentId]);
      enr = (recs || []).find((r) => r?.id === row.enrollmentId) ?? null;
    } catch {
      log('paused_enrollment_read_failed');
    }
  }
  const f = enr?.fields || {};
  const enrClasses = linkIds(f[ENR.classLink]);
  const sameClass = !enr || !enrClasses.length || !row.classId || enrClasses.includes(row.classId);
  const info = pauseInfoForEnrollment(today, {
    status: sameClass ? textOf(f[ENR.status]) : null,
    pauseStart: sameClass ? f[ENROLL_FIELDS.pauseStart] : null,
    pauseEnd: sameClass ? (f[ENROLL_FIELDS.pauseEnd] ?? view.pauseEndDate ?? null) : (view.pauseEndDate ?? null),
    attendanceDetail: row.attendanceDetail,
  });
  if (info.paused) {
    row.paused = true;
    row.pausedUntil = info.pausedUntil;
  }
  return view;
}
