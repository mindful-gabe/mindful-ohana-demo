// v1.10.0 (Gabe, Nov 18 2026): coach Promotions screen. Coach mode only (same coach PIN as the other coach screens).
// Today's classes (default) or All due. "Promotion awarded" ticks promoted? on today's row after a confirm and a
// 10-second cancel window. Airtable runs the rank changes for awards and confirmed undo requests.
import { PinPad } from './PinPad';
import { cleanPromotionBoard, groupedDue, PROMOTION_CONFIRM_COPY, PROMOTION_UNDO_RULE, promotionStatus } from '../domain/promotionsExperience';
import { SoonTile } from './Disabled';
import { useEffect, useState } from 'preact/hooks';
import { daysBetween, formatLong, formatMonthDay } from '../domain/dates';
import { UNDO_NEEDS_TEXT, undoEnabled, alreadyPromotedText, blockLabel, confirmText, dueLines, eventStatus, needsPromotion, todayGroups, type PromotionLine } from '../domain/promotions';
import type { PromotionRow } from '../api';
import { eligibilityCounts, eligibilityLabel, matchesEligibility, type EligibilityFilter } from '../domain/promoEligibility';
import { officeStatus } from '../state/office';
import {
  practiceSwitchBusy,
  promotionPractice,
  setPromotionPractice,
  resetPractice,
  practiceUndoPin,
  promotionUndoPin,
  submitPromotionUndoPin,
  completePracticeUndo,
  promotionsFallback,
  askPromotion,
  askSotm,
  askUndo,
  awardStates,
  cancelUndo,
  confirmUndo,
  undoStates,
  cancelConfirm,
  closePromotions,
  confirmYes,
  loadPromotions,
  promoConfirm,
  promoPending,
  promotionBoard,
  promotionsError,
  promotionsLoading,
  promotionsMode,
  promotionsOpen,
  sotmAdapter,
  sotmMarked,
  undoPending,
  unmarkSotmOnDevice,
} from '../state/promotions';

const MedalIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M7 3h10l-3 6h-4z" />
    <circle cx="12" cy="15" r="5" />
    <path d="M12 12.5l.9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2-1.4-1.4 2-.3z" />
  </svg>
);
const StarIcon = ({ on }: { on: boolean }) => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill={on ? 'currentColor' : 'none'} stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true">
    <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />
  </svg>
);

const norm = (s?: string | null) => (s || '').toLowerCase().replace(/\s+/g, ' ').trim();
/** Suggested rank text vs the row's promotion_to (long or short Ranks name). */
function sameRank(suggested: string, long: string, short?: string | null): boolean {
  const s = norm(suggested);
  return s === norm(long) || (!!short && s === norm(short));
}

/** Coach-mode header button (only where the server has Promotions on). */
export function PromotionsButton() {
  if (!officeStatus.value) return null;
  if (!officeStatus.value.promotions) return <SoonTile label="Promotions" icon={<MedalIcon size={18} />} testId="soon-promotions" />; // v1.11.0: greyed where promotions are off
  const n = promotionBoard.value?.due.length ?? 0;
  return (
    <button
      type="button"
      class={`office-btn promo-btn ${n ? 'office-btn--badge' : ''}`}
      onClick={() => {
        promotionsOpen.value = true;
        void loadPromotions();
      }}
      aria-label={n ? `Promotions, ${n} due` : 'Promotions'}
      title="Promotions + Student of the Month"
    >
      <MedalIcon size={18} />
      <span class="office-btn__label">Promotions</span>
      {n > 0 && <span class="office-btn__count">{n}</span>}
    </button>
  );
}

function Countdown({ until }: { until: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((x) => x + 1), 250);
    return () => clearInterval(t);
  }, []);
  return <b>{Math.max(0, Math.ceil((until - Date.now()) / 1000))}s</b>;
}

