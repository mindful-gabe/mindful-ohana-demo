import { AdminStudentFilter } from './AdminStudentFilter';
import { AdminValue } from './AdminValue';
import { AdminFilters } from './AdminFilters';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { formatAdminDate } from './adminDates';
import { useState } from 'preact/hooks';
import { PersonLine } from '../ui/PersonLine';
import type { AdminSession } from './api';
import type { EnrollmentDirectoryRow } from './enrollmentDirectoryTypes';
import { EnrollmentStatusChip } from './EnrollmentStatusChip';
import { EnrollmentActionBar, type EnrollmentActionsContext } from './EnrollmentActions';
import { statusGroups, type StatusGroup } from './enrollmentStatus';
import { useAdminResource } from './useAdminResource';
import { enrollmentRowKey, lookalikeEnrollmentRefs } from './enrollmentRefs';
import {
  distinctRawStatus, enrollmentDateSummary, membershipText, pauseWindowText, rateText, spotsText, switchedText,
} from './enrollmentDisplay';
import { today } from '../state/store';
import './enrollment-directory.css';

const PAGE_SIZE = 50;
const classKey = (id: string | null) => id ?? 'unlinked';
function EnrollmentRef({ value }: { value?: string }) {
  if (!value) return null;
  return <small class="mima-admin-enrollment-ref" data-testid="enrollment-ref">Enrollment ref <span class="mima-admin-enrollment-ref-code">{value}</span></small>;
}
type ClassFilter = { id: string; name: string };
type SelectStudent = (student: { id: string; name: string; enrollmentId: string }) => void;

const columns = [
  ['Student', (row: EnrollmentDirectoryRow) => row.studentName],
  ['Class', (row: EnrollmentDirectoryRow) => row.classCode ?? '~'],
  ['Status', (row: EnrollmentDirectoryRow) => statusGroups.indexOf(row.statusGroup)],
  ['First day', (row: EnrollmentDirectoryRow) => row.firstDay ?? ''],
  ['Last day', (row: EnrollmentDirectoryRow) => row.lastDay ?? ''],
  ['Pause window', (row: EnrollmentDirectoryRow) => row.pauseStart ?? ''],
  ['Counts toward spots', (row: EnrollmentDirectoryRow) => Number(row.countsTowardSpots)],
  ['Membership', (row: EnrollmentDirectoryRow) => Number(row.membershipLinked)],
  ['Present / possible', (row: EnrollmentDirectoryRow) => row.rate.present],
  ['Switched from / to', (row: EnrollmentDirectoryRow) => [...row.switchedFrom, ...row.switchedTo].join(', ')],
] as const;

