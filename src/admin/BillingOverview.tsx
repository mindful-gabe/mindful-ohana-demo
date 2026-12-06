import { AdminValue } from './AdminValue';
import { useMemo, useState } from 'preact/hooks';
import { todayInStudioTz } from '../domain/dates';
import { downloadCsv } from '../ui/OfficePrint';
import { BillingAttention } from './BillingAttention';
import { BillingJobSetup, SparkJobsList } from './BillingJobs';
import { BillingSystemDetails } from './BillingSystemDetails';
import type { AdminSession } from './api';
import { billingCoverageCsv } from './billingCoverageCsv';
import { summarizeBilling } from './billingSummary';
import type { AdminBilling } from './types';
import { useBillingJobsStatus } from './useBillingJobs';
import './admin-overview.css';

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const monthlyRates = (cents: number, knownRates: number) => knownRates ? currency.format(cents / 100) : '—';

export function BillingOverview({
  billing,
  onViewStudents,
  onRefresh,
  session,
  onUnauthorized,
}: {
  billing: AdminBilling;
  onViewStudents: () => void;
  onRefresh: () => void;
  session?: AdminSession;
  onUnauthorized?: () => void;
}) {
  const [selectedSystem, setSelectedSystem] = useState<string>();
  const [activeTab, setActiveTab] = useState<'overview' | 'setup' | 'jobs'>('overview');
  const [jobsRevision, setJobsRevision] = useState(0);
  const jobsStatus = useBillingJobsStatus(session, onUnauthorized);
  const jobsEnabled = Boolean(session && jobsStatus.data?.enabled === true);
  const overview = useMemo(() => summarizeBilling(billing), [billing]);
  const activeSystem = overview?.systems.find(({ name }) => name === selectedSystem)?.name;

  return (
    <>
      {jobsEnabled && session && (
        <div class="mima-bj-tabs" role="tablist" aria-label="Billing sections" data-testid="billing-jobs-tabs">
          <button
            type="button"
            role="tab"
            class="mima-bj-tab"
            data-testid="billing-tab-overview"
            aria-selected={activeTab === 'overview'}
            onClick={() => setActiveTab('overview')}
          >
            Overview
          </button>
          <button
            type="button"
            role="tab"
            class="mima-bj-tab"
            data-testid="billing-tab-setup"
            aria-selected={activeTab === 'setup'}
            onClick={() => setActiveTab('setup')}
          >
            Set up / change
          </button>
          <button
            type="button"
            role="tab"
            class="mima-bj-tab"
            data-testid="billing-tab-jobs"
            aria-selected={activeTab === 'jobs'}
            onClick={() => setActiveTab('jobs')}
          >
            Spark jobs
          </button>
        </div>
      )}
      {jobsEnabled && session && activeTab === 'setup' ? (
        <BillingJobSetup
          billing={billing}
          session={session}
          writable={jobsStatus.data?.writable === true}
          onUnauthorized={onUnauthorized ?? (() => {})}
          onJobSaved={(openJobs) => {
            setJobsRevision((n) => n + 1);
            if (openJobs) setActiveTab('jobs');
          }}
        />
      ) : jobsEnabled && session && activeTab === 'jobs' ? (
        <SparkJobsList
          session={session}
          enabled={jobsEnabled}
          revision={jobsRevision}
          onUnauthorized={onUnauthorized ?? (() => {})}
          onRefresh={() => setJobsRevision((n) => n + 1)}
        />
      ) : (
        <>
          <div class="mima-admin-section-heading">
        <h2>Billing overview</h2>
        <div class="mima-admin-actions mima-admin-billing-actions" role="group" aria-label="Billing actions">
          <button type="button" onClick={onViewStudents}>View billing by student</button>
          {!!overview?.memberships && <button type="button" onClick={() => {
            const csv = billingCoverageCsv(billing);
            if (csv) downloadCsv(`mima-admin-billing-coverage-${todayInStudioTz()}.csv`, csv);
          }}>Download billing coverage CSV</button>}
          <button type="button" onClick={onRefresh}>Refresh</button>
        </div>
      </div>
      <p>Active Airtable memberships linked to students. Shared memberships count once. Monthly rates are recorded amounts.</p>
      {!overview ? (
        <p class="mima-admin-empty" role="status">{billing.students.length
          ? 'Billing memberships are unavailable from the current Airtable base.'
          : 'No student billing records are available.'}</p>
      ) : <>
        <dl class="mima-admin-overview-metrics">
          <div><dt>Active memberships</dt><dd>{overview.memberships}</dd></div>
          <div><dt>Students on active memberships</dt><dd>{overview.studentsWithActiveMemberships}</dd></div>
          {/* CALAHR I + Gemini H3: always shown when the server sends the enrolled flag (even when the totals match), labelled "Enrolled students". */}
          {overview.activeStudents !== null && (
            <div data-testid="billing-active-students"><dt>Enrolled students</dt><dd>{overview.activeStudents}</dd></div>
          )}
          <div><dt>Recorded monthly rates</dt><dd><AdminValue value={monthlyRates(overview.monthlyCents, overview.memberships - overview.missingRates)} /></dd></div>
          <div><dt>Missing a monthly rate</dt><dd>{overview.missingRates}</dd></div>
          <div><dt>No covered enrollment</dt><dd>{overview.withoutCoverage}</dd></div>
        </dl>
        {overview.activeStudents !== null && overview.enrolledWithActiveMembership !== null && (!!overview.activeStudentsWithoutMembership || !!overview.notEnrolledWithActiveMembership) && (
          <p data-testid="billing-active-students-note">
            {overview.activeStudents} enrolled {overview.activeStudents === 1 ? 'student' : 'students'}: {overview.enrolledWithActiveMembership} with an
            active membership linked in Airtable and {overview.activeStudentsWithoutMembership} without one yet.
            {!!overview.notEnrolledWithActiveMembership && <>
              {' '}{overview.notEnrolledWithActiveMembership} {overview.notEnrolledWithActiveMembership === 1 ? 'student is' : 'students are'} on an
              active membership but not marked enrolled.
            </>}
            {overview.sharedMemberships > 0 && <>
              {' '}{overview.sharedMemberships} {overview.sharedMemberships === 1 ? 'membership covers' : 'memberships cover'} more than one student.
            </>}
          </p>
        )}
        {overview.systems.length ? (
          <div class="mima-admin-overview-table" role="region" aria-label="Billing system breakdown" tabIndex={0}>
            <table class="mima-admin-table">
              <caption>Active memberships by billing system</caption>
              <thead><tr>
                <th scope="col">Billing system</th>
                <th scope="col">Memberships</th>
                <th scope="col">Monthly rates</th>
                <th scope="col">Missing rate</th>
                <th scope="col">No coverage</th>
              </tr></thead>
              <tbody>
                {overview.systems.map((system) => (
                  <tr key={system.name}>
                    <th scope="row">
                      <button class="mima-admin-link" type="button" aria-expanded={activeSystem === system.name}
                        aria-controls="admin-billing-system-details"
                        onClick={() => setSelectedSystem(activeSystem === system.name ? undefined : system.name)}
                      >{system.name}</button>
                    </th>
                    <td>{system.memberships}</td>
                    <td><AdminValue value={monthlyRates(system.monthlyCents, system.memberships - system.missingRates)} /></td>
                    <td>{system.missingRates}</td>
                    <td>{system.withoutCoverage}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p class="mima-admin-empty">No active memberships are linked to students.</p>}
      </>}
      <div id="admin-billing-system-details" hidden={!activeSystem}>
        {activeSystem && <BillingSystemDetails key={activeSystem} billing={billing} system={activeSystem} />}
      </div>
      {overview && <BillingAttention billing={billing} />}
        </>
      )}
    </>
  );
}