const OLD_PROMOTION_WARNING = 'This promotion is more than 14 days old. Are you sure you want to undo it?';
/** Airtable's N1b (and the LIVE server) refuse undo after 14 days or when the rank was changed by hand. */
const OLD_PROMOTION_BLOCKED_NOTE = 'Undo may be blocked: Airtable only reverses promotions from the last 14 days whose rank has not been changed by hand. If it is blocked, the promotion stays and the box stays ticked.';
const DUE_RESTORE_WARNING = "Undone, but 'due' was not restored. Tell Gabe/Renee.";

function UndoLater({ row, checking }: { row: PromotionRow; checking: boolean }) {
  const board = promotionBoard.value!;
  const enabled = undoEnabled(board.promotionUndo);
  const rowId = row.rowId;
  const u = undoStates.value[rowId];
  if (u?.state === 'blocked') {
    return (
      <span class="promo__undo-later">
        <button type="button" class="promo__award promo__award--checked promo__undo-btn" role="checkbox" aria-checked={true} disabled title="The promotion still stands">
          <span class="promo__box" aria-hidden="true">✓</span> Promoted
        </button>{' '}
        <span class="promo__undo-state promo__undo-state--blocked" role="alert" data-testid="undo-blocked">⚠ {u.message}</span>
      </span>
    );
  }
  if (u?.state === 'requesting' || u?.state === 'waiting') return <span class="promo__undo-later promo__undo-state" data-testid="undo-waiting">{u.state === 'requesting' ? 'Sending undo…' : 'Undo requested · checking Airtable…'}</span>;
  if (u?.state === 'confirm') {
    const buttons = (
      <span class="promo__undo-confirm-btns">
        <button type="button" class="msg-btn msg-btn--ghost" onClick={() => cancelUndo(rowId)}>Cancel</button>
        <button type="button" class="msg-btn" onClick={() => void confirmUndo(rowId)}>Yes, undo</button>
      </span>
    );
    // The window runs from the Current_Attendances class date (as on the server and in N1b), never the tick time.
    if (!board.promoPractice && daysBetween(row.date, board.today) > 14) {
      return (
        <div class="promo__modal" role="alertdialog" aria-modal="true" aria-labelledby={`old-promo-${rowId}`} data-testid="undo-confirm">
          <div class="promo__confirm">
            <h2 id={`old-promo-${rowId}`}>{OLD_PROMOTION_WARNING}</h2>
            <p data-testid="undo-old-note">{OLD_PROMOTION_BLOCKED_NOTE}</p>
            {buttons}
          </div>
        </div>
      );
    }
    return (
      <span class="promo__undo-later promo__undo-confirm" role="group" aria-label="Confirm undo" data-testid="undo-confirm">
        <b>Undo this promotion?</b> {board.promoPractice ? PROMOTION_UNDO_RULE : 'Airtable puts the old rank back.'}
        {buttons}
      </span>
    );
  }
  return (
    <span class="promo__undo-later">
      <button
        type="button"
        class="promo__award promo__award--checked promo__undo-btn"
        role="checkbox"
        aria-checked={true}
        disabled={!enabled || checking}
        title={enabled ? 'Undo this promotion' : UNDO_NEEDS_TEXT}
        onClick={() => askUndo(rowId)}
      >
        <span class="promo__box" aria-hidden="true">✓</span> Promoted
      </button>
      {!enabled && <i>{UNDO_NEEDS_TEXT}</i>}
      {u?.state === 'failed' && (
        <>
          {' '}
          <i class="promo__undo-fail" role="alert">{u.message}</i>
        </>
      )}
    </span>
  );
}