export function EnrollmentDirectory({ session, onUnauthorized, onSelect, initialClass, enrollmentActions, externalRefresh = 0, personLineEnabled = false }: {
  session: AdminSession;
  onUnauthorized: () => void;
  onSelect: SelectStudent;
  initialClass?: ClassFilter;
  enrollmentActions?: EnrollmentActionsContext;
  externalRefresh?: number;
  personLineEnabled?: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const [scope, setScope] = useState<'all' | 'current'>('all');
  const { data, failed, errorStatus } = useAdminResource<EnrollmentDirectoryRow[]>(`enrollments?scope=${scope}`, session, revision + externalRefresh, onUnauthorized, true);
  return (
    <section aria-labelledby="admin-enrollments-title">
      <div class="mima-admin-section-heading">
        <h2 id="admin-enrollments-title">{scope === 'all' ? 'All enrollments' : 'Current enrollments'}</h2>
        <div class="mima-admin-actions">
          <label>Scope <select value={scope} onChange={(event) => setScope(event.currentTarget.value === 'current' ? 'current' : 'all')}>
            <option value="all">All records</option>
            <option value="current">Current only</option>
          </select></label>
          <button type="button" onClick={() => setRevision((value) => value + 1)}>Refresh</button>
        </div>
      </div>
      {failed && <AdminReadError label="enrollments" status={errorStatus} onRetry={() => setRevision((value) => value + 1)} />}
      {data ? <EnrollmentResults rows={data} onSelect={onSelect} initialClass={initialClass} enrollmentActions={enrollmentActions} personLineEnabled={personLineEnabled} />
          : !failed && <AdminLoading label="enrollments" />}
    </section>
  );
}

function EnrollmentResults({ rows, onSelect, initialClass, enrollmentActions, personLineEnabled }: {
  rows: EnrollmentDirectoryRow[];
  onSelect: SelectStudent;
  initialClass?: ClassFilter;
  enrollmentActions?: EnrollmentActionsContext;
  personLineEnabled: boolean;
}) {
  const [filters, setFilters] = useState({ classId: initialClass?.id ?? '', day: '', search: '', spots: false, groups: [] as StatusGroup[] });
  const [sort, setSort] = useState<{ index: number; desc: boolean }>();
  const [limit, setLimit] = useState(PAGE_SIZE);
  // Cards whose "Enrollment details" are open (by enrollmentRowKey), from the details' own toggle event. Kept here, so
  // sorting, filtering and paging keep each card's open state; the details element is controlled from this set.
  const [openCards, setOpenCards] = useState<ReadonlySet<string>>(() => new Set());
  function setCardOpen(key: string, open: boolean) {
    setOpenCards((previous) => {
      if (previous.has(key) === open) return previous;
      const next = new Set(previous);
      if (open) next.add(key);
      else next.delete(key);
      return next;
    });
  }
  function update<K extends keyof typeof filters>(key: K, value: typeof filters[K]) {
    setFilters((previous) => ({ ...previous, [key]: value }));
    setLimit(PAGE_SIZE);
  }
  const classOptions = new Map(rows.map((row) => [classKey(row.classId), row.className]));
  if (initialClass) classOptions.set(initialClass.id, initialClass.name);
  const classes = [...classOptions].sort(([, a], [, b]) => a.localeCompare(b));
  const days = [...new Set(rows.map((row) => row.dayOfWeek).filter(Boolean))].sort();
  const query = filters.search.trim().toLowerCase();
  const matches = rows.filter((row) => (!filters.classId || classKey(row.classId) === filters.classId) &&
    (!filters.day || row.dayOfWeek === filters.day) && (!filters.spots || row.countsTowardSpots) &&
    (!filters.groups.length || filters.groups.includes(row.statusGroup)) && row.studentName.toLowerCase().includes(query));
  if (sort) {
    const key = columns[sort.index][1];
    matches.sort((a, b) => {
      const first = key(a), second = key(b);
      const change = typeof first === 'number' && typeof second === 'number' ? first - second : String(first).localeCompare(String(second));
      return sort.desc ? -change : change;
    });
  }
  function applySort(next?: typeof sort) {
    setSort(next);
    setLimit(PAGE_SIZE);
  }
  const visible = matches.slice(0, limit);
  // Lookalikes are found per layout (from everything that layout shows, action buttons included) across every row that
  // matches the current filters (all pages), so a row whose twin is on a later page still shows its ref. Only visible
  // rows render one. A ref is the record's own id, so Load more, sorts, searches and Scope never change it.
  // An open card's look also includes its open details (what it then paints); the table look never does.
  const lookOptions = { personLine: personLineEnabled, today: today.value, actions: !!enrollmentActions?.enabled };
  const tableRefs = lookalikeEnrollmentRefs(matches, 'table', lookOptions);
  const cardRefs = lookalikeEnrollmentRefs(matches, 'card', { ...lookOptions, openCards });
  const openStudent = (row: EnrollmentDirectoryRow) => onSelect({ id: row.studentId, name: row.studentName, enrollmentId: row.id });
  return (
    <>
      <AdminFilters active={Number(!!filters.classId) + Number(!!filters.day) + Number(filters.spots) + filters.groups.length}
        search={<AdminStudentFilter value={filters.search} onInput={(value) => update('search', value)} />}>
        <div class="mima-admin-filter-fields">
          <label>Class <select value={filters.classId} onChange={(e) => update('classId', e.currentTarget.value)}>
            <option value="">All classes</option>{classes.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select></label>
          <label>Day of week <select value={filters.day} onChange={(e) => update('day', e.currentTarget.value)}>
            <option value="">All days</option>{days.map((day) => <option key={day}>{day}</option>)}
          </select></label>
          <div class="mima-admin-enrollment-spot-filter mima-admin-filter-checks">
            <label><input type="checkbox" checked={filters.spots} onChange={(e) => update('spots', e.currentTarget.checked)} /> Spots-counting only</label>
          </div>
          <label class="mima-admin-enrollment-touch-sort">Sort by
            <select value={sort ? `${sort.index}:${sort.desc}` : ''} onChange={(event) => {
              const [index, descending] = event.currentTarget.value.split(':');
              applySort(index ? { index: Number(index), desc: descending === 'true' } : undefined);
            }}>
              <option value="">Class, status, then student</option>
              {columns.map(([label], index) => <optgroup key={label} label={label}>
                <option value={`${index}:false`}>{label} ↑</option>
                <option value={`${index}:true`}>{label} ↓</option>
              </optgroup>)}
            </select>
          </label>
          <details class="mima-admin-enrollment-status">
            <summary>Status groups{filters.groups.length ? ` (${filters.groups.length})` : ''}</summary>
            <div class="mima-admin-filter-checks">
              {statusGroups.map((group) => <label key={group}>
                <input type="checkbox" checked={filters.groups.includes(group)} onChange={(e) => update('groups',
                  e.currentTarget.checked ? [...filters.groups, group] : filters.groups.filter((entry) => entry !== group))} /> {group}
              </label>)}
            </div>
          </details>
        </div>
      </AdminFilters>
      {matches.length
        ? <p role="status">{matches.length} {matches.length === 1 ? 'enrollment' : 'enrollments'}</p>
        : <p class="mima-admin-empty" role="status">No enrollments match these filters.</p>}
      {!!matches.length && <div class="mima-admin-enrollment-table mima-admin-panel">
        <table class="mima-admin-table" aria-label="Enrollment records">
          <thead><tr>{columns.map(([label], index) => <th key={label} scope="col" aria-sort={sort?.index === index
            ? sort.desc ? 'descending' : 'ascending' : undefined}>
            <button class="mima-admin-enrollment-sort" type="button" onClick={() => applySort({ index, desc: sort?.index === index && !sort.desc })}>
              {label}<span aria-hidden="true">{sort?.index === index ? sort.desc ? '↓' : '↑' : '↕'}</span>
            </button>
          </th>)}{enrollmentActions?.enabled && <th scope="col">Actions</th>}</tr></thead>
          <tbody>{visible.map((row) => (
            <tr key={enrollmentRowKey(row)} onClick={() => openStudent(row)}>
              {personLineEnabled ? (
                <th scope="row" class="mima-admin-enrollment-person-cell">
                  <PersonLine
                    size="sm"
                    name={row.studentName}
                    photos={row.photos ?? []}
                    rank={row.rank || null}
                    startedOn={row.startedOn ?? null}
                  >
                    <button type="button" class="mima-admin-link" onClick={(event) => {
                      event.stopPropagation();
                      openStudent(row);
                    }}>{row.studentName}</button>
                  </PersonLine>
                  <EnrollmentRef value={tableRefs.get(enrollmentRowKey(row))} />
                </th>
              ) : (
                <th scope="row"><button type="button" class="mima-admin-link" onClick={(event) => {
                  event.stopPropagation();
                  openStudent(row);
                }}>{row.studentName}</button><EnrollmentRef value={tableRefs.get(enrollmentRowKey(row))} /></th>
              )}
              <td>{row.className}</td><td><EnrollmentStatusChip row={row} />{distinctRawStatus(row) && <small class="mima-admin-enrollment-raw-status">{row.status}</small>}</td>
              <td><AdminValue value={formatAdminDate(row.firstDay)} /></td><td><AdminValue value={formatAdminDate(row.lastDay)} /></td>
              <td><AdminValue value={pauseWindowText(row)} /></td>
              <td><AdminValue value={spotsText(row)} /></td><td><AdminValue value={membershipText(row)} /></td>
              <td>{rateText(row)}</td>
              <td><AdminValue value={switchedText(row)} /></td>
              {enrollmentActions?.enabled && <td><EnrollmentActionBar target={row} actions={enrollmentActions} /></td>}
            </tr>
          ))}</tbody>
        </table>
      </div>}
      {!!visible.length && <div class="mima-admin-enrollment-cards" aria-label="Enrollment cards">
        {visible.map((row) => <article class="mima-admin-panel mima-admin-enrollment-card" key={enrollmentRowKey(row)}>
          {personLineEnabled ? (
            <div class="mima-admin-enrollment-person">
              <PersonLine
                name={row.studentName}
                photos={row.photos ?? []}
                rank={row.rank || null}
                startedOn={row.startedOn ?? null}
              >
                <h3><button type="button" class="mima-admin-link" onClick={() => openStudent(row)}>{row.studentName}</button></h3>
              </PersonLine>
            </div>
          ) : (
            <h3><button type="button" class="mima-admin-link" onClick={() => openStudent(row)}>{row.studentName}</button></h3>
          )}
          <p>{row.className}</p>
          <div class="mima-admin-enrollment-card-meta">
            <EnrollmentStatusChip row={row} />
            {distinctRawStatus(row) && <small class="mima-admin-enrollment-raw-status">{row.status}</small>}
            {enrollmentDateSummary(row.firstDay, row.lastDay) && (
              <small class="mima-admin-enrollment-dates">{enrollmentDateSummary(row.firstDay, row.lastDay)}</small>
            )}
            <EnrollmentRef value={cardRefs.get(enrollmentRowKey(row))} />
          </div>
          <EnrollmentActionBar target={row} actions={enrollmentActions} />
          <details open={openCards.has(enrollmentRowKey(row))}
            onToggle={(event) => setCardOpen(enrollmentRowKey(row), (event.currentTarget as HTMLDetailsElement).open)}>
            <summary>Enrollment details</summary>
            <dl>
              <dt>Airtable status</dt><dd>{row.status || 'Not recorded'}</dd>
              <dt>First day</dt><dd><AdminValue value={formatAdminDate(row.firstDay)} /></dd>
              <dt>Last day</dt><dd><AdminValue value={formatAdminDate(row.lastDay)} /></dd>
              <dt>Pause window</dt><dd><AdminValue value={pauseWindowText(row)} /></dd>
              <dt>Counts toward spots</dt><dd><AdminValue value={spotsText(row)} /></dd>
              <dt>Membership</dt><dd><AdminValue value={membershipText(row)} /></dd>
              <dt>Present / possible</dt><dd>{rateText(row)}</dd>
              <dt>Switched from / to</dt><dd><AdminValue value={switchedText(row)} /></dd>
            </dl>
          </details>
        </article>)}
      </div>}
      {matches.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)}>Show more enrollments</button>}
    </>
  );
}
