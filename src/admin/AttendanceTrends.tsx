import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { classWeekdays } from './adminClassSchedule';
import { plural } from './plural';
import { formatAdminDate } from './adminDates';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { filterTrends, type TrendMetrics, type TrendWindow } from './attendanceTrendsTypes';
import { attendanceTrendsCsv } from './attendanceTrendsCsv';
import { useAttendanceTrends } from './useAttendanceTrends';
import { downloadCsv } from '../ui/OfficePrint';
import './attendance-trends.css';

export function AttendanceTrends({ session, onUnauthorized, onSelect }: {
  session: AdminSession; onUnauthorized: () => void;
  onSelect: (student: { id: string; name: string; enrollmentId?: string }) => void;
}) {
  const report = useAttendanceTrends(session, onUnauthorized);
  const [classId, setClassId] = useState('');
  const [day, setDay] = useState('');
  const [minimumDrop, setMinimumDrop] = useState(0);
  const [scope, setScope] = useState('enrollments');
  if (report.enabled === false) return null;
  const data = report.data;
  const rows = data ? filterTrends(data.enrollments, { classId, day, minimumDrop }) : [];
  const classes = [...new Map(data?.enrollments.map((row) => [row.classId, row.className]) ?? [])]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const visibleIds = new Set(rows.map((row) => row.studentId));
  const students = data?.students.filter((student) => visibleIds.has(student.studentId))
    .sort((a, b) => (b.drop ?? -Infinity) - (a.drop ?? -Infinity) || a.studentName.localeCompare(b.studentName)) ?? [];
  return <section class="mima-admin-trends" aria-labelledby="admin-trends-heading">
    <div class="mima-admin-section-heading">
      <h2 id="admin-trends-heading">Attendance trends</h2>
      <button type="button" onClick={report.refresh}>Refresh</button>
    </div>
    {report.failed && <AdminReadError label="attendance trends" status={report.errorStatus} onRetry={report.refresh} />}
    {!data ? !report.failed && <AdminLoading label="attendance trends" /> : <>
      <p>Last 4 weeks ({data.enrollments[0]?.recent.from ?? '—'} – {data.asOf}) compared with the 4 weeks before.
        Sorted by biggest drop in percentage points. Regular scheduled sessions only; staff credit is excluded.</p>
      <div class="mima-admin-trends-filters">
        <label>Class<select aria-label="Class" value={classId} onChange={(event) => setClassId(event.currentTarget.value)}>
          <option value="">All classes</option>{classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Day<select aria-label="Day" value={day} onChange={(event) => setDay(event.currentTarget.value)}>
          <option value="">All days</option>{classWeekdays.map((name) => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label>Minimum drop<select aria-label="Minimum drop" value={minimumDrop} onChange={(event) => setMinimumDrop(Number(event.currentTarget.value))}>
          <option value="0">All trends</option>{[10, 20, 30, 50].map((drop) => <option key={drop} value={drop}>{drop} points or more</option>)}
        </select></label>
        <label>View<select aria-label="View" value={scope} onChange={(event) => setScope(event.currentTarget.value)}>
          <option value="enrollments">By enrollment</option><option value="students">By student</option>
        </select></label>
      </div>
      <p>Class, day and minimum drop select enrollments. Student totals include all their active enrollments.</p>
      <button type="button" disabled={!rows.length} onClick={() => downloadCsv(`attendance-trends-${data.asOf}.csv`, attendanceTrendsCsv(data, rows, scope === 'students'))}>
        Download CSV
      </button>
      <p role="status">{scope === 'students'
        ? `${students.length} ${plural(students.length, 'student')}`
        : `${rows.length} ${plural(rows.length, 'enrollment')}`}</p>
      {!rows.length && <p class="mima-admin-empty">No students match these filters.</p>}
      <ul class="mima-admin-trends-list">
        {scope === 'students' ? students.map((student) => <li class="mima-admin-panel" key={student.studentId}>
          <h3><button type="button" class="mima-admin-link" onClick={() => onSelect({ id: student.studentId, name: student.studentName })}>{student.studentName}</button></h3>
          <TrendSummary metrics={student} />
          <p>Classes with falling rates: {student.fallingClasses.length
            ? student.fallingClasses.map((item) => `${item.className} (${item.drop} points)`).join('; ') : 'None'}</p>
        </li>) : rows.map((row) => <li class="mima-admin-panel" key={`${row.studentId}:${row.enrollmentId}`}>
          <h3><button type="button" class="mima-admin-link" onClick={() => onSelect({ id: row.studentId, name: row.studentName, enrollmentId: row.enrollmentId })}>{row.studentName}</button></h3>
          <p>{row.className}{row.day ? ` · ${row.day}` : ''}</p>
          <TrendSummary metrics={row} />
        </li>)}
      </ul>
      <p>Streaks and last attendance use available linked regular-session history for active enrollments.
        Past unmarked sessions count as missed; today's unmarked sessions wait for a mark. Missing records cannot be reconstructed.</p>
    </>}
  </section>;
}

function WindowSummary({ label, window }: { label: string; window: TrendWindow }) {
  return <div><dt>{label} <small>{window.from} – {window.to}</small></dt>
    <dd>{window.rate === null ? 'No scheduled sessions' : `${window.attended} / ${window.scheduled} attended · ${window.rate}%`}</dd></div>;
}
function TrendSummary({ metrics }: { metrics: TrendMetrics }) {
  return <>
    <dl class="mima-admin-trends-metrics">
      <WindowSummary label="Last 4 weeks" window={metrics.recent} />
      <WindowSummary label="4 weeks before" window={metrics.previous} />
      <div><dt>Rate change</dt><dd>{metrics.drop === null ? 'Not comparable' : metrics.drop > 0
        ? `Down ${metrics.drop} points` : metrics.drop < 0 ? `Up ${-metrics.drop} points` : 'No change'}</dd></div>
      <div><dt>Current absence streak</dt><dd>{metrics.absenceStreak} sessions</dd></div>
      <div><dt>Days since last attended</dt><dd>{metrics.daysSinceLastAttended ?? 'No recorded attendance'}</dd></div>
      <div><dt>Last attended</dt><dd>{metrics.lastAttended ? <time dateTime={metrics.lastAttended}>{formatAdminDate(metrics.lastAttended)}</time> : 'No recorded attendance'}</dd></div>
    </dl>
  </>;
}
