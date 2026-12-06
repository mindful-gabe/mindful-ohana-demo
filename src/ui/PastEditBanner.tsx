// Nov 28, 2026: Past-date editing banner, locked bar, and Finish & Lock summary modal
// (behind MIMA_PAST_EDIT_SESSION: TEST on, LIVE off).
// Flag OFF = renders null and performs no side effects.
import '../styles/past-edit.css';
import { effect } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { displayClassLabel } from '../domain/className';
import { formatShortDay } from '../domain/dates';
import {
  formatPastEditChange,
  formatPastEditCount,
  hasCreditAffectingChange,
} from '../domain/pastEdit';
import { LockIcon, UnlockIcon } from './icons';
import { sending } from '../sync/syncEngine';
import {
  cancelFinishPastEdit,
  confirmFinishPastEdit,
  keepEditingPastClass,
  openFinishPastEdit,
  pastEditAwayWithUnsaved,
  pastEditCanFinish,
  pastEditChanges,
  pastEditFinishOpen,
  pastEditIdleWarning,
  pastEditSession,
  pastEditSessionOn,
  pastEditSync,
  retryPastEditFailure,
  startPastEdit,
  syncPastEditState,
  undoLastPastChange,
} from '../state/pastEdit';
import { coachModeOn, rosterMode } from '../state/rosterMode';
import { activeClass, loadState, selectedDate, selectedMode } from '../state/store';

function PastEditSummaryDialog() {
  const open = pastEditFinishOpen.value;
  const session = pastEditSession.value;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') cancelFinishPastEdit();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  if (!open || !session) return null;
  const changes = pastEditChanges.value;
  const sync = pastEditSync.value;
  const creditNote = hasCreditAffectingChange(changes);
  const canFinish = pastEditCanFinish.value;

  return (
    <div class="modal-wrap scrim--dim" onClick={cancelFinishPastEdit} data-testid="past-edit-summary-wrap">
      <div
        class="sheet past-edit-summary"
        role="dialog"
        aria-modal="true"
        aria-labelledby="past-edit-summary-title"
        data-testid="past-edit-summary"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="past-edit-summary-title">Done editing this class?</h2>
        <p class="past-edit-summary__sub">
          {formatShortDay(session.date)} · {session.classLabel} · {session.coach}
        </p>
        {changes.length === 0 ? (
          <p class="past-edit-summary__empty">No attendance changes were made.</p>
        ) : (
          <>
            <p class="past-edit-summary__count">{formatPastEditCount(changes.length)}:</p>
            <ul class="past-edit-summary__list" data-testid="past-edit-summary-list">
              {changes.map((c) => (
                <li key={`${c.kind}:${c.rowId}`}>{formatPastEditChange(c)}</li>
              ))}
            </ul>
          </>
        )}
        {sync.pendingCount > 0 && (
          <p class="past-edit-summary__pending" data-testid="past-edit-pending-note">
            {sync.pendingCount === 1 ? '1 change is' : `${sync.pendingCount} changes are`} still waiting to sync. Locking is safe — the queue keeps{' '}
            {sync.pendingCount === 1 ? 'it' : 'them'} on this iPad and syncs {sync.offline ? 'when wifi is back' : 'automatically'}.
          </p>
        )}
        {sync.failed.length > 0 && (
          // v1.14.139: failed writes warn but never block Lock; they stay queued on this iPad with Retry in the sync bar
          <p class="past-edit-summary__pending past-edit-summary__failed" role="alert" data-testid="past-edit-failed-note">
            {sync.failed.length === 1 ? "1 change didn't save" : `${sync.failed.length} changes didn't save`} yet ({sync.failed.map((f) => f.name).join(', ')}).
            You can still lock: {sync.failed.length === 1 ? 'it stays' : 'they stay'} on this iPad, and the red sync chip at the top retries {sync.failed.length === 1 ? 'it' : 'them'}.
          </p>
        )}
        {creditNote && (
          <p class="past-edit-summary__credit" data-testid="past-edit-credit-note">
            Make-up and credit effects are checked in Admin.
          </p>
        )}
        <div class="past-edit-summary__actions">
          <button type="button" class="btn" onClick={cancelFinishPastEdit}>
            Keep editing
          </button>
          <button
            type="button"
            class="btn btn--dark"
            disabled={!canFinish}
            data-testid="past-edit-confirm-lock"
            onClick={() => confirmFinishPastEdit()}
          >
            Lock class
          </button>
        </div>
      </div>
    </div>
  );
}

