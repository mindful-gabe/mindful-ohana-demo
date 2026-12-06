// Platform phase 2: gentle "New version, tap to update" banner on the roster, and the live inputs for the
// auto-reload guard (src/platform/updateGuard.ts). Never reloads with queued changes, a coach screen or a modal open.
import { useState } from 'preact/hooks';
import { applyAppUpdate, checkForAppUpdate, setAutoUpdateGuard, updateStatus } from '../state/appUpdate';
import { elevation, pinPrompt, route, unlocked } from '../state/store';
import { picker } from '../state/studentPicker';
import { coachModeOn } from '../state/rosterMode';
import { isOnline, isSending, persistQueue, queue, wakeAll } from '../sync/syncEngine';
import {
  domHasModal,
  domTyping,
  idleMs,
  installIdleTracker,
  startUpdateRecheck,
  updateNow,
  updateSafety,
  type UpdateSafetyInput,
} from '../platform/updateGuard';

export function liveUpdateInputs(): UpdateSafetyInput {
  const e = elevation.peek();
  return {
    locked: !unlocked.peek(),
    queued: queue.peek().length,
    sending: isSending(),
    routeName: route.peek().name,
    coachMode: coachModeOn.peek(),
    elevated: !!e && e.expiresAt > Date.now() && e.role !== 'device',
    pinPrompt: !!pinPrompt.peek(),
    picker: !!picker.peek(),
    domModal: domHasModal(),
    typing: domTyping(),
    idleMs: idleMs(),
  };
}

/** Called once from App: the automatic update path uses the full guard (was: lock screen only). */
export function wireUpdateGuard(): void {
  installIdleTracker();
  const safe = () => updateSafety(liveUpdateInputs());
  setAutoUpdateGuard(safe);
  startUpdateRecheck({ available: () => updateStatus.peek().kind === 'available', safe, apply: () => void applyAppUpdate({ manual: false }) });
  // The 5-minute / on-focus version checks are hooked to the service worker; when it never registers (older Safari,
  // private tab, Home Screen app with storage cleared) we still look at /version.json on focus and every 5 minutes.
  let lastLook = 0;
  const look = () => {
    if (Date.now() - lastLook < 60_000) return;
    lastLook = Date.now();
    if (updateStatus.peek().kind !== 'applying') void checkForAppUpdate();
  };
  window.addEventListener('focus', look);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && look());
  setInterval(look, 5 * 60_000);
}

export function tapToUpdate(): Promise<{ leftQueued: number }> {
  return updateNow({
    queued: () => queue.peek().length,
    online: () => isOnline.peek(),
    wake: wakeAll,
    persist: persistQueue,
    apply: applyAppUpdate,
  });
}

export function NewVersionBanner() {
  const s = updateStatus.value;
  const [flushing, setFlushing] = useState(false);
  if (s.kind !== 'available' && s.kind !== 'applying') return null;
  const waiting = queue.value.length;
  const busy = flushing || s.kind === 'applying';
  return (
    <div class="update-banner" role="status">
      <span class="update-banner__dot" aria-hidden="true" />
      <span class="update-banner__text">
        {busy
          ? waiting
            ? `Sending ${waiting} saved change${waiting === 1 ? '' : 's'} first…`
            : 'Updating…'
          : s.kind === 'available'
            ? `New version (v${s.publishedVersion}) is ready.`
            : ''}
        {!busy && waiting > 0 && <span class="update-banner__meta"> Your {waiting} unsynced change{waiting === 1 ? ' is' : 's are'} kept.</span>}
      </span>
      <button
        type="button"
        class="update-banner__btn"
        disabled={busy}
        onClick={() => {
          setFlushing(true);
          void tapToUpdate().finally(() => setFlushing(false));
        }}
      >
        {busy ? 'Updating…' : 'Tap to update'}
      </button>
    </div>
  );
}