function AwardArea({ line }: { line: PromotionLine }) {
  const b = promotionBoard.value!;
  const row = line.row;
  const st = row ? awardStates.value[row.rowId] : undefined;
  const pending = promoPending.value;
  const ap = alreadyPromotedText(line.person, row, formatMonthDay);
  if (!row) return line.person.due ? <div class="promo__note">Not in class today — tick it in their class</div> : ap ? <div class="promo__state promo__state--done" data-testid="already-promoted">✓ {ap}</div> : null;
  const undo = undoStates.value[row.rowId];
  const result = undo?.state === 'undone' && (
    <div class={`promo__state ${undo.dueRestored ? 'promo__undo-state--done' : 'promo__state--alert'}`}
      role={undo.dueRestored ? 'status' : 'alert'} data-testid="undo-undone">
      {undo.dueRestored ? 'Undone · back to due' : DUE_RESTORE_WARNING}
    </div>
  );
  // A blocked undo leaves the promotion standing, so keep the checked box and the blocked reason on screen (even after a refresh
  // reads promoted? = false from the row), never a plain unticked box.
  const stillAwarded = row.promoted || row.blocked === 'already_ticked' || st?.state === 'checking' || st?.state === 'confirmed' || undo?.state === 'blocked';
  if (stillAwarded) {
    return (
      <>
        {result || <UndoLater row={row} checking={st?.state === 'checking'} />}
        {st?.state === 'checking' && <div class="promo__state promo__state--ok">Promotion awarded · checking Airtable…</div>}
        {st?.state === 'confirmed' && <div class="promo__state promo__state--ok">{promotionPractice.value ? 'Saved in practice only' : 'Airtable updated the rank'}</div>}
        {st?.state === 'alert' && <div class="promo__state promo__state--alert" role="alert">⚠ {st.message}</div>}
      </>
    );
  }
  if (ap) return <>{result}{b.promoPractice && <button class="promo__award" disabled title={ap}>Promoted · Already promoted</button>}<div class="promo__state promo__state--done" data-testid="already-promoted">✓ {ap}</div></>;
  if (!line.person.due) return b.promoPractice ? <button class="promo__award" disabled title="Not nominated">Promoted · Not nominated</button> : result || null;
  if (pending && pending.key === row.rowId) return <div class="promo__state promo__state--pending">Waiting to save…</div>;
  if (st?.state === 'writing') return <div class="promo__state">Saving…</div>;
  if (st?.state === 'alert') return <div class="promo__state promo__state--alert" role="alert">⚠ {st.message}</div>;
  const blocked = blockLabel(row.blocked);
  if (blocked) return <>{result}{b.promoPractice ? <button class="promo__award" disabled title={blocked}>Promoted · {blocked}</button> : <div class="promo__note">{blocked}</div>}</>;
  if (!b.writes) return <>{result}<div class="promo__note">Ticking is off on this site</div></>;
  return (
    <>
      {result}
      {st?.state === 'failed' && <div class="promo__state promo__state--alert">{st.message}</div>}
      <button type="button" class="promo__award" role="checkbox" aria-checked={false} onClick={() => askPromotion(row, confirmText(line))}>
        <span class="promo__box" aria-hidden="true" /> Promoted
      </button>
    </>
  );
}

function SotmMark({ line }: { line: PromotionLine }) {
  const b = promotionBoard.value!;
  if (!b.sotm) return null;
  const id = line.person.id;
  const on = sotmMarked.value.includes(id);
  const device = sotmAdapter().kind === 'device';
  const st = awardStates.value[`sotm:${id}`];
  const nominated = !!eventStatus(line.row?.promotionEvent)?.sotm;
  const pending = promoPending.value?.key === `sotm:${id}`;
  return (
    <button
      type="button"
      class={`promo__sotm ${on ? 'promo__sotm--on' : ''} ${nominated && !on ? 'promo__sotm--nom' : ''}`}
      aria-pressed={on}
      disabled={pending || st?.state === 'writing' || (on && !device)}
      onClick={() => (on ? device && unmarkSotmOnDevice(id) : askSotm(id, line.person.firstName || line.person.name))}
      title={promotionPractice.value ? 'Practice only — nothing is saved' : device ? 'Kept on this iPad only' : 'Saved to Airtable (Rank_Promotion_Events)'}
    >
      <StarIcon on={on} />
      <span>{on ? 'Student of the Month' : pending ? 'Waiting…' : nominated ? 'Student of the Month (nominated)' : 'Student of the Month?'}</span>
    </button>
  );
}

