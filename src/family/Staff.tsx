// Staff "Families" area: opened from Renee's Office mode on the iPad (Admin PIN) via a 2-minute handoff link,
// or with the staff token. iPad-landscape first; works on desktop; collapses on phones.
import { useEffect, useState } from 'preact/hooks';
import { ApiError, EVENT_KIND_EMOJI, EVENT_KIND_LABEL, OPP_TYPE_LABEL, staffApi, staffBoard, staffEmail, staffInvites, type EmailQueueItem, type StaffInvite, type ModItem, type Opportunity, type StaffRequest, type StaffStudioEvent, type StaffSummary } from './api';
import { fmtTime } from './Board';
import { prettyDate } from './domain';
import { Logo } from './ui';
import { PhotosDesk } from './StaffPhotos';

type Section = 'requests' | 'email' | 'invites' | 'consents' | 'safety' | 'intros' | 'grants' | 'links' | 'events' | 'opps' | 'photos';
const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
const hst = (iso: string) => new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Pacific/Honolulu' });
const TYPE: Record<string, string> = { profile_change: 'Details change', opportunity: 'Opportunity interest', makeup: 'Make-up', trial: 'Trial for a friend', absence: 'Absence', pause: 'Pause', class_switch: 'Class switch', class_add: 'Add a class', class_drop: 'Drop a class', cancel: 'Cancel membership', card_update: 'Card update', gi_order: 'Gi order', contact_prefs: 'Contact prefs', question: 'Question', account_link: 'Account link' };
const STATUS: Record<string, string> = { new: 'New', in_review: 'In review', approved: 'Approved', declined: 'Declined', done: 'Done', withdrawn: 'Withdrawn' };
const FLAG: Record<string, string> = { contact_phone: 'Phone number', contact_email: 'Email', contact_address: 'Address', contact_link: 'Link', contact_social: 'App / handle', profanity: 'Language', unkind: 'Unkind', severe: 'Possible self-harm / threat' };

