// v1.8.0 (Gabe, 17 Nov 2026): the Messages window. Bell at the top of the main screen -> every proposed parent
// text. Edit inline or ask AI to change it, then Approve. Drafts only until the Quo API key is added: Approve
// offers Copy text / Open in Quo / Text app, then Mark as sent. Phones show here only (coach mode).
import { CoachTile } from './CoachFace';
import { PersonLine } from './PersonLine';
import { personFace } from '../state/people';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { ComponentChildren, JSX } from 'preact';
import { useFocusTrap } from '../lib/focusTrap';
import { requirePersonalCoach } from '../state/personal';
import { BellIcon } from './icons';
import { STUDIO_TZ, todayInStudioTz } from '../domain/dates';
import { coachModeOn, enterCoachMode } from '../state/rosterMode';
import { rowById, showToast } from '../state/store';
import { normalizeOutcome, OUTCOME_APPROVED, OUTCOME_LABEL, TRIAL_OUTCOMES, type ClassLink } from '../domain/trialTexts';
import {
  aiRewriteMessage,
  approve,
  canApprove,
  classLinks,
  giLink,
  setClassLinks,
  setTrialOtherClass,
  setTrialOutcome,
  runAbsenceChecks,
  unapprove,
  refreshSmsStatus,
  sendingId,
  sendViaApp,
  smsStatus,
  clearDone,
  editText,
  KIND_TITLE,
  parentPromptFor,
  markSent,
  messages,
  messagesOpen,
  pendingCount,
  quoLink,
  skip,
  smsLink,
  undoRewrite,
  reviewApprove,
  reviewSend,
  sendAllApproved,
  approvedByMe,
  askAboutPerson,
  isNoTextCard,
  isAbsenceOrCheckinCard,
  loadRecent,
  primaryGuardian,
  resetClosures,
  reviewOrder,
  setRecipient,
  suggestStatusFromFamily,
  textAnyway,
  notFromToday,
  skipNotFromToday,
  skipBatches,
  undoSkipBatch,
  refreshAbsenceWording,
  type ProposedMessage,
} from '../state/messages';
import { ABSENCE_PLACEHOLDERS, labelledTemplate } from '../domain/absenceTexts';
import { absenceTemplateSaved, builtInAbsenceTemplate, previewAbsence, saveAbsenceTemplate, templateEditorOpen, templateProblems } from '../state/messageTemplate';
import { activeReviewer, endOfDayPrompt, endReview, loadReviewers, reviewersInfo, reviewSignInOpen, signInReviewer } from '../state/review';
import { signatureName, signReviewedText } from '../domain/reviewSignature';
import { PinPad } from './PinPad';
import type { Reviewer } from '../api';
import { studio, displayLabel } from '../config/studio';
import { LF_SLOTS, lfDate, lfKey, lfLoading, lfMinDate, lfRecipients, lfSending, lfSlots, loadLfRecipients, lostFoundOn, lostFoundText, openLostFound, sendLostFound, setLfDate, toggleLfSlot } from '../state/lostFound';
import { dayWord } from '../domain/absenceTexts';
import { ClassEvaluationStep } from './ClassEvaluation';
import { ActionItemDetailSheet, ActionItemsLaterSections, ActionItemsToday, InboxThreadOverlay, UndoCloseBar } from './ActionItems';
import { actionItems, actionItemsOn, loadActionItems, messagesFilter, messagesList } from '../state/actionItems';
import { openItemsBadge } from '../state/openItems';
import { claimsToConfirm, classesToEvaluate, taughtClassIds } from '../state/evaluationStatus';

/** v1.9.0: also used by Office (Today › Texts waiting for a coach). */
export async function openMessages(opts: { filter?: 'admin-inbox' } = {}) {
  if (!coachModeOn.value && !(await enterCoachMode())) return;
  messagesFilter.value = opts.filter ?? null; // v1.14.113: only the Admin sidebar's Inbox opens it filtered
  messagesOpen.value = true;
  resetClosures(); // v1.14 (A4): the studio calendar is read once per review open
  void import('../state/weekAbsences').then((w) => w.queueWeekAbsences()); // v1.14.62 (Gabe item 12): this week's absences lead the review
  void runAbsenceChecks(); // v1.8.5: absent rows that waited for a coach session (v1.14: also re-words drafts for today)
  void refreshSmsStatus();
  void loadReviewers(); // v1.9.0 (§33)
  void import('../state/contactShare').then((c) => c.refreshContactShares()); // v1.14.71: contact-share replies (Quo, read only) + drafts into the queue
  void loadActionItems(true); // v1.14.67 (queue E): Action Items (+ the Admin Inbox for Gabe and Renee) in the same list
}

/** v1.9.0: true once the server says personal-PIN review exists (even with no passcodes set yet). */
const reviewMode = () => reviewersInfo.value !== null;

/**
 * v1.14.6 (Gabe 20 Nov 2026 2:43 PM): Lost & Found is a step of the END-OF-DAY REVIEW, not only the footer button.
 * GDB-25 (Gabe 30 Nov 2026): ONE Lost & Found card (no more one card per guardian). Pick the classes (3 PM, 4 PM, 5 PM: all on by
 * default) and the day (today, HST); it shows how many guardians get it and a preview with the first guardian's name. One Send
 * then sends each guardian a personal copy through the per-item approve + send path (src/state/lostFound.ts sendLostFound).
 */
