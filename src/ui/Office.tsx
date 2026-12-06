// v1.9.0: Office mode for Renee. Today / Follow-ups / Pipeline / Requests. Read only from Airtable;
// her marks stay on this iPad until Airtable writes are approved (P2). Texts go to the coach review queue.
import { officeOpensAdmin } from './AdminAppHook';
import { ageChipText, displayLeadName } from '../domain/names';
import { knownNonAdmin } from '../state/adminAccess';
import { adminToken } from '../state/adminSession';
import { OfficeUpcoming, prefetchUpcoming } from './OfficeUpcoming';
import { SoonTile } from './Disabled';
import { OfficeLostFound } from './LostFound';
import { OfficeMemberships } from './Memberships';
import { OfficeHome } from './OfficeHome';
import { OfficeWalkIns } from './WalkIns';
import { OfficeSuggestions } from './Suggestions';
import { PurchaseLinks } from './Messages';
import { loadSuggestions, openSuggestions, suggestionsData } from '../state/suggest';
import { OfficePrintButton } from './OfficePrint';
import { openWalkIns, walkInsData } from '../state/walkIns';
import { membershipAttention } from '../state/memberships';
import { lostItems } from '../state/lostFound';
import { useEffect, useState } from 'preact/hooks';
import { ServerLogPanel } from './ServerLogPanel';
import { STAGE_LABEL, STAGES, leadSourceReport, relDay, type Stage } from '../domain/pipeline';
import { CHECKLIST, REQUEST_LABEL, REQUEST_TYPES, STATUS_LABEL, hasPlaceholder, type RequestStatus, type RequestType } from '../domain/requests';
import { addDays, formatFull, formatMonthDay, STUDIO_TZ } from '../domain/dates';
import { isTrialRow } from '../domain/roster';
import { pendingCount } from '../state/messages';
import { openMessages } from './Messages';
import { RetentionPanel } from './Retention';
import { OfficeAdminPins } from './AdminPins';
import { loadAdminPins } from '../state/adminPins';
import { OfficePayroll, prefetchPayroll } from './PayrollAdmin';
import { openConcernCount, retentionStudents } from '../state/retention';
import { classes, rows, selectedDate, showToast } from '../state/store';
import {
  airtableLinesFor,
  approveFollowup,
  draftTextFor,
  dueCount,
  showStaleFollowups,
  showStalePipeline,
  showHiddenLeads,
  hiddenLeadCount,
  isStalePipelineRow,
  STALE_OVERDUE_DAYS,
  dueRows,
  editDraft,
  guardianOf,
  loadGuardians,
  markApplied,
  markDone,
  undoAction,
  writeAction,
  memberRequests,
  moveStage,
  newRequest,
  officeActions,
  officeData,
  officeError,
  officeGuardians,
  officeLoading,
  officeMarks,
  officeOpen,
  officeRows,
  officeStatus,
  officeTab,
  openNotes,
  openOffice,
  openRequests,
  queueRequestReply,
  refreshOffice,
  setRequestReply,
  setRequestStatus,
  skipFollowup,
  toggleCheck,
  unappliedActions,
  type MemberRequest,
  type OfficeRow,
  type OfficeTab,
} from '../state/office';

const RECORD_ACTIONS = ['Sent SMS text message', 'SMS text message conversation', 'Talked To By Phone', 'Left Voice Message', "Called - Didn't Leave Voicemail", 'Talked To In Person', 'Record Note', 'Action Recorded'];

const BriefcaseIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="3" y="7" width="18" height="13" rx="2" />
    <path d="M9 7V5a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2M3 13h18" />
  </svg>
);

/** Header button (Coach mode), only when this site has Office on. */
export function OfficeButton() {
  const st = officeStatus.value;
  if (!st) return null;
  if (knownNonAdmin()) return null; // v1.14.38 (review R9): Office is for Gabe and Renee; hidden for the other coaches
  if (!st.enabled && !st.pinsOnly) return <SoonTile label="Admin settings" icon={<BriefcaseIcon size={18} />} testId="soon-office" />; // v1.11.0: greyed where Office is off
  const n = officeData.value ? dueCount.value : 0;
  // v1.14.64: "Admin" everywhere, never "Office". Where Admin also has its own tile (the old separate sheet), this is "Admin settings".
  const label = officeOpensAdmin() ? 'Admin' : 'Admin settings';
  return (
    <button type="button" class={`office-btn ${n ? 'office-btn--badge' : ''}`} onClick={() => void openOffice()} aria-label={n ? `${label}, ${n} follow-ups due` : label} title={`${label} (Gabe and Renee)`}>
      <BriefcaseIcon size={18} />
      <span class="office-btn__label">{label}</span>
      {n > 0 && <span class="office-btn__count">{n}</span>}
    </button>
  );
}

