import { useState } from 'preact/hooks';
import { toCsv } from '../domain/officePrint';
import { BeltBar } from '../ui/BeltBar';
import { downloadCsv } from '../ui/OfficePrint';
import { classWeekday, classWeekdays, compareScheduledClasses, isCurrentScheduledClass } from './adminClassSchedule';
import { ClassRosterPrint } from './ClassRosterPrint';
import { EnrollmentStatusChip } from './EnrollmentStatusChip';
import { enrollmentStatusGroup } from './enrollmentStatus';
import { AdminLoading, AdminReadError } from './AdminReadState';
import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';
import type { AdminDayRoster, AdminStudentName } from './types';
import './enrollments-by-day.css';

type Weekday = typeof classWeekdays[number];

type SelectStudent = (student: AdminStudentName & { enrollmentId: string }) => void;

export function EnrollmentsByDay({ session, onUnauthorized, onSelect }: {
  session: AdminSession;
  onUnauthorized: () => void;
  onSelect: SelectStudent;
}) {
  const [refresh, setRefresh] = useState(0);
  const { data, failed, errorStatus } = useAdminResource<AdminDayRoster[]>('enrollments-by-day', session, refresh, onUnauthorized, true);
  return (
    <section aria-labelledby="admin-enrollment-day-heading">
      <div class="mima-admin-section-heading">
        <h2 id="admin-enrollment-day-heading">Enrollments by day</h2>
        <button type="button" onClick={() => setRefresh((value) => value + 1)}>Refresh</button>
      </div>
      {failed && <AdminReadError label="class rosters" status={errorStatus} onRetry={() => setRefresh((value) => value + 1)} />}
      {data ? <DayRosters classes={data} onSelect={onSelect} /> : !failed && <AdminLoading label="class rosters" />}
    </section>
  );
}

function DayRosters({ classes, onSelect }: { classes: AdminDayRoster[]; onSelect: SelectStudent }) {
  const scheduled = classes.filter(isCurrentScheduledClass).sort(compareScheduledClasses);
  const dayHasClasses = (day: Weekday) => scheduled.some((entry) => classWeekday(entry) === day);
  const days = classWeekdays.filter((day, index) => index < 4 || dayHasClasses(day));
  const [day, setDay] = useState(() => days.find(dayHasClasses) ?? days[0]);
  const [classId, setClassId] = useState<string>();
  const [preview, setPreview] = useState(false);
  const visibleDay = days.includes(day) ? day : days[0];
  const onDay = scheduled.filter((entry) => classWeekday(entry) === visibleDay);
  const selected = onDay.find((entry) => entry.id === classId) ?? onDay[0];
  const students = [...(selected?.enrollments ?? [])].sort((a, b) => a.studentName.localeCompare(b.studentName));
  const signInStudents = students.filter(({ status }) => ['Active', 'Leaving'].includes(enrollmentStatusGroup(status)));

  function downloadRoster() {
    if (!selected || !students.length) return;
    const className = selected.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    downloadCsv(`mima-class-roster-${visibleDay.toLowerCase()}-${className || selected.id}.csv`, toCsv([
      ['Day', 'Class', 'Student', 'Enrollment status'],
      ...students.map(({ studentName, status }) => [visibleDay, selected.name, studentName, status]),
    ]));
  }

  return (
    <>
      <div class="mima-admin-actions mima-admin-day-pills" role="group" aria-label="Class day">
        {days.map((item) => <button key={item} type="button" aria-pressed={item === visibleDay} onClick={() => {
          setDay(item);
          setClassId(undefined);
        }}>{item}</button>)}
      </div>
      {selected ? <>
        {onDay.length > 1 && <div class="mima-admin-actions mima-admin-day-pills" role="group" aria-label="Classes on selected day">
          {onDay.map((entry) => <button key={entry.id} type="button" aria-pressed={entry.id === selected.id}
            onClick={() => setClassId(entry.id)}>{entry.name}</button>)}
        </div>}
        <div class="mima-admin-section-heading">
          <h3>{selected.name}</h3>
          <div class="mima-admin-actions">
            <p role="status">{students.length} {students.length === 1 ? 'enrollment record' : 'enrollment records'}</p>
            {!!students.length && <button type="button" onClick={downloadRoster}>Download roster CSV</button>}
            {!!signInStudents.length && <button type="button" onClick={() => setPreview(true)}>Preview sign-in sheet</button>}
          </div>
        </div>
        {students.length ? <ul class="mima-admin-day-students">
          {students.map((entry) => (
            <li class="mima-admin-panel" key={`${entry.id}:${entry.studentId}`}>
              <DayPortrait name={entry.studentName} photo={entry.photo} />
              <BeltBar rank={entry.rank} class="mima-admin-day-belt" />
              <button type="button" class="mima-admin-link" onClick={() => onSelect({
                id: entry.studentId, name: entry.studentName, enrollmentId: entry.id,
              })}>{entry.studentName}</button>
              <EnrollmentStatusChip row={{ status: entry.status, statusGroup: enrollmentStatusGroup(entry.status) }} raw />
            </li>
          ))}
        </ul> : <p class="mima-admin-empty">No current enrollments for this class.</p>}
        {preview && <ClassRosterPrint name={selected.name} day={visibleDay} students={signInStudents} onClose={() => setPreview(false)} />}
      </> : <p class="mima-admin-empty" role="status">No scheduled classes on {visibleDay}.</p>}
    </>
  );
}

function DayPortrait({ name, photo }: { name: string; photo: string | null }) {
  const [failedPhoto, setFailedPhoto] = useState<string>();
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => Array.from(part)[0]).join('');
  return (
    <div class="mima-admin-day-portrait" aria-hidden="true">
      {photo && photo !== failedPhoto
        ? <img src={photo} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setFailedPhoto(photo)} />
        : <span>{initials}</span>}
    </div>
  );
}
