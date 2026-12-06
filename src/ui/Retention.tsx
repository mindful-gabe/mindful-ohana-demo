// v1.9.1: "We miss you" (at-risk) + "Belt check" (readiness) lists. In Office (a tab) and in Coach mode
// (the Check-ins button). Read only; check-ins go to the coach review queue, promotion notes are copied for Gabe.
import { localPhotos } from '../state/store';
import { PersonLine } from './PersonLine';
import { ageChipText } from '../domain/names';
import { SoonTile } from './Disabled';
import { useEffect } from 'preact/hooks';
import { relDay } from '../domain/pipeline';
import { formatMonthDay } from '../domain/dates';
import { officeStatus } from '../state/office';
import { showToast } from '../state/store';
import {
  beltRows,
  cardHints,
  concernRows,
  editRetentionDraft,
  loadRetention,
  loadRetentionGuardians,
  openConcernCount,
  promotionNote,
  queueCheckin,
  retentionDone,
  retentionDraftFor,
  retentionError,
  retentionGuardianOf,
  retentionGuardians,
  retentionLoading,
  retentionMerged,
  retentionOpen,
  retentionStudents,
  retentionTab,
  skipCheckin,
  type RetentionRow,
} from '../state/retention';

const HeartIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />
  </svg>
);

/** Coach-mode header button (only where the server has the lists on). */
export function CheckinsButton() {
  if (!officeStatus.value) return null;
  if (!officeStatus.value.retention) return <SoonTile label="Check-ins" icon={<HeartIcon size={18} />} testId="soon-checkins" />; // v1.11.0: greyed where check-ins are off
  const n = retentionStudents.value ? openConcernCount.value : 0;
  return (
    <button
      type="button"
      class={`office-btn checkins-btn ${n ? 'office-btn--badge' : ''}`}
      onClick={() => {
        retentionOpen.value = true;
        void loadRetention();
      }}
      aria-label={n ? `Check-ins, ${n} students we miss` : 'Check-ins'}
      title="We miss you + Belt check"
    >
      <HeartIcon size={18} />
      <span class="office-btn__label">Check-ins</span>
      {n > 0 && <span class="office-btn__count">{n}</span>}
    </button>
  );
}

/** Full-screen sheet in Coach mode (same look as Office). */
export function RetentionSheet() {
  const open = retentionOpen.value;
  // UX polish: Escape closes the sheet (hardware keyboards on the iPad), like the PIN pad.
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') retentionOpen.value = false;
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);
  if (!open) return null;
  return (
    <div class="office office--retention" role="dialog" aria-label="Check-ins">
      <div class="office__bar">
        <div class="office__title">
          <HeartIcon size={22} />
          <div>
            <h1>Check-ins</h1>
            <small>{retentionStudents.value ? `${retentionStudents.value.students.length} enrolled students` : 'Loading…'}</small>
          </div>
        </div>
        <div class="office__actions">
          <button class="msg-btn msg-btn--ghost" disabled={retentionLoading.value} onClick={() => void loadRetention(true)}>
            {retentionLoading.value ? 'Loading…' : 'Refresh'}
          </button>
          <button class="msg-btn" onClick={() => (retentionOpen.value = false)}>
            Close
          </button>
        </div>
      </div>
      <div class="office__body">
        <RetentionPanel />
      </div>
    </div>
  );
}