export function OfficeSheet() {
  if (!officeOpen.value) return null;
  return <OfficePanel />;
}

/**
 * v1.14.47 (CALAHR round 2, item 2): the slower Office tabs (Suggestions, PINs, Upcoming attendance, Pay & hours) are read in the
 * background once Office is open, one every 1.5 s so a fresh Office never bursts the studio's shared request limit. Each tab
 * keeps its copy for the session and re-reads when opened or on Reload.
 */
export const OFFICE_PREFETCH_START_MS = 2_500;
export const OFFICE_PREFETCH_STEP_MS = 1_500;
function useOfficePrefetch(pins: boolean, pay: boolean) {
  useEffect(() => {
    if (!adminToken()) return;
    const steps: (() => void)[] = [() => void loadSuggestions(), ...(pins ? [() => void loadAdminPins()] : []), () => prefetchUpcoming(), ...(pay ? [() => prefetchPayroll()] : [])];
    const timers = steps.map((run, i) => setTimeout(() => {
      if (adminToken()) run();
    }, OFFICE_PREFETCH_START_MS + i * OFFICE_PREFETCH_STEP_MS));
    return () => timers.forEach(clearTimeout);
  }, [pins, pay]);
}

/**
 * v1.14.36 (Gabe item 8): the Office screens, as the old full-screen sheet or (embedded) inside Admin as "Office & settings",
 * where Admin's own header has "Back to Attendance" (so no Close button here).
 */
