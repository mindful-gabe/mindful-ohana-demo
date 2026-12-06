import { useState } from 'preact/hooks';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { formatAdminDate } from './adminDates';
import type { AdminSession } from './api';
import { dataHealthIssues, type DataHealthIssue, type DataHealthPage } from './dataHealthTypes';
import type { AdminStudentName } from './types';
import { useAdminResource } from './useAdminResource';
import './data-health.css';

const labels: Record<DataHealthIssue, string> = {
  'enrollment-class': 'Enrollments without a class',
  'student-dob': 'Students missing date of birth',
  'negative-spots': 'Classes with negative spots',
  'attendance-link': 'Attendance rows without an enrollment',
  'square-mismatch': 'Square spot mismatches',
};

type HealthProps = {
  session: AdminSession;
  onUnauthorized: () => void;
  onStudent: (student: AdminStudentName) => void;
  onClass: (id: string) => void;
};

export function DataHealth(props: HealthProps) {
  const [refresh, setRefresh] = useState(0);
  return (
    <section aria-labelledby="admin-data-health-title">
      <div class="mima-admin-section-heading">
        <h2 id="admin-data-health-title">Data Health</h2>
        <button type="button" onClick={() => setRefresh((value) => value + 1)}>Refresh checks</button>
      </div>
      <div class="mima-admin-health-checks">
        {dataHealthIssues.map((issue) => <HealthCheck key={issue} issue={issue} refresh={refresh} {...props} />)}
      </div>
    </section>
  );
}

function HealthCheck({ issue, refresh, session, onUnauthorized, onStudent, onClass }: HealthProps & {
  issue: DataHealthIssue;
  refresh: number;
}) {
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const { data, failed, errorStatus } = useAdminResource<DataHealthPage>(
    `data-health?issue=${issue}&page=${page}`, session, refresh + retry, onUnauthorized, true,
  );
  const label = labels[issue];
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  const emptyMessage = data?.total ? 'No records on this page.' : issue === 'square-mismatch' && data?.unchecked
    ? 'No verified mismatches found.' : 'No matching issues found.';
  const tone = data?.total ? (issue === 'negative-spots' || issue === 'square-mismatch' ? 'urgent' : 'warning') : undefined;
  return (
    <details class="mima-admin-panel mima-admin-health-check">
      <summary>
        <span>{label}</span>
        <span class="mima-admin-chip" data-tone={tone} aria-live="polite">{data ? data.total : failed ? 'Check failed' : 'Checking…'}</span>
      </summary>
      <div class="mima-admin-health-results">
        {failed && <AdminReadError label={label.toLowerCase()} status={errorStatus} onRetry={() => setRetry((value) => value + 1)} />}
        {!data ? !failed && <AdminLoading label={label.toLowerCase()} /> : <>
          {data.period && <p>Current attendance · {formatAdminDate(data.period.from)} to {formatAdminDate(data.period.to)}. Make-ups and trials can legitimately have no enrollment link.</p>}
          {!!data.unchecked && <p>Square and Airtable could not be compared for {data.unchecked} {data.unchecked === 1 ? 'class' : 'classes'}.</p>}
          {data.items.length ? <ul>
            {data.items.map(({ id, title, detail, date, student, classId }) => (
              <li key={id}>
                {student ? <button type="button" class="mima-admin-link" onClick={() => onStudent(student)}>{title}</button>
                  : classId ? <button type="button" class="mima-admin-link" onClick={() => onClass(classId)}>{title}</button>
                  : <strong>{title}</strong>}
                <p>{detail}{date && <> · <time dateTime={date}>{formatAdminDate(date)}</time></>}</p>
              </li>
            ))}
          </ul> : <p class="mima-admin-empty" role="status">{emptyMessage}</p>}
          {(pages > 1 || page > 1) && <nav class="mima-admin-actions" aria-label={`${label} pages`}>
            <button type="button" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Previous</button>
            <span>Page {page} of {pages}</span>
            <button type="button" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Next</button>
          </nav>}
        </>}
      </div>
    </details>
  );
}
