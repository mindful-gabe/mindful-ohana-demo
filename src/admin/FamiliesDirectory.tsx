import { useMemo, useState } from 'preact/hooks';
import { memberSinceLine } from '../domain/tenure';
import { BeltBar } from '../ui/BeltBar';
import { downloadCsv } from '../ui/OfficePrint';
import type { AdminSession } from './api';
import { classWeekdays } from './adminClassSchedule';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { familiesCsv } from './familiesCsv';
import {
  collectFamilyClassOptions,
  familyIssues,
  familyStatuses,
  type FamilyStatus,
  filterFamilies,
  type FamilyGuardian,
  type FamilyHousehold,
  type FamilyMembershipSummary,
  type FamilyQuickView,
  type FamilyStudent,
} from './familiesDirectoryTypes';
import { plural } from './plural';
import { useFamiliesDirectory } from './useFamiliesDirectory';
import './families-directory.css';

const PAGE_SIZE = 30;
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

function formatMonthlyCents(cents: number): string {
  return dollars.format(cents / 100);
}

function familyActiveMonthlyCents(family: FamilyHousehold): number | null {
  let cents = 0;
  let found = false;
  for (const m of family.memberships) {
    if (m.active && m.monthlyRate !== null) {
      cents += Math.round(m.monthlyRate * 100);
      found = true;
    }
  }
  return found ? cents : null;
}

