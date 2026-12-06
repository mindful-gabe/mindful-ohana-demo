import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { createOfficeInboxClient, officeInboxKey, OfficeInboxError } from '../api/officeInbox';
import type { InboxBadge, InboxContact, InboxStudent, InboxThread, OfficeInboxClient } from '../api/officeInbox';
import type { AdminSession } from './api';
import { inboxAuthor, OfficeInboxThread } from './OfficeInboxThread';
import { OFFICE_ARCHIVE_URL } from '../config';
import { adminDemo } from '@mima/api-impl';
import './officeInbox.css';

export function useOfficeInboxEnabled(session: AdminSession, _onUnauthorized?: () => void) {
  const client = useMemo(() => createOfficeInboxClient(session), [session.coachToken, session.personalToken]);
  const [status, setStatus] = useState<{ enabled: true; baseId: string } | null>(null);
  useEffect(() => {
    if (adminDemo) return;
    let active = true; setStatus(null);
    // Any error (flag off = 404, identity not confirmed yet = 401/403) just leaves the Inbox hidden; it never closes Office.
    void client.status().then((value) => { if (active) setStatus(value); }).catch(() => { if (active) setStatus(null); });
    return () => { active = false; };
  }, [client]);
  return { client, status };
}

export function useOfficeInboxBadge(client: OfficeInboxClient | null) {
  const [badge, setBadge] = useState<InboxBadge>({ unread: 0, assigned: 0, total: 0 });
  const refresh = useCallback(async () => { if (client) setBadge(await client.badge()); }, [client]);
  useEffect(() => {
    if (!client) { setBadge({ unread: 0, assigned: 0, total: 0 }); return; }
    let active = true;
    const update = () => { void client.badge().then((next) => { if (active) setBadge(next); }).catch(() => {}); };
    update(); const interval = window.setInterval(update, 30000);
    window.addEventListener('office-inbox-changed', update);
    return () => { active = false; window.clearInterval(interval); window.removeEventListener('office-inbox-changed', update); };
  }, [client]);
  return { badge, refresh };
}
export function OfficeInboxBadge({ count }: { count: number }) {
  return count > 0 ? <span class="office-inbox-badge" aria-label={`${count} unread and assigned`}>{count > 99 ? '99+' : count}</span> : null;
}
export function officeInboxSections(threads: readonly InboxThread[], filter: string, reader: string, now = Date.now()) {
  const items = threads.filter((t) => t.kind !== 'team' && t.status === 'open');
  const needs = items.filter((t) => t.actionNeeded || t.actionBy || t.urgency);
  const drafts = threads.filter((t) => t.status === 'open').filter((t) => (t.draftCount || 0) > 0);
  const used = new Set([...needs, ...drafts].map((t) => t.id));
  return {
    team: threads.find((t) => t.id === 'team'),
    needs: needs.filter((t) => filter === 'all' || t.actionBy === (filter === 'mine' ? reader : filter)),
    drafts,
    recent: items.filter((t) => !used.has(t.id) && Date.parse(t.lastEntryAt) >= now - 7 * 86400000)
      .sort((a, b) => b.lastEntryAt.localeCompare(a.lastEntryAt)),
  };
}
export interface OfficeInboxProps {
  session: AdminSession; baseId: string; students: readonly InboxStudent[];
  onOpenStudent: (id: string, options?: { enrollmentId?: string }) => void;
  onOpenGuardian?: (id: string) => void; onUnauthorized: () => void;
  loadStudentLinks?: (studentId: string) => Promise<Pick<InboxStudent, 'enrollments' | 'recentEntries'>>;
  client?: OfficeInboxClient;
}
export function OfficeInbox(props: OfficeInboxProps) {
  const client = useMemo(() => props.client || createOfficeInboxClient(props.session), [props.client, props.session.coachToken, props.session.personalToken]);
  const [threads, setThreads] = useState<InboxThread[]>([]);
  const [contacts, setContacts] = useState<InboxContact[]>([]);
  const [reader, setReader] = useState('');
  const [tab, setTab] = useState('Inbox');
  const [filter, setFilter] = useState('mine');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [focusEntryId, setFocusEntryId] = useState<string>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactId, setContactId] = useState('');
  const createKey = useRef(officeInboxKey());
  const contactKey = useRef(officeInboxKey());
  const handleError = (err: unknown) => {
    if (err instanceof OfficeInboxError && [401, 403].includes(err.status)) props.onUnauthorized();
    setError('Inbox could not load or save. Please try again.');
  };
  const refresh = useCallback(async () => {
    const [list, people] = await Promise.all([client.list(), client.contacts()]);
    setThreads(list.threads); setReader(list.reader || ''); setContacts(people.contacts); setLoading(false);
  }, [client]);
  useEffect(() => {
    let active = true;
    void Promise.all([client.list(), client.contacts()]).then(([list, people]) => {
      if (!active) return;
      setThreads(list.threads); setReader(list.reader || ''); setContacts(people.contacts); setLoading(false);
    }).catch((err: unknown) => { if (active) { handleError(err); setLoading(false); } });
    return () => { active = false; };
  }, [client]);
  const changed = () => { window.dispatchEvent(new Event('office-inbox-changed')); void refresh().catch(handleError); };
  const open = (id: string) => { setFocusEntryId(undefined); setSelected(id); };
  const jump = async (id: string) => {
    try {
      for (const thread of threads) {
        const detail = await client.detail(thread.id);
        if (detail.entries.some((e) => e.id === id || e.supersedesId === id)) {
          setFocusEntryId(detail.entries.find((e) => e.id === id || e.supersedesId === id)?.id); setSelected(thread.id); return;
        }
      }
      setError('That communication was not found.');
    } catch (err) { handleError(err); }
  };
  const sections = officeInboxSections(threads, filter, reader);
  const matches = (thread: InboxThread) => {
    if (thread.id === 'team') return true;
    const contact = contacts.find((c) => c.id === thread.contactId);
    return [thread.title, thread.actionNeeded, contact?.name, contact?.phone, contact?.students, ...(contact?.airtableStudentIds || []).map((id) => props.students.find((s) => s.id === id)?.name)].join(' ').toLowerCase().includes(query.toLowerCase());
  };
  const rows = (items: readonly InboxThread[]) => items.filter(matches).map((thread) => <li key={thread.id}>
    <button type="button" class="office-inbox-row" onClick={() => open(thread.id)}>
      <strong>{thread.pinned && '📌 '}{thread.title}</strong>{thread.unread && <span aria-label="Unread"> ●</span>}
      <span>{thread.actionBy && `${inboxAuthor(thread.actionBy)} · `}{thread.actionDue && `Due ${thread.actionDue} · `}{thread.preview}</span>
      {thread.lastAuthor && <small>{inboxAuthor(thread.lastAuthor, thread.onBehalfOf)}</small>}
    </button></li>);
  if (selected) return <OfficeInboxThread key={selected} {...props} client={client} threadId={selected} reader={reader} focusEntryId={focusEntryId}
    onBack={() => setSelected(null)} onChanged={changed} onJumpEntry={(id) => void jump(id)}
    onOpenGuardian={props.onOpenGuardian || ((id) => { const contact = contacts.find((c) => c.airtableGuardianId === id); setQuery(contact?.name || id); setTab('Contacts'); setSelected(null); })} />;
  return <section class="office-inbox" aria-labelledby="office-inbox-heading">
    <h2 id="office-inbox-heading">Inbox</h2>
    <nav aria-label="Inbox views">{['Inbox', 'Contacts', 'Done', 'Communications'].map((name) => <button type="button" key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>{name}</button>)}</nav>
    <label>Search name, phone or student<input value={query} onInput={(e) => setQuery(e.currentTarget.value)} /></label>
    {loading && <p role="status">Loading Inbox…</p>}
    {error && <p role="alert">{error} <button type="button" onClick={() => { setError(''); void refresh().catch(handleError); }}>Try again</button></p>}
    {tab === 'Inbox' && <>
      <ul class="office-inbox-list">{sections.team && rows([sections.team])}</ul>
      <h3>Needs action</h3><div aria-label="Assigned to">{[['mine', 'Mine'], ['renee', 'Renee'], ['gabe', 'Gabe'], ['bot', 'Bot'], ['all', 'All']].map(([value, label]) =>
        <button type="button" key={value} aria-pressed={filter === value} onClick={() => setFilter(value)}>{label}</button>)}</div>
      {(['critical', 'today', 'week', 'later'] as const).map((urgency, index) => <section key={urgency}><h4>{['🔴 Critical', '🟠 Today', '🟡 This week', '⚪ Later'][index]}</h4>
        <ul class="office-inbox-list">{rows(sections.needs.filter((t) => (t.urgency || 'later') === urgency))}</ul></section>)}
      <h3>Drafts to approve</h3><ul class="office-inbox-list">{rows(sections.drafts)}</ul>
      <h3>Recent (7 days)</h3><ul class="office-inbox-list">{rows(sections.recent)}</ul>
      <form onSubmit={(e) => {
        e.preventDefault(); if (busy) return; setBusy(true); setError('');
        void client.createItem({ title, ...(contactId ? { contactId } : {}) }, createKey.current).then(({ thread }) => {
          setTitle(''); createKey.current = officeInboxKey(); changed(); open(thread.id);
        }).catch(handleError).finally(() => setBusy(false));
      }}><fieldset disabled={busy}><legend>New item</legend><label>Title<input required maxLength={300} value={title} onInput={(e) => { setTitle(e.currentTarget.value); createKey.current = officeInboxKey(); }} /></label>
        <label>Contact<select value={contactId} onChange={(e) => setContactId(e.currentTarget.value)}><option value="">No contact</option>{contacts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
        <button type="submit">Create item</button></fieldset></form>
    </>}
    {tab === 'Done' && <ul class="office-inbox-list">{rows(threads.filter((t) => t.status === 'done'))}</ul>}
    {tab === 'Communications' && <><p>Communication history.{OFFICE_ARCHIVE_URL && <> <a href={OFFICE_ARCHIVE_URL} target="_blank" rel="noopener noreferrer">Earlier communications ↗</a></>}</p>
      <ul class="office-inbox-list">{rows([...threads].sort((a, b) => b.lastEntryAt.localeCompare(a.lastEntryAt)))}</ul></>}
    {tab === 'Contacts' && <><ul class="office-inbox-list">{contacts.filter((contact) => [contact.name, contact.phone, contact.email, contact.students,
      ...(contact.airtableStudentIds || []).map((id) => props.students.find((student) => student.id === id)?.name)].join(' ').toLowerCase().includes(query.toLowerCase())).map((contact) =>
      <li key={contact.id}><h3>{contact.name}</h3><p>{contact.phone} {contact.email}</p><p>{contact.students}</p><p>{contact.notes}</p>
        {contact.airtableStudentIds?.map((id) => <button type="button" key={id} onClick={() => props.onOpenStudent(id)}>{props.students.find((s) => s.id === id)?.name || 'Open student'}</button>)}
        <ul>{rows(threads.filter((t) => t.contactId === contact.id))}</ul></li>)}</ul>
      <form onSubmit={(e) => { e.preventDefault(); if (busy) return; setBusy(true);
        void client.createContact({ name: contactName }, contactKey.current).then(() => { setContactName(''); contactKey.current = officeInboxKey(); changed(); }).catch(handleError).finally(() => setBusy(false));
      }}><label>New contact name<input required value={contactName} onInput={(e) => { setContactName(e.currentTarget.value); contactKey.current = officeInboxKey(); }} /></label><button type="submit" disabled={busy}>Add contact</button></form>
    </>}
  </section>;
}
export default OfficeInbox;