export function LeftBehindReviewCard({ renderCard }: { renderCard?: (m: ProposedMessage) => JSX.Element; children?: ComponentChildren }) {
  const date = lfDate.value;
  const slots = lfSlots.value;
  const key = lfKey(date, slots);
  // GDB-25 review fix 1: the confirm belongs to the date + classes it was opened for; changing either closes it at once.
  const [confirmKey, setConfirmKey] = useState<string | null>(null);
  const confirming = confirmKey === key;
  useEffect(() => {
    if (lostFoundOn()) void loadLfRecipients(date, slots);
    setConfirmKey(null);
  }, [key]);
  if (!lostFoundOn()) return null;
  const r = lfRecipients.value?.key === key ? lfRecipients.value : null;
  const list = r?.list ?? [];
  const today = todayInStudioTz();
  const dayTexts = messages.value.filter((m) => m.kind === 'lost-found' && m.date === date);
  const isWaiting = (m: ProposedMessage) => m.status === 'proposed' || m.status === 'approved';
  const waiting = dayTexts.filter(isWaiting);
  // GDB-25 review fix 4: Lost & Found copies still waiting from OTHER days are listed here too (they are not in the main list),
  // so anything "Send all I approved" could send is on screen. Lists holding an approved copy open by themselves.
  const otherDays = messages.value.filter((m) => m.kind === 'lost-found' && m.date !== date && isWaiting(m));
  const hasApproved = (l: ProposedMessage[]) => l.some((m) => m.status === 'approved');
  const ready = !!r && !lfLoading.value && !lfSending.value;
  const sent = dayTexts.filter((m) => m.status === 'sent').length;
  const first = list[0];
  const preview = lostFoundText(typeof location !== 'undefined' ? location.origin : '', { guardianFirst: first?.firstName ?? 'Leah', dayword: dayWord(date, today) });
  const canSend = !!reviewersInfo.value?.smsEnabled;
  return (
    <div class="msg-lf msg-lf--one" data-testid="review-left-behind">
      <div class="msg-lf__text">
        <b>Lost &amp; Found</b> Text the families of the classes you pick. Add photos first.
      </div>
      <button type="button" class="msg-btn" onClick={openLostFound}>
        Left-behind items
      </button>
      <div class="msg-lf__pick">
        <div class="msg-lf__slots" role="group" aria-label="Classes">
          {LF_SLOTS.map((s) => (
            <button key={s.id} type="button" role="checkbox" aria-checked={slots.includes(s.id)} class={`msg-pick__opt ${slots.includes(s.id) ? 'is-on' : ''}`} onClick={() => toggleLfSlot(s.id)}>
              {slots.includes(s.id) ? '✓ ' : ''}{s.label}
            </button>
          ))}
        </div>
        <label class="msg-lf__date">
          <span>Day</span>
          <input type="date" value={date} min={lfMinDate(today)} max={today} aria-label="Day" onInput={(e) => { const el = e.target as HTMLInputElement; if (!setLfDate(el.value, today)) el.value = lfDate.value; }} />
        </label>
      </div>
      <div class="msg-lf__count" data-testid="lf-count" aria-live="polite">
        {!slots.length ? 'Pick at least one class.' : lfLoading.value ? 'Finding the families…' : r ? `${list.length} guardian${list.length === 1 ? '' : 's'} (${r.students} student${r.students === 1 ? '' : 's'} who came)${r.noPhone ? ` · ${r.noPhone} with no phone on file` : ''}` : ''}
        {sent > 0 && ` · ${sent} already sent for this day`}
      </div>
      <div class="msg-lf__preview" data-testid="lf-preview">
        <span class="msg-lf__previewlabel">Preview{first ? ` (to ${first.firstName || first.name})` : ''}</span>
        <p>{preview}</p>
      </div>
      {!confirming ? (
        <button type="button" class="msg-btn msg-btn--send" disabled={!list.length || !ready} onClick={() => { setConfirmKey(key); void loadLfRecipients(date, slots); /* fresh attendance before the Yes */ }}>
          {lfSending.value ? 'Sending…' : canSend ? `Send to ${list.length} guardian${list.length === 1 ? '' : 's'}` : `Put ${list.length} text${list.length === 1 ? '' : 's'} up for approval`}
        </button>
      ) : (
        <div class="msg-lf__confirm" role="alertdialog" aria-label="Send Lost & Found texts?">
          <span>{canSend ? `Send a personal Lost & Found text to ${list.length} guardian${list.length === 1 ? '' : 's'}? Each one is approved and signed by you and goes from the studio Quo line.` : `Texting from the app is off here: ${list.length} text${list.length === 1 ? '' : 's'} will wait below for approval (Copy / Mark as sent).`}</span>
          <button type="button" class="msg-btn msg-btn--primary" disabled={!ready || !list.length} onClick={() => (setConfirmKey(null), void sendLostFound())}>{ready ? `Yes, ${canSend ? 'send' : 'add them'}` : 'Updating the list…'}</button>
          <button type="button" class="msg-btn msg-btn--ghost" onClick={() => setConfirmKey(null)}>Cancel</button>
        </div>
      )}
      {waiting.length > 0 && renderCard && (
        <details class="msg-lf__waiting" open={hasApproved(waiting)}>
          <summary>{waiting.length} Lost &amp; Found text{waiting.length === 1 ? '' : 's'} not sent yet for this day</summary>
          {waiting.map((m) => renderCard(m))}
        </details>
      )}
      {otherDays.length > 0 && renderCard && (
        <details class="msg-lf__waiting msg-lf__other" data-testid="lf-other-days" open={hasApproved(otherDays)}>
          <summary>{otherDays.length} Lost &amp; Found text{otherDays.length === 1 ? '' : 's'} waiting from other days</summary>
          {otherDays.map((m) => renderCard(m))}
        </details>
      )}
    </div>
  );
}

/**
 * GDB-25 (Gabe 30 Nov 2026): one tap to clear the old queue. "Skip everything not from today" (studio time, HST) asks first, then
 * marks those texts Skipped (the same change as each card's Skip; nothing is deleted or sent). The batch can be undone, and the
 * last bulk skips are listed (when, how many, which students) on this iPad.
 */