export function PastEditBanner() {
  useEffect(() => effect(syncPastEditState), []);
  const activeSession = pastEditSession.value;
  const activeSync = pastEditSync.value;
  const tickCountdown = Boolean(pastEditSessionOn.value && activeSession && activeSync.retryingCount > 0 && !activeSync.offline);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!tickCountdown) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [tickCountdown]);

  if (!pastEditSessionOn.value) return null;

  const session = activeSession;
  const sync = activeSync;
  const changes = pastEditChanges.value;
  const canFinish = pastEditCanFinish.value;
  const idle = pastEditIdleWarning.value;
  const awayUnsaved = pastEditAwayWithUnsaved.value;

  // 1. Active past-date editing session (or unsaved/failed writes carried over when leaving).
  if (session) {
    const hasError = sync.failed.length > 0;
    const failedNames = sync.failed.map((f) => f.name).join(', ');
    const failedLabel =
      sync.failed.length === 1
        ? `1 change didn't save: ${failedNames}. Tap to retry`
        : `${sync.failed.length} changes didn't save: ${failedNames}. Tap to retry`;

    return (
      <>
        <section
          class={`past-edit-banner ${hasError ? 'past-edit-banner--error' : ''}`}
          role="region"
          aria-label="Editing a past class"
          data-testid="past-edit-banner"
        >
          <div class="past-edit-banner__row">
            <div class="past-edit-banner__title">
              <span class="past-edit-banner__tag">{awayUnsaved ? 'Unsaved past edit' : 'Editing'}</span>
              <span>
                {formatShortDay(session.date)} · {session.classLabel} · {session.coach}
              </span>
            </div>
            <div class="past-edit-banner__actions">
              {!awayUnsaved && session.undoStack.length > 0 && (
                <button
                  type="button"
                  class="past-edit-banner__undo"
                  data-testid="past-edit-undo"
                  onClick={() => undoLastPastChange()}
                >
                  Undo last
                </button>
              )}
              {!awayUnsaved && (
                <button
                  type="button"
                  class="past-edit-banner__done"
                  disabled={!canFinish}
                  data-testid="past-edit-done"
                  onClick={() => openFinishPastEdit()}
                >
                  Done editing · Lock class
                </button>
              )}
            </div>
          </div>

          <div class="past-edit-banner__meta">
            {hasError ? (
              <button
                type="button"
                class="past-edit-banner__retry"
                data-testid="past-edit-retry"
                onClick={() => retryPastEditFailure(sync.failed[0]?.rowId)}
              >
                {failedLabel}
              </button>
            ) : sync.pendingCount > 0 ? (
              <span class="past-edit-banner__status" role="status" data-testid="past-edit-status">
                {sync.offline
                  ? `Offline · ${sync.pendingCount} ${sync.pendingCount === 1 ? 'change' : 'changes'} saved on this iPad (will sync when wifi is back)`
                  : sync.retryingCount > 0
                    ? (() => {
                        const secs = sync.nextRetryAt != null ? Math.max(0, Math.ceil((sync.nextRetryAt - now) / 1000)) : 0;
                        const retryPart = sending.value || secs === 0 ? 'Retrying now…' : `Retrying in ${secs} s…`;
                        return `Saving ${sync.pendingCount} ${sync.pendingCount === 1 ? 'change' : 'changes'} · ${retryPart}`;
                      })()
                    : `Saving ${sync.pendingCount} ${sync.pendingCount === 1 ? 'change' : 'changes'}…`}
              </span>
            ) : (
              <span
                class={`past-edit-banner__status ${changes.length > 0 ? 'past-edit-banner__status--saved' : ''}`}
                role="status"
                data-testid="past-edit-status"
              >
                {changes.length > 0 ? `${formatPastEditCount(changes.length)} · All changes saved ✓` : 'No changes yet'}
              </span>
            )}
          </div>

          {idle && !awayUnsaved && (
            <div class="past-edit-idle" role="status" data-testid="past-edit-idle">
              <span>Still editing? Finish or keep going.</span>
              <div class="past-edit-idle__actions">
                <button type="button" class="past-edit-banner__undo" onClick={() => keepEditingPastClass()}>
                  Keep going
                </button>
                <button
                  type="button"
                  class="past-edit-banner__done"
                  disabled={!canFinish}
                  onClick={() => openFinishPastEdit()}
                >
                  Finish & lock
                </button>
              </div>
            </div>
          )}
        </section>
        {pastEditFinishOpen.value && <PastEditSummaryDialog />}
      </>
    );
  }

  // 2. Locked past class view-only bar with clear "Edit this class" action (Step (c)1).
  const cls = activeClass.value;
  if (selectedMode.value === 'past' && loadState.value === 'ready' && cls && rosterMode.value === 'locked') {
    return (
      <div class="past-locked-bar" role="status" data-testid="past-locked-bar">
        <span class="past-locked-bar__text">
          <LockIcon size={16} />
          <span>
            {formatShortDay(selectedDate.value)} · {displayClassLabel(cls.label)} · Completed · view only
          </span>
        </span>
        {/* v1.14.134 (CALAHR 1.14.128 item 7): only in Coach Mode; Student Mode sees the view-only bar */}
        {coachModeOn.value && (
          <button
            type="button"
            class="btn-brand past-locked-bar__btn"
            data-testid="past-edit-start"
            onClick={() => void startPastEdit()}
          >
            <UnlockIcon size={16} /> Edit this class
          </button>
        )}
      </div>
    );
  }

  return null;
}