export function StaffApp() {
  const [who, setWho] = useState<string | null>(null);
  const [flags, setFlags] = useState<{ kids?: boolean; community?: boolean; studioEvents?: boolean; opportunities?: boolean; invites?: boolean; emailReplies?: boolean; photos?: boolean }>({});
  const [state, setState] = useState<'loading' | 'out' | 'in'>('loading');
  const [section, setSection] = useState<Section>('requests');
  const [sum, setSum] = useState<StaffSummary | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const say = (t: string) => (setToast(t), setTimeout(() => setToast(null), 3500));
  const refresh = () => staffApi.summary().then(setSum).catch(() => {});
  async function boot() {
    const h = /[#&]h=([A-Za-z0-9._-]+)/.exec(location.hash);
    if (h) {
      history.replaceState(null, '', location.pathname); // the handoff never stays in the address bar or history
      await staffApi.session(h[1]).catch((e) => say(msg(e)));
    }
    try {
      const me = await staffApi.me();
      setWho(me.name);
      setFlags(me.flags);
      setState('in');
      refresh();
    } catch {
      setState('out');
    }
  }
  useEffect(() => {
    boot();
    // A fresh Office handoff can arrive while this tab is already open (same-document #h= navigation).
    const onHash = () => /[#&]h=/.test(location.hash) && boot();
    addEventListener('hashchange', onHash);
    return () => removeEventListener('hashchange', onHash);
  }, []);
  if (state === 'loading') return <div class="f-splash"><Logo size={64} /></div>;
  if (state === 'out') return <StaffSignIn onIn={boot} toast={toast} />;
  const nav: { id: Section; label: string; count?: number; urgent?: number; show: boolean }[] = [
    { id: 'requests', label: 'Family requests', count: sum?.requests, show: true },
    { id: 'email', label: 'Email review (coach)', count: sum?.emailQueue, show: !!flags.emailReplies },
    { id: 'invites', label: 'Invite families', count: sum?.invites, show: !!flags.invites },
    { id: 'consents', label: 'Consent desk', count: sum?.consents, show: !!flags.kids },
    { id: 'safety', label: 'Kid-chat safety', count: sum?.moderation, urgent: sum?.urgent, show: !!flags.kids },
    { id: 'intros', label: 'Introductions to make', count: sum?.introductions, show: !!flags.community },
    { id: 'grants', label: 'Prospect access', count: sum?.grants, show: !!flags.community },
    { id: 'links', label: 'Verification links', count: sum?.links, show: !!flags.community },
    { id: 'events', label: flags.studioEvents ? 'Events' : 'Events to review', count: (sum?.events || 0) + (sum?.studioEvents || 0) || undefined, show: !!flags.kids || !!flags.studioEvents },
    { id: 'opps', label: 'Opportunities', count: sum?.opportunities, show: !!flags.opportunities },
    { id: 'photos', label: 'Photos', show: !!flags.photos },
  ];
  return (
    <div class="s-app">
      <a class="s-skip" href="#s-main">Skip to content</a>
      <aside class="s-side" aria-label="Families sections">
        <div class="s-brand">
          <Logo size={36} />
          <div>
            <strong>Mindful Ohana - staff</strong>
            <small>Signed in as {who}</small>
          </div>
        </div>
        <nav>
          {nav.filter((n) => n.show).map((n) => (
            <button key={n.id} class={`s-nav ${section === n.id ? 'is-on' : ''}`} aria-current={section === n.id ? 'page' : undefined} onClick={() => setSection(n.id)}>
              <span>{n.label}</span>
              {n.urgent ? <b class="s-badge s-badge--urgent" aria-label={`${n.urgent} urgent`}>{n.urgent} urgent</b> : null}
              {n.count ? <b class="s-badge" aria-label={`${n.count} waiting`}>{n.count}</b> : null}
            </button>
          ))}
        </nav>
        <button class="s-signout" onClick={async () => (await staffApi.signout().catch(() => {}), location.reload())}>Sign out</button>
      </aside>
      <main class="s-main" id="s-main" tabIndex={-1}>
        {section === 'requests' && <RequestsDesk who={who!} say={say} refresh={refresh} emailOn={!!flags.emailReplies} />}
        {section === 'email' && <EmailReviewDesk say={say} refresh={refresh} />}
        {section === 'invites' && <InvitesDesk say={say} refresh={refresh} />}
        {section === 'consents' && <ConsentDesk say={say} refresh={refresh} />}
        {section === 'safety' && <SafetyDesk say={say} refresh={refresh} />}
        {section === 'intros' && <IntrosDesk say={say} refresh={refresh} />}
        {section === 'grants' && <GrantsDesk say={say} refresh={refresh} />}
        {section === 'links' && <LinksDesk say={say} refresh={refresh} />}
        {section === 'events' && (
          <>
            {flags.studioEvents && <StudioEventsDesk say={say} refresh={refresh} />}
            {flags.kids && <EventsDesk say={say} refresh={refresh} />}
          </>
        )}
        {section === 'opps' && <OppsDesk say={say} refresh={refresh} />}
        {section === 'photos' && <PhotosDesk say={say} />}
      </main>
      {toast && <div class="f-toast" role="status">{toast}</div>}
    </div>
  );
}

function StaffSignIn({ onIn, toast }: { onIn: () => void; toast: string | null }) {
  const [token, setToken] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(toast);
  return (
    <div class="s-signin">
      <div class="f-signin__card">
        <Logo size={48} />
        <h1>Families (staff)</h1>
        <p class="f-muted">Open this from <strong>Admin</strong> on the studio iPad (Admin PIN). The link signs you in for 8 hours.</p>
        <details>
          <summary>Sign in with the staff key instead</summary>
          <form class="f-flow" onSubmit={async (e) => {
            e.preventDefault();
            try {
              await staffApi.manual(token, name);
              setToken('');
              onIn();
            } catch (err) {
              setError(msg(err));
            }
          }}>
            <label class="f-field"><span>Your first name</span><input value={name} autoComplete="given-name" onInput={(e) => setName((e.target as HTMLInputElement).value)} /></label>
            <label class="f-field"><span>Staff key</span><input type="password" autoComplete="off" value={token} onInput={(e) => setToken((e.target as HTMLInputElement).value)} /></label>
            <button class="f-btn f-btn--primary" disabled={!name.trim() || token.length < 32}>Sign in</button>
          </form>
        </details>
        {error && <p class="f-error" role="alert">{error}</p>}
      </div>
    </div>
  );
}

function Head({ title, sub }: { title: string; sub: string }) {
  return (
    <header class="s-head">
      <h1>{title}</h1>
      <p class="f-muted">{sub}</p>
    </header>
  );
}
type DeskProps = { say: (t: string) => void; refresh: () => void };

type Filter = 'needs' | 'review' | 'billing' | 'reply' | 'done' | 'all';
const FILTERS: { id: Filter; label: string; test: (r: StaffRequest) => boolean }[] = [
  { id: 'needs', label: 'New', test: (r) => r.status === 'new' },
  { id: 'review', label: 'In review', test: (r) => r.status === 'in_review' },
  { id: 'billing', label: 'Billing', test: (r) => r.risk === 'billing' && ['new', 'in_review', 'approved'].includes(r.status) },
  { id: 'reply', label: 'Reply waiting', test: (r) => !!r.replyDraft && !r.replyReview?.sentAt },
  { id: 'done', label: 'Done', test: (r) => ['done', 'declined', 'withdrawn'].includes(r.status) },
  { id: 'all', label: 'All (7 days)', test: () => true },
];
const OPEN = (r: StaffRequest) => ['new', 'in_review', 'approved'].includes(r.status);
const ageDays = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86400_000);

/** true on wide screens (iPad landscape, desktop): the request opens in a side panel instead of inline. */
function useWide(px = 1000) {
  const q = typeof matchMedia === 'function' ? matchMedia(`(min-width: ${px}px)`) : null;
  const [wide, setWide] = useState(!!q?.matches);
  useEffect(() => {
    if (!q) return;
    const on = () => setWide(q.matches);
    if (q.addEventListener) q.addEventListener('change', on);
    else q.addListener(on); // iPadOS 13 Safari
    return () => (q.removeEventListener ? q.removeEventListener('change', on) : q.removeListener(on));
  }, []);
  return wide;
}

function RequestsDesk({ who, say, refresh, emailOn = false }: DeskProps & { who: string; emailOn?: boolean }) {
  const [list, setList] = useState<StaffRequest[] | null>(null);
  const [filter, setFilter] = useState<Filter>('needs');
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [newest, setNewest] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const wide = useWide();
  const load = () => staffApi.requests().then((r) => {
    setList(r.requests);
    // Start on whichever filter has something in it.
    if (!r.requests.some(FILTERS[0].test)) setFilter(r.requests.some(FILTERS[1].test) ? 'review' : 'all');
  }).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  const all = list || [];
  const f = FILTERS.find((x) => x.id === filter)!;
  const needle = q.trim().toLowerCase();
  const shown = all
    .filter(f.test)
    .filter((r) => !type || r.type === type)
    .filter((r) => !needle || [r.studentName, r.summary, r.submittedBy?.display, TYPE[r.type], r.familyNote].some((v) => String(v || '').toLowerCase().includes(needle)))
    .sort((a, b) => (newest ? b.createdAt.localeCompare(a.createdAt) : 0));
  const types = [...new Set(all.map((r) => r.type))].sort((a, b) => (TYPE[a] || a).localeCompare(TYPE[b] || b));
  const selected = shown.find((r) => r.id === open) || null;
  const saved = (n: StaffRequest) => (setList((l) => l!.map((x) => (x.id === n.id ? n : x))), refresh());
  const quick = async (r: StaffRequest, status: string, t: string) => {
    try {
      saved((await staffApi.updateRequest(r.id, { status })).request);
      say(t);
    } catch (e) {
      say(msg(e));
    }
  };
  const row = (r: StaffRequest) => {
    const age = ageDays(r.createdAt);
    return (
      <li key={r.id} class={`s-item ${r.risk === 'billing' ? 's-item--billing' : ''} ${open === r.id ? 'is-open' : ''}`}>
        <button class="s-item__head" aria-expanded={open === r.id} aria-controls={wide ? 's-pane' : undefined} onClick={() => setOpen(open === r.id ? null : r.id)}>
          <span class={`s-pill s-pill--${r.risk}`}>{r.risk === 'billing' ? 'Billing' : r.risk === 'low' ? 'Schedule' : 'Info'}</span>
          <span class="s-item__title">
            <strong>{TYPE[r.type] || r.type}: {r.studentName || 'Whole family'}</strong>
            <small>{r.summary}</small>
          </span>
          <span class="s-item__meta">
            <span class={`s-status s-status--${r.status}`}>{STATUS[r.status]}</span>
            <small>{hst(r.createdAt)} · {r.submittedBy?.display}</small>
            {OPEN(r) && age >= 2 && <small class="s-age">Waiting {age} days</small>}
            {r.replyDraft && !r.replyReview?.sentAt && (r.replyReturned && r.replyReturned.at >= (r.replyDraftedAt || '') ? <small class="s-age">Sent back by coach</small> : <small class="s-age s-age--reply">{r.replyChannel === 'email' ? 'Email with coach' : 'Reply with coach'}</small>)}
          </span>
        </button>
        {r.status === 'new' && open !== r.id && (
          <div class="s-quick">
            <button class="f-btn f-btn--soft f-btn--small" onClick={() => quick(r, 'in_review', `Started: ${r.studentName || 'family'}.`)}>Start review</button>
            {r.risk === 'info' && <button class="f-btn f-btn--soft f-btn--small" onClick={() => quick(r, 'done', 'Marked done.')}>Done</button>}
          </div>
        )}
        {!wide && open === r.id && <RequestDetail r={r} who={who} onSaved={saved} say={say} emailOn={emailOn} />}
      </li>
    );
  };
  return (
    <>
      <Head title="Family requests" sub="Billing items first. Families never change billing themselves: do it in Spark, then mark it here." />
      <div class="s-tools">
        <label class="s-find">
          <span class="s-sr">Search requests</span>
          <input type="search" placeholder="Search requests" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
        </label>
        <label class="s-select">
          <span class="s-sr">Request type</span>
          <select value={type} onChange={(e) => setType((e.target as HTMLSelectElement).value)}>
            <option value="">All types</option>
            {types.map((t) => <option key={t} value={t}>{TYPE[t] || t}</option>)}
          </select>
        </label>
        <button class={`f-chip ${newest ? 'is-on' : ''}`} aria-pressed={newest} onClick={() => setNewest(!newest)}>{newest ? 'Newest first' : 'Billing + oldest first'}</button>
      </div>
      <div class="f-chips s-filters" role="group" aria-label="Filter">
        {FILTERS.map((x) => {
          const n = all.filter(x.test).length;
          return (
            <button key={x.id} class={`f-chip ${filter === x.id ? 'is-on' : ''}`} aria-pressed={filter === x.id} onClick={() => setFilter(x.id)}>
              {x.label}{x.id !== 'all' && n ? <b class="s-chipcount">{n}</b> : null}
            </button>
          );
        })}
      </div>
      <div class={wide ? 's-split' : ''}>
        <div>
          {list && shown.length === 0 && <p class="s-empty">{needle || type ? 'Nothing matches. Try another search or filter.' : 'All caught up. Mahalo!'}</p>}
          <ul class="s-list">{shown.map(row)}</ul>
        </div>
        {wide && (
          <section class="s-pane" id="s-pane" aria-label="Request details" aria-live="polite">
            {selected ? (
              <>
                <header class="s-pane__head">
                  <span class={`s-pill s-pill--${selected.risk}`}>{selected.risk === 'billing' ? 'Billing' : selected.risk === 'low' ? 'Schedule' : 'Info'}</span>
                  <h2>{TYPE[selected.type] || selected.type}: {selected.studentName || 'Whole family'}</h2>
                  <p class="f-muted">{selected.summary}</p>
                </header>
                <RequestDetail key={selected.id} r={selected} who={who} onSaved={saved} say={say} emailOn={emailOn} />
              </>
            ) : (
              <p class="s-empty">Pick a request to see the details.</p>
            )}
          </section>
        )}
      </div>
    </>
  );
}

/** Short, friendly starters Renee can edit. They never promise billing changes. */
function replyStarters(r: StaffRequest, first: string): [string, string][] {
  const kid = r.studentName ? r.studentName.split(' ')[0] : 'your keiki';
  const out: [string, string][] = [
    ['Got it', `Aloha ${first}! Mahalo for letting us know. We got your request for ${kid} and will follow up soon.`],
    ['All set', `Aloha ${first}! ${kid}'s ${TYPE[r.type]?.toLowerCase() || 'request'} is all set. Mahalo!`],
    ['Need a detail', `Aloha ${first}! Quick question about ${kid}'s ${TYPE[r.type]?.toLowerCase() || 'request'}: `],
  ];
  if (r.risk === 'billing') out.push(['Billing done', `Aloha ${first}! We've updated ${kid}'s membership in our billing system as you asked. You'll see it on your next statement. Mahalo!`]);
  if (r.type === 'account_link') out.push(['Connected', `Aloha ${first}! Mindful Ohana is connected now. Sign in again and you'll see your keiki. Mahalo!`]);
  return out;
}

const KV_LABEL: Record<string, string> = { startDate: 'Start', endDate: 'End', lastDate: 'Last day', date: 'Date', missedDate: 'Missed', reason: 'Reason', topic: 'Topic', text: 'Message', classId: 'Class', toClassId: 'New class', fromEnrollmentId: 'Current class', enrollmentId: 'Class', childNames: 'Keiki', name: 'Name', triedPause: 'Offered a pause first', inviteId: 'Invite', channel: 'Channel' };
const kvValue = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? prettyDate(v) : Array.isArray(v) ? v.join(', ') : String(v));