export function OfficePanel({ embedded = false }: { embedded?: boolean } = {}) {
  const d = officeData.value;
  const tab = officeTab.value;
  const pinsOnly = !!officeStatus.value?.pinsOnly && !officeStatus.value?.enabled; // v1.11.0: LIVE: only Passwords & PINs
  const tabs: [OfficeTab, string, number][] = pinsOnly ? [['pins', 'PINs', 0], ['msgsetup', 'Messages setup', 0], ['upcoming', 'Upcoming attendance', 0], ...(officeStatus.value?.payrollClock !== false ? ([['pay', 'Pay & hours', 0]] as [OfficeTab, string, number][]) : [])] : [
    // v1.9.5: Renee's "Today" home (MIMA_OFFICE_TODAY); the older lead-focused Today tab becomes "Leads".
    ...(officeStatus.value?.home ? ([['home', 'Today', 0]] as [OfficeTab, string, number][]) : []),
    ['today', officeStatus.value?.home ? 'Leads' : 'Today', 0],
    ['followups', 'Follow-ups', dueCount.value],
    ['pipeline', 'Pipeline', 0],
    ['requests', 'Requests', openRequests.value.length],
    ...(officeStatus.value?.retention ? ([['checkins', 'Check-ins', retentionStudents.value ? openConcernCount.value : 0]] as [OfficeTab, string, number][]) : []),
    // v1.9.3: Lost & Found (count = parents' "might be ours" requests on unclaimed items).
    ...(officeStatus.value?.lostFound ? ([['lostfound', 'Lost & Found', (lostItems.value ?? []).filter((x) => x.status === 'unclaimed' && (x.claimCount ?? 0) > 0).length]] as [OfficeTab, string, number][]) : []),
    // v1.9.4: Memberships (READ only; count = "Needs attention" once loaded).
    ...(officeStatus.value?.memberships ? ([['memberships', 'Memberships', membershipAttention.value?.count ?? 0]] as [OfficeTab, string, number][]) : []),
    // v1.9.6: Added by hand (READ only; count = cards Renee hasn't marked yet, once loaded).
    ...(officeStatus.value?.walkIns ? ([['walkins', 'Added by hand', walkInsData.value ? openWalkIns.value.length : 0]] as [OfficeTab, string, number][]) : []),
    // t292 (Gabe t292u): coaches' "Suggest as…" (server Blobs only; never an Enrollment). Count = not ticked Done yet.
    ['suggestions', 'Suggestions', suggestionsData.value ? openSuggestions.value.length : 0] as [OfficeTab, string, number],
    // v1.14: the trial-text purchase links (moved out of the coach's Messages; Admin only).
    ['msgsetup', 'Messages setup', 0] as [OfficeTab, string, number],
    // v1.14.5 (Gabe 1:38 PM item 2): rolling 3-week attendance (dry run; create only with MIMA_ROLLING_GENERATE=1).
    ['upcoming', 'Upcoming attendance', 0] as [OfficeTab, string, number],    // v1.10.10 (Gabe t259u): Passwords & PINs (admin only; MIMA_ADMIN_PINS).
    ...(officeStatus.value?.adminPins ? ([['pins', 'PINs', 0]] as [OfficeTab, string, number][]) : []),
    ...(officeStatus.value?.payrollClock !== false ? ([['pay', 'Pay & hours', 0]] as [OfficeTab, string, number][]) : []),
  ];
  useOfficePrefetch(!!officeStatus.value?.adminPins, officeStatus.value?.payrollClock !== false);
  return (
    <div class={`office ${embedded ? 'office--embedded' : ''}`} role={embedded ? 'region' : 'dialog'} aria-label="Admin settings">
      <div class="office__bar">
        <div class="office__title">
          <BriefcaseIcon size={22} />
          <div>
            <h1>Admin</h1>
            <small>{d ? formatFull(d.today) : 'Loading…'}</small>
          </div>
        </div>
        <nav class="office__tabs" role="tablist">
          {tabs.map(([k, label, n]) => (
            <button key={k} role="tab" aria-selected={tab === k} class={`office__tab ${tab === k ? 'office__tab--on' : ''}`} onClick={() => (officeTab.value = k)}>
              {label}
              {n > 0 && <span class="office__tabcount">{n}</span>}
            </button>
          ))}
        </nav>
        <div class="office__actions">
          {!pinsOnly && <OfficePrintButton />}
          {!pinsOnly && (
            <button class="msg-btn msg-btn--ghost" disabled={officeLoading.value} onClick={() => void refreshOffice()}>
              {officeLoading.value ? 'Loading…' : 'Refresh'}
            </button>
          )}
          {!embedded && (
            <button class="msg-btn" onClick={() => (officeOpen.value = false)}>
              Close
            </button>
          )}
        </div>
      </div>
      {!pinsOnly && <div class="office__note">
        {officeStatus.value?.writes ? (
          <>
            <b>Saves to Airtable.</b> Mark done writes the student's last action, record action, note (added, never replaced) and next follow-up; each one can be undone under Today. Texts you approve go to the coach review queue; nothing is sent from Admin.
          </>
        ) : (
          <>
            <b>Read only from Airtable.</b> What you mark here is saved on this iPad (not in Airtable yet). Texts you approve go to the coach review queue; nothing is sent from Admin.
          </>
        )}
      </div>}
      {officeError.value && <div class="office__error">{officeError.value}</div>}
      {d && !d.complete && <div class="office__warn" role="status">Airtable had more records than Admin reads at once; the oldest may be missing.</div>}
      <div class="office__body">
        {!d && officeLoading.value && <p class="office__empty">Loading from Airtable…</p>}
        {tab === 'home' && <OfficeHome />}
        {d && tab === 'today' && <TodayTab />}
        {d && tab === 'followups' && <FollowupsTab />}
        {d && tab === 'pipeline' && <PipelineTab />}
        {tab === 'requests' && <RequestsTab />}
        {tab === 'today' && <ServerLogPanel />}
        {tab === 'checkins' && <RetentionPanel />}
        {tab === 'lostfound' && <OfficeLostFound />}
        {tab === 'memberships' && <OfficeMemberships />}
        {tab === 'walkins' && <OfficeWalkIns />}
        {tab === 'suggestions' && <OfficeSuggestions />}
        {tab === 'msgsetup' && (
          <div class="wlk">
            <h2 class="wlk__title">Messages setup <small>trial texts · Admin</small></h2>
            <p class="office__hint">Trial follow-up texts add the class purchase link and the gi (uniform) link by themselves; coaches never pick a link. Edit the links here (kept on this iPad).</p>
            <PurchaseLinks />
          </div>
        )}
        {tab === 'pins' && <OfficeAdminPins />}
        {tab === 'pay' && <OfficePayroll />}
        {tab === 'upcoming' && <OfficeUpcoming />}
      </div>
    </div>
  );
}

function Tile({ n, label, tone, onClick }: { n: number; label: string; tone?: 'red' | 'gold' | 'blue' | 'green'; onClick?: () => void }) {
  return (
    <button class={`office-tile office-tile--${tone ?? 'blue'}`} onClick={onClick} disabled={!onClick}>
      <b>{n}</b>
      <span>{label}</span>
    </button>
  );
}

