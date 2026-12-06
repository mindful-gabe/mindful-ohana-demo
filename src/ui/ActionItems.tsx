// Admin > Messages: the Airtable Action Items and (Gabe and Renee) the Admin Inbox threads in ONE list.
// v1.14.64 listed the open items; v1.14.67 (queue E): Today / Upcoming /
// Waiting on parent / Closed today, grouped by Category, most urgent first; tap a row for everything Gabe sees in the Airtable
// detail page. With MIMA_ACTION_ITEMS_WRITES exactly "1" (TEST or LIVE): Save / Send / Action / Close (+ Undo); Redraft TEST only.
// NOTHING HERE TEXTS ANYONE: Send and Action only set Airtable fields; Airtable's own automations act on them (when they are on).
// Send is also refused by the server unless every guardian it would reach is on MIMA_ACTION_ITEMS_SEND_ALLOWLIST.
import { PersonLine } from './PersonLine';
import { personFace } from '../state/people';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ActionItem, ActionItemDetail, ActionItemSection } from '../api';
import type { InboxThread } from '../api/officeInbox';
import {
  actionItemBusy, actionItemDetail, actionItemDetailError, actionItems, actionItemsError, actionItemsLoading, actionItemsOn, actionItemsWrites,
  closeActionItemDetail, closeInboxThread, currentInboxClient, inboxBaseId, inboxReader, loadActionItems, loadInboxThreads, messagesFilter, shownMessagesList,
  actionItemRecent, actionItemRecentError, actionItemsQuoOn, openActionItem, openActionItemId, openInboxThreadId, startActionItemsPolling, undoClose, undoLastClose, writeActionItem,
  actionItemsRedraftOn,
  actionItemsRedraftRequestsOn,
  lastRedraft,
} from '../state/actionItems';
import { elevation } from '../state/store';
import type { ListGroup, ListRow, ListSection } from '../domain/messagesList';
import { activeReviewer } from '../state/review';
import { requirePersonalCoach } from '../state/personal';
import { signReviewedText } from '../domain/reviewSignature';
import { QUO_INBOX_URL } from '../admin/adminSidebarModel';
import { OfficeInboxThread, copyText, inboxAuthor } from '../admin/OfficeInboxThread';
import { openAdminApp } from './AdminAppHook';
import { useFocusTrap } from '../lib/focusTrap';
import { quoMessageUrl } from '../lib/quo';
import { STUDIO_TZ } from '../domain/dates';
import { sendStateText } from '../domain/actionItemSend';

const fmtDay = (d: string | null) => {
  if (!d) return '';
  const [, m, day] = d.split('-').map(Number);
  return m ? `${m}/${day}` : d;
};
const fmtTime = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: STUDIO_TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const ago = (iso: string | null) => {
  if (!iso) return '';
  const days = Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
  return !Number.isFinite(days) ? '' : days <= 0 ? 'today' : days === 1 ? '1 day ago' : `${days} days ago`;
};

function DueText({ due, overdue }: { due: string | null; overdue: boolean }) {
  if (overdue) return <span class="action-item__due action-item__due--overdue">Overdue{due ? ` (by ${fmtDay(due)})` : ''}</span>;
  return due ? <span class="action-item__due">by {fmtDay(due)}</span> : null;
}

