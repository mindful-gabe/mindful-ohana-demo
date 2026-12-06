import { useEffect, useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { classWeekdays } from './adminClassSchedule';
import { plural } from './plural';
import { formatAdminDate } from './adminDates';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { EnrollmentActionBar, type EnrollmentActionsContext } from './EnrollmentActions';
import { filterTrialsWaitlist, type TrialsWaitlistFilters } from './trialsWaitlistTypes';
import { trialsWaitlistCsv } from './trialsWaitlistCsv';
import { useTrialsWaitlist } from './useTrialsWaitlist';
import { downloadCsv } from '../ui/OfficePrint';
import { PersonLine } from '../ui/PersonLine';
import './trials-waitlist.css';

export function TrialsWaitlist({ session, onUnauthorized, onSelect, onContacts, enrollmentActions, externalRefresh = 0, personLineEnabled = false }: {
  session: AdminSession; onUnauthorized: () => void;
  onSelect: (student: { id: string; name: string; enrollmentId?: string }) => void;
  onContacts?: () => void;
  enrollmentActions?: EnrollmentActionsContext;
  externalRefresh?: number;
  personLineEnabled?: boolean;
}) {
  const report = useTrialsWaitlist(session, onUnauthorized);
  useEffect(() => {
    if (externalRefresh > 0) report.refresh();
  }, [externalRefresh]);
  const [filters, setFilters] = useState<TrialsWaitlistFilters>({ classId: '', day: '', status: '', readyOnly: false });
  const change = <K extends keyof TrialsWaitlistFilters>(key: K, value: TrialsWaitlistFilters[K]) =>
    setFilters((previous) => ({ ...previous, [key]: value }));
  if (report.enabled === false) return null;
  const data = report.data;
  const classes = data ? filterTrialsWaitlist(data.classes, filters) : [];
  const enrollmentCount = classes.reduce((total, cls) => total + cls.enrollments.length, 0);
  const options = [...(data?.classes ?? [])].sort((a, b) => a.name.localeCompare(b.name));
  return <section class="mima-admin-waitlist" aria-labelledby="admin-waitlist-heading">
    <div class="mima-admin-section-heading">
      <h2 id="admin-waitlist-heading">Trials &amp; waitlist</h2>
      <button type="button" onClick={report.refresh}>Refresh</button>
    </div>
    {report.failed && <AdminReadError label="trials and waitlist" status={report.errorStatus} onRetry={report.refresh} />}
    {!data ? !report.failed && <AdminLoading label="trials and waitlist" /> : <>
      <p>As of {formatAdminDate(data.asOf)}. This week: {formatAdminDate(data.week.from)} – {formatAdminDate(data.week.to)}.</p>
      <dl class="mima-admin-waitlist-totals" aria-label="All classes totals">
        <div><dt>Trials this week</dt><dd>{data.totals.trialsThisWeek}</dd></div>
        <div><dt>Waitlisted</dt><dd>{data.totals.waitlisted}</dd></div>
        <div><dt>Classes with open spots</dt><dd>{data.totals.classesWithOpenSpots}</dd></div>
      </dl>
      <p>Totals cover all classes before filters. Trial totals use the enrollment start date. Sorted by longest waiting within each class; classes with the longest waits appear first.</p>
      <div class="mima-admin-waitlist-filters">
        <label>Day<select aria-label="Day" value={filters.day} onChange={(event) => change('day', event.currentTarget.value)}>
          <option value="">All days</option>{classWeekdays.map((day) => <option key={day}>{day}</option>)}
        </select></label>
        <label>Class<select aria-label="Class" value={filters.classId} onChange={(event) => change('classId', event.currentTarget.value)}>
          <option value="">All classes</option>{options.map((cls) => <option key={cls.id} value={cls.id}>{cls.name}</option>)}
        </select></label>
        <label>Status<select aria-label="Status" value={filters.status} onChange={(event) => change('status', event.currentTarget.value as TrialsWaitlistFilters['status'])}>
          <option value="">Trial / Waitlisted</option><option value="Trial">Trial</option><option value="Waitlisted">Waitlisted</option>
        </select></label>
        <label class="mima-admin-waitlist-ready"><input type="checkbox" aria-label="Ready to offer only" checked={filters.readyOnly}
          onChange={(event) => change('readyOnly', event.currentTarget.checked)} />Ready to offer only</label>
      </div>
      <div class="mima-admin-actions">
        <button type="button" disabled={!classes.length} onClick={() => downloadCsv(`trials-waitlist-${data.asOf}.csv`, trialsWaitlistCsv(data, classes))}>Download CSV</button>
        {onContacts && <button type="button" onClick={onContacts}>Contacts directory</button>}
      </div>
      <p role="status">{classes.length} {plural(classes.length, 'class', 'classes')} · {enrollmentCount} {plural(enrollmentCount, 'enrollment')}</p>
      {!classes.length && <p class="mima-admin-empty">No classes or enrollments match these filters.</p>}
      <div class="mima-admin-waitlist-classes">
        {classes.map((cls) => <section class="mima-admin-panel" key={cls.id} aria-label={cls.name}>
          <h3>{cls.name}</h3>
          <p>{cls.day || 'Day not recorded'} · {cls.time || 'Time not recorded'} · {cls.status}</p>
          <dl class="mima-admin-waitlist-capacity">
            <div><dt>Capacity</dt><dd>{cls.capacity ?? 'Not recorded'}</dd></div>
            <div><dt>Filled</dt><dd>{cls.filled ?? 'Not recorded'}</dd></div>
            <div><dt>Available</dt><dd>{cls.available ?? 'Not recorded'}{cls.available !== null && cls.available < 0 ? ' (over capacity)' : ''}</dd></div>
          </dl>
          {cls.readyToOffer && <p class="mima-admin-waitlist-offer">Ready to offer</p>}
          {!cls.enrollments.length && <p>No trials or waitlisted enrollments in this class.</p>}
          <ul class="mima-admin-waitlist-students">
            {cls.enrollments.map((row) => <li key={`${row.enrollmentId}:${row.studentId}`}>
              {personLineEnabled ? (
                <div class="mima-admin-waitlist-person">
                  <PersonLine
                    size="sm"
                    name={row.studentName}
                    photos={row.photos ?? []}
                    rank={row.rank ?? null}
                    startedOn={row.startedOn ?? null}
                  >
                    <h4><button type="button" class="mima-admin-link" onClick={() => onSelect({ id: row.studentId, name: row.studentName, enrollmentId: row.enrollmentId })}>{row.studentName}</button></h4>
                  </PersonLine>
                </div>
              ) : (
                <h4><button type="button" class="mima-admin-link" onClick={() => onSelect({ id: row.studentId, name: row.studentName, enrollmentId: row.enrollmentId })}>{row.studentName}</button></h4>
              )}
              <p>{row.status} · {row.enrollmentStatus}</p>
              <EnrollmentActionBar
                target={{
                  id: row.enrollmentId,
                  studentId: row.studentId,
                  studentName: row.studentName,
                  classId: cls.id,
                  className: cls.name,
                  status: row.enrollmentStatus,
                  firstDay: row.startDate,
                }}
                actions={enrollmentActions}
              />
              <dl class="mima-admin-waitlist-details">
                <div><dt>Start date</dt><dd>{formatAdminDate(row.startDate, 'Not recorded')}</dd></div>
                <div><dt>Created date</dt><dd>{formatAdminDate(row.createdDate, 'Not recorded')}</dd></div>
                <div><dt>Days waiting</dt><dd>{row.daysWaiting ?? 'Not recorded'}</dd></div>
                <div><dt>Waiting since</dt><dd>{formatAdminDate(row.waitingSince, 'Not recorded')}</dd></div>
                <div><dt>Age</dt><dd>{row.age ?? 'Not recorded'}</dd></div>
                <div><dt>Birth year-month</dt><dd>{row.birthMonth ?? 'Not recorded'}</dd></div>
              </dl>
            </li>)}
          </ul>
        </section>)}
      </div>
      <p>Waiting time starts on the enrollment’s created date, falling back to its start date. Future dates show zero days; missing dates stay unknown.
        Ready to offer means the class has available spots and a waitlisted enrollment. Availability uses regular-season Airtable formulas and can include inactive classes; check the class status before offering a place.</p>
    </>}
  </section>;
}
