// v1.14.3 (Gabe t319u + t320u, 20 Nov 2026): Student details > Attendance history. One SHARED component: the iPad's student
// mode and coach mode (both through StudentsViewBody) and, later, the parent app ("Mindful Ohana"). Props only: it reads no
// app state and calls no API, so the family app can render it with its own data (same AttendanceHistory shape).
// Pills: each enrolled class, Other (make-ups, trials, drop-ins, rows outside a current enrollment) and All. Read only.
import { useState } from 'preact/hooks';
import type { AttendanceHistory, HistoryStatus } from '../api/contract';
import { defaultHistoryScope, historyScope } from '../domain/attendanceHistory';
import { formatPercentOrDash, formatRateCount } from '../domain/attendanceRate';
import { formatShortDayYear } from '../domain/dates';

export const HISTORY_STATUS_LABEL: Record<HistoryStatus, string> = { present: 'Present', absent: 'Absent', unmarked: 'Unmarked' };
const PAGE = 25;

export function AttendanceHistoryPanel({
  history: given,
  loading,
  classId = null,
  who = 'this student',
  loadOlder,
}: {
  history: AttendanceHistory | null | undefined;
  loading: boolean;
  classId?: string | null;
  who?: string;
  /** v1.14.4: fetch the FULL history (every row). Optional: the parent app can pass its own loader or none. */
  loadOlder?: () => Promise<AttendanceHistory | null>;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [shown, setShown] = useState(PAGE);
  const [full, setFull] = useState<AttendanceHistory | null>(null);
  const [older, setOlder] = useState<'idle' | 'loading' | 'failed'>('idle');
  const history = full ?? given;
  const showOlder = async () => {
    if (!loadOlder) return;
    setOlder('loading');
    try {
      const h = await loadOlder();
      if (h) {
        setFull(h);
        setOlder('idle');
      } else setOlder('failed');
    } catch {
      setOlder('failed');
    }
  };
  if (!history) {
    return (
      <section class="ahist" aria-label="Attendance history">
        <div class="section-label">Attendance history</div>
        {loading || history === undefined ? (
          <span class="skel skel--line" aria-busy="true" />
        ) : (
          <p class="ahist__none">Couldn't read the attendance records just now. Try again with wifi.</p>
        )}
      </section>
    );
  }
  const key = picked && history.scopes.some((s) => s.key === picked) ? picked : defaultHistoryScope(history, classId);
  const scope = history.scopes.find((s) => s.key === key) ?? history.scopes[history.scopes.length - 1];
  const { records, counts } = historyScope(history, key);
  const pick = (k: string) => {
    setPicked(k);
    setShown(PAGE);
  };
  return (
    <section class="ahist" aria-label="Attendance history">
      <div class="section-label">Attendance history</div>
      <div class="ahist__pills" role="tablist" aria-label={`Attendance history for ${who}`}>
        {history.scopes.map((s) => (
          <button key={s.key} type="button" role="tab" aria-selected={s.key === key} class={`ahist__pill ahist__pill--${s.kind} ${s.key === key ? 'is-on' : ''}`} onClick={() => pick(s.key)}>
            {s.label}
          </button>
        ))}
      </div>
      <div class="ahist__panel" role="tabpanel" aria-label={scope.label}>
        <div class="ahist__head">
          {scope.rate ? (
            <>
              <b class="ahist__pct" data-testid="ahist-pct">{formatPercentOrDash(scope.rate)}</b>
              <span class="ahist__pctnote">
                {scope.rate.possible ? formatRateCount(scope.rate) : 'no classes yet'} · last 60 days
                {scope.kind === 'all' ? ' · make-ups count toward this' : ' · make-ups in another class lower this class only'}
              </span>
            </>
          ) : (
            <>
              <b class="ahist__pct" data-testid="ahist-pct">{counts.present}</b>
              <span class="ahist__pctnote">attended outside a current class (make-ups, trials, drop-ins). No % for these.</span>
            </>
          )}
        </div>
        <div class="ahist__counts" aria-label="Totals">
          <span class="ahist__count ahist__count--present">Present {counts.present}</span>
          <span class="ahist__count ahist__count--absent">Absent {counts.absent}</span>
          <span class="ahist__count ahist__count--unmarked" title="Not marked present or absent">Unmarked {counts.unmarked}</span>
        </div>
        {records.length === 0 ? (
          <p class="ahist__none">No attendance records here yet.</p>
        ) : (
          <ul class="ahist__list">
            {records.slice(0, shown).map((r) => (
              <li key={r.id} class={`ahist__row ahist__row--${r.status}`}>
                <span class="ahist__date">{formatShortDayYear(r.date)}</span>
                <span class="ahist__class">
                  {scope.kind === 'class' ? '' : r.className}
                  {r.tag && <em class="ahist__tag">{r.tag}</em>}
                </span>
                <span class={`ahist__status ahist__status--${r.status}`} title={r.status === 'unmarked' ? 'Not marked present or absent' : undefined}>
                  {HISTORY_STATUS_LABEL[r.status]}
                </span>
              </li>
            ))}
          </ul>
        )}
        {records.length > shown && (
          <button type="button" class="msg-btn msg-btn--ghost ahist__more" onClick={() => setShown(shown + PAGE)}>
            Show {Math.min(PAGE, records.length - shown)} more
          </button>
        )}
        {history.fullFrom && (records.some((r) => r.date < history.fullFrom!) || !!loadOlder) && (
          <p class="ahist__none">
            Absent and unmarked classes are listed from {formatShortDayYear(history.fullFrom)}; before that only Present classes are shown.
            {loadOlder && (
              <>
                {' '}
                <button type="button" class="msg-btn msg-btn--ghost ahist__older" disabled={older === 'loading'} onClick={() => void showOlder()}>
                  {older === 'loading' ? 'Loading older classes…' : 'Show older classes'}
                </button>
                {older === 'failed' && <span class="ahist__fail"> Couldn't load them just now (needs wifi). Try again.</span>}
              </>
            )}
          </p>
        )}
        {history.truncated && records.length <= shown && <p class="ahist__none">Older records are not shown here.</p>}
      </div>
    </section>
  );
}
