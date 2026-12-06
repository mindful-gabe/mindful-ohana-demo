import { useEffect, useRef, useState } from 'preact/hooks';
import { officeInboxKey, OfficeInboxError } from '../api/officeInbox';
import type { InboxDetail, InboxLink, InboxPerson, InboxStudent, InboxUrgency, OfficeInboxClient } from '../api/officeInbox';
import { OfficeInboxLinkPicker } from './OfficeInboxLinkPicker';
import { inboxReplyText, isAiAuthor } from '../domain/reviewSignature';
import { quoMessageUrl } from '../lib/quo';
import { QUO_INBOX_URL } from './adminSidebarModel';

export const inboxTime = (value: string) => new Intl.DateTimeFormat('en-US', {
  timeZone: 'Pacific/Honolulu', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit',
}).format(new Date(value)) + ' HST';
/** v1.14.66: copy to the clipboard; false when the browser has none or refuses (never silent). */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
export function inboxAuthor(author: string, onBehalfOf?: string) {
  const name = author.startsWith('bot:') ? `${author.slice(4).replace(/(^|-)([a-z])/g, (_m, _dash: string, c: string) => ` ${c.toUpperCase()}`).trim()} Bot`
    : author.charAt(0).toUpperCase() + author.slice(1);
  return onBehalfOf ? `${name} for ${onBehalfOf.charAt(0).toUpperCase() + onBehalfOf.slice(1)}` : name;
}
export interface InboxNavigation {
  onOpenStudent: (id: string, options?: { enrollmentId?: string }) => void;
  onOpenGuardian?: (id: string) => void;
  onJumpEntry: (id: string) => void;
}
export function OfficeInboxLink({ link, onOpenStudent, onOpenGuardian, onJumpEntry }: InboxNavigation & { link: InboxLink }) {
  const label = `${link.notFound ? '⚠ ' : ''}${link.label}`;
  if (link.type === 'url' || link.type === 'notion') {
    let safe = false;
    try { safe = ['https:', 'http:'].includes(new URL(link.ref).protocol); } catch { /* label only */ }
    return safe ? <a class="office-inbox-chip" href={link.ref} target="_blank" rel="noopener noreferrer">{label} ↗</a> : <span>{label}</span>;
  }
  if (link.type === 'comm_record' && /^rec/.test(link.ref)) return <span class="office-inbox-chip" title="Communication record">{label}</span>;
  return <button type="button" class="office-inbox-chip" onClick={() => {
    if (link.type === 'student') onOpenStudent(link.ref);
    else if (link.type === 'enrollment' && link.studentId) onOpenStudent(link.studentId, { enrollmentId: link.ref });
    else if (link.type === 'guardian') onOpenGuardian?.(link.ref);
    else onJumpEntry(link.ref);
  }}>{label}</button>;
}
export interface OfficeInboxThreadProps extends InboxNavigation {
  client: OfficeInboxClient; threadId: string; reader: string; baseId: string; students: readonly InboxStudent[];
  onBack: () => void; onChanged: () => void; onUnauthorized: () => void; focusEntryId?: string;
  loadStudentLinks?: (studentId: string) => Promise<Pick<InboxStudent, 'enrollments' | 'recentEntries'>>;
}
export function OfficeInboxThread(props: OfficeInboxThreadProps) {
  const { client, threadId, reader, onBack, onChanged, onUnauthorized, focusEntryId } = props;
  const [detail, setDetail] = useState<InboxDetail | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [body, setBody] = useState('');
  const [kind, setKind] = useState('note');
  const [links, setLinks] = useState<InboxLink[]>([]);
  const [picker, setPicker] = useState(false);
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  const [copied, setCopied] = useState<string | null>(null);
  const pendingKey = useRef(officeInboxKey());
  const mounted = useRef(true);
  const gate = useRef(false);
  const handleError = (err: unknown) => {
    if (err instanceof OfficeInboxError && [401, 403].includes(err.status)) onUnauthorized();
    if (mounted.current) setError('Could not save or load Inbox. Please try again.');
  };
  useEffect(() => {
    mounted.current = true;
    let active = true;
    setDetail(null); setError('');
    void client.detail(threadId).then(async (data) => {
      if (!active) return;
      setDetail(data);
      await client.markRead(threadId);
      if (active) onChanged();
    }).catch((err: unknown) => { if (active) handleError(err); });
    return () => { active = false; mounted.current = false; };
  }, [client, threadId]);
  useEffect(() => {
    if (focusEntryId && detail) document.getElementById(`office-entry-${focusEntryId}`)?.scrollIntoView?.({ block: 'center' });
  }, [detail, focusEntryId]);
  const run = async (operation: () => Promise<unknown>) => {
    if (gate.current) return;
    gate.current = true; setBusy(true); setError('');
    try {
      await operation();
      const updated = await client.detail(threadId);
      if (mounted.current) { setDetail(updated); onChanged(); }
    } catch (err) { handleError(err); }
    finally { gate.current = false; if (mounted.current) setBusy(false); }
  };
  const nav: InboxNavigation = { onOpenStudent: props.onOpenStudent, onOpenGuardian: props.onOpenGuardian, onJumpEntry: props.onJumpEntry };
  if (!detail) return <section class="office-inbox"><button type="button" onClick={onBack}>Back to Inbox</button>
    {error ? <p role="alert">{error}</p> : <p role="status">Loading conversation…</p>}</section>;
  const { thread, entries, contact } = detail;
  return <section class="office-inbox office-inbox-thread" aria-label={thread.title}>
    <button type="button" onClick={onBack}>Back to Inbox</button>
    <header><h2>{thread.kind === 'team' ? '📌 ' : ''}{thread.title}</h2>
      {contact && <p>{contact.name} {contact.students && `· ${contact.students}`}</p>}
      <p>{thread.actionNeeded}{thread.actionBy && ` · ${inboxAuthor(thread.actionBy)}`}{thread.actionDue && ` · Due ${thread.actionDue}`}</p>
      <div class="office-inbox-links">{detail.links.filter((link) => !link.entryId || ['student', 'enrollment'].includes(link.type)).map((link, index) =>
        <OfficeInboxLink key={link.id || index} link={link} {...nav} />)}</div>
      <fieldset disabled={busy}><legend>Reassign · Set urgency/due</legend>
        <label>Assigned to<select value={thread.actionBy || ''} onChange={(e) => void run(() => client.patch(threadId, { actionBy: (e.currentTarget.value || null) as InboxPerson | null }))}>
          <option value="">No one</option><option value="renee">Renee</option><option value="gabe">Gabe</option><option value="bot">Bot</option></select></label>
        <label>Urgency<select value={thread.urgency || 'later'} onChange={(e) => void run(() => client.patch(threadId, { urgency: e.currentTarget.value as InboxUrgency }))}>
          <option value="critical">Critical</option><option value="today">Today</option><option value="week">This week</option><option value="later">Later</option></select></label>
        <label>Priority<select value={thread.priority || 'none'} onChange={(e) => void run(() => client.patch(threadId, { priority: e.currentTarget.value as 'urgent' | 'financial' | 'normal' | 'none' }))}>
          <option value="urgent">Urgent</option><option value="financial">Financial</option><option value="normal">Normal</option><option value="none">None</option></select></label>
        <label>Due date<input type="date" value={thread.actionDue || ''} onChange={(e) => void run(() => client.patch(threadId, { actionDue: e.currentTarget.value || null }))} /></label>
        {thread.kind !== 'team' && <><button type="button" onClick={() => void run(() => client.patch(threadId, { status: thread.status === 'done' ? 'open' : 'done' }))}>{thread.status === 'done' ? 'Reopen' : 'Mark done'}</button>
          <button type="button" onClick={() => void run(async () => { await client.hideThread(threadId); onChanged(); onBack(); })}>Hide item</button></>}
      </fieldset>
    </header>
    <ol class={`office-inbox-timeline ${thread.kind === 'team' ? 'office-inbox-chat' : ''}`}>
      {entries.map((entry) => <li key={entry.id} id={`office-entry-${entry.id}`} tabIndex={-1}
        class={`office-inbox-bubble ${entry.author === reader ? 'office-inbox-mine' : ''} ${entry.id === focusEntryId ? 'office-inbox-highlight' : ''}`}>
        <p><strong>{inboxAuthor(entry.author, entry.onBehalfOf)}</strong> · {entry.kind} <time dateTime={entry.occurredAt}>{inboxTime(entry.occurredAt)}</time></p>
        <p class="office-inbox-body">{entry.body}</p>{entry.draftReply && <p class="office-inbox-body">Draft: {entry.draftReply}</p>}
        {/* v1.14.65: every draft reply shows the sign-off it goes out with, plus Copy reply and Open in Quo.
            A bot's draft: "Aloha, <you> (drafted with some AI help)"; a draft a person wrote: "Aloha, <you>". */}
        {(() => {
          const draft = entry.draftReply || (entry.kind === 'draft' ? entry.body : '');
          if (!draft.trim()) return null;
          const reply = inboxReplyText(draft, inboxAuthor(reader), isAiAuthor(entry.author));
          const quo = (detail.contact?.phone && quoMessageUrl(detail.contact.phone, reply)) || QUO_INBOX_URL;
          return <>
            <p class="office-inbox-signoff" data-testid="inbox-signoff">Signed: {reply.slice(reply.lastIndexOf('\n') + 1)}</p>
            <div class="office-inbox-draft-actions">
              {/* v1.14.66 (Gemini 1.14.65): a copy that can't happen (no clipboard here, or refused) says so on the button */}
              <button type="button" data-testid="inbox-copy-reply" onClick={() => void copyText(reply).then((ok) => setCopied(ok ? entry.id : `fail:${entry.id}`))}>{copied === entry.id ? 'Copied reply' : copied === `fail:${entry.id}` ? "Couldn't copy: select the text" : 'Copy reply'}</button>
              {/* the openphone:// app link opens the Quo app in place (a new tab breaks it); only the web inbox opens a new tab */}
              <a data-testid="inbox-open-quo" href={quo} {...(/^https?:/.test(quo) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}>Open in Quo ↗</a>
            </div>
          </>;
        })()}
        {entry.amountCents != null && <p>{new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(entry.amountCents / 100)}</p>}
        {entry.reference && <p>Reference: {entry.reference}</p>}{entry.supplementaryActions && <p>{entry.supplementaryActions}</p>}
        {entry.externalUrl && <OfficeInboxLink link={{ type: 'url', ref: entry.externalUrl, label: 'Related link' }} {...nav} />}
        <div class="office-inbox-links">{detail.links.filter((link) => link.entryId === entry.id).map((link, index) => <OfficeInboxLink key={link.id || index} link={link} {...nav} />)}</div>
        {entry.approvedAt && <p>Approved – send it in Quo, then tap Mark sent</p>}
        {entry.sentMarkedAt && <p>Marked sent by {inboxAuthor(entry.sentMarkedBy || '')} · {inboxTime(entry.sentMarkedAt)}</p>}
        <div class="office-inbox-actions">
          {(entry.kind === 'draft' || entry.draftReply) && !entry.approvedAt && <button type="button" disabled={busy} onClick={() => void run(() => client.entryAction(threadId, entry.id, 'approve'))}>Approve draft</button>}
          {entry.approvedAt && !entry.sentMarkedAt && <button type="button" disabled={busy} onClick={() => void run(() => client.entryAction(threadId, entry.id, 'mark-sent'))}>Mark sent</button>}
          {entry.kind !== 'system' && <button type="button" disabled={busy} onClick={() => void run(() => client.entryAction(threadId, entry.id, 'hide'))}>Hide</button>}
        </div>
      </li>)}
    </ol>
    <form onSubmit={(event) => {
      event.preventDefault();
      void run(async () => {
        await client.append(threadId, { kind, body, links, channel: 'app', idempotencyKey: pendingKey.current });
        if (assignee) await client.patch(threadId, { actionBy: assignee as InboxPerson, actionDue: due || null, actionNeeded: body.slice(0, 2000), status: 'open' });
        setBody(''); setLinks([]); pendingKey.current = officeInboxKey();
      });
    }}><fieldset disabled={busy}><legend>{kind === 'draft' ? 'Add draft' : 'Add note'}</legend>
      <div><button type="button" aria-pressed={kind === 'note'} onClick={() => setKind('note')}>Add note</button>
        <button type="button" aria-pressed={kind === 'draft'} onClick={() => setKind('draft')}>Add draft</button></div>
      <label>Message<textarea required maxLength={7000} value={body} onInput={(e) => { setBody(e.currentTarget.value); pendingKey.current = officeInboxKey(); }} /></label>
      <div class="office-inbox-links">{links.map((link, index) => <span key={index} class="office-inbox-chip">{link.label}<button type="button" aria-label={`Remove link ${link.label}`} onClick={() => setLinks(links.filter((_link, i) => i !== index))}>×</button></span>)}</div>
      <button type="button" onClick={() => setPicker(true)}>🔗 Link</button>
      <label>Assign to<select value={assignee} onChange={(e) => setAssignee(e.currentTarget.value)}><option value="">No assignment</option><option value="renee">Renee</option><option value="gabe">Gabe</option><option value="bot">Bot</option></select></label>
      <label>Optional due date<input type="date" value={due} onChange={(e) => setDue(e.currentTarget.value)} /></label>
      <button type="submit" disabled={!body.trim() || busy}>{busy ? 'Saving…' : 'Save'}</button>
    </fieldset></form>
    {picker && <OfficeInboxLinkPicker students={props.students} baseId={props.baseId} loadStudentLinks={props.loadStudentLinks} onAdd={(link) => setLinks([...links, link])} onClose={() => setPicker(false)} />}
    {error && <p role="alert">{error}</p>}
  </section>;
}
