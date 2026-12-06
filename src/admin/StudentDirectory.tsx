import { AdminStudentFilter } from './AdminStudentFilter';
import { AdminValue } from './AdminValue';
import { AdminFilters } from './AdminFilters';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { formatAdminDate } from './adminDates';
import { useState } from 'preact/hooks';
import { PersonLine } from '../ui/PersonLine';
import type { AdminSession } from './api';
import type { StudentDirectoryRow } from './studentDirectoryTypes';
import { useAdminResource } from './useAdminResource';
import './student-directory.css';

const PAGE_SIZE = 50;
const normalize = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const ageBand = (age: number | null) => age === null ? '' : age <= 6 ? '≤6' : age <= 9 ? '7–9' : age <= 12 ? '10–12' : age <= 17 ? '13–17' : '18+';

export function StudentDirectory({ session, onUnauthorized, onSelect, personLineEnabled = false }: {
  session: AdminSession;
  onUnauthorized: () => void;
  onSelect: (student: Pick<StudentDirectoryRow, 'id' | 'name'>) => void;
  personLineEnabled?: boolean;
}) {
  const [revision, setRevision] = useState(0);
  const { data, failed, errorStatus } = useAdminResource<StudentDirectoryRow[]>('students', session, revision, onUnauthorized, true);
  return (
    <section aria-labelledby="admin-students-title">
      <div class="mima-admin-section-heading">
        <h2 id="admin-students-title">Students</h2>
        <button type="button" onClick={() => setRevision((value) => value + 1)}>Refresh</button>
      </div>
      {failed && <AdminReadError label="students" status={errorStatus} onRetry={() => setRevision((value) => value + 1)} />}
      {data ? <StudentResults students={data} onSelect={onSelect} personLineEnabled={personLineEnabled} /> : !failed && <AdminLoading label="students" />}
    </section>
  );
}

