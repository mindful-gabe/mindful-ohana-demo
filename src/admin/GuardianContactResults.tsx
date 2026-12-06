import type { GuardianSearchResult } from './directoryTypes';
import './guardian-contact-results.css';

export function GuardianContactResults({ data, term, page, onPage }: {
  data: GuardianSearchResult;
  term: string;
  page: number;
  onPage: (page: number) => void;
}) {
  if (!data.total) return <p class="mima-admin-empty" role="status">No guardians match this name.</p>;

  const pageCount = Math.ceil(data.total / data.pageSize);
  return (
    <>
      <p role="status">{data.total} {data.total === 1 ? 'guardian' : 'guardians'} found for “{term}”.</p>
      <div class="mima-admin-directory-results">
        {data.contacts.map((contact) => (
          <article key={contact.id} class="mima-admin-panel mima-admin-contact" aria-label={contact.name}>
            <h3>{contact.name}</h3>
            <dl>
              <dt>Phone</dt><dd>{contact.phone ?? 'Not recorded'}</dd>
              <dt>Email</dt><dd>{contact.email ?? 'Not recorded'}</dd>
            </dl>
            <h4>Linked students</h4>
            {contact.students.length ? (
              <ul class="mima-admin-contact-students">
                {contact.students.map((student, index) => <li key={index} class="mima-admin-chip">{student}</li>)}
              </ul>
            ) : <p>None recorded</p>}
          </article>
        ))}
      </div>
      {page > pageCount ? <div class="mima-admin-empty">
        <p>These results changed. Return to the first page.</p>
        <button type="button" onClick={() => onPage(1)}>First page</button>
      </div> : pageCount > 1 && <nav class="mima-admin-actions" aria-label="Guardian results pages">
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button>
        <span>Page {page} of {pageCount}</span>
        <button type="button" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>Next</button>
      </nav>}
    </>
  );
}
