import { AttendanceCalendar } from './AttendanceCalendar';
import { formatAdminDate } from './adminDates';
import { EnrollmentActionBar, type EnrollmentActionsContext } from './EnrollmentActions';
import type { HistorySession } from './studentHistoryTypes';
import type { AdminStudent } from './types';
import './student-attendance-history.css';

const markLabels = { present: 'Present', absent: 'Absent', unmarked: 'Unmarked' };
const kindLabels = { regular: '', makeup: 'Make-up', trial: 'Trial' };
const sourceLabels = { current: 'Current', historical: 'Historical', both: 'Current and historical' };

function Counts({ attended, absent, unmarked }: { attended: number; absent: number; unmarked: number }) {
  return <span>{attended} attended · {absent} absent · {unmarked} unmarked</span>;
}

function Sessions({ sessions }: { sessions: HistorySession[] }) {
  if (!sessions.length) return <p class="mima-admin-empty">No sessions on record for this enrollment.</p>;
  return (
    <ul class="mima-admin-session-list">
      {sessions.map(({ date, mark, kind, source, inferred }, index) => (
        <li key={`${date}:${index}`}>
          <time dateTime={date}>{formatAdminDate(date)}</time>
          <span>{[markLabels[mark], kindLabels[kind]].filter(Boolean).join(' · ')}</span>
          <small>{sourceLabels[source]}{inferred && <span class="mima-admin-inferred" title="Matched to the enrollment by class and date"> · Inferred</span>}</small>
        </li>
      ))}
    </ul>
  );
}

export function StudentEnrollmentHistory({ profile, focusEnrollment, enrollmentActions }: {
  profile: AdminStudent;
  focusEnrollment?: string;
  enrollmentActions?: EnrollmentActionsContext;
}) {
  const enrollments = profile.byEnrollment;
  return (
    <section class="mima-admin-panel mima-admin-detail">
      <h3>Enrollment records</h3>
      {enrollments ? (enrollments.length ? enrollments.map((entry) => (
        <details key={entry.enrollmentId} id={`admin-enrollment-${entry.enrollmentId}`} open={entry.enrollmentId === focusEnrollment || undefined}>
          <summary>{entry.className} · <Counts {...entry} /></summary>
          <p>{entry.status || 'Status not recorded'} · {formatAdminDate(entry.firstDay, 'Start date not recorded')} to {formatAdminDate(entry.lastDay, 'Open end')}</p>
          <EnrollmentActionBar
            target={{
              id: entry.enrollmentId,
              studentId: profile.id,
              studentName: profile.name,
              classId: profile.enrollments.find((item) => item.id === entry.enrollmentId)?.classId ?? null,
              className: entry.className,
              status: entry.status,
              firstDay: entry.firstDay,
              lastDay: entry.lastDay,
            }}
            actions={enrollmentActions}
          />
          {entry.first && <p>First attended {formatAdminDate(entry.first)} · Last attended {formatAdminDate(entry.last)}</p>}
          <Sessions sessions={entry.sessions} />
        </details>
      )) : <p class="mima-admin-empty">No enrollments on record.</p>) : (
        profile.enrollments.length ? profile.enrollments.map((entry) => {
          const sessions = profile.sessions.filter((session) => session.enrollmentIds.includes(entry.id));
          return (
            <details key={entry.id} id={`admin-enrollment-${entry.id}`} open={entry.id === focusEnrollment || undefined}>
              <summary>{entry.className} · {sessions.length} attended</summary>
              <p>{entry.status || 'Status not recorded'} · {formatAdminDate(entry.firstDay, 'Start date not recorded')} to {formatAdminDate(entry.lastDay, 'Open end')}</p>
              <EnrollmentActionBar
                target={{
                  id: entry.id,
                  studentId: profile.id,
                  studentName: profile.name,
                  classId: entry.classId,
                  className: entry.className,
                  status: entry.status,
                  firstDay: entry.firstDay,
                  lastDay: entry.lastDay,
                }}
                actions={enrollmentActions}
              />
              {sessions.length ? <ul>{sessions.map(({ date }) => <li key={date}>{formatAdminDate(date)}</li>)}</ul>
                : <p class="mima-admin-empty">No attended sessions linked to this enrollment.</p>}
            </details>
          );
        }) : <p class="mima-admin-empty">No enrollments on record.</p>
      )}
    </section>
  );
}

export function StudentAttendanceHistory({ profile }: { profile: AdminStudent }) {
  const { totals, byClass, unassigned, credits = [], sessions } = profile;
  const groups = (unassigned ?? []).map((group) => ({
    ...group, sessions: [...group.sessions].sort((a, b) => b.date.localeCompare(a.date)),
  })).sort((a, b) => (b.sessions[0]?.date ?? '').localeCompare(a.sessions[0]?.date ?? '') || a.className.localeCompare(b.className));
  const creditTotal = credits.reduce((total, credit) => total + credit.credits, 0);
  const classesEver = totals?.classesEver ?? new Set(sessions.map(({ classId }) => classId)).size;
  const metrics: [string, number][] = [
    ['Attended', totals?.attended ?? sessions.length],
    ...(totals ? [['Absent', totals.absent], ['Unmarked', totals.unmarked]] as [string, number][] : []),
    ['Classes ever', classesEver], ['Rank credits', creditTotal],
  ];
  return (
    <>
      <section class="mima-admin-panel mima-admin-detail" aria-labelledby="admin-history-heading">
        <h3 id="admin-history-heading">All-time attendance</h3>
        <dl class="mima-admin-history-totals" aria-label="Totals">
          {metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {totals && <p>{totals.makeups} make-ups · {totals.trials} trials</p>}
        {totals?.firstAttended && <p>First attended {formatAdminDate(totals.firstAttended)} · Last attended {formatAdminDate(totals.lastAttended)}</p>}
        <AttendanceCalendar sessions={sessions} />
      </section>
      {byClass && <section class="mima-admin-panel mima-admin-detail">
        <h3>Classes ever attended</h3>
        {byClass.length ? <table class="mima-admin-table mima-admin-class-history">
          <thead><tr><th scope="col">Class</th><th scope="col">Attended</th><th scope="col">First</th><th scope="col">Last</th></tr></thead>
          <tbody>{byClass.map((entry) => <tr key={entry.classId ?? 'unknown'}>
            <th scope="row">{entry.className}</th><td>{entry.attended}</td><td>{formatAdminDate(entry.first)}</td><td>{formatAdminDate(entry.last)}</td>
          </tr>)}</tbody>
        </table> : <p class="mima-admin-empty">No attended classes on file.</p>}
      </section>}
      {!!groups.length && <section class="mima-admin-panel mima-admin-detail">
        <h3>Not tied to an enrollment</h3>
        {groups.map(({ classId, className, sessions }) => <details key={classId ?? 'unknown'}>
          <summary>{className} · {sessions.length} attended</summary>
          <Sessions sessions={sessions} />
        </details>)}
      </section>}
      {!!credits.length && <section class="mima-admin-panel mima-admin-detail">
        <h3>Rank credits carried over</h3>
        <ul>{credits.map(({ date, credits: count }, index) => <li key={`${date}:${index}`}>{formatAdminDate(date)} · {count} credits</li>)}</ul>
      </section>}
    </>
  );
}