function ItemRow({ it, row }: { it: ActionItem; row: ListRow }) {
  const who = it.students?.length ? it.students.join(', ') : '';
  const faces = it.studentIds.slice(0, 3).map((id) => personFace(id)).filter((f): f is NonNullable<typeof f> => !!f);
  return (
    <li class={`action-item action-item--${it.priority.toLowerCase()}`} data-testid="action-item">
      <button type="button" class="action-item__open" onClick={() => void openActionItem(it.id)} aria-label={`Open: ${it.title}`}>
        <div class="action-item__top">
          <span class={`action-item__prio action-item__prio--${it.priority.toLowerCase()}`}>{it.priority}</span>
          <DueText due={it.neededBy} overdue={row.overdue} />
          {it.redraftRequested && <span class="action-item__tag action-item__tag--redraft">Redraft requested</span>}
          {it.sendRequested && <span class="action-item__tag">Send requested</span>}
          {it.actRequested && <span class="action-item__tag">Action requested</span>}
        </div>
        <b class="action-item__title">{it.title}</b>
        {/* v1.14.129 (CALAHR item f): the students it is about, with photo, belt and Member since (names only when not loaded) */}
        {faces.length > 0 ? (
          <span class="action-item__people">
            {faces.map((f) => <PersonLine key={f.id} size="sm" name={f.name} photos={f.photos} localUrl={f.localUrl} rank={f.rank} startedOn={f.startedOn} />)}
            {it.studentIds.length > faces.length && who && <span class="action-item__who">{who}</span>}
          </span>
        ) : who && <span class="action-item__who">{who}</span>}
      </button>
    </li>
  );
}

function InboxRowView({ t, row }: { t: InboxThread; row: ListRow }) {
  const canClose = actionItemsWrites.value && !(t.kind === 'team' && t.pinned) && t.status !== 'done';
  return (
    <li class={`action-item action-item--inbox action-item--${row.priority.toLowerCase()}`} data-testid="inbox-row">
      <button type="button" class="action-item__open" onClick={() => (openInboxThreadId.value = t.id)} aria-label={`Open: ${t.title}`}>
        <div class="action-item__top">
          <span class="action-item__tag action-item__tag--inbox">Inbox</span>
          {t.actionBy && t.actionBy !== 'bot' && <span class="action-item__cat">For {inboxAuthor(t.actionBy)}</span>}
          <DueText due={row.due} overdue={row.overdue} />
          {t.unread && <span class="action-item__unread" aria-label="Unread" />}
          {!!t.draftCount && <span class="action-item__tag">{t.draftCount} draft{t.draftCount === 1 ? '' : 's'}</span>}
        </div>
        <b class="action-item__title">{t.title}</b>
        {t.preview && <small class="action-item__src">{t.preview.slice(0, 140)}</small>}
      </button>
      {canClose && <button type="button" class="msg-btn msg-btn--ghost action-item__close" data-testid="inbox-row-close" onClick={() => void closeInboxThread(t)}>Close</button>}
    </li>
  );
}

function Groups({ groups }: { groups: ListGroup[] }) {
  return (
    <>
      {groups.map((g) => (
        <div class="action-group" key={g.category} data-testid={`group-${g.category}`}>
          <h4 class="action-group__title">{g.category}</h4>
          <ul class="action-items__list">
            {g.rows.map((r) => (r.kind === 'item' ? <ItemRow key={r.id} it={r.item} row={r} /> : <InboxRowView key={r.id} t={r.thread} row={r} />))}
          </ul>
        </div>
      ))}
    </>
  );
}

/** Today's Action items + Inbox threads (inside the Today section, under today's texts). */
export function ActionItemsToday() {
  if (!actionItemsOn()) return null;
  const today = shownMessagesList.value.find((s) => s.key === 'today')!;
  return (
    <section class="action-items" aria-label="Action items due today" data-testid="action-items">
      <header class="action-items__head">
        <h3>Action items <span class="action-items__n">({today.count})</span></h3>
        <button type="button" class="msg-btn msg-btn--ghost" disabled={actionItemsLoading.value} onClick={() => void loadActionItems(true)}>
          {actionItemsLoading.value ? 'Loading…' : 'Refresh'}
        </button>
      </header>
      {messagesFilter.value === 'admin-inbox' && <InboxFilterBar />}
      {actionItemsError.value && <p class="action-items__err" role="alert">{actionItemsError.value}</p>}
      {!actionItems.value && !actionItemsError.value && <div class="msg-empty">Loading action items…</div>}
      {actionItems.value && today.count === 0 && <div class="msg-empty">Nothing here.</div>}
      <Groups groups={today.groups} />
    </section>
  );
}

/**
 * v1.14.113 (MIMA_INBOX_IN_MESSAGES): opened from the Admin sidebar's Inbox, the list shows only the Admin
 * Inbox threads. "Show all" brings back every Action item; the standalone Inbox screen is still one tap away (not retired).
 */
