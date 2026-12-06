import { useState } from 'preact/hooks';
import type { InboxLink, InboxStudent } from '../api/officeInbox';

export function OfficeInboxLinkPicker({ students, baseId, onAdd, onClose, loadStudentLinks }: {
  students: readonly InboxStudent[]; baseId: string; onAdd: (link: InboxLink) => void; onClose: () => void;
  loadStudentLinks?: (studentId: string) => Promise<Pick<InboxStudent, 'enrollments' | 'recentEntries'>>;
}) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<InboxStudent | null>(null);
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const add = (link: Omit<InboxLink, 'baseId'>) => { onAdd({ ...link, baseId }); onClose(); };
  const choose = async (student: InboxStudent) => {
    setSelected(student); setError('');
    if (!loadStudentLinks) return;
    setLoading(true);
    try { const detail = await loadStudentLinks(student.id); setSelected((current) => current?.id === student.id ? { ...student, ...detail } : current); }
    catch { setError('Student links could not load. You can still link the student.'); }
    finally { setLoading(false); }
  };
  return <section class="office-inbox-picker" aria-label="Link a record">
    <h3>Link a record</h3><button type="button" onClick={onClose}>Close links</button>
    <label>Find student<input value={query} onInput={(e) => setQuery(e.currentTarget.value)} /></label>
    <ul>{students.filter((s) => s.name.toLowerCase().includes(query.toLowerCase())).slice(0, 30).map((s) =>
      <li key={s.id}><button type="button" onClick={() => void choose(s)}>{s.name}</button></li>)}</ul>
    {selected && <div><button type="button" onClick={() => add({ type: 'student', ref: selected.id, label: selected.name })}>Link {selected.name}</button>
      {loading && <p role="status">Loading links…</p>}
      <h4>Enrollments</h4>{selected.enrollments?.map((enrollment) => <button type="button" key={enrollment.id}
        onClick={() => add({ type: 'enrollment', ref: enrollment.id, studentId: selected.id, label: enrollment.label })}>{enrollment.label}</button>)}
      <h4>Recent communications</h4>{selected.recentEntries?.map((entry) => <button type="button" key={entry.id}
        onClick={() => add({ type: 'inbox_entry', ref: entry.id, label: entry.label })}>{entry.label}</button>)}
    </div>}
    <form onSubmit={(e) => {
      e.preventDefault();
      try {
        const parsed = new URL(url);
        if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error();
        add({ type: /(^|\.)notion\.(so|com)$/.test(parsed.hostname) ? 'notion' : 'url', ref: parsed.href, label: parsed.hostname });
      } catch { setError('Use a full https:// link.'); }
    }}><label>Web or Notion link<input type="url" required value={url} onInput={(e) => setUrl(e.currentTarget.value)} /></label><button type="submit">Add link</button></form>
    {error && <p role="alert">{error}</p>}
  </section>;
}