function TodayTab() {
  const d = officeData.value!;
  const day = selectedDate.value;
  const dayRows = rows.value;
  const trials = dayRows.filter((r) => isTrialRow(r));
  const missed = dayRows.filter((r) => r.absent);
  const cls = (id: string) => classes.value.find((c) => c.id === id)?.label ?? '';
  const due = dueRows.value;
  const trialsBooked = officeRows.value.filter((r) => r.stage === 'trial-booked' && r.item.trialDate && r.item.trialDate <= addDays(d.today, 7));
  return (
    <div class="office-today">
      <div class="office-tiles">
        <Tile n={due.overdue.length} label="Overdue follow-ups" tone="red" onClick={() => (officeTab.value = 'followups')} />
        <Tile n={due.today.length} label="Due today" tone="gold" onClick={() => (officeTab.value = 'followups')} />
        <Tile n={trials.length} label={day === d.today ? 'Trials in class today' : `Trials ${formatMonthDay(day)}`} tone="blue" />
        <Tile n={missed.length} label={day === d.today ? 'Missed class today' : `Missed ${formatMonthDay(day)}`} tone="blue" />
        <Tile n={openRequests.value.length} label="Open member requests" tone="green" onClick={() => (officeTab.value = 'requests')} />
        <Tile n={pendingCount.value} label="Texts waiting for a coach" tone="green" onClick={() => void openMessages()} />
      </div>
      <div class="office-cols">
        <section class="office-card">
          <h2>Trials</h2>
          {trials.length === 0 && trialsBooked.length === 0 && <p class="office__empty">No trials today.</p>}
          <ul class="office-list">
            {trials.map((r) => (
              <li key={r.id}>
                <b>{r.studentName}</b> <span>{cls(r.classId)}</span> <em class={r.present ? 'ok' : r.absent ? 'bad' : ''}>{r.present ? 'Present' : r.absent ? 'Absent' : 'Not marked yet'}</em>
              </li>
            ))}
            {trialsBooked.map((r) => (
              <li key={r.item.id}>
                <b>{r.item.name}</b> <span>trial {relDay(r.item.trialDate, d.today)}</span> <em>Booked</em>
              </li>
            ))}
          </ul>
        </section>
        <section class="office-card">
          <h2>Missed class</h2>
          {missed.length === 0 && <p class="office__empty">Nobody marked absent{day === d.today ? ' yet' : ''}.</p>}
          <ul class="office-list">
            {missed.map((r) => (
              <li key={r.id}>
                <b>{r.studentName}</b> <span>{cls(r.classId)}</span>
              </li>
            ))}
          </ul>
          {missed.length > 0 && <p class="office__hint">Coaches review the absence check-in texts in Messages after class.</p>}
        </section>
        <section class="office-card">
          <h2>Waiting on you</h2>
          {openNotes.value.length === 0 && unappliedActions.value.length === 0 && openRequests.value.length === 0 && <p class="office__empty">All caught up.</p>}
          {openNotes.value.map((n) => (
            <div class="office-note" key={n.id}>
              <b>From Gabe: {n.regarding || n.title}</b>
              {n.byGabe && <p>{n.byGabe}</p>}
              <small>{n.status ?? 'Open'} · {n.modifiedOn ? relDay(n.modifiedOn, d.today) : ''}</small>
            </div>
          ))}
          {!d.notesOk && <p class="office__hint">Notes_To_Renee couldn't be read just now.</p>}
          {openRequests.value.slice(0, 4).map((r) => (
            <div class="office-note" key={r.id}>
              <b>
                {REQUEST_LABEL[r.type]}: {r.studentName}
              </b>{' '}
              <small>· {STATUS_LABEL[r.status]}</small>
            </div>
          ))}
        </section>
      </div>
      <AirtableUpdates />
    </div>
  );
}

const WRITTEN = { saving: 'Saving…', saved: 'Saved', failed: 'Not saved', undone: 'Undone' } as const;

function AirtableUpdates() {
  const writes = !!officeStatus.value?.writes;
  const list = officeActions.value.slice(0, 30);
  const open = unappliedActions.value.length;
  if (!list.length) return null;
  return (
    <section class="office-card office-updates">
      <h2>
        {writes ? 'Saved to Airtable' : 'Copy into Airtable'} <span class="office__tabcount">{open}</span>
      </h2>
      <p class="office__hint">{writes ? 'Each mark is written to the student record (and logged). Undo puts back exactly what was there before.' : "Admin can't write to Airtable yet (waiting on Gabe's OK). Copy each update into the student's record, then tick it."}</p>
      {list.map((a) => (
        <details key={a.id} class={`office-update ${a.applied ? 'office-update--done' : ''}`}>
          <summary>
            <label onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={!!a.applied} disabled={a.written === 'saved' || a.written === 'saving'} onChange={() => markApplied(a.id, !a.applied)} /> {a.studentName}: {a.action}
            </label>
            {a.written && <em class={`office-update__w office-update__w--${a.written}`}>{WRITTEN[a.written]}</em>}
            {a.written === 'saved' && (
              <button class="linkish" onClick={(e) => (e.preventDefault(), void undoAction(a.id))}>
                Undo
              </button>
            )}
            {writes && (a.written === 'failed' || (!a.written && !a.applied)) && (
              <button class="linkish" onClick={(e) => (e.preventDefault(), void writeAction(a.id))}>
                {a.written === 'failed' ? 'Try again' : 'Save to Airtable'}
              </button>
            )}
            <small>{new Date(a.at).toLocaleString('en-US', { timeZone: STUDIO_TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</small>
          </summary>
          <pre>{airtableLinesFor(a)}</pre>
          <button class="msg-btn msg-btn--ghost" onClick={() => void navigator.clipboard?.writeText(airtableLinesFor(a)).then(() => showToast('Copied.'), () => showToast("Couldn't copy.", 'warn'))}>
            Copy
          </button>
        </details>
      ))}
    </section>
  );
}

/** v1.14.54 (CALAHR round 5, item 2): test / duplicate leads are hidden, never invisible: a small toggle shows them. */
function HiddenLeadsToggle() {
  const n = hiddenLeadCount.value;
  if (!n) return null;
  const on = showHiddenLeads.value;
  return (
    <button class={`msg-btn msg-btn--ghost office-hidden-toggle ${on ? 'is-on' : ''}`} aria-pressed={on} onClick={() => (showHiddenLeads.value = !on)}>
      {on ? `Hide ${n} test/duplicate` : `${n} hidden (test/duplicate)`}
    </button>
  );
}

function FollowupsTab() {
  const due = dueRows.value;
  const total = due.overdue.length + due.today.length + due.upcoming.length;
  const stale = showStaleFollowups.value;
  return (
    <div class="office-follow">
      {/* v1.14.52 (CALAHR round 4, item 3): the same number as the Follow-ups tab count (overdue + due today, stale left out). */}
      {due.overdue.length + due.today.length > 0 && <p class="office-follow__sum">{due.overdue.length + due.today.length} due now</p>}
      <HiddenLeadsToggle />
      {total === 0 && <p class="office__empty">No follow-ups due this week. Nice work!</p>}
      {due.overdue.length > 0 && <h2 class="office-h office-h--red">Overdue ({due.overdue.length})</h2>}
      {due.overdue.map((r) => <FollowCard key={r.item.id} r={r} />)}
      {due.today.length > 0 && <h2 class="office-h office-h--gold">Due today ({due.today.length})</h2>}
      {due.today.map((r) => <FollowCard key={r.item.id} r={r} />)}
      {due.upcoming.length > 0 && <h2 class="office-h">Coming up this week ({due.upcoming.length})</h2>}
      {due.upcoming.map((r) => <FollowCard key={r.item.id} r={r} />)}
      {due.stale.length > 0 && (
        <button class={`msg-btn msg-btn--ghost office-follow__stale ${stale ? 'is-on' : ''}`} aria-pressed={stale} onClick={() => (showStaleFollowups.value = !stale)}>
          Old &amp; stale ({due.stale.length}) {stale ? '▴' : '▾'}
        </button>
      )}
      {stale && due.stale.length > 0 && <p class="office-follow__hint">Over {STALE_OVERDUE_DAYS} days overdue. Not counted above.</p>}
      {stale && due.stale.map((r) => <FollowCard key={r.item.id} r={r} />)}
    </div>
  );
}

function FollowCard({ r }: { r: OfficeRow }) {
  const it = r.item;
  const today = officeData.value!.today;
  const [doneOpen, setDoneOpen] = useState(false);
  useEffect(() => {
    void loadGuardians(it.id);
  }, [it.id]);
  const gState = officeGuardians.value[it.id];
  const g = guardianOf(it.id);
  const text = draftTextFor(r);
  const member = r.stage === 'enrolled';
  return (
    <article class={`follow follow--${r.bucket}`}>
      <header class="follow__head">
        <div>
          <b class="follow__name">{displayLeadName(it.name)}</b>
          {ageChipText(it.age) && <span class="follow__age">{ageChipText(it.age)}</span>}
          <span class={`stage stage--${r.stage}`}>{STAGE_LABEL[r.stage]}</span>
          {it.temp && <span class="chip">{it.temp}</span>}
        </div>
        <div class="follow__due">
          {r.cadence.due ? (r.bucket === 'overdue' ? `Was due ${relDay(r.cadence.due, today)}` : r.bucket === 'today' ? 'Due today' : `Due ${relDay(r.cadence.due, today)}`) : ''}
          <small>{r.cadence.why}</small>
        </div>
      </header>
      <div class="follow__meta">
        {it.leadSource && <span>Lead: {it.leadSource}</span>}
        {it.inquiryDate && <span>Asked {relDay(it.inquiryDate, today)}</span>}
        {it.trialDate && <span>Trial {relDay(it.trialDate, today)}</span>}
        {(r.marks.lastActionOn || it.lastActionOn) && (
          <span>
            Last: {r.marks.lastActionOn && (!it.lastActionOn || r.marks.lastActionOn >= it.lastActionOn) ? 'you, on this iPad' : it.lastActionType ?? 'action'} {relDay(r.marks.lastActionOn ?? it.lastActionOn, today)}
          </span>
        )}
        {it.classes.length > 0 && <span>{it.classes.join(' · ')}</span>}
      </div>
      {it.actionNeeded && <p class="follow__need">{it.actionNeeded}</p>}
      {it.interest && <p class="follow__interest">Most interested in: {it.interest}</p>}
      {r.cadence.suggestNotNow && (
        <p class="follow__hint">
          The week-4 note went out with no answer. <button class="linkish" onClick={() => moveStage(it, 'not-now')}>Move to Not now</button>
        </p>
      )}
      {!member && (
        <>
          <div class="follow__to">
            To: {gState === 'error' ? <>couldn't look up the guardian <button type="button" class="linkish" data-testid="guardian-retry" onClick={() => void loadGuardians(it.id, true)}>Try again</button></> : gState === 'loading' || gState === undefined ? 'looking up guardian…' : g ? <><b>{g.name}</b> · {g.phone ?? 'no phone on file'}</> : 'no guardian on file'}
          </div>
          <textarea class="msg-card__text follow__text" value={text} onInput={(e) => editDraft(it.id, (e.target as HTMLTextAreaElement).value)} aria-label={`Draft text to ${g?.name ?? 'guardian'}`} />
        </>
      )}
      <div class="msg-card__actions">
        {!member && (
          <button class="msg-btn msg-btn--primary" disabled={!g?.phone || !text.trim()} onClick={() => approveFollowup(r)} title="Sends it to the coach review queue (Messages). A coach approves and sends it.">
            Approve → coach review
          </button>
        )}
        <button class="msg-btn" onClick={() => setDoneOpen(!doneOpen)}>
          {doneOpen ? 'Cancel' : 'Mark done…'}
        </button>
        <button class="msg-btn msg-btn--ghost" onClick={() => skipFollowup(r)}>
          Skip today
        </button>
        <label class="follow__move">
          Move to{' '}
          <select value={r.stage} onChange={(e) => moveStage(it, (e.target as HTMLSelectElement).value as Stage)}>
            {STAGES.map((s) => (
              <option key={s} value={s}>
                {STAGE_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </div>
      {doneOpen && <DoneForm r={r} onDone={() => setDoneOpen(false)} />}
    </article>
  );
}

function DoneForm({ r, onDone }: { r: OfficeRow; onDone: () => void }) {
  const today = officeData.value!.today;
  const [action, setAction] = useState(RECORD_ACTIONS[1]);
  const [note, setNote] = useState('');
  const [nextBy, setNextBy] = useState(r.cadence.step >= 4 ? '' : addDays(today, 7));
  const [nextNeeded, setNextNeeded] = useState(r.cadence.step >= 4 ? '' : `Follow up (week ${Math.min(4, r.cadence.step + 1)} of 4)`);
  return (
    <form
      class="done-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!note.trim()) return showToast('Add a short note about what happened.', 'warn');
        markDone(r.item, { action, note: note.trim(), nextBy: nextBy || null, nextNeeded: nextNeeded.trim() || null });
        showToast('Saved on this iPad. It is listed under Today › Copy into Airtable.');
        onDone();
      }}
    >
      <label>
        What you did
        <select value={action} onChange={(e) => setAction((e.target as HTMLSelectElement).value)}>
          {RECORD_ACTIONS.map((a) => (
            <option key={a}>{a}</option>
          ))}
        </select>
      </label>
      <label class="done-form__wide">
        Note (actions taken)
        <input value={note} onInput={(e) => setNote((e.target as HTMLInputElement).value)} placeholder="e.g. Mom said they'll try Tuesday 4pm" />
      </label>
      <label>
        Next follow-up
        <input type="date" value={nextBy} onInput={(e) => setNextBy((e.target as HTMLInputElement).value)} />
      </label>
      <label class="done-form__wide">
        Action needed next
        <input value={nextNeeded} onInput={(e) => setNextNeeded((e.target as HTMLInputElement).value)} placeholder="(none)" />
      </label>
      <button class="msg-btn msg-btn--primary" type="submit">
        Save
      </button>
    </form>
  );
}

function PipelineTab() {
  const d = officeData.value!;
  const [focus, setFocus] = useState<string | null>(null);
  // v1.14.54 (CALAHR round 5, item 1): due more than 60 days ago or more than 60 days out stays behind "Old & stale (N)".
  const inPipe = (r: (typeof officeRows.value)[number]) => !!(r.item.prospect || r.item.trialDate || r.item.trialing || r.marks.stage);
  const staleList = officeRows.value.filter((r) => inPipe(r) && isStalePipelineRow(r, d.today));
  const showStale = showStalePipeline.value;
  const byStage = (s: Stage) => officeRows.value.filter((r) => r.stage === s && inPipe(r) && (showStale || !isStalePipelineRow(r, d.today)));
  const focused = officeRows.value.find((r) => r.item.id === focus) ?? null;
  const report = leadSourceReport(d.items, d.today, officeMarks.value);
  return (
    <div class="office-pipe">
      <div class="office-pipe__filters">
        {staleList.length > 0 && (
          <button class={`msg-btn msg-btn--ghost office-follow__stale ${showStale ? 'is-on' : ''}`} aria-pressed={showStale} onClick={() => (showStalePipeline.value = !showStale)}>
            {showStale ? `Hide old & stale (${staleList.length})` : `Old & stale (${staleList.length})`}
          </button>
        )}
        <HiddenLeadsToggle />
      </div>
      <div class="pipe">
        {STAGES.map((s) => {
          const list = byStage(s);
          return (
            <section key={s} class={`pipe__col pipe__col--${s}`}>
              <h2>
                {STAGE_LABEL[s]} <span>{list.length}</span>
              </h2>
              {list.map((r) => (
                <button key={r.item.id} class={`pipe__card ${focus === r.item.id ? 'pipe__card--on' : ''} pipe__card--${r.bucket}`} onClick={() => setFocus(focus === r.item.id ? null : r.item.id)}>
                  <b>{displayLeadName(r.item.name)}</b>
                  <small>
                    {ageChipText(r.item.age) ? ageChipText(r.item.age) + ' · ' : ''}
                    {r.cadence.due ? (r.bucket === 'overdue' ? 'overdue' : relDay(r.cadence.due, d.today)) : r.cadence.why || '—'}
                  </small>
                </button>
              ))}
            </section>
          );
        })}
      </div>
      {focused && <FollowCard r={focused} />}
      {report.length > 0 && (
        <section class="office-card">
          <h2>Where leads come from</h2>
          <table class="office-table">
            <thead>
              <tr>
                <th>Lead source</th>
                <th>Leads</th>
                <th>Trials</th>
                <th>Enrolled</th>
              </tr>
            </thead>
            <tbody>
              {report.map((x) => (
                <tr key={x.source}>
                  <td>{x.source}</td>
                  <td>{x.leads}</td>
                  <td>{x.trials}</td>
                  <td>{x.enrolled}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p class="office__hint">Only the people Admin loads (open prospects and recent trials), not all-time numbers.</p>
        </section>
      )}
    </div>
  );
}

function RequestsTab() {
  const [adding, setAdding] = useState(memberRequests.value.length === 0);
  const open = memberRequests.value.filter((r) => r.status !== 'done');
  const done = memberRequests.value.filter((r) => r.status === 'done');
  return (
    <div class="office-req">
      <div class="office-req__top">
        <p class="office__hint">Requests are kept on this iPad for now.</p>
        <button class="msg-btn msg-btn--primary" onClick={() => setAdding(!adding)}>
          {adding ? 'Close' : '+ New request'}
        </button>
      </div>
      {adding && <NewRequestForm onDone={() => setAdding(false)} />}
      {open.map((r) => (
        <RequestCard key={r.id} r={r} />
      ))}
      {done.length > 0 && (
        <details class="msg-done">
          <summary>Done ({done.length})</summary>
          {done.map((r) => (
            <RequestCard key={r.id} r={r} />
          ))}
        </details>
      )}
    </div>
  );
}

function NewRequestForm({ onDone }: { onDone: () => void }) {
  const [type, setType] = useState<RequestType>('pause');
  const [student, setStudent] = useState('');
  const [gName, setGName] = useState('');
  const [gPhone, setGPhone] = useState('');
  const [details, setDetails] = useState('');
  const match = officeRows.value.find((r) => student.trim().length > 2 && r.item.name.toLowerCase() === student.trim().toLowerCase());
  return (
    <form
      class="req-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!student.trim()) return showToast('Add the student name.', 'warn');
        newRequest({ type, studentName: student, studentId: match?.item.id ?? null, guardianName: gName, guardianPhone: gPhone, details });
        onDone();
      }}
    >
      <div class="req-form__types" role="radiogroup" aria-label="Request type">
        {REQUEST_TYPES.map((t) => (
          <button type="button" key={t} role="radio" aria-checked={type === t} class={`chip-btn ${type === t ? 'chip-btn--on' : ''}`} onClick={() => setType(t)}>
            {REQUEST_LABEL[t]}
          </button>
        ))}
      </div>
      <label>
        Student (full name, combined last names)
        <input value={student} onInput={(e) => setStudent((e.target as HTMLInputElement).value)} placeholder="e.g. Aly Kano Piper" />
      </label>
      <label>
        Guardian
        <input value={gName} onInput={(e) => setGName((e.target as HTMLInputElement).value)} placeholder="Name" />
      </label>
      <label>
        Guardian phone
        <input value={gPhone} inputMode="tel" onInput={(e) => setGPhone((e.target as HTMLInputElement).value)} placeholder="(808) …" />
      </label>
      <label class="req-form__wide">
        What they asked
        <textarea value={details} onInput={(e) => setDetails((e.target as HTMLTextAreaElement).value)} placeholder="Paste or summarize the message" />
      </label>
      <button class="msg-btn msg-btn--primary" type="submit">
        Add request
      </button>
    </form>
  );
}

function RequestCard({ r }: { r: MemberRequest }) {
  const steps = CHECKLIST[r.type];
  const doneN = steps.filter((s) => r.checks[s.id]).length;
  const placeholder = hasPlaceholder(r.reply);
  return (
    <article class={`req req--${r.status}`}>
      <header class="follow__head">
        <div>
          <span class={`stage stage--req-${r.type}`}>{REQUEST_LABEL[r.type]}</span> <b class="follow__name">{r.studentName}</b>
          {r.guardianName && <span class="follow__age">for {r.guardianName}</span>}
        </div>
        <label class="follow__move">
          <select value={r.status} onChange={(e) => setRequestStatus(r.id, (e.target as HTMLSelectElement).value as RequestStatus)}>
            {(Object.keys(STATUS_LABEL) as RequestStatus[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
      </header>
      {r.details && <p class="follow__need">{r.details}</p>}
      <div class="req__progress" aria-label={`${doneN} of ${steps.length} steps done`}>
        <span style={{ width: `${Math.round((doneN / steps.length) * 100)}%` }} />
      </div>
      <ol class="req__steps">
        {steps.map((s) => (
          <li key={s.id}>
            <label>
              <input type="checkbox" checked={!!r.checks[s.id]} onChange={() => toggleCheck(r.id, s.id)} />
              <span>{s.text}</span>
              {s.where && <em class={`where where--${s.where.toLowerCase()}`}>{s.where}</em>}
            </label>
          </li>
        ))}
      </ol>
      <textarea class="msg-card__text follow__text" value={r.reply} onInput={(e) => setRequestReply(r.id, (e.target as HTMLTextAreaElement).value)} aria-label="Reply draft" />
      <div class="msg-card__actions">
        <button class="msg-btn msg-btn--primary" disabled={placeholder || !r.guardianPhone} onClick={() => queueRequestReply(r.id)} title={placeholder ? 'Fill in the [BRACKETS] first' : 'Goes to the coach review queue'}>
          {placeholder ? 'Fill in the [brackets] first' : !r.guardianPhone ? 'Add a phone to reply' : 'Approve reply → coach review'}
        </button>
        {r.status !== 'done' && (
          <button class="msg-btn" onClick={() => setRequestStatus(r.id, 'done')}>
            Mark done
          </button>
        )}
      </div>
      <details class="req__log">
        <summary>History ({r.log.length})</summary>
        <ul>
          {r.log.map((l, i) => (
            <li key={i}>
              {new Date(l.at).toLocaleString('en-US', { timeZone: STUDIO_TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} HST · {l.text}
            </li>
          ))}
        </ul>
      </details>
    </article>
  );
}

/**
 * Renders a single Office tab body without the nested Office tab strip or duplicate header,
 * for direct destination hosting inside Unified Admin Home (MIMA_ADMIN_HOME).
 */
export function OfficeTabBody({ tab }: { tab: OfficeTab }) {
  const d = officeData.value;
  return (
    <div class="office__body mima-admin-office-direct-body">
      {officeError.value && <div class="office__error" role="alert">{officeError.value}</div>}
      {d && !d.complete && <div class="office__warn" role="status">Airtable had more records than Admin reads at once; the oldest may be missing.</div>}
      {!d && officeLoading.value && (tab === 'today' || tab === 'followups' || tab === 'pipeline') && (
        <p class="office__empty">Loading from Airtable…</p>
      )}
      {tab === 'home' && <OfficeHome />}
      {d && tab === 'today' && <TodayTab />}
      {d && tab === 'followups' && <FollowupsTab />}
      {d && tab === 'pipeline' && <PipelineTab />}
      {tab === 'requests' && <RequestsTab />}
      {tab === 'today' && <ServerLogPanel />}
      {tab === 'checkins' && <RetentionPanel />}
      {tab === 'lostfound' && <OfficeLostFound />}
      {tab === 'memberships' && <OfficeMemberships />}
      {tab === 'walkins' && <OfficeWalkIns />}
      {tab === 'suggestions' && <OfficeSuggestions />}
      {tab === 'msgsetup' && (
        <div class="wlk">
          <h2 class="wlk__title">Messages setup <small>trial texts · Admin</small></h2>
          <p class="office__hint">Trial follow-up texts add the class purchase link and the gi (uniform) link by themselves; coaches never pick a link. Edit the links here (kept on this iPad).</p>
          <PurchaseLinks />
        </div>
      )}
      {tab === 'pins' && <OfficeAdminPins />}
      {tab === 'pay' && <OfficePayroll />}
      {tab === 'upcoming' && <OfficeUpcoming />}
    </div>
  );
}