export function FamiliesDirectory({
  session,
  onUnauthorized,
  onSelect,
  onGuardians,
  onContacts,
}: {
  session: AdminSession;
  onUnauthorized: () => void;
  onSelect: (student: { id: string; name: string; enrollmentId?: string }) => void;
  onGuardians: () => void;
  onContacts?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [day, setDay] = useState('');
  const [classId, setClassId] = useState('');
  const [status, setStatus] = useState<'' | FamilyStatus>('');
  const [view, setView] = useState<FamilyQuickView>('all');
  const [includeTrials, setIncludeTrials] = useState(false);
  const [limit, setLimit] = useState(PAGE_SIZE);

  const report = useFamiliesDirectory(session, onUnauthorized, includeTrials);
  const data = report.data;
  const allFamilies = data?.families ?? [];
  const classOptions = useMemo(() => collectFamilyClassOptions(allFamilies), [allFamilies]);

  const filtered = useMemo(
    () => filterFamilies(allFamilies, { query, day, classId, status, view, includeTrials }),
    [allFamilies, query, day, classId, status, view, includeTrials],
  );

  const visibleStudentsCount = useMemo(
    () => filtered.reduce((sum, fam) => sum + fam.students.length, 0),
    [filtered],
  );

  if (report.enabled === false || (report.enabled === undefined && !report.failed)) return null;

  const hasActiveFilters = Boolean(query.trim() || day || classId || status || view !== 'all' || includeTrials);

  const resetFilters = () => {
    setQuery('');
    setDay('');
    setClassId('');
    setStatus('');
    setView('all');
    setIncludeTrials(false);
    setLimit(PAGE_SIZE);
  };

  return (
    <section class="mima-admin-families" aria-labelledby="admin-families-heading">
      <div class="mima-admin-section-heading">
        <div>
          <h2 id="admin-families-heading">Families directory</h2>
          <p class="mima-admin-families-subtitle">
            Households grouped by shared guardian records, with sibling cards, contact details and shared memberships. Read only.
          </p>
        </div>
        <div class="mima-admin-actions">
          <button type="button" onClick={report.refresh}>Refresh</button>
          {data && (
            <button
              type="button"
              disabled={!filtered.length && !data.staff.length}
              onClick={() => downloadCsv(`families-${data.asOf}.csv`, familiesCsv(data, filtered))}
            >
              Download CSV
            </button>
          )}
        </div>
      </div>

      <div class="mima-admin-families-shortcuts">
        <button type="button" class="mima-admin-families-shortcut" onClick={onGuardians}>
          Guardian directory
        </button>
        {onContacts && (
          <button type="button" class="mima-admin-families-shortcut" onClick={onContacts}>
            Contacts by class
          </button>
        )}
      </div>

      {report.failed && (
        <AdminReadError label="families directory" status={report.errorStatus} onRetry={report.refresh} />
      )}

      {!data ? (
        !report.failed && <AdminLoading label="families directory" />
      ) : (
        <>
          <div class="mima-admin-families-kpis" aria-label="Directory summary">
            <div class="mima-admin-panel mima-admin-families-kpi">
              <span class="mima-admin-families-kpi-value">{data.totals.families}</span>
              <span class="mima-admin-families-kpi-label">{plural(data.totals.families, 'family', 'families')}</span>
              <span class="mima-admin-families-kpi-sub">{data.totals.multiChildFamilies} multi-child</span>
            </div>
            <div class="mima-admin-panel mima-admin-families-kpi">
              <span class="mima-admin-families-kpi-value">{data.totals.students}</span>
              <span class="mima-admin-families-kpi-label">{plural(data.totals.students, 'student')}</span>
              <span class="mima-admin-families-kpi-sub">{includeTrials ? 'Including trials' : 'Current enrolled'}</span>
            </div>
            <div class="mima-admin-panel mima-admin-families-kpi">
              <span class="mima-admin-families-kpi-value">{data.totals.guardians}</span>
              <span class="mima-admin-families-kpi-label">{plural(data.totals.guardians, 'guardian')}</span>
              <span class="mima-admin-families-kpi-sub">Unique linked contacts</span>
            </div>
            <div class={`mima-admin-panel mima-admin-families-kpi${data.totals.familiesWithIssues > 0 ? ' mima-admin-families-kpi--warn' : ''}`}>
              <span class="mima-admin-families-kpi-value">{data.totals.familiesWithIssues}</span>
              <span class="mima-admin-families-kpi-label">Needs attention</span>
              <span class="mima-admin-families-kpi-sub">Missing or shared info</span>
            </div>
            {data.totals.activeMonthlyTotalCents !== null && (
              <div class="mima-admin-panel mima-admin-families-kpi">
                <span class="mima-admin-families-kpi-value">{formatMonthlyCents(data.totals.activeMonthlyTotalCents)}</span>
                <span class="mima-admin-families-kpi-label">Active monthly</span>
                <span class="mima-admin-families-kpi-sub">Deduplicated plans</span>
              </div>
            )}
          </div>

          <div class="mima-admin-families-views" role="group" aria-label="Quick views">
            <button
              type="button"
              aria-pressed={view === 'all'}
              onClick={() => { setView('all'); setLimit(PAGE_SIZE); }}
            >
              All families ({data.totals.families})
            </button>
            <button
              type="button"
              aria-pressed={view === 'multi-child'}
              onClick={() => { setView('multi-child'); setLimit(PAGE_SIZE); }}
            >
              Multi-child ({data.totals.multiChildFamilies})
            </button>
            <button
              type="button"
              aria-pressed={view === 'issues'}
              onClick={() => { setView('issues'); setLimit(PAGE_SIZE); }}
            >
              Needs attention ({data.totals.familiesWithIssues})
            </button>
          </div>

          <div class="mima-admin-families-controls">
            <div class="mima-admin-families-search-wrap">
              <label class="mima-admin-families-search-label" for="admin-families-search">Search families</label>
              <div class="mima-admin-families-search-row">
                <input
                  id="admin-families-search"
                  type="search"
                  value={query}
                  placeholder="Family, student, guardian, phone, email, belt or class…"
                  onInput={(event) => { setQuery(event.currentTarget.value); setLimit(PAGE_SIZE); }}
                />
                {query && (
                  <button type="button" onClick={() => { setQuery(''); setLimit(PAGE_SIZE); }}>
                    Clear search
                  </button>
                )}
              </div>
            </div>

            <div class="mima-admin-families-filters">
              <label>
                Day
                <select
                  aria-label="Day"
                  value={day}
                  onChange={(event) => { setDay(event.currentTarget.value); setLimit(PAGE_SIZE); }}
                >
                  <option value="">All days</option>
                  {classWeekdays.map((name) => <option key={name} value={name}>{name}</option>)}
                </select>
              </label>

              <label>
                Class
                <select
                  aria-label="Class"
                  value={classId}
                  onChange={(event) => { setClassId(event.currentTarget.value); setLimit(PAGE_SIZE); }}
                >
                  <option value="">All classes</option>
                  {classOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
                </select>
              </label>

              <label>
                Status
                <select
                  aria-label="Status"
                  value={status}
                  onChange={(event) => { setStatus(event.currentTarget.value as '' | FamilyStatus); setLimit(PAGE_SIZE); }}
                >
                  <option value="">All current statuses</option>
                  {familyStatuses
                    .filter((value) => includeTrials || value !== 'Trial')
                    .map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </label>

              <label class="mima-admin-families-check">
                <input
                  type="checkbox"
                  checked={includeTrials}
                  onChange={(event) => {
                    const checked = event.currentTarget.checked;
                    setIncludeTrials(checked);
                    if (!checked && status === 'Trial') setStatus('');
                    setLimit(PAGE_SIZE);
                  }}
                />
                Include trials
              </label>

              {hasActiveFilters && (
                <button type="button" class="mima-admin-families-reset" onClick={resetFilters}>
                  Reset filters
                </button>
              )}
            </div>
          </div>

          <p class="mima-admin-families-status" role="status">
            Showing {filtered.length} {plural(filtered.length, 'family', 'families')} · {visibleStudentsCount} {plural(visibleStudentsCount, 'student')}
          </p>

          {!filtered.length ? (
            <p class="mima-admin-empty">No families match these filters.</p>
          ) : (
            <div class="mima-admin-families-list">
              {filtered.slice(0, limit).map((family) => (
                <FamilyCard
                  key={family.id}
                  family={family}
                  asOf={data.asOf}
                  membershipsAvailable={data.membershipsAvailable}
                  onSelect={onSelect}
                />
              ))}
            </div>
          )}

          {filtered.length > limit && (
            <div class="mima-admin-families-more">
              <button type="button" onClick={() => setLimit((value) => value + PAGE_SIZE)}>
                Show more families ({filtered.length - limit} remaining)
              </button>
            </div>
          )}

          <section class="mima-admin-families-staff" aria-labelledby="admin-families-staff">
            <h3 id="admin-families-staff">Staff</h3>
            <p>Current coach settings. Family filters apply above; staff names and roles are included in the CSV.</p>
            {data.staff.length ? (
              <ul>
                {data.staff.map((entry) => (
                  <li key={entry.id}>{entry.name} · {entry.role}</li>
                ))}
              </ul>
            ) : (
              <p>No staff listed.</p>
            )}
          </section>
        </>
      )}
    </section>
  );
}

function FamilyCard({
  family,
  asOf,
  membershipsAvailable,
  onSelect,
}: {
  family: FamilyHousehold;
  asOf: string;
  membershipsAvailable: boolean;
  onSelect: (student: { id: string; name: string; enrollmentId?: string }) => void;
}) {
  const issues = familyIssues(family.flags);
  const monthlyCents = familyActiveMonthlyCents(family);
  const studentFirstNames = new Map(family.students.map((s) => [s.studentId, s.firstName || s.studentName]));

  return (
    <article class="mima-admin-panel mima-admin-family-card" data-testid="family-household-card" aria-label={family.label}>
      <header class="mima-admin-family-head">
        <h3>{family.label}</h3>
        <div class="mima-admin-family-badges">
          <span class={`mima-admin-chip${family.students.length >= 2 ? ' mima-admin-family-chip--multi' : ''}`}>
            {family.students.length} {plural(family.students.length, 'child', 'children')}
          </span>
          <span class="mima-admin-chip">
            {family.guardians.length} {plural(family.guardians.length, 'guardian')}
          </span>
          {monthlyCents !== null && (
            <span class="mima-admin-chip mima-admin-family-chip--rate">
              {formatMonthlyCents(monthlyCents)} / mo
            </span>
          )}
        </div>
      </header>

      {issues.length > 0 && (
        <p class="mima-admin-families-issues" role="note">
          {issues.join(' · ')}
        </p>
      )}

      <div class="mima-admin-family-students" aria-label={`${family.label} students`}>
        {family.students.map((student) => (
          <FamilyStudentCard key={student.studentId} student={student} asOf={asOf} onSelect={onSelect} />
        ))}
      </div>

      <div class="mima-admin-family-details-grid">
        <section class="mima-admin-family-sub" aria-label={`${family.label} guardians`}>
          <h4>Guardians</h4>
          {family.guardians.length ? (
            <div class="mima-admin-family-guardians">
              {family.guardians.map((guardian) => (
                <GuardianRow key={guardian.id} guardian={guardian} />
              ))}
            </div>
          ) : (
            <p class="mima-admin-families-muted">No guardian record linked to this family.</p>
          )}
        </section>

        <section class="mima-admin-family-sub" aria-label={`${family.label} memberships`}>
          <h4>Memberships</h4>
          {!membershipsAvailable ? (
            <p class="mima-admin-families-muted">Billing memberships are unavailable on this Airtable base.</p>
          ) : family.memberships.length ? (
            <ul class="mima-admin-family-memberships">
              {family.memberships.map((membership) => (
                <MembershipRow
                  key={membership.id}
                  membership={membership}
                  studentFirstNames={studentFirstNames}
                />
              ))}
            </ul>
          ) : (
            <p class="mima-admin-families-muted">No memberships linked yet.</p>
          )}
        </section>
      </div>
    </article>
  );
}

function FamilyStudentCard({
  student,
  asOf,
  onSelect,
}: {
  student: FamilyStudent;
  asOf: string;
  onSelect: (student: { id: string; name: string; enrollmentId?: string }) => void;
}) {
  const tenure = memberSinceLine(student.startedOn, asOf);
  const ageAndRank = [
    student.age !== null ? `Age ${student.age}` : '',
    student.rank ?? '',
  ].filter(Boolean).join(' · ');

  return (
    <div class="mima-admin-family-student" data-testid="family-student-card">
      <StudentPortrait name={student.studentName} photo={student.photo} />
      <BeltBar rank={student.rank} class="mima-admin-family-belt" />
      <div class="mima-admin-family-student-body">
        <button
          type="button"
          class="mima-admin-link mima-admin-family-student-name"
          onClick={() => onSelect({
            id: student.studentId,
            name: student.studentName,
            enrollmentId: student.classes[0]?.enrollmentId,
          })}
        >
          {student.studentName}
        </button>
        {ageAndRank && <p class="mima-admin-family-student-meta">{ageAndRank}</p>}
        {tenure && <p class="mima-admin-family-student-tenure">{tenure}</p>}
        <ul class="mima-admin-family-classes">
          {student.classes.map((cls) => (
            <li key={`${cls.id}:${cls.enrollmentId}`}>
              <span>{[cls.day, cls.time, cls.name].filter(Boolean).join(' · ')}</span>
              {cls.contactStatus !== 'Active' && (
                <span class="mima-admin-chip mima-admin-family-status-chip">{cls.contactStatus}</span>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function StudentPortrait({ name, photo }: { name: string; photo: string | null }) {
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => Array.from(part)[0]?.toUpperCase() ?? '')
    .join('');

  return (
    <div class="mima-admin-family-portrait">
      {photo && photo !== failedPhoto ? (
        <img
          src={photo}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailedPhoto(photo)}
        />
      ) : (
        <div class="mima-admin-family-initials" aria-label={name}>
          <span>{initials || '?'}</span>
        </div>
      )}
    </div>
  );
}

function GuardianRow({ guardian }: { guardian: FamilyGuardian }) {
  return (
    <dl class="mima-admin-family-guardian">
      <div>
        <dt>Guardian</dt>
        <dd>
          <strong>{guardian.name}</strong>
          {guardian.relationships.length > 0 && ` · ${guardian.relationships.join(', ')}`}
        </dd>
      </div>
      <div>
        <dt>Phone</dt>
        <dd class={guardian.missingPhone ? 'mima-admin-families-missing' : undefined}>
          {guardian.phone ?? 'Not recorded'}
        </dd>
      </div>
      <div>
        <dt>Email</dt>
        <dd class={guardian.missingEmail ? 'mima-admin-families-missing' : undefined}>
          {guardian.email ?? 'Not recorded'}
        </dd>
      </div>
    </dl>
  );
}

function MembershipRow({
  membership,
  studentFirstNames,
}: {
  membership: FamilyMembershipSummary;
  studentFirstNames: Map<string, string>;
}) {
  const coveredNames = membership.coveredStudentIds
    .map((id) => studentFirstNames.get(id))
    .filter((name): name is string => Boolean(name));

  return (
    <li class={`mima-admin-family-membership${membership.active ? '' : ' mima-admin-family-membership--inactive'}`}>
      <div class="mima-admin-family-membership-head">
        <strong>{membership.name}</strong>
        <span>
          {membership.monthlyRate === null ? 'Rate not recorded' : `${dollars.format(membership.monthlyRate)} / mo`}
        </span>
      </div>
      <p class="mima-admin-family-membership-meta">
        {[membership.status, membership.billingSystem].filter(Boolean).join(' · ') || 'Status not recorded'}
      </p>
      {coveredNames.length > 0 && (
        <p class="mima-admin-family-membership-covers">
          Covers: {coveredNames.join(', ')}
        </p>
      )}
    </li>
  );
}
