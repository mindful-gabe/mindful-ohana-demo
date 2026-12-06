import { AdminValue } from './AdminValue';
import { AdminFilters } from './AdminFilters';
import { useEffect, useState } from 'preact/hooks';
import type { AdminClass, AdminStudentName, ClassEnrollment } from './types';

import { compareScheduledClasses, isCurrentScheduledClass } from './adminClassSchedule';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { ClassSquareSync } from './ClassSquareSync';
import { ClassEnrollmentActionButtons, EnrollmentActionBar, type EnrollmentActionsContext } from './EnrollmentActions';
import './class-availability.css';

type ClassCard = Omit<AdminClass, 'enrollments'> & { enrollments?: ClassEnrollment[] };

export function ClassBoard({ classes, onSelect, expanded, onExpand, onViewEnrollments, focusClass, rosterStatus, enrollmentActions }: {
  classes: ClassCard[];
  onSelect: (student: AdminStudentName) => void;
  expanded?: string | null;
  onExpand: (id: string | null) => void;
  focusClass?: string;
  rosterStatus?: { failed?: boolean; errorStatus?: number; retry: () => void };
  onViewEnrollments: (entry: Pick<AdminClass, 'id' | 'name'>) => void;
  enrollmentActions?: EnrollmentActionsContext;
}) {
  const [filter, setFilter] = useState('');
  const [availability, setAvailability] = useState('all');
  useEffect(() => {
    if (!focusClass) return;
    const card = document.getElementById(`admin-class-${focusClass}`)?.closest('section');
    card?.scrollIntoView({ block: 'start' });
    card?.querySelector<HTMLButtonElement>('.mima-admin-class-head')?.focus({ preventScroll: true });
  }, [focusClass]);
  const query = filter.trim().toLowerCase();
  const visible = classes.filter((entry) => {
    if (!`${entry.name} ${entry.code ?? ''} ${entry.status}`.toLowerCase().includes(query)) return false;
    if (availability === 'spots') return entry.available !== null && entry.available > 0;
    if (availability === 'full') return entry.available !== null && entry.available <= 0;
    if (availability === 'unknown') return entry.available === null;
    return true;
  });
  const active = visible.filter((entry) => entry.capacity !== null && isCurrentScheduledClass(entry)).sort(compareScheduledClasses);
  const activeIds = new Set(active.map(({ id }) => id));
  const other = visible.filter(({ id }) => !activeIds.has(id));
  function card(entry: ClassCard) {
    const open = (expanded === undefined ? (active[0] ?? other[0])?.id : expanded) === entry.id;
    return (
      <section class="mima-admin-panel" key={entry.id}>
        <button type="button" class="mima-admin-class-head" aria-expanded={open}
          aria-controls={`admin-class-${entry.id}`} onClick={() => onExpand(open ? null : entry.id)}>
          <span><strong>{entry.name}</strong><small>{[entry.code, entry.status, entry.ageGroup, entry.location].filter(Boolean).join(' · ')}</small></span>
          <span class="mima-admin-metrics">
            <span><b><AdminValue value={entry.capacity} /></b> {entry.capacity === null ? 'No capacity set' : 'Capacity'}</span>
            <span title="Regular-season spots reserved"><b><AdminValue value={entry.filled} /></b> Enrolled</span>
            <span class={entry.available !== null && entry.available <= 0 ? 'mima-admin-full'
              : entry.available !== null && entry.available <= 3 ? 'mima-admin-warning' : ''}>
              <b><AdminValue value={entry.available === null ? null : Math.max(0, entry.available)} /></b> Spots left
              {entry.overbooked && entry.available !== null && (
                <>
                  {entry.filled !== null && entry.capacity !== null && (
                    <small class="mima-enroll-option-cap mima-enroll-option-cap--amber" data-testid="class-overcap-badge">
                      {entry.filled}/{entry.capacity}
                    </small>
                  )}
                  <small>Over by {Math.abs(entry.available)}</small>
                </>
              )}
            </span>
            <span class="mima-admin-square"><ClassSquareSync entry={entry} /></span>
            {entry.capacity !== null && entry.capacity > 0 && entry.filled !== null &&
              <progress class="mima-admin-spots-bar" aria-label="Filled spots" max={entry.capacity} value={Math.min(entry.filled, entry.capacity)} />}
          </span>
        </button>
        {entry.overbooked && entry.available !== null && <details class="mima-admin-capacity-explanation">
          <summary title={`Capacity ${entry.capacity ?? 'unknown'} minus ${entry.filled ?? 'unknown'} reserved spots`}>Why over by {Math.abs(entry.available)}?</summary>
          <p>Regular-season spots available are capacity minus reserved spots. Square can sell zero spots when a class is over capacity.</p>
          <dl><dt>Capacity</dt><dd>{entry.capacity ?? 'Not recorded'}</dd>
            <dt>Reserved spots</dt><dd>{entry.filled ?? 'Not recorded'}</dd>
            <dt>Spots available</dt><dd>{entry.available}</dd>
            {!!entry.heldNotCounted && <><dt>Current enrollments outside reserved count</dt><dd>{entry.heldNotCounted}</dd></>}
          </dl>
        </details>}
        <div id={`admin-class-${entry.id}`} hidden={!open} class="mima-admin-class-body">
          {open && <>
            {!!entry.heldNotCounted && <p>{entry.heldNotCounted} additional current enrollments outside reserved count</p>}
            {entry.availabilityLabel && <p>{entry.availabilityLabel}</p>}
            <div class="mima-admin-actions">
              <button type="button" class="mima-admin-class-enrollments" onClick={() => onViewEnrollments(entry)}>View class enrollments</button>
              <ClassEnrollmentActionButtons targetClass={entry} actions={enrollmentActions} />
            </div>
            {rosterStatus
              ? rosterStatus.failed
                ? <AdminReadError label="class roster" status={rosterStatus.errorStatus} onRetry={rosterStatus.retry} />
                : <AdminLoading label="class roster" />
              : entry.enrollments?.length ? <EnrollmentTable rows={entry.enrollments} onSelect={onSelect} enrollmentActions={enrollmentActions} />
                : !entry.enrollments || (entry.filled ?? 0) > 0
                  ? <p class="mima-admin-empty" role="status">{entry.enrollments
                    ? 'Airtable reports reserved spots, but no current enrollments are linked to this class.'
                    : 'Airtable did not return a roster for this class.'}</p>
                  : <p class="mima-admin-empty">No current enrollments.</p>}
          </>}
        </div>
      </section>
    );
  }

  return (
    <>
      <p>Regular-season capacity · Attendance over the last 60 days</p>
      <AdminFilters active={Number(availability !== 'all')} search={<label>Find a class <input type="search" value={filter} onInput={(event) => setFilter(event.currentTarget.value)} /></label>}>
        <div class="mima-admin-filter-fields">
          <label>Spot availability <select value={availability} onChange={(event) => setAvailability(event.currentTarget.value)}>
            <option value="all">All classes</option>
            <option value="spots">Spots left</option>
            <option value="full">Full or over capacity</option>
            <option value="unknown">Capacity unknown</option>
          </select></label>
        </div>
      </AdminFilters>
      <div class="mima-admin-class-list">{active.map(card)}</div>
      {!!other.length && <details open={other.some(({ id }) => id === focusClass) || (active.length === 0 && (!!query || availability !== 'all')) ? true : undefined}><summary>Other classes ({other.length})</summary>
        <div class="mima-admin-class-list">{other.map(card)}</div>
      </details>}
      {!visible.length && <p class="mima-admin-empty" role="status">No classes match these filters.</p>}
    </>
  );
}

function EnrollmentTable({ rows, onSelect, enrollmentActions }: {
  rows: ClassEnrollment[];
  onSelect: (student: AdminStudentName) => void;
  enrollmentActions?: EnrollmentActionsContext;
}) {
  const showActions = enrollmentActions?.enabled === true;
  return (
    <table class="mima-admin-table">
      <thead><tr><th scope="col">Student</th><th scope="col">Attendance</th>{showActions && <th scope="col">Actions</th>}</tr></thead>
      <tbody>{rows.map((entry) => (
        <tr key={`${entry.id}:${entry.studentId}`}>
          <td><button class="mima-admin-link" onClick={() => onSelect({ id: entry.studentId, name: entry.studentName })}>
            {entry.studentName}
          </button><small>{entry.status}</small></td>
          <td>{entry.rate?.possible
            ? <><strong>{entry.rate.percent}%</strong><small>{entry.rate.attended} of {entry.rate.possible} sessions</small></>
            : entry.rate ? 'No scheduled sessions' : 'Rate unavailable'}</td>
          {showActions && <td><EnrollmentActionBar target={entry} actions={enrollmentActions} /></td>}
        </tr>
      ))}</tbody>
    </table>
  );
}
