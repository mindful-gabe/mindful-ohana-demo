import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { classWeekdays } from './adminClassSchedule';
import { formatAdminDate } from './adminDates';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { birthdayLabel, filterBirthdays, type BirthdaysFilters } from './birthdaysTypes';
import { birthdaysCsv } from './birthdaysCsv';
import { useBirthdays } from './useBirthdays';
import { downloadCsv } from '../ui/OfficePrint';
import './birthdays.css';

export function Birthdays({ session, onUnauthorized, onSelect }: {
  session: AdminSession; onUnauthorized: () => void;
  onSelect: (student: { id: string; name: string }) => void;
}) {
  const report = useBirthdays(session, onUnauthorized);
  const [filters, setFilters] = useState<BirthdaysFilters>({ classId: '', day: '' });
  const change = (key: keyof BirthdaysFilters, value: string) => setFilters((previous) => ({ ...previous, [key]: value }));
  if (report.enabled === false) return null;
  const data = report.data;
  const dates = data ? filterBirthdays(data.dates, filters) : [];
  const count = dates.reduce((n, group) => n + group.students.length, 0);
  return <section class="mima-admin-birthdays" aria-labelledby="admin-birthdays-heading">
    <div class="mima-admin-section-heading"><h2 id="admin-birthdays-heading">Birthdays</h2>
      <button type="button" onClick={report.refresh}>Refresh</button></div>
    {report.failed && <AdminReadError label="birthdays" status={report.errorStatus} onRetry={report.refresh} />}
    {!data ? !report.failed && <AdminLoading label="birthdays" /> : <>
      <p>{formatAdminDate(data.window.from)} – {formatAdminDate(data.window.to)} · Pacific/Honolulu</p>
      <dl class="mima-admin-birthdays-totals" aria-label="All current students totals">
        <div><dt>Today</dt><dd>{data.totals.today}</dd></div>
        <div><dt>This week</dt><dd>{data.totals.thisWeek}</dd></div>
        <div><dt>Upcoming birthdays</dt><dd>{data.totals.upcoming}</dd></div>
        <div><dt>No birthday on file</dt><dd>{data.totals.noBirthdayOnFile}</dd></div>
      </dl>
      <p>Totals cover current students before filters. This week means today through Sunday, within the studio week
        ({formatAdminDate(data.week.from)} – {formatAdminDate(data.week.to)}). The list includes today and the next 30 days.</p>
      <div class="mima-admin-birthdays-filters">
        <label>Day<select aria-label="Day" value={filters.day} onChange={(event) => change('day', event.currentTarget.value)}>
          <option value="">All days</option>{classWeekdays.map((day) => <option key={day}>{day}</option>)}
        </select></label>
        <label>Class<select aria-label="Class" value={filters.classId} onChange={(event) => change('classId', event.currentTarget.value)}>
          <option value="">All classes</option>{data.classes.map((cls) => <option key={cls.id} value={cls.id}>{cls.name}</option>)}
        </select></label>
      </div>
      <div class="mima-admin-actions"><button type="button" disabled={!count}
        onClick={() => downloadCsv(`birthdays-${data.asOf}.csv`, birthdaysCsv(data, dates))}>Download CSV</button></div>
      <p role="status">{count} {count === 1 ? 'birthday' : 'birthdays'}</p>
      {!count && <p class="mima-admin-empty">No birthdays match this window and these filters.</p>}
      <div class="mima-admin-birthdays-dates">{dates.map((group) => <section class="mima-admin-panel" key={group.date}
        aria-label={birthdayLabel(group.date.slice(5))}>
        <h3>{birthdayLabel(group.date.slice(5))}</h3>
        <div class="mima-admin-birthdays-badges">{group.today && <span class="mima-admin-chip">Today</span>}
          {group.thisWeek && <span class="mima-admin-chip">This week</span>}</div>
        <ul class="mima-admin-birthdays-students">{group.students.map((row) => <li key={row.studentId}>
          <h4><button type="button" class="mima-admin-link" onClick={() => onSelect({ id: row.studentId, name: row.studentName })}>{row.studentName}</button></h4>
          <p>Birthday {birthdayLabel(row.birthdayMonthDay)} · Turning {row.turningAge} · {row.daysUntil === 0 ? 'Today' : `In ${row.daysUntil} ${row.daysUntil === 1 ? 'day' : 'days'}`}</p>
          {row.classes.length ? <ul class="mima-admin-birthdays-classes">{row.classes.map((cls) => <li key={cls.id}>
            {cls.day || 'Day not recorded'} · {cls.time || 'Time not recorded'} · {cls.name}
          </li>)}</ul> : <p>Class not recorded.</p>}
        </li>)}</ul>
      </section>)}</div>
      <p>February 29 birthdays are shown on February 28 in non-leap years. Missing or invalid birthdays are counted as no birthday on file.</p>
    </>}
  </section>;
}
