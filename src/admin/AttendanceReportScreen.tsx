import { AdminValue } from './AdminValue';
import { AdminFilters } from './AdminFilters';
import { formatAdminDate } from './adminDates';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { useState } from 'preact/hooks';
import { addDays, todayInStudioTz } from '../domain/dates';
import { toCsv } from '../domain/officePrint';
import { downloadCsv } from '../ui/OfficePrint';
import type { AdminSession } from './api';
import { MAX_REPORT_DAYS, validReportRange, type AttendanceReport, type AttendanceReportRow } from './reportTypes';
import { useAdminResource } from './useAdminResource';
import './attendance-report.css';

const REPORT_PAGE_SIZE = 50;
function attendanceRate(row: AttendanceReportRow) {
  const marked = row.present + row.absent;
  return marked ? `${Math.round(100 * row.present / marked)}%` : null;
}

const markLabel = { present: 'Present', absent: 'Absent', unmarked: 'Unmarked' };

export function AttendanceReportScreen({ session, onUnauthorized }: { session: AdminSession; onUnauthorized: () => void }) {
  const today = todayInStudioTz();
  const [from, setFrom] = useState(() => addDays(today, -29));
  const [to, setTo] = useState(today);
  const [range, setRange] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [formError, setFormError] = useState(false);
  const { data, failed, errorStatus } = useAdminResource<AttendanceReport>(range, session, revision, onUnauthorized);
  return (
    <section aria-labelledby="admin-attendance-report-title">
      <h2 id="admin-attendance-report-title">Attendance report</h2>
      <p id="admin-attendance-range-help">Select up to {MAX_REPORT_DAYS} days. Start and end dates are included.</p>
      <form class="mima-admin-actions mima-admin-report-form" aria-describedby="admin-attendance-range-help"
        onSubmit={(event) => {
          event.preventDefault();
          const valid = validReportRange(from, to, today);
          setFormError(!valid);
          if (!valid) return;
          setRange(`attendance-report?${new URLSearchParams({ from, to })}`);
          setRevision((value) => value + 1);
        }}>
        <label>Start date <input type="date" required value={from} max={today} onInput={(event) => setFrom(event.currentTarget.value)} /></label>
        <label>End date <input type="date" required value={to} max={today} onInput={(event) => setTo(event.currentTarget.value)} /></label>
        <button type="submit">Run report</button>
      </form>
      {formError && <p role="alert">Choose a valid range of {MAX_REPORT_DAYS} days or fewer ending today or earlier.</p>}
      {failed ? <AdminReadError label="attendance report" status={errorStatus} onRetry={() => setRevision((value) => value + 1)} />
        : data ? <ReportResults key={`${data.from}:${data.to}`} report={data} />
        : range ? <AdminLoading label="attendance report" /> : null}
    </section>
  );
}

function ReportResults({ report }: { report: AttendanceReport }) {
  const [student, setStudent] = useState('');
  const [classFilter, setClassFilter] = useState('');
  const [limit, setLimit] = useState(REPORT_PAGE_SIZE);
  const classes = [...new Map(report.rows.map((row) => [row.classId ?? 'unknown', row.className]))]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const students = [...new Map(report.rows.map((row) => [row.studentId, row.studentName]))]
    .sort((a, b) => a[1].localeCompare(b[1]));
  const visible = report.rows.filter((row) => (!student || row.studentId === student) &&
    (!classFilter || (row.classId ?? 'unknown') === classFilter));
  return (
    <section aria-label="Attendance results">
      <div class="mima-admin-section-heading">
        <h3>{formatAdminDate(report.from)} to {formatAdminDate(report.to)}</h3>
        {!!visible.length && <button type="button" onClick={() => downloadCsv(
          `mima-attendance-${report.from}-to-${report.to}.csv`,
          toCsv([
            ['Start date', 'End date', 'Student', 'Class', 'Present', 'Absent', 'Unmarked', 'Rate'],
            ...visible.map((row) => [report.from, report.to, row.studentName, row.className,
              row.present, row.absent, row.unmarked, attendanceRate(row)]),
          ]),
        )}>Download report CSV</button>}
      </div>
      {report.rows.length ? <>
        <AdminFilters active={Number(!!classFilter) + Number(!!student)}>
          <div class="mima-admin-filter-fields">
            <label>Student <select value={student} onChange={(event) => { setStudent(event.currentTarget.value); setLimit(REPORT_PAGE_SIZE); }}>
              <option value="">All students</option>
              {students.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            <label>Class <select value={classFilter} onChange={(event) => { setClassFilter(event.currentTarget.value); setLimit(REPORT_PAGE_SIZE); }}>
              <option value="">All classes</option>
              {classes.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select></label>
          </div>
        </AdminFilters>
        <p role="status">{visible.length} student/class pairs. Attendance rate uses marked sessions.</p>
        {visible.length ? (
          <>
            <div class="mima-admin-report-results">
              {visible.slice(0, limit).map((row) => <ReportCard key={`${row.studentId}:${row.classId ?? ''}`} row={row} />)}
            </div>
            {visible.length > limit && <button class="mima-admin-report-more" type="button"
              onClick={() => setLimit((value) => value + REPORT_PAGE_SIZE)}>Show more attendance results</button>}
          </>
        ) : <p class="mima-admin-empty">No attendance matches these filters.</p>}
      </> : <p class="mima-admin-empty" role="status">No student attendance records in this date range.</p>}
    </section>
  );
}

function ReportCard({ row }: { row: AttendanceReportRow }) {
  const rate = attendanceRate(row);
  return (
    <article class="mima-admin-panel mima-admin-report-card" aria-label={`${row.studentName} · ${row.className}`}>
      <h4>{row.studentName}</h4>
      <p>{row.className}</p>
      <dl class="mima-admin-report-counts">
        <div><dt>Present</dt><dd>{row.present}</dd></div>
        <div><dt>Absent</dt><dd>{row.absent}</dd></div>
        <div><dt>Unmarked</dt><dd>{row.unmarked}</dd></div>
        <div><dt>Rate</dt><dd><AdminValue value={rate} /></dd></div>
      </dl>
      <details>
        <summary aria-label={`Session dates for ${row.studentName} · ${row.className}`}>Session dates</summary>
        <ul>{row.sessions.map(({ date, mark }) => <li key={date}><time dateTime={date}>{formatAdminDate(date)}</time> · {markLabel[mark]}</li>)}</ul>
      </details>
    </article>
  );
}
