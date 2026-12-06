import { useState } from 'preact/hooks';
import { contactOptions } from '../shared/contactList';

export interface GuardianShareOption { id: string; name: string; relationship: string | null }
import type { Attachment } from '../api';
import { PhotoImg } from './Photo';
import { BeltBar } from './BeltBar';
import { memberSinceLine } from '../domain/tenure';

/** v1.14.125 (Gabe 28 Nov): students in the picker carry the roster card's photo, belt and tenure (optional: guardians have none). */
export interface ShareChoice { id: string; label: string; photos?: Attachment[]; localUrl?: string | null; rank?: string | null; startedOn?: string | null; today?: string }

/** No contacts, consent controls, transport or persistence in this picker. */
export function GuardianSharePicker({ enabled, guardians, onContinue }: {
  enabled: boolean; guardians: readonly GuardianShareOption[]; onContinue(ids: string[]): void;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const valid = selected.filter((id) => guardians.some((g) => g.id === id));
  if (!enabled) return null;
  const options = [...new Map(guardians.map((g) => [g.id, { id: g.id, label: `${g.name} (${g.relationship || 'Guardian'})` }])).values()];
  return <section aria-label="Choose guardians">
    <h2>Whose contact details would you like to share?</h2>
    <p>Choose one or more guardians. Each person must approve sharing their own name, phone and email.
      We never share a student's contact details. Your friends' families do not need to reply YES.</p>
    <ShareChoices options={options} selected={valid} onChange={setSelected} label="Search guardians" />
    {!options.length && <p>No guardians are loaded. Ask a coach to check the student's guardian records.</p>}
    <button type="button" class="btn btn--dark" style={{ minHeight: 48 }} disabled={!valid.length}
      onClick={() => onContinue([...valid])}>Choose friends</button>
  </section>;
}

/** Same seven-option search/page helper as Job O; selection survives paging and search. */
export function ShareChoices({ options, selected, onChange, label, limit, placeholder = 'Search by name' }: {
  options: readonly ShareChoice[]; selected: readonly string[]; onChange(ids: string[]): void; label: string; limit?: number; placeholder?: string;
}) {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const result = contactOptions(options, search, page);
  return <div>
    <label class="share-search">{label}<input type="search" value={search} placeholder={placeholder} style={{ minHeight: 48, width: '100%' }}
      onInput={(e) => { setSearch(e.currentTarget.value); setPage(0); }} /></label>
    <div class="share-list">{result.options.map((option) => <label key={option.id} class="share-person" style={{ minHeight: 56, cursor: 'pointer' }}>
      <input type="checkbox" checked={selected.includes(option.id)}
        disabled={!selected.includes(option.id) && limit !== undefined && selected.length >= limit}
        onChange={(e) => onChange(e.currentTarget.checked ? [...selected, option.id] : selected.filter((id) => id !== option.id))} />
      {option.photos ? <span class="share-person__card" data-testid="share-person-card">
        <PhotoImg photos={option.photos} localUrl={option.localUrl ?? null} name={option.label} class="share-person__photo" />
        <span class="share-person__text">
          <b class="share-person__name">{option.label}</b>
          <BeltBar rank={option.rank ?? null} class="share-person__belt" />
          <MemberSince start={option.startedOn} today={option.today} />
        </span>
      </span> : option.label}
    </label>)}</div>
    {!result.total && <p>No matches.</p>}
    <div class="share-pager">
      <button type="button" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
      <span aria-live="polite">Page {page + 1} · {selected.length} selected</span>
      <button type="button" disabled={!result.hasMore} onClick={() => setPage(page + 1)}>Next</button>
    </div>
  </div>;
}

/** "Member since 2024 (2 yrs, 3 mos)" with the bracket kept on one line. */
function MemberSince({ start, today }: { start?: string | null; today?: string }) {
  const line = today ? memberSinceLine(start, today) : null;
  if (!line) return null;
  const i = line.indexOf(' (');
  return <small class="share-person__since">{i > 0 ? <>{line.slice(0, i)} <span>{line.slice(i + 1)}</span></> : line}</small>;
}