function InboxFilterBar() {
  return (
    <div class="action-items__filter" role="status" data-testid="inbox-filter">
      <span>Showing only the Admin Inbox</span>
      <button type="button" class="msg-btn msg-btn--ghost" data-testid="inbox-filter-clear" onClick={() => (messagesFilter.value = null)}>Show all</button>
      <button type="button" class="msg-btn msg-btn--ghost" data-testid="inbox-filter-screen" onClick={() => void openAdminApp('office-inbox')}>Open the Inbox screen</button>
    </div>
  );
}

/** Upcoming / Waiting on parent / Closed today: collapsed, with counts. */
export function ActionItemsLaterSections() {
  if (!actionItemsOn() || !actionItems.value) return null;
  const later = shownMessagesList.value.filter((s) => s.key !== 'today');
  return (
    <>
      {later.map((s: ListSection) => (
        <details class={`msg-section msg-section--${s.key}`} key={s.key} data-testid={`section-${s.key}`}>
          <summary>{s.title} <span class="action-items__n">({s.count})</span></summary>
          {s.count === 0 ? <div class="msg-empty">Nothing here.</div> : <Groups groups={s.groups} />}
        </details>
      ))}
    </>
  );
}

/** "Closed. Undo" for 10 seconds. */
export function UndoCloseBar() {
  const u = undoClose.value;
  if (!u) return null;
  return (
    <div class="undo-bar" role="status" data-testid="undo-close">
      <span>Closed: {u.title}</span>
      <button type="button" class="msg-btn" disabled={actionItemBusy.value} onClick={() => void undoLastClose()}>Undo</button>
    </div>
  );
}

const SECTION_LABEL: Record<ActionItemSection, string> = { today: 'Today', upcoming: 'Upcoming', waiting: 'Waiting on parent', closed: 'Closed today' };

/** v1.14.72 (CALAHR bug 4): a guardian's name for the screen; never a raw Airtable record id. */
export const guardianName = (v: string | null | undefined): string | null => {
  const t = String(v ?? '').trim();
  return t && !/\brec[A-Za-z0-9]{14}\b/.test(t) ? t : null;
};

function lastActionTaken(d: ActionItemDetail): string {
  if (d.sentAt) return `Text sent ${fmtTime(d.sentAt)}`;
  const lines = d.actionReport.split('\n').map((l) => l.trim()).filter(Boolean);
  return lines.length ? lines[lines.length - 1] : 'Nothing yet';
}
const tailLines = (t: string, n: number) => t.split('\n').filter((l) => l.trim()).slice(-n).join('\n');