export function BulkSkipBar() {
  const [asking, setAsking] = useState(false);
  const today = todayInStudioTz();
  const stale = notFromToday(messages.value, today);
  const last = skipBatches.value[0];
  const undoable = last ? messages.value.filter((m) => m.bulkSkip?.batch === last.id && m.status === 'skipped').length : 0;
  if (!stale.length && !undoable && !skipBatches.value.length) return null;
  return (
    <div class="msg-bulk" data-testid="bulk-skip">
      {stale.length > 0 && !asking && (
        <button type="button" class="msg-btn msg-bulk__btn" onClick={() => setAsking(true)}>
          Skip everything not from today ({stale.length})
        </button>
      )}
      {asking && (
        <div class="msg-bulk__confirm" role="alertdialog" aria-label="Skip everything not from today?" data-testid="bulk-skip-confirm">
          <span>
            Skip the <b>{stale.length}</b> waiting text{stale.length === 1 ? '' : 's'} from before today ({fmtDate(today)}, Hawaii time)? They are marked Skipped, not deleted, and nothing is sent. You can undo this.
          </span>
          <button type="button" class="msg-btn msg-btn--primary" onClick={() => { const b = skipNotFromToday(today); setAsking(false); if (b) showToast(`Skipped ${b.items.length} text${b.items.length === 1 ? '' : 's'} from before today. Undo is at the top of Messages.`); }}>
            Yes, skip {stale.length}
          </button>
          <button type="button" class="msg-btn msg-btn--ghost" onClick={() => setAsking(false)}>Cancel</button>
        </div>
      )}
      {undoable > 0 && last && (
        <div class="msg-bulk__undo" data-testid="bulk-skip-undo">
          <span>Skipped {undoable} text{undoable === 1 ? '' : 's'} from before today at {fmtTime(last.at)}.</span>
          <button type="button" class="msg-btn" onClick={() => { const n = undoSkipBatch(last.id); showToast(`${n} text${n === 1 ? '' : 's'} back in the queue.`); }}>Undo</button>
        </div>
      )}
      {skipBatches.value.length > 0 && (
        <details class="msg-bulk__log">
          <summary>Bulk skips on this iPad ({skipBatches.value.length})</summary>
          <ul>
            {skipBatches.value.map((b) => {
              // GDB-25 review (optional): any batch can be undone, not only the newest one
              const left = b.id === last?.id ? 0 : messages.value.filter((m) => m.bulkSkip?.batch === b.id && m.status === 'skipped').length;
              return (
                <li key={b.id}>
                  {fmtDate(b.today)} {fmtTime(b.at)}: {b.items.length} skipped ({[...new Set(b.items.map((i) => i.studentName))].slice(0, 6).join(', ')}{b.items.length > 6 ? ', …' : ''})
                  {left > 0 && (
                    <button type="button" class="msg-link msg-bulk__undoold" onClick={() => { const n = undoSkipBatch(b.id); showToast(`${n} text${n === 1 ? '' : 's'} back in the queue.`); }}>
                      Undo ({left})
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}

/** GDB-25: the missed-student default message editor (Coach Mode only). Saved on this iPad; the built-in text is the fallback. */
export function AbsenceTemplateEditor() {
  const open = templateEditorOpen.value;
  const [text, setText] = useState(absenceTemplateSaved.value ?? builtInAbsenceTemplate());
  useEffect(() => {
    if (open) setText(absenceTemplateSaved.value ?? builtInAbsenceTemplate());
  }, [open]);
  const area = useRef<HTMLTextAreaElement>(null);
  if (!open || !coachModeOn.value) return null;
  const problems = templateProblems(text);
  const insertKey = (k: string) => {
    const el = area.current;
    const at = el && typeof el.selectionStart === 'number' ? el.selectionStart : text.length;
    const end = el && typeof el.selectionEnd === 'number' ? el.selectionEnd : at;
    const next = text.slice(0, at) + k + text.slice(end);
    setText(next);
    requestAnimationFrame?.(() => { if (el) { el.focus(); el.selectionStart = el.selectionEnd = at + k.length; } });
  };
  const close = () => (templateEditorOpen.value = false);
  return (
    <div class="modal-wrap scrim--dim" style={{ zIndex: 94 }} onClick={close}>
      <div class="tpl-edit" role="dialog" aria-modal="true" aria-label="Edit default message" onClick={(e) => e.stopPropagation()}>
        <h2>Default missed-student message</h2>
        <p class="tpl-edit__lede">New absence check-ins start from this text. The words in braces are filled in for each family. Tap one to add it where the cursor is.</p>
        <ul class="tpl-edit__keys" data-testid="tpl-keys">
          {ABSENCE_PLACEHOLDERS.map((p) => (
            <li key={p.key}>
              <button type="button" class="tpl-edit__chip" aria-label={`Insert ${p.label} (${p.key})`} onClick={() => insertKey(p.key)}>
                <b>{p.label}</b> <code>{p.key}</code>
              </button>{' '}
              <span class="tpl-edit__what">{p.what}</span>
            </li>
          ))}
        </ul>
        <textarea ref={area} class="msg-card__text" rows={4} value={text} aria-label="Default message" onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
        <div class="tpl-edit__reads" data-testid="tpl-reads">
          <span>Reads as: </span>
          {labelledTemplate(text).map((part, i) => (part.label ? <mark key={i} class="tpl-edit__tag" title={part.text}>{part.label}</mark> : <span key={i}>{part.text}</span>))}
        </div>
        <div class="tpl-edit__preview" data-testid="tpl-preview">
          <span>Preview (made-up names; the sign-off is added when it is sent)</span>
          <p>{problems.length ? '' : previewAbsence(text)}</p>
          <p class="tpl-edit__preview2">{problems.length ? '' : previewAbsence(text, { guardian: 'Joy', kid: { rowId: 'p2', firstName: 'Ana', classLabel: 'Tue 4pm Samurai Squad', pronoun: 'she' } })}</p>
        </div>
        {problems.length > 0 && <div class="sp__error" role="alert">{problems.join(' ')}</div>}
        <p class="tpl-edit__hint">{absenceTemplateSaved.value ? 'Saved on this iPad.' : 'Using the built-in message.'} Saved on this iPad only (like the purchase links). Texts you already edited keep your words.</p>
        <div class="msg-card__actions">
          <button type="button" class="msg-btn msg-btn--primary" disabled={problems.length > 0} onClick={() => { if (saveAbsenceTemplate(text)) { refreshAbsenceWording(); close(); showToast('Default message saved on this iPad. Waiting check-ins you have not edited were updated.'); } }}>Save</button>
          <button type="button" class="msg-btn" onClick={() => setText(builtInAbsenceTemplate())}>Use the built-in text</button>
          <button type="button" class="msg-btn msg-btn--ghost" onClick={close}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

/** v1.9.0: after the day's last class: "N texts are waiting for your review". v1.14.6: also offers left-behind items. */
export function EndOfDayBanner() {
  const p = endOfDayPrompt.value;
  if (!p || messagesOpen.value) return null;
  const n = pendingCount.value;
  const lf = lostFoundOn();
  // v1.14.8: the class evaluation and the students' Move of the Day claims are part of the review too.
  const taught = taughtClassIds(p.date).length;
  const toEval = classesToEvaluate(p.date);
  const claims = claimsToConfirm(p.date);
  if (!n && !lf && !taught && !claims) return null;
  const todo = [
    n ? `${n} proposed text${n === 1 ? '' : 's'} to families` : null,
    toEval ? `${toEval} class${toEval === 1 ? '' : 'es'} to evaluate` : toEval === null && taught ? 'the class evaluation' : null,
    claims ? `${claims} Move of the Day claim${claims === 1 ? '' : 's'} to confirm` : null,
  ].filter(Boolean);
  return (
    <div class="eod-banner" role="status">
      <div class="eod-banner__text" data-testid="eod-text">
        <b>That was the last class today.</b> {todo.length ? `Waiting for a coach: ${todo.join(', ')}.` : 'Time for the end-of-day review.'}
        {lf && ' Anything left behind? Add photos for Lost & Found.'}
      </div>
      {lf && (
        <button class="msg-btn" onClick={() => (openLostFound(), void openMessages())}>
          Left-behind items
        </button>
      )}
      <button
        class="msg-btn msg-btn--primary"
        onClick={async () => {
          endOfDayPrompt.value = null;
          await openMessages();
          if (!activeReviewer.value) reviewSignInOpen.value = true;
        }}
      >
        Start review
      </button>
      <button class="msg-btn msg-btn--ghost" onClick={() => (endOfDayPrompt.value = null)}>
        Later
      </button>
    </div>
  );
}

/** v1.9.0: pick yourself, then enter YOUR personal passcode (not the shared coach passcode). */
export function ReviewSignInSheet() {
  const [who, setWho] = useState<Reviewer | null>(null);
  if (!reviewSignInOpen.value) return null;
  const list = reviewersInfo.value?.reviewers ?? [];
  const close = () => {
    setWho(null);
    reviewSignInOpen.value = false;
  };
  return (
    <div class="modal-wrap scrim--dim" style={{ zIndex: 93 }} onClick={close}>
      {!who ? (
        <div class="review-pick" role="dialog" aria-modal="true" aria-label="Who is reviewing?" onClick={(e) => e.stopPropagation()}>
          <h2>Who is reviewing?</h2>
          <p class="review-pick__lede">Every text you send is signed with your name, e.g. "{studio.voice.reviewedSignatureTemplate.replace('{reviewer}', 'Coach Milo')}", and logged.</p>
          {list.length === 0 ? (
            <p class="review-pick__none">Personal review passcodes aren't set up on this site yet. Until they are, approve a text, then Copy it or Open in Quo, and Mark as sent.</p>
          ) : (
            <div class="coach-tiles" data-testid="coach-tiles">
              {list.map((r) => <CoachTile key={r.key} coach={r} onPick={() => setWho(r)} />)}
            </div>
          )}
          <button class="msg-btn msg-btn--ghost" onClick={close}>
            Cancel
          </button>
        </div>
      ) : (
        <div onClick={(e) => e.stopPropagation()}>
          <PinPad alpha title={`${displayLabel(who.label)}: your passcode`} lede="Your personal review passcode (not the studio passcode or the shared coach passcode)." onSubmit={(pin) => signInReviewer(who.key, pin)} onCancel={() => setWho(null)} />
        </div>
      )}
    </div>
  );
}

function ReviewerBar() {
  const info = reviewersInfo.value;
  if (!info) return null;
  const who = activeReviewer.value;
  const ready = who ? approvedByMe().length : 0;
  if (!who)
    return (
      <div class="review-bar review-bar--off">
        <span>
          <b>End-of-day review.</b> Sign in with your personal passcode to approve and send. Each text needs its own approval.
        </span>
        <button class="msg-btn msg-btn--primary" onClick={() => (reviewSignInOpen.value = true)}>
          Start review
        </button>
      </div>
    );
  return (
    <div class="review-bar">
      <span class="review-bar__who">
        <span class="review-pick__avatar" aria-hidden="true">{who.first.slice(0, 1)}</span>
        <span>
          Reviewing as <b>{displayLabel(who.label)}</b>
          <small>Texts are signed "{studio.voice.reviewedSignatureTemplate.replace('{reviewer}', signatureName(who))}" (a text you rewrite by hand: "{(studio.voice.handEditedSignatureTemplate ?? studio.voice.reviewedSignatureTemplate).replace('{reviewer}', signatureName(who))}")</small>
        </span>
      </span>
      {info.smsEnabled && ready > 0 && (
        <button
          class="msg-btn msg-btn--send"
          onClick={() => {
            if (globalThis.confirm?.(`Send the ${ready} text${ready === 1 ? '' : 's'} you approved? Each one goes from the studio Quo line, signed by ${displayLabel(who.label)}.`)) void sendAllApproved();
          }}
        >
          Send all I approved ({ready})
        </button>
      )}
      <button class="msg-btn msg-btn--ghost" onClick={() => endReview()}>
        Done reviewing
      </button>
    </div>
  );
}

export function MessagesBell() {
  // v1.14.67: one number = texts waiting for review + Action items / Admin Inbox threads in Today that are
  // Critical, High or overdue (loaded in the background: ActionItemsBadgeLoader in App.tsx)
  // v1.14.80 (CALAHR item 1): the one open-items count (src/state/openItems.ts), same as the Notifications bell and the menus
  const n = openItemsBadge.value;
  return (
    <button
      type="button"
      class={`msg-bell ${n ? 'msg-bell--badge' : ''}`}
      onClick={() => void openMessages()}
      aria-label={n ? `Messages, ${n} proposed text${n === 1 ? '' : 's'} to review` : 'Messages'}
      title="Messages"
    >
      <BellIcon size={20} />
      {n > 0 && (
        <span class="msg-bell__count" aria-hidden="true">
          {n}
        </span>
      )}
    </button>
  );
}

function fmtDate(d: string) {
  const [y, m, day] = d.split('-').map(Number);
  return y ? `${m}/${day}` : d;
}

/** v1.8.1: per trial child, the coach picks 1 of 4 outcomes; "different class" also picks the class. */
function TrialOutcomes({ m }: { m: ProposedMessage }) {
  const links = classLinks.value;
  return (
    <div class="trial-out">
      {(m.kids ?? []).map((k) => (
        <div class="trial-out__kid" key={k.rowId}>
          <div class="trial-out__who">
            How did <b>{k.firstName}</b>'s trial go? <span class="trial-out__class">{k.classLabel}</span>
          </div>
          <div class="trial-out__opts" role="radiogroup" aria-label={`How did ${k.firstName}'s trial go?`}>
            {TRIAL_OUTCOMES.map((o) => (
              <button
                key={o}
                type="button"
                role="radio"
                aria-checked={normalizeOutcome(k.outcome) === o}
                class={`trial-out__opt ${normalizeOutcome(k.outcome) === o ? 'is-on' : ''}`}
                onClick={() => setTrialOutcome(m.id, k.rowId, o)}
              >
                {OUTCOME_LABEL[o]}
                {!OUTCOME_APPROVED[o] && <span class="trial-out__tag">Wording proposed</span>}
              </button>
            ))}
          </div>
          {normalizeOutcome(k.outcome) === 'another-trial' && (
            <label class="trial-out__other">
              <span>Different class? (optional)</span>
              <select value={k.otherClassCode ?? ''} onChange={(e) => setTrialOtherClass(m.id, k.rowId, (e.target as HTMLSelectElement).value)}>
                <option value="">Same class again</option>
                {links.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.when || l.code}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      ))}
    </div>
  );
}

function fmtTime(iso: string) {
  const d = new Date(iso);
  return Number.isFinite(d.getTime()) ? d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ }) : '';
}

/** v1.14 (A1): Primary (default) / the other guardian / Both. */
function RecipientPicker({ m }: { m: ProposedMessage }) {
  const gs = m.guardians ?? [];
  if (m.kind !== 'absence-checkin' || m.pairOf || gs.length < 2 || (m.status !== 'proposed' && m.status !== 'approved')) return null;
  const { g: primary } = primaryGuardian(gs);
  const other = gs.find((x) => x !== primary);
  if (!primary || !other) return null;
  const cur = m.recipient ?? 'primary';
  const opt = (k: 'primary' | 'other' | 'both', label: string) => (
    <button type="button" role="radio" aria-checked={cur === k} class={`msg-pick__opt ${cur === k ? 'is-on' : ''}`} onClick={() => setRecipient(m.id, k)}>
      {label}
    </button>
  );
  return (
    <div class="msg-pick" role="radiogroup" aria-label="Send to">
      <span class="msg-pick__label">Send to</span>
      {opt('primary', `${primary.name.split(' ')[0]} (primary)`)}
      {opt('other', other.name.split(' ')[0])}
      {opt('both', 'Both')}
    </div>
  );
}

/** v1.14 (A6): the last 2-3 messages with the family, under the draft. */
function RecentMessages({ m }: { m: ProposedMessage }) {
  const [busy, setBusy] = useState(false);
  if (m.recent?.length) {
    return (
      <details class="msg-recent" open={m.kind === 'family-update'}>
        <summary>Recent messages ({m.recent.length})</summary>
        <ul>
          {m.recent.map((r, i) => (
            <li key={i} class={`msg-recent__${r.direction}`}>
              <b>{r.direction === 'outgoing' ? 'Studio' : 'Family'}</b> <span class="msg-recent__date">{fmtDate(r.date)}</span> {r.text}
            </li>
          ))}
        </ul>
      </details>
    );
  }
  if (!m.rowId || m.status === 'sent' || m.status === 'skipped' || m.recent) return null;
  return (
    <button
      type="button"
      class="msg-btn msg-btn--ghost msg-recent__load"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await loadRecent(m.id);
        setBusy(false);
      }}
    >
      {busy ? 'Reading Quo…' : 'Recent messages'}
    </button>
  );
}

function MessageCard({ m }: { m: ProposedMessage }) {
  const sendOn = smsStatus.value;
  const [ask, setAsk] = useState('');
  const [busy, setBusy] = useState(false);
  const [question, setQuestion] = useState('');
  const [asking, setAsking] = useState(false);
  // v1.14.4 (gap audit A8): the server says whether ANTHROPIC_API_KEY is set; without it Ask AI is shown as "not set up yet".
  const aiOff = sendOn?.ai === false;
  const noText = m.kind === 'absence-known' || m.kind === 'absence-none';
  // v1.14.65: Copy reply / Open in Quo carry the sign-off the family will see: "Aloha, <coach> (drafted
  // with some AI help)" on an AI draft, plain "Aloha, <coach>" once the coach rewrote it by hand. The signer is the coach reviewing
  // (or the one who approved it); with nobody known yet the draft goes as it is.
  const signer = activeReviewer.value ?? (m.approvedByLabel ? { label: m.approvedByLabel, head: /^Head\s+Coach/i.test(m.approvedByLabel) } : null);
  const signed = signer && m.text.trim() ? signReviewedText(m.text, signer, undefined, m.kind, !!m.handEdited) : m.text;
  const signOff = signer && m.text.trim() ? signed.slice(signed.lastIndexOf('\n') + 1) : null;
  const quo = quoLink(m, signed);
  const sms = smsLink(m, signed);
  const done = m.status === 'sent' || m.status === 'skipped';
  // v1.14.68 (Gemini LIVE review MED-3): a reply never leaves without the sign-off and the AI-help note. With nobody known yet,
  // Copy reply / Open in Quo / Text app ask who you are first (your own PIN) and then sign it; cancel = nothing is copied or opened.
  const signedReply = async (): Promise<string | null> => {
    if (signer || !m.text.trim()) return signed;
    const me = await requirePersonalCoach('to sign the reply with your name');
    return me ? signReviewedText(m.text, me.coach, undefined, m.kind, !!m.handEdited) : null;
  };
  const copy = async () => {
    const t = await signedReply();
    if (t === null) return;
    try {
      await navigator.clipboard.writeText(t);
      showToast('Reply copied.');
    } catch {
      showToast('Copy did not work here. Select the text and copy it.', 'warn');
    }
  };
  const openSigned = async (link: (t: string) => string | null) => {
    const t = await signedReply();
    const url = t === null ? null : link(t);
    if (url) globalThis.location.href = url;
  };
  const face = personFace(m.studentId ?? rowById(m.rowId)?.studentId ?? null);
  return (
    <article class={`msg-card msg-card--${m.status}`}>
      {/* v1.14.129 (CALAHR item f): who the text is about, with photo, belt and Member since */}
      {face && <PersonLine size="sm" name={face.name} photos={face.photos} localUrl={face.localUrl} rank={face.rank} startedOn={face.startedOn} />}
      <header class="msg-card__head">
        <span class="msg-card__kind">{KIND_TITLE[m.kind]}</span>
        <span class="msg-card__meta">
          {m.studentName} · {m.classLabel} · {fmtDate(m.date)}
        </span>
        {m.status !== 'proposed' && <span class={`msg-card__status msg-card__status--${m.status}`}>{m.status === 'approved' ? 'Approved' : m.status === 'sent' ? (m.sentVia === 'app' ? `Sent from the app${m.sentAt ? ` · ${fmtTime(m.sentAt)}` : ''}${m.quoStatus === 'queued' ? ' · queued at Quo' : ''}` : 'Marked as sent') : 'Skipped'}</span>}
      </header>
      <div class="msg-card__to">
        {noText || m.kind === 'family-update' ? 'Family: ' : 'To: '}<b>{m.guardianName || 'No guardian on file'}</b>
        {m.guardianPhone ? ` · ${m.guardianPhone}` : ''}
        {m.pairOf ? ' · second text ("Both")' : ''}
      </div>
      <RecipientPicker m={m} />
      {m.reasonChip && <span class="msg-chip">{m.reasonChip}</span>}
      {/* GDB-25 (Gabe): change the default missed-student text right here (Coach Mode only). */}
      {m.kind === 'absence-checkin' && coachModeOn.value && !done && (
        <button type="button" class="msg-link tpl-edit__open" onClick={() => (templateEditorOpen.value = true)}>
          Edit default message
        </button>
      )}
      {m.kids && m.status === 'proposed' && <TrialOutcomes m={m} />}
      {/* v1.12.0 (Gabe t266u): "Need to send a message to parent" cards ask the coach what to say. */}
      {m.kind === 'parent-note' && !done && <div class="msg-card__prompt">{parentPromptFor(m)}</div>}
      {!noText && (m.text || !m.kids) ? (
        <textarea class="msg-card__text" rows={5} value={m.text} disabled={done} readOnly={m.status === 'approved'} onInput={(e) => editText(m.id, (e.target as HTMLTextAreaElement).value)} aria-label={m.kind === 'parent-note' ? parentPromptFor(m) : 'Message text'} placeholder={m.kind === 'parent-note' ? 'Type the message for the parent…' : undefined} />
      ) : null}
      {!noText && signOff && !done ? <p class="msg-card__signoff" data-testid="msg-signoff">Signed: {signOff}</p> : null}
      {!done && m.status === 'proposed' && !!m.text && (
        <div class="msg-card__ai">
          {aiOff && <div class="msg-card__aioff">Ask AI isn't set up on this site yet (the AI key is still pending). Edit the text by hand; nothing else changes.</div>}
          <input
            class="msg-card__ask"
            disabled={aiOff}
            value={ask}
            placeholder="Tell AI how to change it (e.g. shorter, mention Tuesdays)"
            onInput={(e) => setAsk((e.target as HTMLInputElement).value)}
            aria-label="How should AI change the text?"
          />
          <button
            class="msg-btn"
            disabled={aiOff || busy || !ask.trim()}
            onClick={async () => {
              setBusy(true);
              if (await aiRewriteMessage(m.id, ask)) setAsk('');
              setBusy(false);
            }}
          >
            {busy ? 'Rewriting…' : 'Ask AI'}
          </button>
          {m.prevText != null && (
            <button class="msg-btn msg-btn--ghost" onClick={() => undoRewrite(m.id)}>
              Undo
            </button>
          )}
        </div>
      )}
      {/* v1.14 (A8): ask about the person; the answer shows here, never in the text box. Nothing is sent. */}
      {!done && !noText && !!m.rowId && (
        <div class="msg-card__ai msg-card__askai">
          <input class="msg-card__ask" disabled={aiOff} value={question} placeholder={aiOff ? 'Ask AI about this person: not set up yet' : 'Ask AI about this person (e.g. When did Noah last come?)'} onInput={(e) => setQuestion((e.target as HTMLInputElement).value)} aria-label="Question about this person" />
          <button
            class="msg-btn msg-btn--ghost"
            disabled={aiOff || asking || !question.trim()}
            onClick={async () => {
              setAsking(true);
              if (await askAboutPerson(m.id, question)) setQuestion('');
              setAsking(false);
            }}
          >
            {asking ? 'Asking…' : 'Ask'}
          </button>
        </div>
      )}
      {m.aiAnswer && <div class="msg-card__answer">{m.aiAnswer}</div>}
      <div class="msg-card__note">{m.note}</div>
      <RecentMessages m={m} />
      {m.status === 'approved' && m.approvedByLabel && (
        <div class="msg-card__review">
          Approved by <b>{m.approvedByLabel}</b>
          {m.approvedAt ? ` · ${fmtTime(m.approvedAt)}` : ''}
          {m.originalText != null && m.originalText !== m.text ? ' · edited' : ''}
          {activeReviewer.value && m.approvedBy !== activeReviewer.value.key ? ` · only ${m.approvedByLabel} can send it (or change it and approve it yourself)` : ''}
        </div>
      )}
      {m.status === 'approved' && activeReviewer.value && m.approvedBy === activeReviewer.value.key && (
        <details class="msg-card__preview">
          <summary>Will be sent as</summary>
          <pre>{signReviewedText(m.text, activeReviewer.value, undefined, m.kind, !!m.handEdited)}</pre>
        </details>
      )}
      {m.status === 'sent' && m.sentBy && m.sentVia === 'app' && m.finalText && (
        <>
          <div class="msg-card__review">
            Signed and sent by <b>{m.sentBy}</b>
            {m.originalText && m.originalText !== m.text ? ' · edited before sending' : ''}
          </div>
          <details class="msg-card__preview" open>
            <summary>Exactly what the family received</summary>
            <pre>{m.finalText}</pre>
          </details>
        </>
      )}
      <div class="msg-card__actions">
        {m.status === 'proposed' && m.kind === 'absence-known' && (
          <button class="msg-btn msg-btn--ghost" onClick={() => skip(m.id)}>
            Got it
          </button>
        )}
        {m.status === 'proposed' && m.kind === 'absence-none' && (
          <>
            <button class="msg-btn" onClick={() => textAnyway(m.id)}>
              Text anyway
            </button>
            <button class="msg-btn msg-btn--ghost" onClick={() => skip(m.id)}>
              Got it
            </button>
          </>
        )}
        {m.status === 'proposed' && m.kind === 'family-update' && m.family && !/break|pause/i.test(m.enrollmentStatus ?? '') && (
          <button class="msg-btn msg-btn--flag" disabled={m.statusSuggested} onClick={() => void suggestStatusFromFamily(m.id)}>
            {m.statusSuggested ? 'Status suggested ✓' : `Suggest status: ${m.family.kind === 'break' ? 'On break' : 'Cancelling Soon'}`}
          </button>
        )}
        {m.status === 'proposed' && m.kind === 'family-update' && !m.text.trim() && (
          <button class="msg-btn msg-btn--ghost" onClick={() => skip(m.id)}>
            Got it
          </button>
        )}
        {m.status === 'proposed' && !noText && !(m.kind === 'family-update' && !m.text.trim()) && (
          <>
            <button class="msg-btn msg-btn--primary" disabled={!canApprove(m)} onClick={() => (reviewMode() ? reviewApprove(m.id) : approve(m.id))}>
              {reviewMode() && !activeReviewer.value ? 'Approve (sign in)' : 'Approve'}
            </button>
            <button class="msg-btn msg-btn--ghost" onClick={() => skip(m.id)}>
              Skip
            </button>
          </>
        )}
        {m.status === 'approved' && (
          <>
            {!reviewMode() && sendOn?.enabled && quo && (
              <button class="msg-btn msg-btn--send" disabled={sendingId.value !== null} onClick={() => void sendViaApp(m.id)}>
                {sendingId.value === m.id ? 'Sending…' : `Send to ${m.guardianName?.split(' ')[0] || 'guardian'}`}
              </button>
            )}
            {reviewMode() && reviewersInfo.value?.smsEnabled && quo && activeReviewer.value && m.approvedBy === activeReviewer.value.key && (
              <button class="msg-btn msg-btn--send" disabled={sendingId.value !== null} onClick={() => void reviewSend(m.id)}>
                {sendingId.value === m.id ? 'Sending…' : `Send to ${m.guardianName?.split(' ')[0] || 'guardian'}`}
              </button>
            )}
            <button class="msg-btn" data-testid="msg-copy-reply" onClick={() => void copy()}>
              Copy reply
            </button>
            {quo && (
              <a class="msg-btn" data-testid="msg-open-quo" href={quo} onClick={(e) => { if (!signer) { e.preventDefault(); void openSigned((t) => quoLink(m, t)); } }}>
                Open in Quo
              </a>
            )}
            {sms && (
              <a class="msg-btn msg-btn--ghost" href={sms} onClick={(e) => { if (!signer) { e.preventDefault(); void openSigned((t) => smsLink(m, t)); } }}>
                Text app
              </a>
            )}
            <button class="msg-btn msg-btn--ghost" disabled={sendingId.value === m.id} onClick={() => unapprove(m.id)}>
              Change text
            </button>
            <button class={`msg-btn ${sendOn?.enabled ? 'msg-btn--ghost' : 'msg-btn--primary'}`} onClick={() => markSent(m.id)}>
              {sendOn?.enabled ? 'Mark as sent (sent in Quo)' : 'Mark as sent'}
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/**
 * v1.8.1: one Square purchase link per class ID, plus the child gi link (kept on this iPad).
 * v1.14: moved out of the coach's Messages into Office > Messages setup (Admin). Same data.
 */
export function PurchaseLinks() {
  const [rows, setRows] = useState<ClassLink[]>(classLinks.value);
  const [gi, setGi] = useState(giLink.value);
  const edit = (i: number, p: Partial<ClassLink>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  return (
    <details class="msg-links" open>
      <summary>Purchase links for trial texts ({classLinks.value.length} classes)</summary>
      <div class="msg-links__hint">One Square purchase link per class ID (ID_01 = the code at the start of the class name in Airtable). "When" is how the text names the class.</div>
      {rows.map((r, i) => (
        <div class="msg-links__row" key={i}>
          <input class="msg-card__ask msg-links__code" value={r.code} placeholder="ID_03" aria-label="Class ID" onInput={(e) => edit(i, { code: (e.target as HTMLInputElement).value })} />
          <input class="msg-card__ask msg-links__when" value={r.when} placeholder="Tuesdays at 4pm" aria-label="When" onInput={(e) => edit(i, { when: (e.target as HTMLInputElement).value })} />
          <input class="msg-card__ask" type="url" value={r.link} placeholder="https://…" aria-label="Purchase link" onInput={(e) => edit(i, { link: (e.target as HTMLInputElement).value })} />
          <button class="msg-btn msg-btn--ghost" aria-label={`Remove ${r.code || 'row'}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
            Remove
          </button>
        </div>
      ))}
      <label class="msg-links__gi">
        <span>Child gi link</span>
        <input class="msg-card__ask" type="url" value={gi} placeholder="https://…" onInput={(e) => setGi((e.target as HTMLInputElement).value)} />
      </label>
      <div class="msg-card__actions">
        <button class="msg-btn msg-btn--ghost" onClick={() => setRows([...rows, { code: '', when: '', link: '' }])}>
          Add class
        </button>
        <button
          class="msg-btn"
          onClick={() => {
            const bad = rows.find((r) => r.code.trim() && (!r.when.trim() || !r.link.trim()));
            if (bad) {
              showToast(`Fill in "When" and the link for ${bad.code.trim()}, or remove that row.`, 'warn');
              return;
            }
            setClassLinks(rows, gi);
            showToast('Purchase links saved. Trial texts waiting for approval were updated.');
          }}
        >
          Save links
        </button>
      </div>
    </details>
  );
}

export function MessagesSheet() {
  // v1.14.66 (Gemini review): keyboard: focus moves into the sheet, Tab stays inside, Escape closes it, focus goes back after.
  const sheet = useRef<HTMLDivElement>(null);
  useFocusTrap(sheet, messagesOpen.value, () => (messagesOpen.value = false));
  if (!messagesOpen.value) return null;
  const list = messages.value;
  // v1.14 (A7): trials first, then absences; (A5) the cards that need no text go in a collapsed group.
  const live = list.filter((m) => m.status === 'proposed' || m.status === 'approved');
  // GDB-25: Lost & Found texts live inside the ONE Lost & Found card (no card per guardian in the list).
  const open = reviewOrder(live.filter((m) => !isNoTextCard(m) && m.kind !== 'lost-found'));
  const noText = live.filter(isNoTextCard);
  const done = list.filter((m) => m.status === 'sent' || m.status === 'skipped');
  return (
    <>
      <div class="scrim" onClick={() => (messagesOpen.value = false)} />
      <div class="msg-sheet" role="dialog" aria-modal="true" aria-label="Messages" ref={sheet} tabIndex={-1}>
        <header class="msg-sheet__head">
          <h2>Messages</h2>
          <span class="msg-sheet__sub">
            {smsStatus.value?.enabled
              ? `Proposed texts to families. Nothing sends by itself: approve a text, then tap Send (studio Quo line).${smsStatus.value.testOnly ? ' TEST site: only the test number can receive texts.' : ''}`
              : 'Proposed texts to families. Nothing is sent automatically yet: approve, then send from Quo.'}
          </span>
          <button class="msg-btn msg-btn--ghost" onClick={() => (messagesOpen.value = false)}>
            Close
          </button>
        </header>
        <ReviewerBar />
        <div class="msg-sheet__body">
          {/* GDB-25 (Gabe): clear the old queue in one tap (asks first; Skipped, never deleted; Undo + a log). */}
          <BulkSkipBar />
          {/* v1.14.67: ONE list. Today = today's texts (v1.14.65 item D order kept) + Action items due today;
              then Upcoming, Waiting on parent and Closed today, collapsed with counts. */}
          {open.length === 0 && noText.length === 0 && done.length === 0 && actionItemsOn() && actionItems.value && messagesList.value.every((x) => x.count === 0) && (
            <div class="msg-empty" data-testid="messages-all-empty">No messages or action items right now.</div>
          )}
          <h3 class="msg-section__title" data-testid="section-today">Today</h3>
          <div class="msg-texts" aria-label="Texts from today's classes">
          <LeftBehindReviewCard renderCard={(m) => <MessageCard key={m.id} m={m} />} />
          {/* v1.14.65: absence / check-in texts first, ABOVE the class evaluation; the other texts after it. */}
          {open.filter(isAbsenceOrCheckinCard).map((m) => (
            <MessageCard key={m.id} m={m} />
          ))}
          <ClassEvaluationStep />
          {open.length === 0 && <div class="msg-empty">No proposed texts right now.</div>}
          {open.filter((m) => !isAbsenceOrCheckinCard(m)).map((m) => (
            <MessageCard key={m.id} m={m} />
          ))}
          {noText.length > 0 && (
            <details class="msg-done msg-notext">
              <summary>No text needed ({noText.length})</summary>
              {noText.map((m) => (
                <MessageCard key={m.id} m={m} />
              ))}
            </details>
          )}
          {done.length > 0 && (
            <details class="msg-done">
              <summary>
                Sent and skipped ({done.length})
                <button class="msg-btn msg-btn--ghost msg-done__clear" onClick={(e) => (e.preventDefault(), clearDone())}>
                  Clear
                </button>
              </summary>
              {done.map((m) => (
                <MessageCard key={m.id} m={m} />
              ))}
            </details>
          )}
          </div>
          <ActionItemsToday />
          <ActionItemsLaterSections />
          <UndoCloseBar />
        </div>
      </div>
      <ActionItemDetailSheet />
      <InboxThreadOverlay />
      <AbsenceTemplateEditor />
    </>
  );
}
