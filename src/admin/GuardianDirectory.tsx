import { AdminLoading, AdminReadError } from './AdminReadState';
import { GuardianContactResults } from './GuardianContactResults';
import { useRef, useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { GuardianSearchResult } from './directoryTypes';
import { useAdminResource } from './useAdminResource';
import './directory.css';

export function GuardianDirectory({ session, onUnauthorized }: { session: AdminSession; onUnauthorized: () => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [input, setInput] = useState('');
  const [search, setSearch] = useState<{ name: string; page: number }>();
  const [revision, setRevision] = useState(0);
  const params = search && new URLSearchParams({ name: search.name, page: String(search.page) });
  const resource = useAdminResource<GuardianSearchResult>(params ? `guardians?${params}` : null, session, revision, onUnauthorized);
  const { data, failed, errorStatus } = resource;

  function navigate(nextPage: number) {
    if (search) setSearch({ ...search, page: nextPage });
  }

  return (
    <section aria-labelledby="admin-guardians-title">
      <h2 id="admin-guardians-title">Guardian directory</h2>
      <form class="mima-admin-actions mima-admin-directory-search" onSubmit={(event) => {
        event.preventDefault();
        const name = input.trim().replace(/\s+/g, ' ');
        if (name.length < 2) return;
        setSearch({ name, page: 1 });
        setRevision((value) => value + 1);
      }}>
        <label>Student or guardian name
          <input ref={field} type="search" placeholder="Enter a name" value={input} required minLength={2} maxLength={80} autoComplete="off"
            onInput={(event) => {
              const value = event.currentTarget.value;
              setInput(value);
              if (!value.trim()) setSearch(undefined);
            }} />
        </label>
        <button type="submit" disabled={input.trim().length < 2}>Search</button>
        {(input || search) && <button type="button" onClick={() => {
          setInput('');
          setSearch(undefined);
          field.current?.focus();
        }}>Clear search</button>}
      </form>
      {failed ? <AdminReadError label="contacts" status={errorStatus} onRetry={() => setRevision((value) => value + 1)} />
        : data && search ? <GuardianContactResults data={data} term={search.name} page={search.page} onPage={navigate} />
          : search ? <AdminLoading label="contacts" />
            : <p class="mima-admin-empty">Enter at least two letters of a student's or guardian's name.</p>}
    </section>
  );
}