function ReplyBox({ d }: { d: ActionItemDetail }) {
  const done = lastRedraft.value?.id === d.id ? lastRedraft.value : null;
  const [text, setText] = useState(d.addResponse);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const dirty = text !== d.addResponse;
  useEffect(() => setText(d.addResponse), [d.id]);
  // leaving (closing the item) with unsaved text asks first: OK = Save, Cancel = Discard
  const latest = useRef({ text, dirty, id: d.id });
  latest.current = { text, dirty, id: d.id };
  useEffect(() => () => {
    const l = latest.current;
    if (l.dirty && globalThis.confirm?.('Save your reply first?')) void writeActionItem(l.id, { op: 'response', text: l.text });
  }, [d.id]);
  const redraftOk = actionItemsRedraftRequestsOn();
  const save = async (redraft: boolean) => {
    if (redraft && !text.trim()) return;
    if (await writeActionItem(d.id, { op: 'response', text, ...(redraft ? { redraft: true } : {}) })) setSavedAt(new Date().toLocaleTimeString('en-US', { timeZone: STUDIO_TZ, hour: 'numeric', minute: '2-digit' }));
  };
  return (
    <section class="ai-detail__block" aria-label="Your reply or instructions">
      <h4>Your reply or instructions for the bot</h4>
      <textarea class="ai-detail__reply" rows={4} maxLength={2000} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        placeholder="Type or tap the mic on the keyboard. Example: Tell her no charge for December, and ask if Jan 5 works." aria-label="Your reply or instructions for the bot" />
      <div class="ai-detail__row">
        <button type="button" class="msg-btn" disabled={actionItemBusy.value || !dirty} onClick={() => void save(false)} data-testid="ai-save">Save</button>
        {redraftOk && <button type="button" class="msg-btn msg-btn--primary" disabled={actionItemBusy.value || d.redraftRequested || !text.trim() || d.status === 'Closed'} onClick={() => void save(true)} data-testid="ai-redraft">
          {d.redraftRequested ? 'Redraft requested' : 'Redraft'}
        </button>}
        {savedAt && !dirty && <small class="ai-detail__saved">Saved ✓ {savedAt}</small>}
      </div>
      {redraftOk && !text.trim() && !d.redraftRequested && <small class="ai-detail__hint">Add what you want changed first, then Redraft.</small>}
      {/* v1.14.95 (MIMA_ACTION_ITEMS_REDRAFT): Redraft rewrites the reply now; the old one is kept in the bot's context */}
      {text.trim() && !d.redraftRequested && actionItemsRedraftOn() && done?.result !== 'applied' && (
        // v1.14.101 (Gabe 28 Nov): the suggested action is redrafted too, when there is one
        <small class="ai-detail__hint" data-testid="ai-redraft-hint">{d.proposedActions
          ? 'Redraft rewrites the suggested reply now, and the suggested action too, following what you wrote. The old ones are kept in "Context & questions from the bot". Nothing is sent and nothing is acted on.'
          : 'Redraft rewrites the suggested reply now, following what you wrote. The old reply is kept in "Context & questions from the bot". Nothing is sent.'}</small>
      )}
      {done?.result === 'applied' && (
        <small class="ai-detail__hint ai-detail__hint--ok" role="status" data-testid="ai-redraft-applied">{d.proposedActions && !done.message
          ? 'Redrafted ✓ The new reply and suggested action are in place; the old ones are kept in "Context & questions from the bot". Nothing was sent.'
          : `Redrafted ✓ The new reply is in Suggested reply; the old one is kept in "Context & questions from the bot".${done.message ? ` ${done.message}` : ''} Nothing was sent.`}</small>
      )}
      {d.redraftRequested && (
        <small class="ai-detail__hint" data-testid="ai-redraft-requested">{done?.message ?? 'The bot will rewrite the reply and actions. Its automation is not turned on yet, so nothing happens until it is.'}</small>
      )}
    </section>
  );
}

function SendAndAct({ d }: { d: ActionItemDetail }) {
  const [to, setTo] = useState<'Guardian 1' | 'Guardian 2' | 'Both'>(d.recipient ?? 'Guardian 1');
  const canSend = !!d.proposedSms && !d.quoSent && !d.sentAt && d.status !== 'Closed' && !d.sendValue;
  const canAct = !!d.proposedActions && !d.actValue && d.status !== 'Closed';
  const sendState = sendStateText(d.sendValue, { recipient: d.recipient, sentAt: d.sentAt });
  const nameFor = (r: string) => (r === 'Guardian 1' ? guardianName(d.guardian1) || 'Guardian 1' : r === 'Guardian 2' ? guardianName(d.guardian2) || 'Guardian 2' : [guardianName(d.guardian1), guardianName(d.guardian2)].filter(Boolean).join(' and ') || 'both guardians');
  return (
    <section class="ai-detail__block" aria-label="Send message and Action">
      {d.sendValue ? <p class={`action-item__tag action-item__tag--send-${sendState?.tone ?? 'pending'}`} data-testid="ai-send-requested" data-state={d.sendValue}>{sendState?.text}</p> : canSend && (
        <div class="ai-detail__row">
          <label>Send to{' '}
            <select value={to} onChange={(e) => setTo((e.target as HTMLSelectElement).value as typeof to)} aria-label="Send to">
              <option value="Guardian 1">Guardian 1{guardianName(d.guardian1) ? ` (${guardianName(d.guardian1)})` : ''}</option>
              <option value="Guardian 2">Guardian 2{guardianName(d.guardian2) ? ` (${guardianName(d.guardian2)})` : ''}</option>
              <option value="Both">Both</option>
            </select>
          </label>
          <button type="button" class="msg-btn" data-testid="ai-send" disabled={actionItemBusy.value} onClick={() => {
            if (globalThis.confirm?.(`Mark this reply to be sent to ${nameFor(to)}? The app doesn't text anyone itself: Airtable's send automation sends the text, if that automation is on.`)) void writeActionItem(d.id, { op: 'send', recipient: to });
          }}>Request send</button>
        </div>
      )}
      {d.actValue ? <p class="action-item__tag" data-testid="ai-act-requested">Action requested</p> : canAct && (
        <div class="ai-detail__row">
          <button type="button" class="msg-btn" data-testid="ai-act" disabled={actionItemBusy.value} onClick={() => void writeActionItem(d.id, { op: 'act' })}>Action: Yes, complete the actions at left</button>
        </div>
      )}
      {d.status !== 'Closed' && (
        <div class="ai-detail__row">
          <button type="button" class="msg-btn msg-btn--ghost" data-testid="ai-close" disabled={actionItemBusy.value} onClick={() => void writeActionItem(d.id, { op: 'close' })}>Close item</button>
        </div>
      )}
    </section>
  );
}

