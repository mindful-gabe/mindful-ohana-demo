import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { classWeekdays } from './adminClassSchedule';
import { plural } from './plural';
import { AdminLoading, AdminReadError } from './AdminReadState';
import { contactIssues, contactStatuses, filterContacts, groupContacts, type DirectoryGuardian } from './contactsDirectoryTypes';
import { contactsCsv } from './contactsCsv';
import { useContactsDirectory } from './useContactsDirectory';
import { downloadCsv } from '../ui/OfficePrint';
import './contacts-directory.css';

export function ContactsDirectory({ session, onUnauthorized, onSelect, onGuardians }: {
  session: AdminSession; onUnauthorized: () => void;
  onSelect: (student: { id: string; name: string; enrollmentId?: string }) => void;
  onGuardians: () => void;
}) {
  const [classId, setClassId] = useState('');
  const [day, setDay] = useState('');
  const [status, setStatus] = useState('');
  const [missingOnly, setMissingOnly] = useState(false);
  const [includeTrials, setIncludeTrials] = useState(false);
  const report = useContactsDirectory(session, onUnauthorized, includeTrials);
  if (report.enabled === false || report.enabled === undefined && !report.failed) return null;
  const data = report.data;
  const rows = filterContacts(data?.students ?? [], { classId, day, status, missingOnly, includeTrials });
  const classes = [...new Map(data?.students.flatMap((row) => row.classes.map((entry) => [entry.id, entry.name] as const)) ?? [])]
    .sort((a, b) => a[1].localeCompare(b[1]));
  return <section class="mima-admin-contacts" aria-labelledby="admin-contacts-heading">
    <div class="mima-admin-section-heading"><h2 id="admin-contacts-heading">Contacts directory</h2>
      <button type="button" onClick={report.refresh}>Refresh</button></div>
    <button type="button" onClick={onGuardians}>Find by name in Guardian directory</button>
    {report.failed && <AdminReadError label="contacts directory" status={report.errorStatus} onRetry={report.refresh} />}
    {!data ? !report.failed && <AdminLoading label="contacts directory" /> : <>
      <p>Current students and their guardians. Each student appears once, under the first matching class, with all matching classes listed.</p>
      <div class="mima-admin-contacts-filters">
        <label>Day<select aria-label="Day" value={day} onChange={(event) => setDay(event.currentTarget.value)}>
          <option value="">All days</option>{classWeekdays.map((name) => <option key={name} value={name}>{name}</option>)}
        </select></label>
        <label>Class<select aria-label="Class" value={classId} onChange={(event) => setClassId(event.currentTarget.value)}>
          <option value="">All classes</option>{classes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Status<select aria-label="Status" value={status} onChange={(event) => setStatus(event.currentTarget.value)}>
          <option value="">All current statuses</option>{contactStatuses.filter((value) => includeTrials || value !== 'Trial')
            .map((value) => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <label class="mima-admin-contacts-check"><input type="checkbox" checked={missingOnly}
          onChange={(event) => setMissingOnly(event.currentTarget.checked)} />Missing info only</label>
        <label class="mima-admin-contacts-check"><input type="checkbox" checked={includeTrials}
          onChange={(event) => { setIncludeTrials(event.currentTarget.checked); if (status === 'Trial') setStatus(''); }} />Include trials</label>
      </div>
      <button type="button" disabled={!rows.length && !data.staff.length}
        onClick={() => downloadCsv(`contacts-${data.asOf}.csv`, contactsCsv(data, rows))}>Download CSV</button>
      <p role="status">{rows.length} {plural(rows.length, 'student')}</p>
      {!rows.length && <p class="mima-admin-empty">No students match these filters.</p>}
      {groupContacts(rows).map((group) => <section key={group.class.id} aria-label={`${group.class.name} contacts`}>
        <h3>{[group.class.day, group.class.time, group.class.name].filter(Boolean).join(' · ')}</h3>
        <ul class="mima-admin-contacts-list">{group.students.map((row) => <li key={row.studentId} class="mima-admin-panel">
          <h4><button type="button" class="mima-admin-link" onClick={() => onSelect({ id: row.studentId,
            name: row.studentName, enrollmentId: row.classes[0]?.enrollmentId })}>{row.studentName}</button></h4>
          <p>{row.classes.map((entry) => `${[entry.day, entry.time, entry.name].filter(Boolean).join(' · ')} (${entry.contactStatus})`).join('; ')}</p>
          {contactIssues(row).length > 0 && <p class="mima-admin-contacts-issues">{contactIssues(row).join(' · ')}</p>}
          {row.guardians.map((guardian) => <Guardian key={guardian.id} guardian={guardian} />)}
          {row.emergencyContact && <div><h5>Emergency contact</h5><Guardian guardian={row.emergencyContact} /></div>}
        </li>)}</ul>
      </section>)}
      <p>{!data.availability.emergencyContact && 'Emergency contact fields are not available in the existing app mapping. '}
        {!data.availability.preferredContact && 'Preferred contact fields are not available in the existing app mapping.'}</p>
      <section aria-labelledby="admin-contacts-staff"><h3 id="admin-contacts-staff">Staff</h3>
        <p>Current coach settings. Student filters apply above; staff names and roles are always included in the CSV.</p>
        {data.staff.length ? <ul>{data.staff.map((entry) => <li key={entry.id}>{entry.name} · {entry.role}</li>)}</ul>
          : <p>No staff listed.</p>}</section>
    </>}
  </section>;
}
function Guardian({ guardian }: { guardian: DirectoryGuardian }) {
  return <dl class="mima-admin-contact"><div><dt>Guardian</dt><dd>{guardian.name}{guardian.relationship ? ` · ${guardian.relationship}` : ''}</dd></div>
    <div><dt>Phone</dt><dd>{guardian.phone ?? 'Not recorded'}</dd></div>
    <div><dt>Email</dt><dd>{guardian.email ?? 'Not recorded'}</dd></div>
    {guardian.preferredContact && <div><dt>Preferred contact</dt><dd>{guardian.preferredContact}</dd></div>}
  </dl>;
}