function RequestDetail({ r, who, onSaved, say, emailOn = false }: { r: StaffRequest; who: string; onSaved: (r: StaffRequest) => void; say: (t: string) => void; emailOn?: boolean }) {
  const first = (r.submittedBy?.display || 'there').split(' ')[0];
  const [note, setNote] = useState(r.adminNote || '');
  const [draft, setDraft] = useState(r.replyDraft || `Aloha ${first}! `);
  const [channel, setChannel] = useState<'sms' | 'email'>(r.replyChannel === 'email' ? 'email' : 'sms'); // in-app messages ignore this
  const [contact, setContact] = useState<{ sms: boolean; email: boolean; emailMasked: string[] } | null>(null);
  useEffect(() => {
    if (!emailOn) return;
    staffEmail
      .contact(r.id)
      .then((c) => {
        setContact(c);
        // Email-only families (no mobile on file) default to email.
        if (!r.replyDraft && !c.sms && c.email) setChannel('email');
      })
      .catch(() => {});
  }, [r.id, emailOn]);
  const decide = async (d: 'approve' | 'decline') => {
    try {
      const out = await staffApi.decide(r.id, d, note);
      onSaved(out.request);
      say(d === 'decline' ? 'Declined. Nobody was notified.' : out.message || 'Approved.');
    } catch (e) {
      say(msg(e));
    }
  };
  const sent = !!r.replyReview?.sentAt;
  const save = async (patch: Parameters<typeof staffApi.updateRequest>[1], t: string) => {
    try {
      onSaved((await staffApi.updateRequest(r.id, patch)).request);
      say(t);
    } catch (e) {
      say(msg(e));
    }
  };
  return (
    <div class="s-detail">
      {r.type === 'profile_change' && (r.payload as { change?: { label: string; kind: string; before: string; after: string; key: string } }).change && (() => {
        const c = (r.payload as { change: { label: string; kind: string; before: string; after: string; key: string } }).change;
        return (
          <div class="s-change" data-testid="change">
            <p class="s-change__who">{r.submittedBy?.display} asked to change <strong>{c.label.toLowerCase()}</strong> for {(((r.payload as { change?: { who?: string } }).change?.who) || r.studentName || 'a parent')}</p>
            <div class="s-change__ba"><span class="s-change__b"><small>Now</small>{c.before || '(blank)'}</span><span aria-hidden="true">→</span><span class="s-change__a"><small>Asked for</small>{c.after}</span></div>
            {(c.key === 'guardian.phone' || c.key === 'guardian.email') && <p class="s-warn">This also changes how they log in. No text or email is sent to the old or new {c.key === 'guardian.phone' ? 'number' : 'address'}.</p>}
            <p class="f-fine">Writes only {c.key.replace('.', ' ')} in Airtable{c.key === 'guardian.phone' || c.key === 'guardian.email' ? ' (plus one line in the guardian admin notes)' : ''}. {r.status === 'approved' && !r.applied ? 'Approved, but not written to Airtable yet (writing is switched off).' : r.applied ? 'Written to Airtable.' : ''}</p>
          </div>
        );
      })()}
      <dl class="s-kv">
        {Object.entries(r.payload || {}).filter(([k]) => r.type !== 'profile_change' || k !== 'change').filter(([k, v]) => v !== null && v !== '' && !(Array.isArray(v) && !v.length) && !/Id$/.test(k)).map(([k, v]) => (
          <div key={k}><dt>{KV_LABEL[k] || k.replace(/([A-Z])/g, ' $1').toLowerCase()}</dt><dd>{kvValue(v)}</dd></div>
        ))}
        {r.familyNote && <div><dt>Family note</dt><dd>“{r.familyNote}”</dd></div>}
        <div><dt>From</dt><dd>{r.submittedBy?.display} · {r.submittedBy?.via === 'email' ? 'signed in by email' : r.submittedBy?.via === 'google' ? 'signed in with Google' : 'signed in by phone'}</dd></div>
      </dl>
      {r.type === 'profile_change' ? (
        <div class="s-actions">
          {['new', 'in_review'].includes(r.status) && <button class="f-btn f-btn--primary" onClick={() => decide('approve')}>Approve</button>}
          {['new', 'in_review'].includes(r.status) && <button class="f-btn f-btn--soft" onClick={() => decide('decline')}>Decline</button>}
          {r.status === 'approved' && !r.applied && <button class="f-btn f-btn--soft" onClick={async () => { try { onSaved((await staffApi.applyApproved(r.id)).request); say('Written to Airtable.'); } catch (e) { say(msg(e)); } }}>Write approved change</button>}
        </div>
      ) : null}
      {r.risk === 'billing' && <p class="s-warn">Make this change in Spark Membership first. Nothing here changes billing.</p>}
      {r.type !== 'profile_change' && <div class="s-actions">
        {r.status === 'new' && <button class="f-btn f-btn--soft" onClick={() => save({ status: 'in_review' }, 'Marked in review.')}>Start review</button>}
        {['new', 'in_review'].includes(r.status) && <button class="f-btn f-btn--primary" onClick={() => save({ status: 'approved' }, 'Approved.')}>Approve</button>}
        {['new', 'in_review'].includes(r.status) && <button class="f-btn f-btn--soft" onClick={() => save({ status: 'declined' }, 'Declined.')}>Decline</button>}
        {['approved', 'in_review'].includes(r.status) && <button class="f-btn f-btn--soft" onClick={() => save({ status: 'done' }, 'Done.')}>Mark done</button>}
      </div>}
      <label class="f-field"><span>Admin note (staff only)</span><textarea rows={2} value={note} onInput={(e) => setNote((e.target as HTMLTextAreaElement).value)} /></label>
      <button class="f-btn f-btn--soft f-btn--small" disabled={note === (r.adminNote || '')} onClick={() => save({ adminNote: note }, 'Note saved.')}>Save note</button>
      {r.type === 'profile_change' ? null : sent ? (
        <p class="s-ok">Reply {r.replyReview!.channel === 'app' ? 'posted in the app' : r.replyReview!.channel === 'email' ? 'emailed' : 'texted'} {hst(r.replyReview!.sentAt)} · reviewed by Coach {r.replyReview!.reviewedBy}</p>
      ) : (
        <>
          <div class="f-chips s-templates" role="group" aria-label="Reply starters">
            {replyStarters(r, first).map(([label, text]) => (
              <button key={label} type="button" class="f-chip" onClick={() => setDraft(text)}>{label}</button>
            ))}
          </div>
          {r.replyReturned && <p class="s-warn">Coach {r.replyReturned.by} sent this back{r.replyReturned.note ? `: “${r.replyReturned.note}”` : '.'} Update the draft to queue it again.</p>}
          {emailOn && r.replyChannel !== 'app' && (
            <div class="s-channel" role="group" aria-label="Send the reply by">
              <span class="s-channel__label">Send by</span>
              <button type="button" class={`f-chip ${channel === 'sms' ? 'is-on' : ''}`} aria-pressed={channel === 'sms'} disabled={contact ? !contact.sms : false} onClick={() => setChannel('sms')}>Text (Quo){contact && !contact.sms ? ': no mobile on file' : ''}</button>
              <button type="button" class={`f-chip ${channel === 'email' ? 'is-on' : ''}`} aria-pressed={channel === 'email'} disabled={contact ? !contact.email : false} onClick={() => setChannel('email')}>Email{contact?.emailMasked[0] ? ` ${contact.emailMasked[0]}` : contact && !contact.email ? ': none on file' : ''}</button>
            </div>
          )}
          <label class="f-field"><span>{r.replyChannel === 'app' ? 'Reply in the app (shows in the family\'s Messages once posted; never texted or emailed)' : `Reply to the family (a coach reviews it first${channel === 'email' ? ', then it is emailed' : ' at end of day, then it is texted via Quo'})`}</span><textarea rows={4} value={draft} onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)} /></label>
          <p class="f-fine">The coach's sign-off is added when it's sent: “- Mindful Martial Arts Team (message reviewed by Coach … for accuracy)”. Drafted by {who}.</p>
          {r.replyChannel === 'app' ? (
            // v1.14.117 (FAMILY_FLAG_MESSAGES): an in-app message: save the draft, then post it in the app (no text, no email)
            <div class="f-row-btns">
              <button class="f-btn f-btn--soft f-btn--small" disabled={draft.trim().length < 12 || draft === r.replyDraft || !!r.replyReview?.sentAt} onClick={() => save({ replyDraft: draft }, 'Draft saved. Nothing was sent.')}>Save draft</button>
              <button class="f-btn f-btn--primary f-btn--small" data-testid="post-in-app" disabled={!r.replyDraft || draft !== r.replyDraft || !!r.replyReview?.sentAt} onClick={async () => { try { onSaved((await staffApi.postMessageInApp(r.id, who)).request); say('Posted in the app. Nothing was texted or emailed.'); } catch (e) { say(e instanceof ApiError ? e.message : 'Could not post it.'); } }}>{r.replyReview?.sentAt ? 'Posted in the app' : 'Post in app'}</button>
            </div>
          ) : (
          <button class="f-btn f-btn--primary f-btn--small" disabled={draft.trim().length < 12 || (draft === r.replyDraft && channel === (r.replyChannel === 'email' ? 'email' : 'sms') && !r.replyReturned)} onClick={() => save({ replyDraft: draft, ...(emailOn ? { replyChannel: channel } : {}) }, channel === 'email' ? 'Draft queued for coach email review.' : 'Draft queued for coach review.')}>{r.replyDraft ? 'Update draft' : 'Queue reply for review'}</button>
          )}
        </>
      )}
    </div>
  );
}