/** v1.14.119 (MIMA_PROMO_ELIGIBILITY): "Eligible · 72%" / "Not yet · 38% (needs 50%)". Information only; ticking is unchanged. */
function EligibilityChip({ line }: { line: PromotionLine }) {
  const l = eligibilityLabel(line.person.eligibility, promotionBoard.value?.eligibilityRule);
  if (!l) return null;
  return <span class={`promo__elig promo__elig--${l.tone}`} title={l.title} data-testid="promo-eligibility">{l.text}</span>;
}

/** v1.14.119: All · Eligible · Not yet, over the students in "All due". */
function EligibilityFilterBar({ lines, value, onChange }: { lines: PromotionLine[]; value: EligibilityFilter; onChange: (f: EligibilityFilter) => void }) {
  const rule = promotionBoard.value?.eligibilityRule;
  if (!rule) return null;
  const n = eligibilityCounts(lines);
  const opts: [EligibilityFilter, string][] = [['all', 'All'], ['eligible', 'Eligible'], ['not_yet', 'Not yet']];
  return (
    <div class="promo__eligbar">
      <div class="promo__eligfilter" role="group" aria-label="Filter by eligibility">
        {opts.map(([f, label]) => (
          <button key={f} type="button" aria-pressed={value === f} class={`promo__eligbtn ${value === f ? 'promo__eligbtn--on' : ''}`} onClick={() => onChange(f)} data-testid={`elig-filter-${f}`}>
            {label} <span class="office__tabcount">{n[f]}</span>
          </button>
        ))}
      </div>
      <small class="promo__eligrule">Eligible = {rule.minPercent}% or more attendance over the last {rule.days} days (all classes; make-ups count).{rule.complete ? '' : ' Some students could not be checked; tap Refresh.'}</small>
    </div>
  );
}

function Line({ line }: { line: PromotionLine }) {
  const p = line.person;
  const row = line.row;
  const ev = eventStatus(row?.promotionEvent);
  const done = !!alreadyPromotedText(p, row, formatMonthDay);
  const modern = !!promotionBoard.value?.promoPractice;
  const facts = <div class="promo__facts">{line.time ? `${line.time} training` : 'Start date unknown'} · 60 days: {line.presentsClass ?? '–'} this class / {line.presentsAny ?? '–'} all classes{p.lastPromotion ? ` · last promoted ${formatMonthDay(p.lastPromotion)}` : ''}</div>;
  return (
    <div class={`promo__card ${needsPromotion(line) ? 'promo__card--due' : ''} ${done ? 'promo__card--done' : ''}`}>
      <div class="promo__who">
        <div class="promo__name">{p.name}</div>
        <div class="promo__rank">
          <span>{p.rank || row?.rank || 'Rank unknown'}</span>
          {p.due && !done && (
            <>
              <span class="promo__arrow" aria-hidden="true">→</span>
              <b>{row?.promotionTo || p.nextRank || 'next rank not set'}</b>
            </>
          )}
        </div>
        <EligibilityChip line={line} />
        {modern && <span class="promo__event">{promotionStatus(line)}</span>}
        {!modern && ev && (
          <div class="promo__event" data-testid="event-status">
            Airtable: {ev.label}
          </div>
        )}
        {modern ? <details><summary>Details</summary>{facts}{ev && <p>{ev.label}</p>}</details> : facts}
        {modern && promotionStatus(line) === 'Due' && <div class="promo__note">{row?.blocked === null && !row.promoted && row.date === promotionBoard.value?.today ? 'In class today · nominated for promotion' : 'Due on the promotion list'}</div>}
        {p.due && !done && row?.promotionTo && p.nextRank && !sameRank(p.nextRank, row.promotionTo, row.promotionToShort) && <div class="promo__note">Suggested {p.nextRank}; this row says {row.promotionTo} (Airtable will use the row)</div>}
      </div>
      <div class="promo__acts">
        <AwardArea line={line} />
        <SotmMark line={line} />
      </div>
    </div>
  );
}