/** The two lists (used by the Coach-mode sheet and by Office's "Check-ins" tab). */
export function RetentionPanel() {
  useEffect(() => {
    void loadRetention();
  }, []);
  const st = retentionStudents.value;
  const tab = retentionTab.value;
  const m = retentionMerged.value;
  return (
    <div class="ret">
      <div class="ret__switch" role="tablist">
        <button role="tab" aria-selected={tab === 'concerns'} class={`chip-btn ${tab === 'concerns' ? 'chip-btn--on' : ''}`} onClick={() => (retentionTab.value = 'concerns')}>
          We miss you {st && <span class="office__tabcount">{openConcernCount.value}</span>}
        </button>
        <button role="tab" aria-selected={tab === 'belts'} class={`chip-btn ${tab === 'belts' ? 'chip-btn--on' : ''}`} onClick={() => (retentionTab.value = 'belts')}>
          {/* v1.14.135 (CALAHR 1.14.128 item 2): the badge counts the cards the tab shows (it counted only "Stripe check?", so 2 vs 6 cards) */}
          Belt check {st && <span class="office__tabcount">{beltRows.value.length}</span>}
        </button>
      </div>
      <p class="office__hint ret__lede">
        {tab === 'concerns'
          ? 'Active students whose attendance is dropping, who have not been to class in 14+ days, or whose pause ends soon. Approve sends a warm check-in to the coach review queue (Messages); nothing is sent from here.'
          : 'Classes attended since the last promotion (Airtable), from existing attendance. A hint only: Gabe decides promotions. Copy a note for his promotion list.'}
      </p>
      {retentionError.value && <div class="office__error">{retentionError.value}</div>}
      {st && !st.complete && <div class="office__warn" role="status">Airtable had more students than the app reads at once; some may be missing.</div>}
      {st && retentionMerged.value && !m.complete && <div class="office__error">Some attendance didn't finish loading; counts may be low. Tap Refresh.</div>}
      {!st && retentionLoading.value && <p class="office__empty">Loading attendance from Airtable…</p>}
      {st && tab === 'concerns' && <ConcernList />}
      {st && tab === 'belts' && <BeltList />}
    </div>
  );
}

function ConcernList() {
  const list = concernRows.value;
  if (!list.length) return <p class="office__empty">Nobody on the list right now. Everyone's been coming to class!</p>;
  const open = list.filter((r) => !retentionDone.value[r.signals.student.id]);
  const done = list.filter((r) => retentionDone.value[r.signals.student.id]);
  return (
    <div class="ret__list">
      {open.map((r) => (
        <ConcernCard key={r.signals.student.id} r={r} />
      ))}
      {done.length > 0 && (
        <details class="ret__done">
          <summary>
            Done today ({done.length})
          </summary>
          {done.map((r) => (
            <div class="ret__doneRow" key={r.signals.student.id}>
              <b>{r.signals.student.name}</b> <span>{retentionDone.value[r.signals.student.id] === 'queued' ? 'check-in waiting in Messages' : 'skipped'}</span>
            </div>
          ))}
        </details>
      )}
    </div>
  );
}

const KIND_LABEL = { 'no-class': 'No class lately', dropping: 'Attendance dropping', 'pause-return': 'Back from pause' } as const;

function ConcernCard({ r }: { r: RetentionRow }) {
  const s = r.signals;
  const id = s.student.id;
  const today = retentionStudents.value!.today;
  useEffect(() => {
    void loadRetentionGuardians(id);
  }, [id]);
  const gState = retentionGuardians.value[id];
  const g = retentionGuardianOf(id);
  const text = retentionDraftFor(r);
  const c = r.concerns[0];
  return (
    <article class={`follow ret-card ret-card--${c.kind}`}>
      <header class="follow__head">
        {/* v1.14.129 (CALAHR item f): the student's photo, belt and Member since, like the roster */}
        <PersonLine name={s.student.name} photos={s.student.photos ?? []} localUrl={localPhotos.value.get(s.student.id) ?? null} rank={s.student.rank} startedOn={s.student.startedOn}>
          <b class="follow__name">{s.student.name}</b>
          {ageChipText(s.student.age) && <span class="follow__age">{ageChipText(s.student.age)}</span>}
          {r.concerns.map((x) => (
            <span key={x.kind} class={`stage ret-kind ret-kind--${x.kind}`}>
              {KIND_LABEL[x.kind]}
            </span>
          ))}
        </PersonLine>
        <div class="follow__due">
          {c.why}
          <small>{s.classes.join(' · ')}</small>
        </div>
      </header>
      <div class="follow__meta">
        <span>Last class: {s.lastPresent ? `${formatMonthDay(s.lastPresent)} (${relDay(s.lastPresent, today)})` : 'none in the last 60 days'}</span>
        {s.recent.percent !== null && (
          <span>
            Last 4 weeks: {s.recent.attended} of {s.recent.possible}
          </span>
        )}
        {s.prior.percent !== null && (
          <span>
            4 weeks before: {s.prior.attended} of {s.prior.possible}
          </span>
        )}
        {/* CALAHR on TEST 1.14.140: same as Belt check (v1.14.137) — no repeated rank text next to the belt image */}
        {!s.student.rank && <span>Rank not set</span>}
      </div>
      <div class="follow__to">
        To: {gState === 'error' ? <>couldn't look up the guardian <button type="button" class="linkish" data-testid="guardian-retry" onClick={() => void loadRetentionGuardians(id, true)}>Try again</button></> : gState === 'loading' || gState === undefined ? 'looking up guardian…' : g ? <><b>{g.name}</b> · {g.phone ?? 'no phone on file'}</> : 'no guardian on file'}
      </div>
      <textarea class="msg-card__text follow__text" value={text} onInput={(e) => editRetentionDraft(id, (e.target as HTMLTextAreaElement).value)} aria-label={`Check-in text to ${g?.name ?? 'guardian'}`} />
      <div class="msg-card__actions">
        <button class="msg-btn msg-btn--primary" disabled={!g?.phone || !text.trim()} onClick={() => queueCheckin(r)} title="Sends it to the coach review queue (Messages). A coach approves and sends it.">
          Approve → coach review
        </button>
        <button class="msg-btn msg-btn--ghost" onClick={() => skipCheckin(id)}>
          Skip today
        </button>
      </div>
    </article>
  );
}

function BeltList() {
  const list = beltRows.value;
  if (!list.length) return <p class="office__empty">Nobody is near a stripe check by attendance yet.</p>;
  return (
    <div class="ret__list">
      {list.map((r) => {
        const s = r.signals;
        const rd = r.readiness;
        const note = promotionNote(r);
        return (
          // v1.14.135 (CALAHR 1.14.128 item 2): the same card as "We miss you": the shared person row (photo, belt, Member since)
          <article key={s.student.id} class={`follow ret-card ret-card--belt-${rd.level}`} data-testid="belt-card">
            <header class="follow__head">
              <PersonLine name={s.student.name} photos={s.student.photos ?? []} localUrl={localPhotos.value.get(s.student.id) ?? null} rank={s.student.rank} startedOn={s.student.startedOn}>
                <b class="follow__name">{s.student.name}</b>
                {ageChipText(s.student.age) && <span class="follow__age">{ageChipText(s.student.age)}</span>}
                <span class={`stage ret-ready ret-ready--${rd.level}`}>{rd.level === 'ready' ? 'Stripe check?' : 'Getting close'}</span>
              </PersonLine>
              <div class="follow__due">
                {rd.atLeast ? '≥' : ''}
                {rd.classesSince} classes
                <small>since {rd.sinceLabel === 'started' ? 'starting' : 'last promotion'}{rd.since ? ` (${formatMonthDay(rd.since)}, ${rd.weeksSince} wks)` : ''}</small>
              </div>
            </header>
            <div class="follow__meta">
              {/* v1.14.137 (CALAHR on TEST 1.14.135 item 5): no rank text next to the belt image (it said the same twice) */}
              {!s.student.rank && <span>Rank not set</span>}
              <span>Hint at {rd.rule.classes} classes and {rd.rule.minWeeks}+ weeks</span>
              {s.student.presents60 !== null && <span>{s.student.presents60} classes in 60 days</span>}
            </div>
            <button class="msg-btn msg-btn--ghost" onClick={() => void navigator.clipboard?.writeText(note).then(() => showToast('Copied a note for Gabe.'), () => showToast("Couldn't copy.", 'warn'))}>
              Copy note for Gabe
            </button>
          </article>
        );
      })}
    </div>
  );
}

/** Coach-mode roster card chip: "We miss you" / "Stripe check?" (only when the lists are loaded). */
export function CardHint({ studentId }: { studentId: string | null | undefined }) {
  if (!studentId || !officeStatus.value?.retention) return null;
  return <CardHintInner studentId={studentId} />;
}
function CardHintInner({ studentId }: { studentId: string }) {
  const h = cardHints.value.get(studentId);
  if (!h) return null;
  if (h.concern)
    return (
      <span class={`card-hint card-hint--${h.concern.kind}`} title={h.concern.why}>
        {h.concern.kind === 'pause-return' ? 'Back soon' : h.concern.kind === 'no-class' ? 'Miss you' : 'Dropping'}
      </span>
    );
  return (
    <span class="card-hint card-hint--ready" title={h.readiness?.hint}>
      Stripe?
    </span>
  );
}
