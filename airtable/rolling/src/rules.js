// ---- rules: shared generator rules. The app's generator
// (server/rollingAttendance.mjs) imports this file; scripts/build-airtable-rolling.mjs pastes it into both Airtable scripts
// with `export ` removed, so the app, GENERATE and CLEANUP cannot drift apart. Deterministic: no AI, no outside calls. ----

/** Extra closed days (winter break etc.), comma separated YYYY-MM-DD, on top of the built-in holidays. The ONE copy:
 * GENERATE, CLEANUP and the app all read this. */
export const CLOSED_DATES = '';
/** Enrollment default details that create no rows at all (and whose old future rows CLEANUP may tag). */
export const SKIPPED_ENROLLMENT_DETAILS = ['Chose Not To Enroll', 'Recently Withdrawn (Switched/Cancelled)'];
/** Enrollment default details that exist on BOTH sides (Enrollments -> Current_Attendances), so typecast stays off. */
export const GENERATED_DETAILS = ['Regular', 'Coach', 'Assistant', 'Coaching Staff', 'Assisting', 'Junior Assistant', 'Parent Enrollment', 'Trial',
  'Enrolled! - Paused', 'Enrolled! - Cancelling Soon (ending membership)', 'Enrolled! - Switching Soon (moving to another class)',
  'Enrolled! - Reducing Soon (reducing classes, staying a member)'];
/** copy_attendance_automation on a row: "NA - No Classes Today / This Week" closes that class on that date. */
export const NA_NO_CLASSES = /^NA - No Classes/;

const ruleNthWeekday = (y, m, wd, n) => {
  const first = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  return new Date(Date.UTC(y, m - 1, 1 + ((wd - first + 7) % 7) + (n - 1) * 7)).toISOString().slice(0, 10);
};
const ruleLastWeekday = (y, m, wd) => {
  const last = new Date(Date.UTC(y, m, 0));
  return new Date(Date.UTC(y, m - 1, last.getUTCDate() - ((last.getUTCDay() - wd + 7) % 7))).toISOString().slice(0, 10);
};
/** Same days as the iPad's src/domain/closures.ts holidayClosures. */
export function builtInClosures(year) {
  return [
    { date: `${year}-01-01`, title: "New Year's Day" },
    { date: ruleLastWeekday(year, 5, 1), title: 'Memorial Day' },
    { date: `${year}-07-04`, title: 'Independence Day' },
    { date: ruleNthWeekday(year, 9, 1, 1), title: 'Labor Day' },
    { date: ruleNthWeekday(year, 11, 4, 4), title: 'Thanksgiving' },
    { date: `${year}-12-25`, title: 'Christmas Day' },
  ];
}
/** The CLOSED_DATES text as a list of valid YYYY-MM-DD dates. */
export function closedDatesList(csv = CLOSED_DATES) {
  return String(csv || '').split(',').map((s) => s.trim()).filter((s) => /^\d{4}-\d{2}-\d{2}$/.test(s));
}
/**
 * Skip a date after pause_starts_after (the last class before the pause) and strictly
 * before pause_ends (the first class back); pause_starts_after with no pause_ends = open-ended, skip every later date;
 * only pause_ends set and status "Enrolled! - Paused" = skip dates before pause_ends.
 */
export function inPause(date, { pauseStarts = null, pauseEnds = null, status = '' } = {}) {
  if (pauseStarts) return date > pauseStarts && (!pauseEnds || date < pauseEnds);
  if (pauseEnds && String(status || '').trim() === 'Enrolled! - Paused') return date < pauseEnds;
  return false;
}
/** Duplicate rule: when two enrollments plan the same student + class + date, the enrollment with the LOWEST record id
 * wins, everywhere (enrollments are planned in this order). */
export function enrollmentOrder(a, b) {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}
// ---- end rules ----