function ConfirmCard() {
  const c = promoConfirm.value;
  if (!c) return null;
  return (
    <div class="promo__modal" role="dialog" aria-label="Confirm">
      <div class="promo__confirm">
        <h2>{c.text}</h2>
        <p>
          {promotionPractice.value ? (c.kind === 'promotion' ? `Practice only. ${PROMOTION_CONFIRM_COPY}` : 'Practice only — this mark stays in memory until reset or close.') : c.kind === 'promotion'
            ? promotionBoard.value?.promoPractice ? PROMOTION_CONFIRM_COPY : `This ticks “promoted?” on today’s class row. Airtable records the promotion and updates the rank. ${undoEnabled(promotionBoard.value?.promotionUndo) ? 'To undo a recorded promotion, tap its checked box.' : 'After 10 seconds, ask Gabe or Renee to reverse it.'}`
            : sotmAdapter().kind === 'device'
              ? 'Kept on this iPad only for now (not saved to Airtable).'
              : 'Adds one Student of the Month record in Airtable. Only Gabe or Renee can remove it.'}
        </p>
        <div class="promo__confirm-btns">
          <button type="button" class="msg-btn msg-btn--ghost" onClick={cancelConfirm}>
            Cancel
          </button>
          <button type="button" class="msg-btn" onClick={() => confirmYes()}>
            Yes, award
          </button>
        </div>
      </div>
    </div>
  );
}

function UndoBar() {
  const p = promoPending.value;
  if (!p) return null;
  return (
    <div class="promo__undo" role="status">
      <span>
        {p.text.replace(/\?$/, '')} in <Countdown until={p.until} />
      </span>
      <button type="button" class="msg-btn" onClick={undoPending}>
        Undo
      </button>
    </div>
  );
}

