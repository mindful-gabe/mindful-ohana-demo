// v1.9.6: Office › "Added by hand" for Renee. READ ONLY from Airtable: rows coaches added by hand in the
// last 14 days with no enrollment, each with its 90-day history and a SUGGESTED next step (the exact Airtable change
// to make by hand). Her Reviewed / Follow up / Dismiss marks stay on this iPad. Nothing is linked, written or texted.
import { useEffect } from 'preact/hooks';
import { addedByLine, SUGGESTION_LABEL, type WalkInCard } from '../domain/walkIns';
import { formatMonthDay, STUDIO_TZ } from '../domain/dates';
import {
  doneWalkIns,
  followupWalkIns,
  loadWalkIns,
  markWalkIn,
  openWalkIns,
  unmarkWalkIn,
  walkInMarks,
  walkInsData,
  walkInsError,
  walkInsLoading,
  walkInsShowDone,
} from '../state/walkIns';
import { officeTab } from '../state/office';
import { showToast } from '../state/store';

const tzLabel = STUDIO_TZ === 'Pacific/Honolulu' ? ' HST' : '';
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ }) + tzLabel;

export function OfficeWalkIns() {
  useEffect(() => {
    void loadWalkIns();
  }, []);
  const d = walkInsData.value;
  const open = openWalkIns.value;
  const follow = followupWalkIns.value;
  const done = doneWalkIns.value;
  return (
    <div class="wlk">
      <div class="mem__top">
        <h2 class="wlk__title">
          Added by hand <small>last {d?.days ?? 14} days · no enrollment linked</small>
        </h2>
        <button class="msg-btn msg-btn--ghost" disabled={walkInsLoading.value} onClick={() => void loadWalkIns(true)}>
          {walkInsLoading.value ? 'Loading…' : 'Reload'}
        </button>
      </div>
      <p class="office__hint">
        <b>Read only.</b> Students a coach added with Add student (or rows added in Airtable) that aren't linked to an enrollment. Each card shows
        their last 90 days and a suggested next step; make the change in Airtable. Trials booked online are left out (they're in Pipeline).
        {d ? ` Read ${new Date(d.readAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ })}${tzLabel}.` : ''}
      </p>
      {walkInsError.value && <div class="office__error">{walkInsError.value}</div>}
      {d && !d.complete && <div class="office__warn" role="status">Airtable had more rows than this screen reads at once; some history may be missing.</div>}
      {!d && walkInsLoading.value && <div class="office__empty">Loading from Airtable…</div>}
      {d && !open.length && !follow.length && <div class="office__empty">Nothing to review: every row added by hand is linked or already marked.</div>}
      {follow.length > 0 && (
        <>
          <h3 class="wlk__group">Flagged for follow-up ({follow.length})</h3>
          <div class="wlk__list">
            {follow.map((c) => (
              <Card key={c.key} c={c} />
            ))}
          </div>
        </>
      )}
      {open.length > 0 && (
        <>
          <h3 class="wlk__group">To review ({open.length})</h3>
          <div class="wlk__list">
            {open.map((c) => (
              <Card key={c.key} c={c} />
            ))}
          </div>
        </>
      )}
      {done.length > 0 && (
        <label class="mem__toggle">
          <input type="checkbox" checked={walkInsShowDone.value} onChange={(e) => (walkInsShowDone.value = (e.target as HTMLInputElement).checked)} /> Show {done.length} reviewed or
          dismissed
        </label>
      )}
      {walkInsShowDone.value && done.length > 0 && (
        <div class="wlk__list">
          {done.map((c) => (
            <Card key={c.key} c={c} />
          ))}
        </div>
      )}
    </div>
  );
}

function Card({ c }: { c: WalkInCard }) {
  const m = walkInMarks.value[c.key];
  const s = c.suggestion;
  const rows = c.rows;
  const status = rows.some((r) => r.present) ? 'Present' : rows.every((r) => r.absent) ? 'Absent' : 'Not marked';
  return (
    <section class={`wlk-card wlk-card--${s.kind} ${m && m.status !== 'followup' ? 'wlk-card--done' : ''}`} aria-label={`${c.name}, ${formatMonthDay(c.date)}`}>
      <header class="wlk-card__head">
        <div>
          <b class="wlk-card__name">{c.name}</b>
          <div class="wlk-card__when">
            {formatMonthDay(c.date)} · {c.classLabel} · {rows.map((r) => r.detail || 'no detail').join(', ')} · <span class={`wlk-st wlk-st--${status.replace(' ', '').toLowerCase()}`}>{status}</span>
          </div>
        </div>
        <span class={`wlk-badge wlk-badge--${s.kind}`}>{SUGGESTION_LABEL[s.kind]}</span>
      </header>
      <p class="wlk-card__hist">{c.history}</p>
      <div class="wlk-card__facts">
        <span>{addedByLine(c, fmtTime)}</span>
        {c.student && c.student.types.length > 0 && <span>Students type: {c.student.types.join(', ')}</span>}
        <span>
          {c.current.length
            ? `Enrolled: ${c.current.map((e) => `${(e.classId && walkInsData.value?.classNames[e.classId]) || 'a class'} (${e.status ?? 'Enrolled!'})`).join(', ')}`
            : c.enrollments.length
              ? `No current enrollment (${c.enrollments.length} past)`
              : c.studentId
                ? 'No enrollments on file'
                : 'No student linked'}
        </span>
      </div>
      <div class="wlk-card__sugg">
        <b>Suggested: {s.title}</b>
        <small>{s.why}</small>
        {s.airtable.length > 0 && (
          <ul class="wlk-card__lines" aria-label="Change in Airtable by hand">
            {s.airtable.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        )}
      </div>
      <footer class="wlk-card__actions">
        {m ? (
          <>
            <span class="office__hint">
              {m.status === 'followup' ? 'Flagged for follow-up' : m.status === 'reviewed' ? 'Reviewed' : 'Dismissed'} {fmtTime(m.at)}
            </span>
            {m.status === 'followup' && m.requestId && (
              <button class="msg-btn msg-btn--ghost" onClick={() => (officeTab.value = 'requests')}>
                Open request ›
              </button>
            )}
            {m.status === 'followup' && (
              <button class="msg-btn" onClick={() => markWalkIn(c, 'reviewed')}>
                Done
              </button>
            )}
            <button class="msg-btn msg-btn--ghost" onClick={() => unmarkWalkIn(c.key)}>
              Undo
            </button>
          </>
        ) : (
          <>
            <button class="msg-btn" onClick={() => markWalkIn(c, 'reviewed')}>
              Reviewed
            </button>
            <button
              class="msg-btn msg-btn--ghost"
              onClick={() => {
                markWalkIn(c, 'followup');
                showToast(`Added a follow-up for ${c.name} to Requests (on this iPad).`, 'info');
              }}
            >
              Follow up
            </button>
            <button class="msg-btn msg-btn--ghost" onClick={() => markWalkIn(c, 'dismissed')}>
              Dismiss
            </button>
          </>
        )}
      </footer>
    </section>
  );
}
