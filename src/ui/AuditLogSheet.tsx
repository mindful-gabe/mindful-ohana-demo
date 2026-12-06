// Platform phase 2: Coach mode > "This iPad's changes". Local only: reads src/platform/auditLog.ts, sends nothing.
import { signal } from '@preact/signals';
import { auditByDay, auditCounts, auditLines, type AuditLine, type AuditState } from '../platform/auditLog';
import { STUDIO_TZ } from '../domain/dates';
import { coachModeOn } from '../state/rosterMode';
import { retryErrors } from '../sync/syncEngine';

export const auditOpen = signal(false);
const filter = signal<'all' | AuditState>('all');

const STATE_LABEL: Record<AuditState, string> = { synced: 'Synced', waiting: 'Waiting', failed: 'Failed', dropped: 'Dropped' };

const timeFmt = new Intl.DateTimeFormat('en-US', { timeZone: STUDIO_TZ, hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat('en-US', { timeZone: STUDIO_TZ, weekday: 'short', month: 'short', day: 'numeric' });
const dayKeyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: STUDIO_TZ });

/** Writes that still need a look (failed or waiting): the coach menu shows its dot for these. */
export function auditAttention(): number {
  const c = auditCounts(auditLines.value);
  return c.failed + c.waiting;
}

/**
 * v1.13.0 (Gabe t291u: "the thing just above the rightmost card that says This iPad's changes should go away"):
 * the log is opened from the coach three-line menu now (a tile, with the failed / waiting count), not from a chip
 * above the cards. Coach mode only, as before.
 */
export function AuditLogTile() {
  if (!coachModeOn.value) return null;
  const c = auditCounts(auditLines.value);
  const attention = c.failed + c.waiting;
  return (
    <button type="button" class="office-btn audit-tile" onClick={() => (auditOpen.value = true)} aria-label="This iPad's changes">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M4 6h16M4 12h16M4 18h10" />
      </svg>
      <span class="office-btn__label">This iPad’s changes</span>
      {attention > 0 && <span class="office-btn__count">{c.failed ? `${c.failed} failed` : `${c.waiting} waiting`}</span>}
    </button>
  );
}
/** Old name kept for imports; renders nothing above the cards any more (see AuditLogTile). */
export function AuditLogButton() {
  return null;
}

function Row({ l }: { l: AuditLine }) {
  return (
    <li class="audit-row">
      <span class="audit-row__time">{timeFmt.format(new Date(l.at))}</span>
      <span class="audit-row__who">{l.name}</span>
      <span class={`audit-state audit-state--${l.state}`}>{STATE_LABEL[l.state]}</span>
      <span class="audit-row__what">
        {l.action}
        {l.taps && l.taps > 1 ? ` · ${l.taps} taps, sent once` : ''}
        {l.detail ? ` · ${l.detail}` : ''}
      </span>
    </li>
  );
}

export function AuditLogSheet() {
  if (!auditOpen.value || !coachModeOn.value) return null;
  const all = auditLines.value;
  const c = auditCounts(all);
  const f = filter.value;
  const shown = f === 'all' ? all : all.filter((l) => l.state === f);
  const groups = auditByDay(shown, (ms) => dayKeyFmt.format(new Date(ms)));
  const close = () => (auditOpen.value = false);
  return (
    <div class="modal-wrap scrim--dim" onClick={close}>
      <div class="sheet audit-sheet" role="dialog" aria-label="This iPad’s changes" onClick={(e) => e.stopPropagation()}>
        <h2>This iPad’s changes</h2>
        <p class="audit-sheet__note">The last 14 days of changes made on this iPad. Kept on this iPad only; nothing here is sent anywhere.</p>
        <div class="audit-filter" role="group" aria-label="Show">
          {(['all', 'waiting', 'failed', 'synced', 'dropped'] as const).map((k) => (
            <button type="button" aria-pressed={f === k} onClick={() => (filter.value = k)}>
              {k === 'all' ? `All ${all.length}` : `${STATE_LABEL[k]} ${c[k]}`}
            </button>
          ))}
        </div>
        {groups.length === 0 ? (
          <div class="audit-empty">{all.length ? 'Nothing in this group.' : 'No changes on this iPad in the last 14 days.'}</div>
        ) : (
          <ul class="audit-list">
            {groups.map((g) => [
              <li class="audit-row audit-row__day" key={`d-${g.day}`}>
                {dayFmt.format(new Date(g.lines[0].at))}
              </li>,
              ...g.lines.map((l) => <Row key={`${l.key}#${l.version}#${l.at}`} l={l} />),
            ])}
          </ul>
        )}
        <div class="btn-row">
          {c.failed > 0 && (
            <button type="button" class="btn" onClick={() => retryErrors()}>
              Retry failed
            </button>
          )}
          <button type="button" class="btn btn--dark" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
