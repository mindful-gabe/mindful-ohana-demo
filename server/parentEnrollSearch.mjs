// Nov 27, 2026: Item 2 (MIMA_PARENT_ENROLL_SEARCH) — Add student picker also finds anyone who
// has a CURRENT enrollment whose status is "Parent Enrollment" (dates inclusive), computed
// server-side from the Enrollments table the server already reads. Read only, no schema changes.
import { ENROLL_FIELDS } from './enrollmentRules.mjs';
import { ENR, SF, isRecId, linkIds, rankStudentPicks, studentSearchFormula, studentToPick } from './mapping.mjs';
import { validIsoDate } from './pausedChip.mjs';

export const PARENT_ENROLLMENT_STATUS = 'Parent Enrollment';
export const PARENT_ENROLL_FIELDS = Object.freeze([
  ENROLL_FIELDS.student,
  ENR.status,
  ENR.firstDay,
  ENR.lastDay,
]);

const textOf = (v) => {
  const x = Array.isArray(v) ? v[0] : v;
  if (x == null) return '';
  return typeof x === 'object' ? String(x.name ?? '').trim() : String(x).trim();
};

/**
 * True when an Enrollments record's status is "Parent Enrollment" and it is CURRENT on `today`
 * (first_day_of_class <= today when set; last_day_of_class >= today when set — dates inclusive).
 */
export function isCurrentParentEnrollment(fields, today) {
  if (!fields || !today) return false;
  const status = textOf(fields[ENR.status]);
  if (!/^parent enrollment$/i.test(status)) return false;
  const first = validIsoDate(fields[ENR.firstDay]);
  const last = validIsoDate(fields[ENR.lastDay]);
  if (first && first > today) return false;
  if (last && last < today) return false;
  return true;
}

/** Collect all Student record IDs that have at least one current "Parent Enrollment" enrollment. */
export function currentParentEnrollmentStudentIds(enrollmentRecords, today) {
  const ids = new Set();
  for (const rec of enrollmentRecords || []) {
    if (!isCurrentParentEnrollment(rec?.fields, today)) continue;
    for (const sid of linkIds(rec.fields?.[ENROLL_FIELDS.student])) {
      if (isRecId(sid)) ids.add(sid);
    }
  }
  return ids;
}

/** Case-insensitive name match consistent with studentSearchFormula (first, last, or full name). */
export function studentMatchesQuery(rec, q) {
  const needle = String(q ?? '').trim().toLowerCase();
  if (!needle) return false;
  const f = rec?.fields || {};
  const first = textOf(f[SF.first]).toLowerCase();
  const last = textOf(f[SF.last]).toLowerCase();
  const full = (textOf(f[SF.name]) || `${first} ${last}`).trim().toLowerCase();
  return full.includes(needle) || first.includes(needle) || last.includes(needle);
}

/**
 * Server search for GET /api/students?q=...[&all=1].
 * When `enabled` is false, matches the exact pre-existing search behavior (no Enrollments read).
 * When `enabled` is true, also includes anyone with a current "Parent Enrollment" enrollment
 * whose name matches `q`, and tags matching picks with `parentEnrollment: true` (and `active: true`).
 */
export async function searchStudentsWithParentEnrollments({ client, q, all = false, today, enabled = false, log = () => {} }) {
  const started = await client.searchStudents(studentSearchFormula(q, { all, mode: 'starts' }));
  const contained = await client.searchStudents(studentSearchFormula(q, { all, mode: 'contains' }));
  const records = [...started, ...contained];
  if (!enabled) return rankStudentPicks(records.map(studentToPick), q);

  let parentIds = new Set();
  if (typeof client.parentEnrollmentRecords === 'function') {
    try {
      const enr = await client.parentEnrollmentRecords();
      parentIds = currentParentEnrollmentStudentIds(enr?.records ?? enr, today);
    } catch {
      log('parent_enrollments_read_failed');
    }
  }

  if (parentIds.size && typeof client.studentsByIdsForPick === 'function') {
    const seen = new Set(records.map((r) => r?.id).filter(Boolean));
    const missing = [...parentIds].filter((id) => !seen.has(id));
    if (missing.length) {
      try {
        const extra = await client.studentsByIdsForPick(missing);
        for (const rec of extra || []) {
          if (rec?.id && studentMatchesQuery(rec, q)) records.push(rec);
        }
      } catch {
        log('parent_students_read_failed');
      }
    }
  }

  const picks = records.map((rec) => {
    const pick = studentToPick(rec);
    return parentIds.has(pick.id) ? { ...pick, active: true, parentEnrollment: true } : pick;
  });
  return rankStudentPicks(picks, q);
}
