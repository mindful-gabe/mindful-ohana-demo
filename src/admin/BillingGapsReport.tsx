import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { AdminLoading, AdminReadError } from './AdminReadState';
import type { BillingGapsReport as Report } from './billingGapsTypes';
import type { AdminStudentName } from './types';
import { useAdminResource } from './useAdminResource';
import './billing-gaps-report.css';

const pageSize = 25;

export function BillingGapsReport({ session, onUnauthorized, onStudent }: {
  session: AdminSession;
  onUnauthorized: () => void;
  onStudent: (student: AdminStudentName) => void;
}) {
  const [revision, setRevision] = useState(0);
  const [studentsShown, setStudentsShown] = useState(pageSize);
  const [membershipsShown, setMembershipsShown] = useState(pageSize);
  const [includeInactive, setIncludeInactive] = useState(false);
  const { data, failed, errorStatus } = useAdminResource<Report>('billing-gaps', session, revision, onUnauthorized, true);
  const refresh = () => setRevision((value) => value + 1);
  const memberships = data?.memberships.filter(({ status }) => includeInactive || /^active$/i.test(status?.trim() ?? '')) ?? [];

  return (
    <section aria-labelledby="admin-billing-gaps">
      <div class="mima-admin-section-heading">
        <h2 id="admin-billing-gaps">Billing gaps report</h2>
        <button type="button" onClick={refresh}>Refresh</button>
      </div>
      <p>Uses active enrollment statuses and dates for today in the studio time zone.</p>
      {failed && <AdminReadError label="billing gaps" status={errorStatus} onRetry={refresh} />}
      {data ? !data.available
        ? <p class="mima-admin-empty" role="status">Billing memberships are unavailable from this Airtable base.</p>
        : <div class="mima-admin-billing-gap-report">
          <section class="mima-admin-panel" aria-label="Students with unlinked active enrollments">
            <h3>Students with unlinked active enrollments <span class="mima-admin-chip">{data.students.length}</span></h3>
            {data.students.length ? <ul>{data.students.slice(0, studentsShown).map((student) => (
              <li key={student.id}>
                <button type="button" class="mima-admin-link" onClick={() => onStudent(student)}>{student.name}</button>
                <small>{[...new Set(student.enrollments.map(({ className }) => className))].join(', ')}</small>
              </li>
            ))}</ul> : <p class="mima-admin-empty">Every active enrollment has a linked membership.</p>}
            {data.students.length > studentsShown && <button type="button" onClick={() => setStudentsShown((count) => count + pageSize)}>Show more students</button>}
          </section>
          <section class="mima-admin-panel" aria-label="Memberships without an active enrollment">
            <h3>Memberships without an active enrollment <span class="mima-admin-chip">{memberships.length}</span></h3>
            <label class="mima-admin-billing-gap-scope">
              <input type="checkbox" checked={includeInactive} onChange={(event) => {
                setIncludeInactive(event.currentTarget.checked);
                setMembershipsShown(pageSize);
              }} />
              Include inactive memberships
            </label>
            {memberships.length ? <ul>{memberships.slice(0, membershipsShown).map((membership) => (
              <li key={membership.id}>
                <strong>{membership.name}</strong>
                <small>{membership.status ?? 'Status not recorded'} · {membership.studentNames.join(', ') || 'No linked students'}</small>
              </li>
            ))}</ul> : <p class="mima-admin-empty">No memberships in this filter have a coverage gap.</p>}
            {memberships.length > membershipsShown && <button type="button" onClick={() => setMembershipsShown((count) => count + pageSize)}>Show more memberships</button>}
          </section>
        </div> : !failed && <AdminLoading label="billing gaps" />}
    </section>
  );
}
