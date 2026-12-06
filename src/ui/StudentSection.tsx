/** Shared Student-view body (v1.4.5). Used as Student view and as the
 *  "Student details" subsection at the bottom of Coach view. Formatting is identical. */
import { BeltBar } from './BeltBar';
import { tenureStartFor } from '../domain/roster';
import { memberSinceLine } from '../domain/tenure';
import type { RosterRow, StudentFacing } from '../api';
import { formatLong } from '../domain/dates';
// v1.14.136: tenure words come from memberSinceLine (imported above)
import { formatApproxTotal } from '../domain/enrollments';
import { formatEnrollmentRateLine, formatMakeupBadge, formatRateCount } from '../domain/attendanceRate';
import { splitRankText } from '../domain/belt';
import { displayName } from '../domain/roles';
import { localPhotos, openPurchaseSheet, showToast, today } from '../state/store';
import { PhotoImg } from './Photo';
import { markOf } from '../domain/attendanceMark';
import { PhotoMarks, photoMarkClass } from './PhotoMarks';
import { subtitleFor } from './StudentCard';

export function StudentSection({
  row,
  data,
  offline,
  readOnly,
  purchase = false,
}: {
  row: RosterRow;
  data: StudentFacing | null;
  offline?: boolean;
  /** v1.5.0-dev: Students' View on a locked (Attendance completed) roster. */
  readOnly?: boolean;
  /** v1.14.40: show Purchase (only when purchasing is on, in Coach Mode). */
  purchase?: boolean;
}) {
  const local = row.studentId ? localPhotos.value.get(row.studentId) : null;
  const sub = subtitleFor(row);
  const name = displayName(row.studentName, row.role);
  const callName = row.prefers || row.firstName || name.split(' ')[0];
  const rank = splitRankText(row.rank);
  const enrollments = data?.enrollments ?? [];
  const overall = data?.overallAttendance;
  const makeup = overall ? formatMakeupBadge(overall.makeups) : null;

  const needStudent = (action: string) => {
    if (!row.studentId) {
      showToast(`This row is not linked to a student record, so ${action} isn’t available.`, 'warn');
      return false;
    }
    return true;
  };

  return (
    <div class="sv">
      {/* v1.7.5: the same small Present / Absent mark as the roster card */}
      <div class={`sv__photo ${photoMarkClass(markOf(row))}`}>
        <PhotoImg photos={row.photos} localUrl={local} name={row.studentName} mark={markOf(row)} />
        <PhotoMarks mark={markOf(row)} />
      </div>
      <div class="sv__info">
        {offline && <div class="offline-note">No connection: start date and total will show when wifi is back.</div>}
        <h2 class="sv__name">{name}</h2>
        {sub && <div class="sv__sub">{sub}</div>}
        <div class="sv__rank">
          <div>
            {/* v1.14.137 (CALAHR on TEST 1.14.135 item 4): the belt image, the same component and source as the roster card */}
            <BeltBar rank={row.rank} class="sv__belt" />
            <div class="rank__headline">{rank?.headline ?? 'No rank yet'}</div>
            {rank?.sub && <div class="rank__sub">{rank.sub}</div>}
          </div>
          <div class="count-box count-box--rate">
            <b>{overall ? `${overall.percent}%` : '—'}</b>
            <span>{overall ? formatRateCount(overall) : 'classes in the last 60 days'}</span>
            {makeup && <span class="makeup-badge">{makeup}</span>}
          </div>
        </div>
        <div class="facts">
          <div class="fact">
            <div class="fact__label">Started attending</div>
            <div class="fact__value">{(() => { const start = tenureStartFor(row, data?.startedAttending); return start ? memberSinceLine(start, today.value) ?? formatLong(start) : '—'; })() /* v1.14.136: the roster's start + words */}</div>
          </div>
          <div class="fact">
            <div class="fact__label">Total classes attended</div>
            <div class="fact__value">{formatApproxTotal(data?.totalClassesApprox ?? null)}</div>
          </div>
        </div>
        <div class="enroll-list">
          <div class="section-label">My classes</div>
          {data && enrollments.length === 0 && <div class="enroll-empty">No current classes.</div>}
          {enrollments.map((e) => {
            const line = formatEnrollmentRateLine(e);
            const badge = formatMakeupBadge(e.attendanceRate.makeups);
            return (
              <div class="enroll-row" key={`${e.classId}-${e.dayOfWeek}-${e.time}`}>
                <div class="enroll-row__line">{line}</div>
                <div class="enroll-row__tags">
                  <span class="enroll-badge">{e.enrollmentType}</span>
                  {badge && <span class="makeup-badge">{badge}</span>}
                </div>
              </div>
            );
          })}
        </div>
        {readOnly && <div class="sv-readonly">Attendance completed · view only</div>}
        <div class="sv-actions" style={readOnly ? { display: 'none' } : undefined} aria-hidden={readOnly || undefined}>
          {/* v1.14.72: Share My Contact Info moved to Student details (AttendanceViews ShareContactButton); this screen is not in the attendance-only build */}
          {purchase && (
            <button
              class="sv-action"
              type="button"
              onClick={() =>
                needStudent('a purchase') &&
                openPurchaseSheet({ studentId: row.studentId!, studentName: name })
              }
            >
              Purchase
            </button>
          )}
        </div>
        {row.role === 'student' && <div class="sv__cheer">Keep going, {callName}.</div>}
      </div>
    </div>
  );
}