function ConsentDesk({ say, refresh }: DeskProps) {
  const [list, setList] = useState<Awaited<ReturnType<typeof staffApi.consents>>['consents'] | null>(null);
  const [ref, setRef] = useState('');
  const [ok, setOk] = useState<Record<string, { id: boolean; minor: boolean }>>({});
  const load = () => staffApi.consents().then((r) => setList(r.consents)).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  const shown = (list || []).filter((c) => !ref || c.ref.includes(ref.toUpperCase().replace(/[^A-Z0-9]/g, '')));
  return (
    <>
      <Head title="Consent desk" sub="A parent shows a 5-letter code from the app. Check it's really them, then confirm. No ID copies are kept." />
      <label class="f-field s-search"><span>Code from the parent's phone</span><input value={ref} maxLength={5} autoCapitalize="characters" placeholder="e.g. NWBD3" onInput={(e) => setRef((e.target as HTMLInputElement).value)} /></label>
      {list && shown.length === 0 && <p class="s-empty">{ref ? 'No pending request with that code.' : 'No parents waiting.'}</p>}
      <ul class="s-list">
        {shown.map((c) => {
          const o = ok[c.id] || { id: false, minor: false };
          return (
            <li class="s-item s-consent" key={c.id}>
              <div class="s-consent__code" aria-label={`Code ${c.ref.split('').join(' ')}`}>{c.ref}</div>
              <div class="s-consent__body">
                <strong>{c.studentName}</strong>
                <small>Requested by {c.guardianFirstName} · {hst(c.requestedAt)}</small>
                <label class="s-check"><input type="checkbox" checked={o.id} onChange={(e) => setOk({ ...ok, [c.id]: { ...o, id: (e.target as HTMLInputElement).checked } })} /> I checked this is the parent or guardian in person (photo ID, or we know them)</label>
                <label class="s-check"><input type="checkbox" checked={o.minor} onChange={(e) => setOk({ ...ok, [c.id]: { ...o, minor: (e.target as HTMLInputElement).checked } })} /> {c.studentName?.split(' ')[0]} is under 18</label>
                <button class="f-btn f-btn--primary f-btn--small" disabled={!o.id || !o.minor} onClick={async () => {
                  try {
                    await staffApi.verifyConsent(c.id);
                    say(`Confirmed. ${c.guardianFirstName} can create the account now.`);
                    load();
                    refresh();
                  } catch (e) {
                    say(msg(e));
                  }
                }}>Confirm consent</button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function SafetyDesk({ say, refresh }: DeskProps) {
  const [items, setItems] = useState<ModItem[] | null>(null);
  const load = () => staffApi.moderation().then((r) => setItems(r.items)).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  const act = async (x: ModItem, a: 'dismiss' | 'release' | 'remove_message' | 'suspend_sender', t: string) => {
    try {
      await staffApi.moderate(x.id, a);
      say(t);
      load();
      refresh();
    } catch (e) {
      say(msg(e));
    }
  };
  return (
    <>
      <Head title="Kid-chat safety" sub="Possible self-harm and 'it scared me' reports are always at the top. Guardians already see these messages in their child's chats." />
      {items && items.length === 0 && <p class="s-empty">Nothing to review. 🤙</p>}
      <ul class="s-list">
        {(items || []).map((x) => {
          const urgent = x.priority >= 3;
          const held = x.kind === 'filter' && x.flags.some((f) => f.startsWith('contact_') || f === 'severe');
          return (
            <li key={x.id} class={`s-item s-mod ${urgent ? 's-mod--urgent' : ''}`}>
              {urgent && <p class="s-urgent" role="alert">Check in today: call the parent and follow the studio's safeguarding steps.</p>}
              <div class="s-mod__row">
                <span class={`s-pill ${urgent ? 's-pill--urgent' : held ? 's-pill--billing' : 's-pill--low'}`}>{urgent ? 'Urgent · ' : ''}{x.kind === 'report' ? `Report: ${x.reason === 'scary' ? 'it scared me' : x.reason?.replace('_', ' ')}` : held ? 'Held by filter' : 'Flagged'}</span>
                <small>{hst(x.createdAt)}</small>
              </div>
              <blockquote class="s-quote">“{x.excerpt}”</blockquote>
              <p class="f-muted">From <strong>{x.fromName}</strong>{x.reporterName ? <> · reported by <strong>{x.reporterName}</strong></> : null} · {x.flags.map((f) => FLAG[f] || f).join(', ') || 'no filter match'}</p>
              <div class="s-actions">
                {held && x.kind === 'filter' && <button class="f-btn f-btn--soft f-btn--small" onClick={() => act(x, 'release', 'Released: delivered to the chat.')}>False alarm: deliver it</button>}
                <button class="f-btn f-btn--soft f-btn--small" onClick={() => act(x, 'remove_message', 'Message removed for the kids (guardians still see it, labelled).')}>Remove message</button>
                <button class="f-btn f-btn--danger f-btn--small" onClick={() => act(x, 'suspend_sender', `${x.fromName}'s account is paused and signed out.`)}>Pause sender's account</button>
                <button class="f-btn f-btn--soft f-btn--small" onClick={() => act(x, 'dismiss', 'Dismissed.')}>Dismiss</button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function IntrosDesk({ say, refresh }: DeskProps) {
  const [list, setList] = useState<Awaited<ReturnType<typeof staffApi.introductions>>['introductions'] | null>(null);
  const load = () => staffApi.introductions().then((r) => setList(r.introductions)).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <Head title="Introductions to make" sub="A member family said yes to a recommendation chat. Introduce them through the coach review queue (Quo). Nobody's number was shared." />
      {list && list.length === 0 && <p class="s-empty">No introductions waiting.</p>}
      <ul class="s-list">
        {(list || []).map((i) => (
          <li class="s-item" key={i.id}>
            <strong>{i.prospectName} → {i.studentName}'s family</strong>
            <p class="f-muted">{i.note ? `“${i.note}”` : 'No note.'} · accepted {hst(i.answeredAt)}</p>
            <p>Prospect contact: <strong class="f-mono">{i.prospectContact ? i.prospectContact.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : 'none given (they can call the studio)'}</strong></p>
            <p class="f-fine">Suggested intro: “Aloha {i.prospectName}! {i.studentName?.split(' ')[0]}'s family is happy to tell you about MiMA. …” (queue it for coach review; it's sent via Quo with the reviewed sign-off).</p>
            <button class="f-btn f-btn--primary f-btn--small" onClick={async () => (await staffApi.introduced(i.id).catch((e) => say(msg(e))), say('Marked done. The prospect contact was deleted.'), load(), refresh())}>Mark introduced</button>
          </li>
        ))}
      </ul>
    </>
  );
}

function GrantsDesk({ say, refresh }: DeskProps) {
  const [data, setData] = useState<Awaited<ReturnType<typeof staffApi.grants>> | null>(null);
  const [label, setLabel] = useState('');
  const [minutes, setMinutes] = useState(60);
  const [made, setMade] = useState<string | null>(null);
  const load = () => staffApi.grants().then(setData).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <Head title="Prospect access" sub="One-time links that let a prospective family see 'Who trains here' (only students whose parents opted in)." />
      <form class="s-item s-form" onSubmit={async (e) => {
        e.preventDefault();
        try {
          const g = await staffApi.issueGrant(minutes, label);
          setMade(g.grant.url);
          setLabel('');
          load();
          refresh();
        } catch (err) {
          say(msg(err));
        }
      }}>
        <label class="f-field"><span>Who is it for? (staff only)</span><input value={label} maxLength={60} placeholder="Trial family: Sam, Tue 4pm" onInput={(e) => setLabel((e.target as HTMLInputElement).value)} /></label>
        <div class="f-chips" role="group" aria-label="Access length">
          {[[60, '1 hour'], [180, '3 hours'], [1440, '1 day'], [10080, '1 week']].map(([m, l]) => (
            <button type="button" key={m} class={`f-chip ${minutes === m ? 'is-on' : ''}`} aria-pressed={minutes === m} onClick={() => setMinutes(m as number)}>{l}</button>
          ))}
        </div>
        <button class="f-btn f-btn--primary f-btn--small">Make a one-time link</button>
        {made && (
          <div class="s-ok">
            <p>One-time link. Send it to the family by Quo after coach review:</p>
            <p class="f-mono s-url">{made}</p>
            <button type="button" class="f-btn f-btn--soft f-btn--small" onClick={async () => {
              try {
                await navigator.clipboard.writeText(made);
                say('Link copied.');
              } catch {
                say('Press and hold the link to copy it.');
              }
            }}>Copy link</button>
          </div>
        )}
      </form>
      <p class="f-muted">{data?.phoneSessionsToday ?? 0} people confirmed by phone in the last 24 hours.</p>
      <table class="s-table">
        <caption class="s-sr">Access links</caption>
        <thead><tr><th scope="col">For</th><th scope="col">From</th><th scope="col">Access</th><th scope="col">State</th><th scope="col"><span class="s-sr">Action</span></th></tr></thead>
        <tbody>
          {(data?.grants || []).map((g) => (
            <tr key={g.id}>
              <td>{g.label || '—'}<small>{hst(g.createdAt)}</small></td>
              <td>{g.by === 'staff' ? 'Studio' : 'Member invite'}</td>
              <td>{g.minutes >= 1440 ? `${g.minutes / 1440} day` : `${g.minutes / 60} h`}</td>
              <td><span class={`s-status s-status--${g.state}`}>{g.state.replace('_', ' ')}</span></td>
              <td>{!g.revoked && g.state !== 'expired' && <button class="f-btn f-btn--soft f-btn--small" onClick={async () => (await staffApi.revokeGrant(g.id).catch(() => {}), load(), refresh())}>Revoke</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function LinksDesk({ say, refresh }: DeskProps) {
  const [list, setList] = useState<Awaited<ReturnType<typeof staffApi.links>>['links'] | null>(null);
  const load = () => staffApi.links().then((r) => setList(r.links)).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <Head title="Verification links issued" sub="Verified-record links families made for private or alternative schools and enrichment programs. Revoke one if a family asks." />
      {list && list.length === 0 && <p class="s-empty">No links yet.</p>}
      <table class="s-table">
        <caption class="s-sr">Verification links</caption>
        <thead><tr><th scope="col">Student</th><th scope="col">For</th><th scope="col">Lifetime</th><th scope="col">Views</th><th scope="col">State</th><th scope="col"><span class="s-sr">Action</span></th></tr></thead>
        <tbody>
          {(list || []).map((l) => (
            <tr key={l.id}>
              <td>{l.studentName}<small>{hst(l.createdAt)}</small></td>
              <td>{l.recipient}</td>
              <td>{l.ttlLabel} after first open</td>
              <td>{l.views}{l.refused ? <small>{l.refused} refused</small> : null}</td>
              <td><span class={`s-status s-status--${l.state}`}>{l.state.replace('_', ' ')}</span></td>
              <td>{!l.revoked && l.state !== 'expired' && <button class="f-btn f-btn--soft f-btn--small" onClick={async () => (await staffApi.revokeLink(l.id).catch(() => {}), say('Revoked.'), load(), refresh())}>Revoke</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function EventsDesk({ say, refresh }: DeskProps) {
  const [list, setList] = useState<Awaited<ReturnType<typeof staffApi.events>>['events'] | null>(null);
  const load = () => staffApi.events().then((r) => setList(r.events)).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <Head title="Member events to review" sub="Member-hosted island family events. Approve if it's family-friendly and the place is a public park or beach." />
      {list && list.length === 0 && <p class="s-empty">No events waiting.</p>}
      <ul class="s-list">
        {(list || []).map((e) => (
          <li class="s-item" key={e.id}>
            <strong>{e.title}</strong>
            <p class="f-muted">{e.date} · {e.time} · {e.area} · {e.ages} · hosted by {e.hostName}</p>
            <p>{e.details}</p>
            <div class="s-actions">
              <button class="f-btn f-btn--primary f-btn--small" onClick={async () => (await staffApi.decideEvent(e.id, 'approve').catch(() => {}), say('Approved: it now shows for member families.'), load(), refresh())}>Approve</button>
              <button class="f-btn f-btn--soft f-btn--small" onClick={async () => (await staffApi.decideEvent(e.id, 'reject').catch(() => {}), load(), refresh())}>Not this one</button>
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

const CHECK_LABEL: Record<string, string> = {
  orgVerified: 'This business or program is real (we know them, or checked their website / license)',
  guardianInvolved: 'A parent or guardian stays involved; kids are never alone with an unrelated adult',
  laborRulesOk: "It fits Hawaiʻi child-labor rules (no hazardous work; permits handled if it's paid work for under-16s)",
};

function StudioEventsDesk({ say, refresh }: DeskProps) {
  const [data, setData] = useState<Awaited<ReturnType<typeof staffBoard.events>> | null>(null);
  const [form, setForm] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const load = () => staffBoard.events().then(setData).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  const act = async (e: StaffStudioEvent, a: 'publish' | 'cancel' | 'unpublish', t: string) => {
    try {
      await staffBoard.eventAction(e.id, a);
      say(t);
      load();
      refresh();
    } catch (err) {
      say(msg(err));
    }
  };
  return (
    <>
      <Head title="Studio events" sub="Open mats, belt tests, potlucks, tournaments. Families RSVP per keiki; kids see the events their grown-up said yes to. Nothing is texted from here." />
      {!form ? <button class="f-btn f-btn--primary s-new" onClick={() => setForm(true)}>New studio event</button> : <NewEventForm classes={data?.classes || []} onDone={(t) => (setForm(false), t && say(t), load(), refresh())} />}
      {data && data.events.length === 0 && <p class="s-empty">No studio events yet.</p>}
      <ul class="s-list">
        {(data?.events || []).map((e) => (
          <li key={e.id} class={`s-item s-event s-event--${e.status}`}>
            <div class="s-mod__row">
              <span class={`s-pill ${e.status === 'published' ? 's-pill--low' : e.status === 'draft' ? 's-pill--billing' : 's-pill--info'}`}>{e.status === 'published' ? 'Published' : e.status === 'draft' ? 'Draft' : 'Cancelled'}</span>
              <small>{EVENT_KIND_EMOJI[e.kind]} {EVENT_KIND_LABEL[e.kind]}</small>
            </div>
            <strong>{e.title}</strong>
            <p class="f-muted">{e.date} · {fmtTime(e.time)}{e.endTime ? `–${fmtTime(e.endTime)}` : ''} · {e.place} · {e.ages}{e.forClassIds.length ? ` · ${e.forClassIds.length} class${e.forClassIds.length > 1 ? 'es' : ''} only` : ' · all families'}</p>
            <button class="s-rsvpsum" aria-expanded={open === e.id} onClick={() => setOpen(open === e.id ? null : e.id)}>
              <b>{e.going}</b> going{e.capacity ? ` of ${e.capacity}` : ''} · {e.rsvpList.filter((x) => x.status === 'maybe').length} maybe · {e.rsvpList.filter((x) => x.status === 'waitlist').length} waitlist · {e.rsvpList.filter((x) => x.status === 'no').length} can't go
            </button>
            {open === e.id && (
              <table class="s-table">
                <caption class="s-sr">RSVPs for {e.title}</caption>
                <thead><tr><th scope="col">Student</th><th scope="col">Answer</th><th scope="col">When</th></tr></thead>
                <tbody>{e.rsvpList.map((x) => <tr key={x.studentId}><td>{x.name}</td><td><span class={`s-status s-status--${x.status === 'going' ? 'done' : x.status === 'no' ? 'declined' : 'new'}`}>{x.status === 'no' ? "can't go" : x.status}</span></td><td>{hst(x.at)}</td></tr>)}</tbody>
              </table>
            )}
            <div class="s-actions">
              {e.status === 'draft' && <button class="f-btn f-btn--primary f-btn--small" onClick={() => act(e, 'publish', 'Published: families can RSVP now.')}>Publish</button>}
              {e.status === 'published' && !e.rsvpList.length && <button class="f-btn f-btn--soft f-btn--small" onClick={() => act(e, 'unpublish', 'Back to draft.')}>Back to draft</button>}
              {e.status !== 'cancelled' && <button class="f-btn f-btn--danger f-btn--small" onClick={() => act(e, 'cancel', 'Cancelled. Tell RSVP families through the coach review queue.')}>Cancel event</button>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function NewEventForm({ classes, onDone }: { classes: { id: string; name: string }[]; onDone: (toast?: string) => void }) {
  const [f, setF] = useState({ kind: 'open_mat', title: '', date: '', time: '10:00', endTime: '', place: 'MiMA studio, Kihei', ages: 'All ages', capacity: '', rsvpBy: '', details: '' });
  const [forClassIds, setFor] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: Event) => setF({ ...f, [k]: (e.target as HTMLInputElement).value });
  const save = async (publish: boolean) => {
    try {
      await staffBoard.createEvent({ ...f, capacity: f.capacity ? Number(f.capacity) : null, endTime: f.endTime || null, rsvpBy: f.rsvpBy || null, forClassIds, publish });
      onDone(publish ? 'Published: families can RSVP now.' : 'Saved as a draft.');
    } catch (err) {
      setError(msg(err));
    }
  };
  return (
    <form class="s-item s-form" onSubmit={(e) => (e.preventDefault(), save(true))} aria-label="New studio event">
      <div class="f-chips" role="group" aria-label="Kind of event">
        {Object.keys(EVENT_KIND_LABEL).map((k) => <button type="button" key={k} class={`f-chip ${f.kind === k ? 'is-on' : ''}`} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })}>{EVENT_KIND_EMOJI[k]} {EVENT_KIND_LABEL[k]}</button>)}
      </div>
      <label class="f-field"><span>Title</span><input value={f.title} maxLength={80} onInput={set('title')} placeholder="Saturday keiki open mat" /></label>
      <div class="s-grid">
        <label class="f-field"><span>Date</span><input type="date" value={f.date} onInput={set('date')} /></label>
        <label class="f-field"><span>Starts</span><input type="time" value={f.time} onInput={set('time')} /></label>
        <label class="f-field"><span>Ends (optional)</span><input type="time" value={f.endTime} onInput={set('endTime')} /></label>
        <label class="f-field"><span>Spots (optional)</span><input type="number" min={1} value={f.capacity} onInput={set('capacity')} /></label>
        <label class="f-field"><span>RSVP by (optional)</span><input type="date" value={f.rsvpBy} onInput={set('rsvpBy')} /></label>
        <label class="f-field"><span>Ages</span><input value={f.ages} maxLength={40} onInput={set('ages')} /></label>
      </div>
      <label class="f-field"><span>Place</span><input value={f.place} maxLength={80} onInput={set('place')} /></label>
      <label class="f-field"><span>Details for families</span><textarea rows={3} maxLength={1200} value={f.details} onInput={set('details')} /></label>
      <details>
        <summary>Only for some classes (e.g. a belt test)</summary>
        <div class="f-chips">{classes.map((c) => <button type="button" key={c.id} class={`f-chip ${forClassIds.includes(c.id) ? 'is-on' : ''}`} aria-pressed={forClassIds.includes(c.id)} onClick={() => setFor(forClassIds.includes(c.id) ? forClassIds.filter((x) => x !== c.id) : [...forClassIds, c.id])}>{c.name}</button>)}</div>
      </details>
      {error && <p class="f-error" role="alert">{error}</p>}
      <div class="s-actions">
        <button class="f-btn f-btn--primary f-btn--small" disabled={!f.title.trim() || !f.date}>Publish</button>
        <button type="button" class="f-btn f-btn--soft f-btn--small" disabled={!f.title.trim() || !f.date} onClick={() => save(false)}>Save draft</button>
        <button type="button" class="f-btn f-btn--soft f-btn--small" onClick={() => onDone()}>Close</button>
      </div>
    </form>
  );
}

function OppsDesk({ say, refresh }: DeskProps) {
  const [data, setData] = useState<Awaited<ReturnType<typeof staffBoard.opportunities>> | null>(null);
  const [checks, setChecks] = useState<Record<string, Record<string, boolean>>>({});
  const [form, setForm] = useState(false);
  const load = () => staffBoard.opportunities().then(setData).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  const decide = async (o: Opportunity, action: 'approve' | 'reject' | 'archive', t: string) => {
    try {
      await staffBoard.decide(o.id, action, checks[o.id] || {}, '');
      say(t);
      load();
      refresh();
    } catch (err) {
      say(msg(err));
    }
  };
  return (
    <>
      <Head title="Opportunities" sub="Alternative schools and programs, and local business opportunities for kids. Guardians only; kids never see this board. Nothing shows until you approve it." />
      {!form ? <button class="f-btn f-btn--primary s-new" onClick={() => setForm(true)}>Add a listing</button> : <NewOppForm checks={data?.checks || []} onDone={(t) => (setForm(false), t && say(t), load(), refresh())} />}
      {data && data.opportunities.length === 0 && <p class="s-empty">No listings yet.</p>}
      <ul class="s-list">
        {(data?.opportunities || []).map((o) => {
          const c = checks[o.id] || {};
          const allOk = o.category !== 'business' || (data?.checks || []).every((k) => c[k]);
          return (
            <li key={o.id} class={`s-item s-opp s-opp--${o.status}`}>
              <div class="s-mod__row">
                <span class={`s-pill ${o.status === 'pending' ? 's-pill--billing' : o.status === 'approved' ? 's-pill--low' : 's-pill--info'}`}>{{ pending: 'Waiting for review', approved: 'Showing to families', rejected: 'Not approved', archived: 'Archived' }[o.status] || o.status}</span>
                <small>{o.category === 'schools' ? 'Schools & programs' : 'Local business'} · {OPP_TYPE_LABEL[o.type]} · ages {o.ageMin}–{o.ageMax}</small>
              </div>
              <strong>{o.title}</strong>
              <p class="f-muted">{o.org}{o.area ? ` · ${o.area}` : ''}{o.when ? ` · ${o.when}` : ''}{o.cost ? ` · ${o.cost}` : ''}</p>
              <p>{o.summary}</p>
              {o.details && <p class="f-fine">{o.details}</p>}
              <p class="f-fine">{o.source === 'member' ? `Suggested by ${o.submitterName} (member family)` : `Added by the studio`}{o.website ? ` · ${o.website}` : ''}{o.reviewedBy ? ` · reviewed by ${o.reviewedBy}` : ''}</p>
              {o.status === 'pending' && (
                <>
                  {o.category === 'business' && (data?.checks || []).map((k) => (
                    <label class="s-check" key={k}><input type="checkbox" checked={!!c[k]} onChange={(e) => setChecks({ ...checks, [o.id]: { ...c, [k]: (e.target as HTMLInputElement).checked } })} /> {CHECK_LABEL[k] || k}</label>
                  ))}
                  <div class="s-actions">
                    <button class="f-btn f-btn--primary f-btn--small" disabled={!allOk} onClick={() => decide(o, 'approve', 'Approved: guardians can see it now.')}>Approve</button>
                    <button class="f-btn f-btn--soft f-btn--small" onClick={() => decide(o, 'reject', 'Not approved.')}>Not this one</button>
                  </div>
                </>
              )}
              {o.status === 'approved' && <div class="s-actions"><button class="f-btn f-btn--soft f-btn--small" onClick={() => decide(o, 'archive', 'Archived.')}>Take it down</button></div>}
            </li>
          );
        })}
      </ul>
    </>
  );
}

function NewOppForm({ checks, onDone }: { checks: string[]; onDone: (toast?: string) => void }) {
  const [f, setF] = useState({ category: 'schools', type: 'enrichment', title: '', org: '', summary: '', details: '', area: '', when: '', cost: '', website: '', ageMin: '6', ageMax: '14' });
  const [ok, setOk] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: Event) => setF({ ...f, [k]: (e.target as HTMLInputElement).value });
  const types = f.category === 'schools' ? ['alternative_school', 'enrichment', 'homeschool_class', 'camp'] : ['apprenticeship', 'kid_market', 'workshop', 'job_shadow', 'volunteer', 'other'];
  return (
    <form class="s-item s-form" aria-label="New opportunity listing" onSubmit={async (e) => {
      e.preventDefault();
      try {
        await staffBoard.createOpportunity({ ...f, ageMin: Number(f.ageMin), ageMax: Number(f.ageMax), checks: ok });
        onDone('Listed: guardians can see it now.');
      } catch (err) {
        setError(msg(err));
      }
    }}>
      <div class="f-chips" role="group" aria-label="Category">
        {[['schools', 'Alternative schools and programs'], ['business', 'Local business opportunities for kids']].map(([k, l]) => <button type="button" key={k} class={`f-chip ${f.category === k ? 'is-on' : ''}`} aria-pressed={f.category === k} onClick={() => setF({ ...f, category: k, type: k === 'schools' ? 'enrichment' : 'apprenticeship' })}>{l}</button>)}
      </div>
      <div class="f-chips" role="group" aria-label="Type">
        {types.map((t) => <button type="button" key={t} class={`f-chip ${f.type === t ? 'is-on' : ''}`} aria-pressed={f.type === t} onClick={() => setF({ ...f, type: t })}>{OPP_TYPE_LABEL[t]}</button>)}
      </div>
      <div class="s-grid">
        <label class="f-field"><span>Title</span><input value={f.title} maxLength={80} onInput={set('title')} /></label>
        <label class="f-field"><span>Organization</span><input value={f.org} maxLength={80} onInput={set('org')} /></label>
        <label class="f-field"><span>Area (town)</span><input value={f.area} maxLength={60} onInput={set('area')} /></label>
        <label class="f-field"><span>When</span><input value={f.when} maxLength={80} onInput={set('when')} /></label>
        <label class="f-field"><span>Cost</span><input value={f.cost} maxLength={60} onInput={set('cost')} /></label>
        <label class="f-field"><span>Website (https://)</span><input type="url" value={f.website} maxLength={300} onInput={set('website')} /></label>
        <label class="f-field"><span>Youngest age</span><input type="number" min={3} max={18} value={f.ageMin} onInput={set('ageMin')} /></label>
        <label class="f-field"><span>Oldest age</span><input type="number" min={3} max={18} value={f.ageMax} onInput={set('ageMax')} /></label>
      </div>
      <label class="f-field"><span>One-line summary</span><input value={f.summary} maxLength={200} onInput={set('summary')} /></label>
      <label class="f-field"><span>Details</span><textarea rows={3} maxLength={1200} value={f.details} onInput={set('details')} /></label>
      {f.category === 'business' && checks.map((k) => <label class="s-check" key={k}><input type="checkbox" checked={!!ok[k]} onChange={(e) => setOk({ ...ok, [k]: (e.target as HTMLInputElement).checked })} /> {CHECK_LABEL[k] || k}</label>)}
      <p class="f-fine">No phone numbers, emails or street addresses in the text: families ask through the studio.</p>
      {error && <p class="f-error" role="alert">{error}</p>}
      <div class="s-actions">
        <button class="f-btn f-btn--primary f-btn--small" disabled={!f.title.trim() || !f.org.trim() || !f.summary.trim() || (f.category === 'business' && !checks.every((k) => ok[k]))}>Publish listing</button>
        <button type="button" class="f-btn f-btn--soft f-btn--small" onClick={() => onDone()}>Close</button>
      </div>
    </form>
  );
}

const INVITE_STATUS: Record<StaffInvite['status'], string> = { waiting: 'Not opened yet', opened: 'Opened, not signed in', used: 'Signed in', expired: 'Expired', revoked: 'Cancelled' };

function InvitesDesk({ say, refresh }: DeskProps) {
  const [contact, setContact] = useState('');
  const [found, setFound] = useState<Awaited<ReturnType<typeof staffInvites.lookup>> | null>(null);
  const [made, setMade] = useState<{ url: string; message: string; invite: StaffInvite } | null>(null);
  const [list, setList] = useState<StaffInvite[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const load = () => staffInvites.list().then((r) => setList(r.invites)).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  const find = async (e: Event) => {
    e.preventDefault();
    setError(null);
    setMade(null);
    try {
      setFound(await staffInvites.lookup(contact));
    } catch (err) {
      setError(msg(err));
    }
  };
  const create = async (queue: boolean) => {
    try {
      const r = await staffInvites.create(contact, queue);
      setMade(r);
      say(queue ? 'Invite queued for the coach review queue.' : 'Invite link made. Copy it below.');
      load();
      refresh();
    } catch (err) {
      setError(msg(err));
    }
  };
  const copy = async (t: string) => {
    try {
      await navigator.clipboard.writeText(t);
      say('Copied.');
    } catch {
      say('Select the text and copy it.');
    }
  };
  const needle = q.trim().toLowerCase();
  const shown = (list || []).filter((i) => !needle || [i.guardianName, i.contactMasked, ...i.childNames].join(' ').toLowerCase().includes(needle));
  return (
    <>
      <Head title="Invite families" sub="Look up a parent by the mobile number or email in the student records, then send a one-time link. The link alone never signs anyone in: they still get a code at that number or email." />
      <form class="s-item s-form" onSubmit={find} aria-label="Find a family">
        <label class="f-field"><span>Parent's mobile number or email</span><input value={contact} autoCapitalize="none" spellcheck={false} placeholder="(808) 555-0142 or name@example.com" onInput={(e) => (setContact((e.target as HTMLInputElement).value), setFound(null))} /></label>
        <div class="s-actions"><button class="f-btn f-btn--primary f-btn--small" disabled={contact.trim().length < 6}>Find family</button></div>
        {error && <p class="f-error" role="alert">{error}</p>}
        {found && !found.match && <p class="s-warn">No guardian with {found.contactMasked} in the student records. Check Spark/Airtable first (this screen never adds people).</p>}
        {found?.match && !made && (
          <div class="s-found">
            <p><strong>{found.match.guardianNames.join(' & ')}</strong> · {found.via === 'email' ? 'email' : 'mobile'} {found.contactMasked}</p>
            <p class="f-muted">Keiki: {found.match.children.map((c) => `${c.firstName} ${c.lastName}`).join(', ') || 'none linked yet'}</p>
            <div class="s-actions">
              <button type="button" class="f-btn f-btn--primary f-btn--small" onClick={() => create(true)}>Queue invite {found.via === 'email' ? 'email' : 'text'} for coach review</button>
              <button type="button" class="f-btn f-btn--soft f-btn--small" onClick={() => create(false)}>Just make the link (hand it over in person)</button>
            </div>
          </div>
        )}
        {made && (
          <div class="s-found s-ok-box">
            <p><strong>Invite ready for {made.invite.guardianName}</strong> · works once, for 7 days.{made.invite.queued ? (made.invite.via === 'email' ? ' The email is waiting in Email review for a coach to approve; nothing has been sent yet.' : ' The text is in the coach end-of-day review queue; nothing has been sent yet.') : ''}</p>
            <button type="button" class="f-linkbox" onClick={() => copy(made.message)}><span>{made.message}</span></button>
            <p class="f-fine">The link is shown only now. If it gets lost, cancel it below and make a new one.</p>
          </div>
        )}
      </form>
      <div class="s-tools">
        <label class="s-find"><span class="s-sr">Search invites</span><input type="search" placeholder="Search invites" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} /></label>
      </div>
      {list && shown.length === 0 && <p class="s-empty">No invites yet.</p>}
      {!!shown.length && (
        <table class="s-table">
          <caption class="s-sr">Invites</caption>
          <thead><tr><th scope="col">Parent</th><th scope="col">Sent to</th><th scope="col">Status</th><th scope="col">Made</th><th scope="col"><span class="s-sr">Actions</span></th></tr></thead>
          <tbody>
            {shown.map((i) => (
              <tr key={i.id}>
                <td><strong>{i.guardianName}</strong><small>{i.childNames.join(', ')}</small></td>
                <td>{i.contactMasked}<small>{i.queued ? 'via coach queue' : 'link only'}</small></td>
                <td><span class={`s-status s-status--${i.status === 'used' ? 'done' : i.status === 'expired' || i.status === 'revoked' ? 'declined' : 'new'}`}>{INVITE_STATUS[i.status]}</span></td>
                <td>{hst(i.createdAt)}<small>{i.createdBy && i.createdBy !== 'Staff' ? `by ${i.createdBy}` : 'by staff key'}</small></td>
                <td>{['waiting', 'opened'].includes(i.status) && <button class="f-btn f-btn--soft f-btn--small" onClick={async () => (await staffInvites.revoke(i.id).catch((e) => say(msg(e))), say('Invite cancelled.'), load(), refresh())}>Cancel</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/** Phase 6: a coach approves each email (reply or invite) on its own. Nothing goes out until they do. */
function EmailReviewDesk({ say, refresh }: DeskProps) {
  const [data, setData] = useState<{ emailReady: boolean; coach: string; items: EmailQueueItem[] } | null>(null);
  const load = () => staffEmail.queue().then(setData).catch((e) => say(msg(e)));
  useEffect(() => {
    load();
  }, []);
  return (
    <>
      <Head title="Email review" sub="Replies and invites for families who get email. Each one is a draft until a coach approves it here. Approving adds your sign-off and sends that one email." />
      {data && !data.emailReady && <p class="s-warn">Email isn't set up yet, so nothing can be sent. You can still read and send back drafts.</p>}
      {data && data.items.length === 0 && <p class="s-empty">No emails waiting for review. Mahalo!</p>}
      <ul class="s-list">
        {data?.items.map((it) => <EmailItem key={it.requestId} it={it} ready={data.emailReady} coach={data.coach} say={say} done={() => (load(), refresh())} />)}
      </ul>
    </>
  );
}

function EmailItem({ it, ready, coach, say, done }: { it: EmailQueueItem; ready: boolean; coach: string; say: (t: string) => void; done: () => void }) {
  const [text, setText] = useState(it.draft);
  const [checked, setChecked] = useState(false);
  const [back, setBack] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<unknown>, t: string) => {
    setBusy(true);
    try {
      await fn();
      say(t);
      done();
    } catch (e) {
      say(msg(e));
    } finally {
      setBusy(false);
    }
  };
  const isInvite = it.type === 'invite';
  return (
    <li class="s-item s-email">
      <div class="s-email__head">
        <span class={`s-pill s-pill--${isInvite ? 'low' : 'info'}`}>{isInvite ? 'Invite' : 'Reply'}</span>
        <strong>{isInvite ? it.summary : `${TYPE[it.type] || it.type}: ${it.studentName || 'Whole family'}`}</strong>
        <small>Drafted by {it.draftedBy || 'staff'} · {hst(it.draftedAt)}</small>
      </div>
      <dl class="s-kv s-email__meta">
        <div><dt>To</dt><dd>{it.to.join(', ') || 'no email on file'}</dd></div>
        <div><dt>Subject</dt><dd>{it.subject}</dd></div>
      </dl>
      {it.problem && <p class="s-warn">{it.problem}</p>}
      <label class="f-field"><span>Message (you can fix wording before approving)</span><textarea rows={isInvite ? 4 : 5} value={text} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} /></label>
      <p class="s-signoff" aria-label="Sign-off added when you approve">{coach ? it.signOff : '- Mindful Martial Arts Team (message reviewed by Coach … for accuracy)'}</p>
      <label class="s-check"><input type="checkbox" checked={checked} onChange={(e) => setChecked((e.target as HTMLInputElement).checked)} /> I checked this message for accuracy</label>
      <div class="s-actions">
        <button class="f-btn f-btn--primary" disabled={busy || !checked || !ready || !!it.problem || text.trim().length < 12} onClick={() => run(() => staffEmail.approve(it.requestId, text), 'Approved and emailed.')}>Approve and send this email</button>
        {back === null ? (
          <button class="f-btn f-btn--soft" disabled={busy} onClick={() => setBack('')}>Send back to Renee</button>
        ) : null}
      </div>
      {back !== null && (
        <div class="s-found">
          <label class="f-field"><span>What should change? (optional)</span><input value={back} onInput={(e) => setBack((e.target as HTMLInputElement).value)} /></label>
          <div class="s-actions">
            <button class="f-btn f-btn--soft" disabled={busy} onClick={() => run(() => staffEmail.sendBack(it.requestId, back), 'Sent back to Renee.')}>Send back</button>
            <button class="f-link" type="button" onClick={() => setBack(null)}>Cancel</button>
          </div>
        </div>
      )}
    </li>
  );
}
