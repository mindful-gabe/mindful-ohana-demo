import type { StudentProfileSummaryData } from './studentProfileSummaryTypes';
import './student-profile-summary.css';

export function StudentProfileSummary({ summary }: { summary: StudentProfileSummaryData }) {
  return (
    <section class="mima-admin-panel mima-admin-detail mima-admin-profile-summary" aria-labelledby="admin-student-summary">
      <h3 id="admin-student-summary">Profile summary</h3>
      <dl>
        <div><dt>Rank</dt><dd>{summary.rank || 'Not recorded'}</dd></div>
        <div><dt>Current classes</dt><dd><Names values={summary.classes} empty="No current classes" /></dd></div>
        <div><dt>Guardians</dt><dd><Names values={summary.guardians} empty="No linked guardians" /></dd></div>
        <div><dt>Membership status</dt><dd>{summary.memberships === null ? 'Membership data unavailable'
          : !summary.memberships.length ? 'No linked memberships'
            : <ul>{summary.memberships.map(({ id, name, status }) =>
              <li key={id}><span class="mima-admin-chip">{status ?? 'Not recorded'}</span> {name}</li>,
            )}</ul>}</dd></div>
      </dl>
    </section>
  );
}

function Names({ values, empty }: { values: string[] | null; empty: string }) {
  if (!values) return <>Guardian names unavailable</>;
  if (!values.length) return <>{empty}</>;
  return <ul>{values.map((name, i) => <li key={`${i}:${name}`}>{name}</li>)}</ul>;
}
