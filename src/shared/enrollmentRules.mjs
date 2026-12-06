// Browser-safe enrollment rules: semantic names only, with no runtime configuration.
export const ENROLL_FIELDS = Object.freeze({
  student: 'student', classLink: 'classLink', status: 'status',
  firstDay: 'firstDay', lastDay: 'lastDay', pauseStart: 'pauseStart',
  pauseEnd: 'pauseEnd', defaultDetail: 'defaultDetail',
});
export const ENROLL_STATUS = Object.freeze({
  enrolled: 'Enrolled!', waitlist: 'Waitlisted', trial: 'Onboarding/Trial',
  cancelling: 'Enrolled! - Cancelling Soon (ending membership)',
  switching: 'Enrolled! - Switching Soon (switching or reducing classes)',
  reducing: 'Enrolled! - Reducing Soon (reducing classes, staying a member)',
  held: 'Enrolled! - Paused', released: 'Paused - Spot Not Held',
  previous: 'Previously Enrolled',
  remove: 'Remove from Class (Change Status to Previously Enrolled, and Remove From Current_Attendances)',
});
export const ENROLL_ALLOWED_STATUSES = Object.freeze(Object.values(ENROLL_STATUS));
// Undo may restore these documented existing choices, but normal actions never emit them.
export const ENROLL_RESTORE_STATUSES = Object.freeze([...ENROLL_ALLOWED_STATUSES,
  'Enrolled', 'Enrolled-B2S', 'Enrolled! - For Summer', 'Enrolled! - Temporarily', 'Enrolled! - B2SC',
  'Enrolled! BTS_26', 'Enrolled! - Paused For Summer', 'Paused For Summer', 'B2S', 'BTS_26', 'Temporarily',
  'Coaching Staff', 'Assisting', 'Assisting - Paused', 'Assistant', 'Junior Assistant', 'Parent Enrollment',
  'Enrolled! - Low/No Attendance (Spot Not Held)',
]);
// Explicit active aliases from CALAHR, including legacy B2S/BTS spellings. Unknowns fail closed.
export function countsEnrollmentSpot(raw) {
  return typeof raw === 'string' && /^(enrolled!?|enrolled-b2s|enrolled! - (for summer|temporarily|b2sc|paused(?: for summer)?)|enrolled! bts_26|paused for summer|b2s|bts_26|temporarily)$/i.test(raw.trim());
}
export function enrollmentFullness(rows, capacity, today) {
  const count = rows.filter((r) => countsEnrollmentSpot(r.status) && (!r.lastDay || r.lastDay >= today)).length;
  const cap = typeof capacity === 'number' && Number.isFinite(capacity) && capacity >= 0 ? capacity : null;
  return { count, capacity: cap, available: cap === null ? null : cap - count,
    overCapacity: cap !== null && count > cap, label: `${count}/${cap === null ? '?' : cap}` };
}
export function validEnrollmentDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(`${value}T00:00:00Z`)) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value;
}
/** The transport boundary is independently guarded, including undo of legacy status choices. */
export function isEnrollmentWriteBody(body, { create = false, restore = false } = {}, fields = ENROLL_FIELDS) {
  const f = body?.fields;
  if (body?.typecast !== false || !f || !Object.keys(f).length ||
      Object.keys(f).some((k) => !Object.values(fields).includes(k))) return false;
  if (f[fields.status] != null && !(restore ? ENROLL_RESTORE_STATUSES : ENROLL_ALLOWED_STATUSES).includes(f[fields.status])) return false;
  if (create && (!f[fields.student]?.length || !f[fields.classLink]?.length)) return false;
  return true;
}