export function PromotionsSheet() {
  const open = promotionsOpen.value;
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || promoConfirm.value) return;
      const undo = Object.entries(undoStates.value).find(([, state]) => state.state === 'confirm');
      if (undo) cancelUndo(undo[0]);
      else closePromotions();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);
  if (!open) return null;
  const b = promotionBoard.value?.promoPractice ? cleanPromotionBoard(promotionBoard.value) : promotionBoard.value;
  const mode = promotionsMode.value;
  return (
    <div class={`office office--promotions ${b?.promoPractice ? 'promo--experience' : ''}`} role="dialog" aria-label="Promotions">
      <div class="office__bar">
        <div class="office__title">
          <MedalIcon size={22} />
          <div>
            <h1>Promotions</h1>
            <small>{b?.viewDate ? formatLong(b.viewDate) : b ? `${b.due.length} due · ${formatMonthDay(b.today)}` : 'Loading…'}</small>
          </div>
        </div>
        <div class="office__tabs" role="tablist">
          <button role="tab" aria-selected={mode === 'today'} class={`office__tab ${mode === 'today' ? 'office__tab--on' : ''}`} onClick={() => (promotionsMode.value = 'today')}>
            {b?.viewDate ? b.promoPractice ? 'Classes' : 'Recorded promotions' : "Today's classes"}
          </button>
          {(!b?.viewDate || b.promoPractice) && <button role="tab" aria-selected={mode === 'due'} class={`office__tab ${mode === 'due' ? 'office__tab--on' : ''}`} onClick={() => (promotionsMode.value = 'due')}>
            All due {b && <span class="office__tabcount">{b.due.length}</span>}
          </button>}
        </div>
        <div class="office__actions">
          {b?.promoPractice && b.promoPracticeAllowed && <label><input type="checkbox" checked={promotionPractice.value} disabled={practiceSwitchBusy.value} title={practiceSwitchBusy.value ? 'Wait for the current save or undo to finish' : 'Rehearse with made-up students'} onChange={(e) => setPromotionPractice(e.currentTarget.checked)} /> Practice mode</label>}
          {promotionPractice.value && <button class="msg-btn" onClick={resetPractice}>Reset practice</button>}
          <button class="msg-btn msg-btn--ghost" disabled={promotionsLoading.value} onClick={() => void loadPromotions(b?.viewDate)}>
            {promotionsLoading.value ? 'Loading…' : 'Refresh'}
          </button>
          <button class="msg-btn" onClick={closePromotions}>
            Close
          </button>
        </div>
      </div>
      <div class="office__body promo">
        {promotionPractice.value && <div class="promo__practice-banner" role="status">PRACTICE — nothing is saved, nothing changes in Airtable.</div>}
        {!promotionPractice.value && promotionsFallback.value && b?.viewDate && <p role="status">Showing {formatLong(b.viewDate)} (no classes today)</p>}
        {b && (b.promoPractice || undoEnabled(b.promotionUndo)) && (
          <div class="promo__history-date">
            <label>{b.promoPractice ? 'Class date' : 'Look up promotions by class date'}
              <input type="date" value={b.viewDate ?? b.today} max={b.today} disabled={promotionsLoading.value || promotionPractice.value}
                onChange={(event) => void loadPromotions(event.currentTarget.value || undefined)} />
            </label>
            {b.viewDate && <button type="button" class="msg-btn msg-btn--ghost" disabled={promotionsLoading.value} onClick={() => void loadPromotions()}>Back to today</button>}
          </div>
        )}
        {b?.promoPractice && <><p class="office__hint">Students who earned a promotion are listed first. Tap <b>Promoted</b> after you’ve awarded the belt or stripe. You have a few seconds to undo.</p><details><summary>ⓘ Promotion help</summary><p>{PROMOTION_UNDO_RULE}</p><p>Only present, nominated students in today’s classes can be promoted. {b.promotionUndo ? '' : 'Recorded undo is off on this site; ask Gabe or Renee.'}</p><p>{promotionPractice.value ? 'Practice marks disappear when you close this screen.' : b.sotmWrites ? 'Student of the Month awards are saved to Airtable.' : 'Student of the Month marks stay on this iPad only; they are not shared.'}</p></details></>}
        {!b?.promoPractice && !b?.viewDate && <p class="office__hint">
          Students who need a promotion are at the top (due = Airtable says YES). Tick <b>Promoted</b> in class: it ticks "promoted?" on that class row and Airtable updates the rank. Rows that aren't nominated (no "promotion to" rank) can't be ticked.
          {undoEnabled(b?.promotionUndo) ? ' Tap a checked Promoted box to undo a recorded promotion.' : ''}
          {b && !b.sotmWrites && b.sotm ? ' Student of the Month marks stay on this iPad for now.' : ''}
        </p>}
        {promotionsError.value && <div class="office__error">{promotionsError.value}</div>}
        {b && !b.complete && <div class="office__warn" role="status">Airtable had more rows than the app reads at once; some may be missing.</div>}
        {b && b.promotedThisMonth === null && <div class="office__error">Couldn't check this month's promotions, so ticking is paused. Tap Refresh.</div>}
        {!b && promotionsLoading.value && <p class="office__empty">Loading from Airtable…</p>}
        {b && mode === 'today' && <TodayList />}
        {b && mode === 'due' && (
          <>
            {b.rows.filter((row) => {
              const undo = undoStates.value[row.rowId];
              return undo?.state === 'undone' && !undo.dueRestored && !b.due.includes(row.studentId);
            }).map((row) => (
              <div key={row.rowId} class="promo__state promo__state--alert" role="alert">{row.name}: {DUE_RESTORE_WARNING}</div>
            ))}
            <DueList />
          </>
        )}
        {b && b.sotm && b.pastSotm.length > 0 && (
          <section class="promo__past">
            <h3>Past Students of the Month</h3>
            <ul>
              {b.pastSotm.map((e) => (
                <li key={e.id}>
                  {e.name ?? 'Student'} · {e.date ? formatMonthDay(e.date) : 'date unknown'}
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <UndoBar />
      <ConfirmCard />
      {!promotionPractice.value && promotionUndoPin.value && <div class="promo__modal"><PinPad title={promotionUndoPin.value.role === 'admin' ? 'Gabe or Renee: confirm undo' : 'Enter PIN to undo'} lede={PROMOTION_UNDO_RULE} maxLength={8} onCancel={() => { if (promotionUndoPin.value) cancelUndo(promotionUndoPin.value.rowId); }} onSubmit={submitPromotionUndoPin} /></div>}
      {promotionPractice.value && practiceUndoPin.value && <div class="promo__modal"><PinPad title="Practice PIN" lede="Use any four digits to rehearse. This does not check a real PIN." onCancel={() => { practiceUndoPin.value = null; }} onSubmit={async (value) => {
        if (!/^\d{4}$/.test(value)) return { ok: false, message: 'Use four digits for this rehearsal.' };
        completePracticeUndo(); return { ok: true };
      }} /></div>}
    </div>
  );
}

function TodayList() {
  const board = promotionBoard.value!;
  const groups = todayGroups(board.promoPractice ? cleanPromotionBoard(board) : board);
  if (!groups.length) return <p class="office__empty">{promotionBoard.value?.viewDate ? board.promoPractice ? 'No classes with students on this date.' : 'No recorded promotions for this class date.' : 'No classes with students today.'}</p>;
  return (
    <>
      {groups.map((g) => (
        <section key={g.classId} class="promo__group">
          <h3>
            {g.label} {!promotionBoard.value?.viewDate && <small>{g.lines.filter((l) => l.person.due).length} due</small>}
          </h3>
          {g.lines.map((l) => (
            <Line key={l.row?.rowId ?? l.person.id} line={l} />
          ))}
        </section>
      ))}
    </>
  );
}

function DueList() {
  const [search, setSearch] = useState('');
  const [elig, setElig] = useState<EligibilityFilter>('all');
  const board = promotionBoard.value!;
  const filterNote = elig === 'eligible' ? 'Nobody due is eligible yet.' : elig === 'not_yet' ? 'Everyone due is eligible.' : null;
  if (board.promoPractice) {
    const all = groupedDue(cleanPromotionBoard(board), search);
    const groups = all.map((g) => ({ ...g, lines: g.lines.filter((l) => matchesEligibility(l, elig)) })).filter((g) => g.lines.length);
    return <>
      <label>Search students or classes<input type="search" value={search} onInput={(e) => setSearch(e.currentTarget.value)} /></label>
      <EligibilityFilterBar lines={all.flatMap((g) => g.lines)} value={elig} onChange={setElig} />
      {!groups.length && <p class="office__empty">{search ? 'No matching students.' : (filterNote ?? 'Nobody is due a promotion right now.')}</p>}
      {groups.map((g) => <section key={g.classId} class="promo__group"><h3>{g.label} <small>{g.lines.length} due</small></h3>{g.lines.map((l) => <Line key={l.person.id} line={l} />)}</section>)}
    </>;
  }
  const allLines = dueLines(promotionBoard.value!);
  if (!allLines.length) return <p class="office__empty">Nobody is due a promotion in Airtable right now.</p>;
  const lines = allLines.filter((l) => matchesEligibility(l, elig));
  return (
    <>
      <EligibilityFilterBar lines={allLines} value={elig} onChange={setElig} />
      {!lines.length && <p class="office__empty">{filterNote}</p>}
      <section class="promo__group">
        {lines.map((l) => (
          <Line key={l.person.id} line={l} />
        ))}
      </section>
    </>
  );
}