function StudentResults({ students, onSelect, personLineEnabled }: {
  students: StudentDirectoryRow[];
  onSelect: (student: StudentDirectoryRow) => void;
  personLineEnabled: boolean;
}) {
  const [filter, setFilter] = useState({ name: '', enrolled: 'yes', type: '', classId: '', age: '', missing: false, prospects: false, sort: 'name' });
  const [limit, setLimit] = useState(PAGE_SIZE);
  function change<K extends keyof typeof filter>(key: K, value: typeof filter[K]) {
    setFilter((previous) => ({ ...previous, [key]: value }));
    setLimit(PAGE_SIZE);
  }
  const query = normalize(filter.name.trim());
  // v1.14.54 (CALAHR round 5, item 5): DEPRECATED classes are left out of the Class filter.
  const classOptions = [...new Map(students.flatMap(({ enrollments }) => enrollments.map((e) => [e.classId ?? 'unknown', e.className] as const)))]
    .filter(([, name]) => !/deprecated/i.test(name ?? ''))
    .sort(([, a], [, b]) => a.localeCompare(b));
  const types = [...new Set(students.flatMap((student) => student.types))].sort();
  const visible = students.filter((student) => (filter.prospects || student.enrollmentCount > 0) &&
    (filter.enrolled === '' || student.enrolled === (filter.enrolled === 'yes')) &&
    (!filter.type || student.types.includes(filter.type)) &&
    (!filter.classId || student.enrollments.some((e) => (e.classId ?? 'unknown') === filter.classId)) &&
    (!filter.age || ageBand(student.age) === filter.age) && (!filter.missing || student.dobMissing) &&
    query.split(/\s+/).every((term) => normalize(student.name).includes(term)));
  if (filter.sort === 'age') visible.sort((a, b) => (a.age ?? Infinity) - (b.age ?? Infinity));
  if (filter.sort === 'classes') visible.sort((a, b) => b.enrollments.length - a.enrollments.length);
  return (
    <>
      <AdminFilters active={Number(filter.enrolled !== 'yes') + Number(!!filter.type) + Number(!!filter.classId) +
        Number(!!filter.age) + Number(filter.missing) + Number(filter.prospects) + Number(filter.sort !== 'name')}
        search={<AdminStudentFilter value={filter.name} onInput={(value) => change('name', value)} />}>
        <div class="mima-admin-filter-fields">
          <label>Enrolled <select value={filter.enrolled} onChange={(e) => change('enrolled', e.currentTarget.value)}>
            <option value="yes">Yes</option><option value="no">No</option><option value="">All</option>
          </select></label>
          <label>Type <select value={filter.type} onChange={(e) => change('type', e.currentTarget.value)}>
            <option value="">All</option>{types.map((type) => <option key={type}>{type}</option>)}
          </select></label>
          <label>Class <select value={filter.classId} onChange={(e) => change('classId', e.currentTarget.value)}>
            <option value="">All</option>{classOptions.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
          </select></label>
          <label>Age <select value={filter.age} onChange={(e) => change('age', e.currentTarget.value)}>
            <option value="">All</option>{['≤6', '7–9', '10–12', '13–17', '18+'].map((band) => <option key={band}>{band}</option>)}
          </select></label>
          <label>Sort by <select value={filter.sort} onChange={(e) => change('sort', e.currentTarget.value)}>
            <option value="name">Last name</option><option value="age">Age</option><option value="classes">Current classes</option>
          </select></label>
        </div>
        <div class="mima-admin-filter-checks">
          <label><input type="checkbox" checked={filter.missing} onChange={(e) => change('missing', e.currentTarget.checked)} /> Missing DOB</label>
          <label><input type="checkbox" checked={filter.prospects} onChange={(e) => {
            const checked = e.currentTarget.checked;
            setFilter((previous) => ({ ...previous, prospects: checked, enrolled: checked ? '' : previous.enrolled }));
            setLimit(PAGE_SIZE);
          }} /> Show prospects</label>
        </div>
      </AdminFilters>
      {visible.length
        ? <p role="status">{visible.length} {visible.length === 1 ? 'student' : 'students'}</p>
        : <p class="mima-admin-empty" role="status">No students match these filters.</p>}
      <div class="mima-admin-student-directory">
        {visible.slice(0, limit).map((student) => (
          <article key={student.id} class="mima-admin-panel mima-admin-student-card" aria-label={student.name}>
            {personLineEnabled ? (
              <div class="mima-admin-student-person">
                <PersonLine
                  name={student.name}
                  photos={student.photos ?? []}
                  rank={student.rank || null}
                  startedOn={student.startedOn ?? null}
                >
                  <h3><button class="mima-admin-link" type="button" onClick={() => onSelect(student)}>{student.name}</button></h3>
                </PersonLine>
              </div>
            ) : (
              <h3><button class="mima-admin-link" type="button" onClick={() => onSelect(student)}>{student.name}</button></h3>
            )}
            <dl class="mima-admin-student-essentials">
              <dt>Age</dt><dd><AdminValue value={student.age} /> {student.dobMissing && <span class="mima-admin-chip">DOB missing</span>}</dd>
              <dt>Enrolled</dt><dd>{student.enrolled ? 'Yes' : 'No'}</dd>
              <dt>Current classes</dt><dd>{student.enrollments.length ? <ul class="mima-admin-student-classes">
                {student.enrollments.map((enrollment) => <li class="mima-admin-chip" key={enrollment.id}>{enrollment.className}</li>)}
              </ul> : 'None'}</dd>
            </dl>
            <details>
              <summary>Student details</summary>
              <dl>
                <dt>Type</dt><dd>{student.types.join(', ') || 'Not recorded'}</dd>
                <dt>Rank</dt><dd>{student.rank || 'Not recorded'}</dd>
                <dt>Guardians</dt><dd>{student.guardians.join(', ') || 'None linked'}</dd>
                <dt>Enrollments ever</dt><dd>{student.enrollmentCount}</dd>
              </dl>
              {!!student.enrollments.length && <ul class="mima-admin-student-dates">
                {student.enrollments.map((enrollment) => <li key={enrollment.id}>
                  <strong>{enrollment.className}</strong>
                  <dl><dt>First day</dt><dd><AdminValue value={formatAdminDate(enrollment.firstDay)} /></dd>
                    <dt>Last day</dt><dd><AdminValue value={formatAdminDate(enrollment.lastDay)} /></dd></dl>
                </li>)}
              </ul>}
            </details>
          </article>
        ))}
      </div>
      {visible.length > limit && <button type="button" onClick={() => setLimit(limit + PAGE_SIZE)}>Show more students</button>}
    </>
  );
}
