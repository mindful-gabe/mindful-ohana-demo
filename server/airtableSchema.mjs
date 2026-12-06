// Platform phase 4: the CANONICAL Airtable schema the server code speaks: every table and field ID the code uses,
// with a logical name ("F.date", "SF.photo", ...), collected from the constants it already imports. A studio's
// Airtable map (server/studios/<id>.airtable.mjs) gives its own ID for every logical name; MiMA's map is these IDs.
// Used by tests and the map validator (not on the request path).
import { CLASS_DATA_FIELDS, ENROLLMENT_DATA_FIELDS, HISTORY_DATA_FIELDS, STUDENT_DATA_FIELDS } from '../netlify/admin/dataViewFields.mjs';
import { GEN_CA_READ, GEN_ENR } from './rollingAttendance.mjs';
import { ABSENCE_NOTE_FIELDS } from './absence.mjs';
import { COACH_NOTE_FIELDS } from './coachNotes.mjs';
import { NOTES_TO_RENEE_TABLE, NTK, OFFICE_STU } from './office.mjs';
import { RET_ENR, RET_STU } from './retention.mjs';
import { ROW_TAG_FIELDS, ADMIN_REVIEW, CLASSES_TABLE, CLS, DETAIL_FIELD, ENR, ENROLLMENTS_TABLE, F, GUARDIAN_FIELDS, GUARDIAN_LINKS, GUARDIANS_TABLE, HIST, HISTORICAL_TABLE, LIVE_ABSENT_FIELD, NEVER_WRITE, NEW_GUARDIAN, NEW_STUDENT, OLD_PHOTOS_FIELD, SF, STU, STUDENT_GENDER, STUDENTS_TABLE, WALKIN } from './mapping.mjs';
import { PINNED_ATTENDANCE_TABLE } from './studio.mjs';
import { BILLING_MEMBERSHIPS_TABLE, BM, BM_ENR, BM_GUA, BM_STU } from './memberships.mjs';
import { EVT, PROMO_NEVER_WRITE, PROMO_STU, PROMOTION_AWARD_FIELD, PROMO_S5_FIELD, PROMOTION_EVENTS_TABLE, PROMOTION_TO_FIELD, RANK, RANKS_TABLE } from './promotions.mjs';
import { UNDO_DUE_BEFORE_FIELD, UNDO_DUE_BEFORE_FIELDS_BY_BASE } from './studios/mima.promotionFields.mjs';

export const CANONICAL_TABLES = Object.freeze({
  attendance: PINNED_ATTENDANCE_TABLE,
  students: STUDENTS_TABLE,
  classes: CLASSES_TABLE,
  enrollments: ENROLLMENTS_TABLE,
  guardians: GUARDIANS_TABLE,
  historical: HISTORICAL_TABLE,
  notesToRenee: NOTES_TO_RENEE_TABLE,
  billingMemberships: BILLING_MEMBERSHIPS_TABLE, // v1.9.4 Office > Memberships (merged from test)
  ranks: RANKS_TABLE, // v1.10.0 Promotions (read only)
  promotionEvents: PROMOTION_EVENTS_TABLE, // v1.10.0 Rank_Promotion_Events (read + the SOTM create)
});

/** logical name -> field ID, first name wins for an ID used under several names. */
export function canonicalFields() {
  const out = {};
  const seen = new Set();
  const add = (name, id) => {
    if (typeof id !== 'string' || !/^fld[A-Za-z0-9]{14}$/.test(id) || seen.has(id)) return;
    seen.add(id);
    out[name] = id;
  };
  const groups = { F, SF, STU, CLS, ENR, HIST, WALKIN, NEW_STUDENT, NEW_GUARDIAN, OFFICE_STU, NTK, RET_STU, RET_ENR, ABSENCE_NOTE_FIELDS, COACH_NOTE_FIELDS, BM, BM_ENR, BM_STU, BM_GUA, PROMO_STU, RANK, EVT };
  for (const [g, obj] of Object.entries(groups)) for (const [k, id] of Object.entries(obj)) add(`${g}.${k}`, id);
  // LIVE_ABSENT_FIELD == F.absent since the 22 Nov 2026 TEST duplicate; one entry covers both.
  add('DETAIL_FIELD', DETAIL_FIELD);
  add('OLD_PHOTOS_FIELD', OLD_PHOTOS_FIELD); // t269u: Students.old_photos (append only)
  add('ADMIN_REVIEW.field', ADMIN_REVIEW.field);
  add('STUDENT_GENDER', STUDENT_GENDER);
  add('NEVER_WRITE.attendance_code', NEVER_WRITE[0]);
  add('PROMOTION_AWARD_FIELD', PROMOTION_AWARD_FIELD);
  add('PROMOTION_TO_FIELD', PROMOTION_TO_FIELD);
  add('PROMO_S5_FIELD', PROMO_S5_FIELD);
  add('UNDO_DUE_BEFORE_FIELD', UNDO_DUE_BEFORE_FIELD);
  const baseSpecificSnapshotIds = Object.values(UNDO_DUE_BEFORE_FIELDS_BY_BASE);
  PROMO_NEVER_WRITE.forEach((id, i) => {
    if (!baseSpecificSnapshotIds.includes(id)) add(`PROMO_NEVER_WRITE.${i}`, id);
  });
  GUARDIAN_LINKS.forEach((id, i) => add(`GUARDIAN_LINKS.${i}`, id));
  GUARDIAN_FIELDS.forEach((g, i) => { add(`GUARDIAN_FIELDS.${i}.name`, g.name); add(`GUARDIAN_FIELDS.${i}.relationship`, g.relationship); });
  // v1.14.5 (rolling attendance): added LAST so every existing logical name keeps its id.
  for (const [g, obj] of Object.entries({ GEN_ENR, GEN_CA_READ })) for (const [k, id] of Object.entries(obj)) add(`${g}.${k}`, id);
  // v1.14.18 (Sunday CLEANUP soft-delete): the tag fields (LIVE base), added last as well.
  for (const [k, id] of Object.entries(ROW_TAG_FIELDS.appDemohSDeqkOvhL)) add(`ROW_TAG.${k}`, id);
  for (const [group, fields] of Object.entries({ CLASS_DATA_FIELDS, ENROLLMENT_DATA_FIELDS, HISTORY_DATA_FIELDS, STUDENT_DATA_FIELDS })) {
    for (const [key, id] of Object.entries(fields)) add(`${group}.${key}`, id);
  }
  return out;
}