function AiLog({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => { if (ref.current) ref.current.scrollTop = ref.current.scrollHeight; }, [text, all]);
  if (!text) return <p class="msg-empty">Nothing from the bot yet.</p>;
  return (
    <>
      <pre ref={ref} class={`ai-detail__log ${all ? 'ai-detail__log--all' : ''}`} data-testid="ai-log">{text}</pre>
      {!all && text.split('\n').length > 8 && <button type="button" class="msg-btn msg-btn--ghost" onClick={() => setAll(true)}>Show all</button>}
    </>
  );
}

/** v1.14.69 (queue E phase 3): the family's Quo texts, read only, newest first (phones and emails removed by the server). */
function QuoHistory() {
  const r = actionItemRecent.value;
  if (actionItemRecentError.value) return <p class="action-items__err" data-testid="ai-quo-error">{actionItemRecentError.value}</p>;
  if (!r) return <p class="msg-empty">Loading texts from Quo…</p>;
  if (!r.messages.length) return <p class="msg-empty" data-testid="ai-quo-empty">No texts with the family in Quo in the last {r.days} days.</p>;
  return (
    <ul class="ai-quo" data-testid="ai-quo-history">
      {r.messages.map((m, i) => (
        <li key={i} class={`ai-quo__msg ai-quo__msg--${m.direction}`}>
          <small>{m.direction === 'incoming' ? `${m.guardian}` : 'Studio'} · {fmtTime(m.at)}</small>
          <p>{m.text}</p>
        </li>
      ))}
      {!r.complete && <li class="ai-detail__hint">Some texts couldn't be read from Quo.</li>}
    </ul>
  );
}

/** one Action Item, everything Gabe sees in Airtable's detail page. Escape, ✕ or tapping outside closes it. */
export function ActionItemDetailSheet() {
  const id = openActionItemId.value;
  const ref = useRef<HTMLDivElement>(null);
  useFocusTrap(ref, !!id, closeActionItemDetail);
  const [copied, setCopied] = useState<'ok' | 'fail' | null>(null);
  if (!id) return null;
  const d = actionItemDetail.value;
  const signer = activeReviewer.value;
  const quoTo = actionItemsQuoOn() ? actionItemRecent.value?.quoTo?.[0] ?? null : null;
  const reply = d?.proposedSms ? (signer ? signReviewedText(d.proposedSms, signer) : d.proposedSms) : '';
  // v1.14.68 (Gemini LIVE review MED-3): never copy or open the reply without the sign-off and AI-help note: with nobody known
  // yet, ask who you are first (your own PIN); cancel = nothing copied.
  const signedReply = async (): Promise<string | null> => {
    if (!d?.proposedSms) return null;
    if (signer) return reply;
    const me = await requirePersonalCoach('to sign the reply with your name');
    return me ? signReviewedText(d.proposedSms, me.coach) : null;
  };
  const copy = async () => {
    const t = await signedReply();
    if (t !== null) setCopied((await copyText(t)) ? 'ok' : 'fail');
  };
  return (
    <div class="modal-wrap scrim--dim ai-detail-wrap" style={{ zIndex: 92 }} onClick={closeActionItemDetail}>
      <div class="ai-detail" role="dialog" aria-modal="true" aria-label={d ? d.title : 'Action item'} ref={ref} tabIndex={-1} onClick={(e) => e.stopPropagation()} data-testid="ai-detail">
        <button type="button" class="icon-btn ai-detail__x" aria-label="Close" onClick={closeActionItemDetail}>×</button>
        {actionItemDetailError.value && <p role="alert">{actionItemDetailError.value}</p>}
        {!d && !actionItemDetailError.value && <p class="msg-empty">Loading…</p>}
        {d && (
          <>
            <header class="ai-detail__head">
              <h2>{d.title}</h2>
              <div class="action-item__top">
                <span class={`action-item__prio action-item__prio--${d.priority.toLowerCase()}`}>{d.priority}</span>
                <span class="action-item__cat">{d.category}</span>
                <span class="action-item__cat">{d.status}{d.section ? ` · ${SECTION_LABEL[d.section]}` : ''}</span>
                {d.redraftRequested && <span class="action-item__tag action-item__tag--redraft">Redraft requested</span>}
              </div>
            </header>
            <section class="ai-detail__block" aria-label="Who">
              <p><b>Student:</b> {d.students?.length ? d.students.join(', ') : 'None linked'}{d.studentType ? ` · ${d.studentType}` : ''}</p>
              <p><b>Guardians:</b> {[guardianName(d.guardian1), guardianName(d.guardian2)].filter(Boolean).join(', ') || 'None on file'}{d.recipient ? ` · Send to: ${d.recipient}` : ''}</p>
            </section>
            <section class="ai-detail__block" aria-label="When">
              <p><b>Action needed by:</b> {d.neededBy ? fmtDay(d.neededBy) : 'No date'}{d.overdue ? <span class="action-item__due--overdue"> Overdue</span> : ''}</p>
              <p class="ai-detail__meta">{[d.source && `From ${d.source}`, d.created && `Created ${ago(d.created)}`, d.draftedBy && `Drafted by ${d.draftedBy}`].filter(Boolean).join(' · ')}</p>
            </section>
            <section class="ai-detail__block" aria-label="Last action taken">
              <h4>Last action taken</h4>
              <p data-testid="ai-last-action">{lastActionTaken(d)}</p>
            </section>
            <section class="ai-detail__block" aria-label="Context and questions from the bot">
              <h4>Context &amp; questions from the bot</h4>
              <AiLog text={d.aiLog} />
            </section>
            <section class="ai-detail__block" aria-label="Recent messages with the family">
              <h4>Recent messages with the family</h4>
              {/* v1.14.69 (queue E phase 3): the last 30 days of Quo texts (read only), newest first; the Airtable log below */}
              {actionItemsQuoOn() && <QuoHistory />}
              {!d.guardian1Log && !d.guardian2Log ? <p class="msg-empty" data-testid="ai-no-history">No messages logged in Airtable yet.</p> : (
                <>
                  {d.guardian1Log && <><small>{guardianName(d.guardian1) || 'Guardian 1'}</small><pre class="ai-detail__log">{tailLines(d.guardian1Log, 10)}</pre></>}
                  {d.guardian2Log && <><small>{guardianName(d.guardian2) || 'Guardian 2'}</small><pre class="ai-detail__log">{tailLines(d.guardian2Log, 10)}</pre></>}
                </>
              )}
            </section>
            <section class="ai-detail__block" aria-label="Suggested reply">
              <h4>Suggested reply</h4>
              {reply ? (
                <>
                  <pre class="ai-detail__reply-text" data-testid="ai-reply">{reply}</pre>
                  {!signer && <small class="ai-detail__hint">Your sign-off is added once you review with your own PIN.</small>}
                  <div class="ai-detail__row">
                    <button type="button" class="msg-btn" data-testid="ai-copy" onClick={() => void copy()}>{copied === 'ok' ? 'Copied' : copied === 'fail' ? "Copy didn't work here. Select the text and copy it." : 'Copy reply'}</button>
                    {quoTo ? (
                      // v1.14.69 (phase 3): Quo opens on the parent's number with the signed reply filled in (the coach still taps Send in Quo)
                      <a class="msg-btn" data-testid="ai-quo" href={quoMessageUrl(quoTo.phone, reply) ?? QUO_INBOX_URL} onClick={(e) => {
                        if (signer) return;
                        e.preventDefault();
                        void signedReply().then((t) => { const u = t !== null ? quoMessageUrl(quoTo.phone, t) : null; if (u) globalThis.location.href = u; });
                      }}>Open in Quo ({quoTo.name})</a>
                    ) : (
                      <a class="msg-btn" data-testid="ai-quo" href={QUO_INBOX_URL} target="_blank" rel="noopener noreferrer" onClick={(e) => {
                        if (signer) { void copy(); return; }
                        e.preventDefault();
                        void signedReply().then(async (t) => { if (t !== null) { setCopied((await copyText(t)) ? 'ok' : 'fail'); globalThis.open?.(QUO_INBOX_URL, '_blank', 'noopener'); } });
                      }}>Open in Quo ↗</a>
                    )}
                  </div>
                </>
              ) : <p class="msg-empty">No suggested reply.</p>}
            </section>
            <section class="ai-detail__block" aria-label="Suggested action">
              <h4>Suggested action</h4>
              <p class="ai-detail__pre">{d.proposedActions || 'None.'}</p>
            </section>
            {actionItemsWrites.value && <ReplyBox d={d} />}
            {actionItemsWrites.value && <SendAndAct d={d} />}
          </>
        )}
      </div>
    </div>
  );
}

/** an Admin Inbox thread opens the existing thread view, inside Messages. */
export function InboxThreadOverlay() {
  const id = openInboxThreadId.value;
  const ref = useRef<HTMLDivElement>(null);
  const close = () => (openInboxThreadId.value = null);
  useFocusTrap(ref, !!id, close);
  const client = currentInboxClient();
  if (!id || !client) return null;
  return (
    <div class="modal-wrap scrim--dim ai-detail-wrap" style={{ zIndex: 92 }} onClick={close}>
      <div class="ai-detail" role="dialog" aria-modal="true" aria-label="Admin Inbox thread" ref={ref} tabIndex={-1} onClick={(e) => e.stopPropagation()} data-testid="inbox-thread">
        <button type="button" class="icon-btn ai-detail__x" aria-label="Close" onClick={close}>×</button>
        <OfficeInboxThread client={client} threadId={id} reader={inboxReader.value} baseId={inboxBaseId.value} students={[]}
          onOpenStudent={() => {}} onJumpEntry={(entry) => globalThis.document?.getElementById(`office-entry-${entry}`)?.focus()}
          onBack={close} onChanged={() => void loadInboxThreads()} onUnauthorized={close} />
      </div>
    </div>
  );
}

/**
 * v1.14.67: loads the Action Items (and the Admin Inbox for Gabe and Renee) when a coach session starts and
 * then every 5 minutes while signed in, so the bell / Admin tile badge is right without opening Messages. A failed load keeps
 * the last number and shows no error by itself.
 */
export function ActionItemsBadgeLoader() {
  const e = elevation.value;
  const live = !!e && e.expiresAt > Date.now() && (e.role === 'coach' || e.role === 'admin') && actionItemsOn();
  const who = e?.who?.key ?? e?.role ?? ''; // the coach, not the token (it changes on every session refresh)
  useEffect(() => (live ? startActionItemsPolling() : undefined), [live, who]);
  return null;
}
