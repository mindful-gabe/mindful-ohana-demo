// t292 (Gabe t292u, 19 Nov 2026): Office › Suggestions for Renee. What coaches filed with "Suggest as…" in Student details
// (and Add student): the student, class, date, the button's label and who filed it. Read from the server's Blobs store only;
// nothing here creates an Enrollment or writes Airtable. "Done" is a mark on this iPad only, like the Added-by-hand marks.
import { useEffect } from 'preact/hooks';
import { formatMonthDay, STUDIO_TZ } from '../domain/dates';
import { chipLabel } from '../domain/attendanceDetail';
import type { EnrollmentSuggestion } from '../api';
import { loadSuggestions, openSuggestions, setSuggestionDone, suggestionsData, suggestionsDone, suggestionsError, suggestionsLoading } from '../state/suggest';

const tzLabel = STUDIO_TZ === 'Pacific/Honolulu' ? ' HST' : '';
const fmtTime = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ }) + tzLabel;

export function OfficeSuggestions() {
  useEffect(() => {
    void loadSuggestions();
  }, []);
  const all = suggestionsData.value ?? [];
  const open = openSuggestions.value;
  const done = all.filter((s) => suggestionsDone.value[s.id]);
  return (
    <div class="wlk">
      <div class="mem__top">
        <h2 class="wlk__title">
          Suggestions <small>from coaches · Suggest as…</small>
        </h2>
        <button class="msg-btn msg-btn--ghost" disabled={suggestionsLoading.value} onClick={() => void loadSuggestions(true)}>
          {suggestionsLoading.value ? 'Loading…' : 'Reload'}
        </button>
      </div>
      <p class="office__hint">
        <b>Nothing was enrolled.</b> A coach suggested each of these from Student details. If it's right, set up the enrollment in Airtable by hand, then tick Done (the tick
        stays on this iPad).
      </p>
      {suggestionsError.value && <div class="office__error">{suggestionsError.value}</div>}
      {!suggestionsData.value && suggestionsLoading.value && <p class="pin-status" role="status"><span class="pin-spinner" aria-hidden="true" /> Loading suggestions…</p>}
      {suggestionsData.value && !open.length && <div class="office__empty">No open suggestions.</div>}
      <div class="sug-list">
        {open.map((s) => (
          <SuggestionCard key={s.id} s={s} />
        ))}
      </div>
      {done.length > 0 && (
        <>
          <h3 class="wlk__group">Done ({done.length})</h3>
          <div class="sug-list">
            {done.map((s) => (
              <SuggestionCard key={s.id} s={s} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function SuggestionCard({ s }: { s: EnrollmentSuggestion }) {
  const isDone = !!suggestionsDone.value[s.id];
  return (
    <section class={`sug-card ${isDone ? 'sug-card--done' : ''}`} aria-label={`${s.studentName}, ${s.classLabel}`}>
      <div>
        <b class="sug-card__name">{s.studentName}</b>
        <div class="sug-card__when">
          {s.classLabel} · {formatMonthDay(s.date)} · by {s.by ?? 'a coach'} · {fmtTime(s.requestedAt)}
        </div>
        <span class="sug-card__label">{s.label || `Suggest as ${chipLabel(s.proposedDetail)}`} → {s.proposedDetail}</span>
        {s.notes && <p class="sug-card__notes">{s.notes}</p>}
      </div>
      <div class="sug-card__actions">
        <label class="mem__toggle">
          <input type="checkbox" checked={isDone} onChange={(e) => setSuggestionDone(s.id, (e.target as HTMLInputElement).checked)} /> Done
        </label>
      </div>
    </section>
  );
}
