// Platform reliability: the stale-data banner. Shown above the roster whenever the iPad is NOT showing a fresh server
// copy: a saved copy is on screen (with how old it is and why), the roster could not load at all, or the iPad is
// offline with changes waiting. Marks keep working on a saved copy; they wait in the queue and sync later.
import { useEffect, useState } from 'preact/hooks';
import { rosterFreshness, rosterRetry, type RosterReason } from '../platform/rosterHealth';
import { describeSavedAt } from '../platform/rosterCache';
import { studio } from '../config/studio';
import { isOnline, retryInfo, sending, status, wakeAll } from '../sync/syncEngine';
import { loadRoster, selectedDate } from '../state/store';
import './platform.css';

const WHY: Record<RosterReason, string> = {
  offline: 'No wifi right now',
  server: 'The server or Airtable is not answering',
  rate_limited: 'The studio app is busy for a moment',
  empty: 'The server sent an empty roster for a day that had students',
  app: 'The app hit an error loading the roster',
};

function useNow(active: boolean) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [active]);
  return now;
}

export function StaleBanner() {
  const f = rosterFreshness.value;
  const retry = rosterRetry.value;
  const online = isOnline.value;
  const st = status.value;
  const info = retryInfo.value;
  const waiting = st.kind === 'synced' ? 0 : st.count;
  const forDate = f && f.date === selectedDate.value ? f : null;
  const stale = !!forDate && forDate.source !== 'network';
  const syncRetrying = online && info.retryingCount > 0;
  const now = useNow(stale || !online || syncRetrying);
  if (!stale && online && !syncRetrying) return null;

  const secs = retry ? Math.max(0, Math.ceil((retry.nextAt - now) / 1000)) : null;
  const syncSecs = info.nextRetryAt != null ? Math.max(0, Math.ceil((info.nextRetryAt - now) / 1000)) : null;
  const syncRetryLabel = sending.value || syncSecs === 0 ? 'Retrying now…' : `Retrying automatically in ${syncSecs} s`;
  const retryText = !online ? 'Will reload when wifi is back' : secs != null ? (secs > 0 ? `Trying again in ${secs} s` : 'Trying again…') : null;
  const waitingText = waiting
    ? syncRetrying
      ? `${waiting} ${waiting === 1 ? 'change' : 'changes'} saved on this iPad (${syncRetryLabel.toLowerCase()})`
      : `${waiting} ${waiting === 1 ? 'change' : 'changes'} saved on this iPad, will sync`
    : null;

  if (!stale && !online) {
    // Offline, but the roster on screen is the fresh one: just say marks are safe.
    return (
      <div class="stale-banner stale-banner--offline stale-banner--offline-text" role="status" aria-live="polite">
        <strong>Offline.</strong> <span>Marks are saved on this iPad and sync when wifi is back.</span>
        {waitingText && <span class="stale-banner__meta">{waitingText}</span>}
      </div>
    );
  }

  if (!stale && syncRetrying) {
    // Roster is fresh and browser reports online, but a write timed out or hit a network switch and is auto-retrying.
    return (
      <div class="stale-banner" role="status" aria-live="polite">
        <span>
          <strong>{info.timedOut ? 'Connection timed out.' : 'Trouble reaching the server.'}</strong>{' '}
          {waiting} {waiting === 1 ? 'change' : 'changes'} saved on this iPad. {syncRetryLabel}
        </span>
        <button class="stale-banner__btn" onClick={() => wakeAll()}>
          Try now
        </button>
      </div>
    );
  }

  const why = forDate!.reason ? WHY[forDate!.reason] : 'Could not reach the server';
  const code = forDate!.code && forDate!.reason !== 'offline' ? ` (${forDate!.code})` : '';
  return (
    <div class={`stale-banner ${forDate!.source === 'none' ? 'stale-banner--none' : ''}${!online || forDate!.reason === 'offline' ? ' stale-banner--offline-text' : ''}`} role="status" aria-live="polite">
      {forDate!.source === 'cache' ? (
        <span>
          <strong>Saved copy from {describeSavedAt(forDate!.savedAt, now, studio.timezone)}.</strong> {why}
          {code}. Marks still work and sync when it is back.
        </span>
      ) : (
        <span>
          <strong>No saved copy of this day on this iPad.</strong> {why}
          {code}.
        </span>
      )}
      {waitingText && <span class="stale-banner__meta">{waitingText}</span>}
      {retryText && <span class="stale-banner__meta">{retryText}</span>}
      <button
        class="stale-banner__btn"
        onClick={() => {
          wakeAll();
          void loadRoster();
        }}
      >
        Try now
      </button>
    </div>
  );
}
