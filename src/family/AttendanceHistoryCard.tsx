// Mindful Ohana (v1.14.115): the child's attendance history, read only (live day-by-day history needs FAMILY_FLAG_ATTENDANCE_HISTORY,
// TEST on / LIVE off). Rates per class (sessions with no attendance taken never count; attended make-ups count, capped
// at 100%), then every recorded class grouped by month, 20 at a time.
import { useEffect, useState } from 'preact/hooks';
import type { ChildAttendanceHistory } from './api';
import { prettyDate } from './domain';
import { config } from './store';

const STATUS = {
  present: { label: 'Present', cls: 'f-pill--green' },
  absent: { label: 'Absent', cls: 'f-pill--amber' },
  unmarked: { label: 'Not marked', cls: '' },
} as const;
const PAGE = 20;
const monthLabel = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });

export interface AttendanceHistoryCardProps {
  childId: string;
  history: ChildAttendanceHistory | null;
  loading?: boolean;
  error?: string | null;
  onRetry?: () => void;
  firstName?: string;
  historyLive?: boolean;
  classes60?: number;
  showEmpty?: boolean;
}

export function AttendanceHistoryCard({
  childId,
  history,
  loading = false,
  error = null,
  onRetry,
  firstName,
  historyLive = false,
  classes60 = 0,
  showEmpty = false,
}: AttendanceHistoryCardProps) {
  const [shown, setShown] = useState(PAGE);
  const [scope, setScope] = useState('all');

  useEffect(() => {
    setShown(PAGE);
    setScope('all');
  }, [childId]);

  if (loading && !history) {
    return (
      <section class="f-card f-hist" aria-label="Attendance history" data-testid="attendance-history">
        <p class="f-hist__loading-title">Attendance history</p>
        <p class="f-fine" role="status" data-testid="attendance-loading">
          Loading attendance history…
        </p>
      </section>
    );
  }

  if (error && !history) {
    return (
      <section class="f-card f-hist" aria-labelledby={`f-hist-${childId}`} data-testid="attendance-history">
        <h2 id={`f-hist-${childId}`}>Attendance history</h2>
        <div class="f-hist__error" role="alert" data-testid="attendance-error">
          <p class="f-muted">{error}</p>
          {onRetry && (
            <button type="button" class="f-btn f-btn--soft f-btn--small" data-testid="attendance-retry" onClick={onRetry}>
              Try again
            </button>
          )}
        </div>
      </section>
    );
  }

  const allRecords = history?.records ?? [];
  if (!allRecords.length) {
    if (!showEmpty) return null;
    if (!historyLive && config.value?.flags.familyHome) return null;
    const who = firstName || 'your child';
    return (
      <section class="f-card f-hist" aria-labelledby={`f-hist-${childId}`} data-testid="attendance-history">
        <h2 id={`f-hist-${childId}`}>Attendance history</h2>
        <p class="f-muted" data-testid="attendance-empty">
          {historyLive
            ? `No classes recorded yet in the last 90 days. Once ${who} checks in, each class will appear here.`
            : `Day-by-day attendance history is coming soon.${classes60 > 0 ? ` ${who} has been to ${classes60} class${classes60 === 1 ? '' : 'es'} in the last 60 days.` : ''}`}
        </p>
      </section>
    );
  }

  const rates = history!.scopes.filter((s) => s.kind !== 'all' && s.rate && s.rate.possible > 0);
  const scopeKeysPresent = new Set(allRecords.map((r) => r.scope));
  const filterScopes = history!.scopes.filter((s) => s.kind !== 'all' && scopeKeysPresent.has(s.key));
  const activeScope = scope !== 'all' && scopeKeysPresent.has(scope) ? scope : 'all';
  const records = activeScope === 'all' ? allRecords : allRecords.filter((r) => r.scope === activeScope);

  const page = records.slice(0, shown);
  const months: { ym: string; rows: typeof page }[] = [];
  for (const r of page) {
    const ym = r.date.slice(0, 7);
    if (!months.length || months[months.length - 1].ym !== ym) months.push({ ym, rows: [] });
    months[months.length - 1].rows.push(r);
  }
  return (
    <section class="f-card f-hist" aria-labelledby={`f-hist-${childId}`} data-testid="attendance-history">
      <h2 id={`f-hist-${childId}`}>Attendance history</h2>
      {rates.length > 0 && (
        <ul class="f-hist__rates" aria-label="By class" data-testid="attendance-rates">
          {rates.map((s) => (
            <li key={s.key}>
              <span>{s.label}</span>
              <strong>{s.rate!.percent}%</strong>
              <small>
                {s.rate!.attended} of {s.rate!.possible}
                {s.rate!.makeups ? ` · +${s.rate!.makeups} make-up${s.rate!.makeups === 1 ? '' : 's'}` : ''}
                {s.rate!.since ? ` · since ${prettyDate(s.rate!.since, { weekday: false })}` : ''}
              </small>
            </li>
          ))}
        </ul>
      )}
      {filterScopes.length > 1 && (
        <div class="f-chips f-hist__filters" role="group" aria-label="Filter by class" data-testid="attendance-filters">
          <button
            type="button"
            class={`f-chip ${activeScope === 'all' ? 'is-on' : ''}`}
            aria-pressed={activeScope === 'all'}
            onClick={() => {
              setScope('all');
              setShown(PAGE);
            }}
          >
            All classes
          </button>
          {filterScopes.map((s) => (
            <button
              type="button"
              key={s.key}
              class={`f-chip ${activeScope === s.key ? 'is-on' : ''}`}
              aria-pressed={activeScope === s.key}
              onClick={() => {
                setScope(s.key);
                setShown(PAGE);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      )}
      {months.map((m) => (
        <div key={m.ym} class="f-hist__month">
          <h3>{monthLabel(m.ym)}</h3>
          {m.rows.map((r) => (
            <div class="f-enr" key={r.id}>
              <div>
                <strong>
                  {prettyDate(r.date)} · {r.className}
                </strong>
                {r.tag && <span class="f-pill f-pill--blue">{r.tag}</span>}
              </div>
              <span class={`f-pill ${STATUS[r.status].cls}`}>{STATUS[r.status].label}</span>
            </div>
          ))}
        </div>
      ))}
      {records.length > shown && (
        <button type="button" class="f-btn f-btn--soft" data-testid="attendance-more" onClick={() => setShown(shown + PAGE)}>
          Show {Math.min(PAGE, records.length - shown)} more
        </button>
      )}
      {history!.truncated && history!.fullFrom && records.length <= shown && (
        <p class="f-fine">Showing classes since {prettyDate(history!.fullFrom, { weekday: false })}.</p>
      )}
      <p class="f-fine">Sessions with no attendance taken are marked "Not marked" and never count against percentages.</p>
    </section>
  );
}
