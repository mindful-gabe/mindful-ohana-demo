// Notification bell + inbox on the main roster (near Hours), and the
// coach-review sheet for a drafted parent text. v1.5.0-dev: this is also the
// coach approval queue for suggested texts (Check in, Trial invite, make-up).
// Drafts only: Approve marks a draft approved on this iPad and never sends.
import {
  KIND_LABEL,
  approveDraft,
  pendingApprovals,
  skipDraft,
  closeReview,
  confirmCard,
  dismissConfirmCard,
  holdMessage,
  inboxBadgeCount,
  inboxItems,
  inboxOpen,
  openReview,
  reviewItem,
  updateDraft,
} from '../state/inbox';
import { ClipboardIcon, CloseIcon } from './icons';
import { v15 } from '../config/v15';
import { showToast } from '../state/store';

export function InboxBell() {
  const count = inboxBadgeCount();
  const open = inboxOpen.value;
  return (
    <button
      type="button"
      class={`staffbar__inbox ${open ? 'staffbar__inbox--open' : ''} ${count ? 'staffbar__inbox--badge' : ''}`}
      onClick={() => (inboxOpen.value = !open)}
      aria-label={count ? `Draft approvals, ${count} waiting` : 'Draft approvals'}
      title="Draft approvals"
    >
      <ClipboardIcon size={15} />
      {count > 0 && (
        <span class="staffbar__inbox-count" aria-hidden="true">
          {count}
        </span>
      )}
    </button>
  );
}

export function InboxPanel() {
  if (!inboxOpen.value) return null;
  const items = inboxItems.value;
  return (
    <>
      <div class="scrim" onClick={() => (inboxOpen.value = false)} />
      <div class="inbox-panel" role="dialog" aria-label="Draft approvals">
        <div class="inbox-panel__head">
          <h2>Draft approvals</h2>
          <button class="icon-btn" onClick={() => (inboxOpen.value = false)} aria-label="Close draft approvals">
            <CloseIcon size={14} />
          </button>
        </div>
        <p class="inbox-panel__lede">
          Approval queue · {pendingApprovals(items).length} waiting. Drafts only: Approve never sends a text in TEST mode.
        </p>
        {items.length === 0 ? (
          <p class="inbox-panel__empty">No drafts here yet. The roster bell lists all open items.</p>
        ) : (
          <ul class="inbox-list">
            {items.map((it) => (
              <li key={it.id}>
                <button
                  type="button"
                  class={`inbox-item inbox-item--${it.status}`}
                  onClick={() => {
                    if (it.status === 'investigating') return;
                    openReview(it.id);
                  }}
                  disabled={it.status === 'investigating'}
                >
                  <b>{it.title}</b>
                  <small>
                    {KIND_LABEL[it.kind]} · {it.studentName}
                    {it.classLabel ? ` · ${it.classLabel}` : ''}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

export function DraftReviewSheet() {
  const item = reviewItem();
  if (!item) return null;
  const whyPresent = item.kind === 'why-present';
  // v1.6.0: Why Present? shows a "Searching…" sheet while its checks run.
  if (item.status === 'investigating') {
    if (!whyPresent) return null;
    return (
      <div class="modal-wrap scrim--dim" onClick={closeReview}>
        <div class="sheet review-sheet" role="dialog" aria-label="Why present? searching" onClick={(e) => e.stopPropagation()}>
          <div class="add-sheet__eyebrow">{KIND_LABEL[item.kind]}</div>
          <h2>{item.studentName}</h2>
          <p class="add-sheet__lede">Searching texts and email about {item.studentName} around this class…</p>
        </div>
      </div>
    );
  }
  const done = item.status === 'approved' || item.status === 'skipped';
  const isMakeup = item.kind === 'message-review';
  // Production (attendance-only) build: no approval queue on this iPad. Copy the draft; nothing is sent.
  const copyOnly = v15.attendanceOnly;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(item.draftText);
      showToast('Draft copied. Nothing was sent.');
    } catch {
      showToast('Could not copy. Select the text and copy it by hand.', 'warn');
    }
  };
  return (
    <div class="modal-wrap scrim--dim" onClick={closeReview}>
      <div class="sheet review-sheet" role="dialog" aria-label="Message ready for review" onClick={(e) => e.stopPropagation()}>
        <div class="review-sheet__head">
          <div>
            <div class="add-sheet__eyebrow">{KIND_LABEL[item.kind]} · {copyOnly ? 'proposed text · draft only' : 'ready for approval'}</div>
            <h2>{item.studentName}</h2>
            <p class="add-sheet__lede">
              {item.classLabel}
              {item.guardianName ? ` · to ${item.guardianName}` : ''}
              {isMakeup ? ' · TEST investigation' : ''}
              {copyOnly
                ? '. Proposed text: edit it, then copy it to send from the studio line after approval. Nothing is sent from the iPad.'
                : `. Edit the draft, then Approve${isMakeup ? ' or Hold' : ' or Skip'}. Drafts only: nothing is sent.`}
            </p>
          </div>
          <button class="icon-btn" onClick={closeReview} aria-label="Close">
            <CloseIcon size={14} />
          </button>
        </div>
        {item.result && (
          <div class="review-findings" aria-label="Investigation findings">
            {item.result.checks.map((c) => (
              <div key={c.id} class={`review-finding review-finding--${c.status}`}>
                <b>{c.label}</b>
                <span>{c.summary}</span>
              </div>
            ))}
          </div>
        )}
        <label class="sr-only" for="makeup-draft">
          Draft parent text
        </label>
        <textarea
          id="makeup-draft"
          class="review-draft"
          rows={10}
          value={item.draftText}
          disabled={done}
          onInput={(e) => updateDraft(item.id, (e.currentTarget as HTMLTextAreaElement).value)}
        />
        {done && item.sentNote && <div class="review-sent">{item.sentNote}</div>}
        <div class="review-actions">
          {copyOnly && (
            <button class="btn btn--dark" onClick={() => void copy()}>
              Copy text
            </button>
          )}
          {!done && !copyOnly && (
            <>
              <button class="btn btn--dark" onClick={() => approveDraft(item.id)}>
                Approve
              </button>
              {isMakeup ? (
                <button class="btn" onClick={() => holdMessage(item.id)}>
                  Hold
                </button>
              ) : (
                <button class="btn" onClick={() => skipDraft(item.id)}>
                  Skip
                </button>
              )}
            </>
          )}
          <button class="btn" onClick={closeReview}>
            {done ? 'Done' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Large centered confirmation — used instead of a toast for enrollment suggestions. */
export function ConfirmCard() {
  const c = confirmCard.value;
  if (!c) return null;
  return (
    <div class="confirm-scrim" role="alertdialog" aria-modal="true" aria-labelledby="confirm-card-title" aria-describedby="confirm-card-body">
      <div class="confirm-card">
        <div class="confirm-card__icon" aria-hidden="true">
          ✓
        </div>
        <h2 id="confirm-card-title">{c.title}</h2>
        <p id="confirm-card-body">{c.body}</p>
        <button class="btn btn--dark confirm-card__ok" onClick={dismissConfirmCard}>
          OK
        </button>
      </div>
    </div>
  );
}
