// v1.12.x (Gabe t267u): "Who are you?" -> your personal 4-digit passcode. Used before sending a parent text, charging a family
// or sending app feedback. Same personal session as the end-of-day review (state/review.ts).
import { CoachTile } from './CoachFace';
import { displayLabel } from '../config/studio';
import { useEffect, useState } from 'preact/hooks';
import { loadCoachPhotos, loginCoachPhotos } from '../state/coachLogin';
import type { Reviewer } from '../api';
import { reviewersInfo, reviewersError, loadReviewers, signInReviewer, activeReviewer, identifyClockOnly } from '../state/review';
import { finishPersonalAsk, personalPinAsk, setClockIdentity } from '../state/personal';
import { PinPad } from './PinPad';

const clockTitle = (a: 'in' | 'out' | 'identify') => (a === 'identify' ? 'Confirm it is you' : `Clock ${a}: pick your name`);

export function PersonalPinSheet() {
  const [who, setWho] = useState<Reviewer | null>(null);
  const ask = personalPinAsk.value;
  // v1.14.137: the coach photos for the tiles (the roster's own photos are used first; this fills the rest on a trusted device)
  useEffect(() => {
    if (ask && !Object.keys(loginCoachPhotos.value).length) void loadCoachPhotos();
  }, [!!ask]);
  if (!ask) return null;
  const list = (reviewersInfo.value?.reviewers ?? []).filter((r) => !ask.coachKey || r.key === ask.coachKey);
  const cancel = () => {
    setWho(null);
    finishPersonalAsk(null);
  };
  return (
    <div class="modal-wrap scrim--dim" style={{ zIndex: 95 }} onClick={cancel}>
      {!who ? (
        <div class="review-pick" role="dialog" aria-modal="true" aria-label={ask.clockAction ? clockTitle(ask.clockAction) : ask.photo ? 'Unlock photo: who are you?' : "Who are you?"} onClick={(e) => e.stopPropagation()}>
          <h2>{ask.clockAction ? clockTitle(ask.clockAction) : ask.phone ? 'Sign in' : ask.photo ? 'Unlock photo: who are you?' : ask.coachMode ? 'Coach Mode: who are you?' : 'Who are you?'}</h2>
          <p class="review-pick__lede">
            {ask.photo
              ? 'Pick your name and enter your own coach passcode. This unlocks the photo for this student only; the iPad stays in Student Mode.'
              : ask.phone
              ? 'Only coaches use the phone app. Pick your name and enter your own passcode once: it opens Coach mode, and your texts, reviews, feedback and clock-ins are recorded as you. Cancel stays in Student mode.'
              : ask.coachMode
                ? 'Pick your name and enter your own coach passcode (the same one you sign in with).'
                : ask.clockAction
                  ? ask.clockAction === 'identify'
                    ? `Pick your name, then enter your own passcode ${ask.why}. It does not sign you in or change Coach Mode.`
                    : `Pick your name, then enter your own passcode. This only clocks you ${ask.clockAction}. It does not sign you in or change who is using the app.`
                  : `Your personal passcode is needed ${ask.why}. The app records that it was you.`}
          </p>
          {reviewersInfo.value === null && reviewersError.value ? (
            // v1.14.100 (CALAHR item 13): a list that could not load says why, with Try again (never "Loading coaches…" forever)
            <div class="review-pick__none" role="alert" data-testid="coach-list-error">
              <p>{reviewersError.value}</p>
              <button type="button" class="msg-btn msg-btn--primary" data-testid="coach-list-retry" onClick={() => void loadReviewers()}>Try again</button>
            </div>
          ) : reviewersInfo.value === null ? (
            <p class="review-pick__none">Loading coaches…</p>
          ) : list.length === 0 ? (
            <p class="review-pick__none">No personal coach passcodes are set up yet. The head coach adds them in Admin › passcodes › Coach passcodes.</p>
          ) : (
            // v1.14.137 (Gabe's priority): photo tiles, like the lock screen (initials when there is no photo)
            <div class="coach-tiles" data-testid="coach-tiles">
              {list.map((r) => <CoachTile key={r.key} coach={r} onPick={() => setWho(r)} />)}
            </div>
          )}
          <button class="msg-btn msg-btn--ghost" onClick={cancel}>
            Cancel
          </button>
        </div>
      ) : (
        <div onClick={(e) => e.stopPropagation()}>
          <PinPad alpha
            keypad={!!ask.coachMode}
            // v1.14.66 (Gemini 1.14.65): 'identify' (correct a time, open a clock notification) reads as plain words, never "clock identify"
            title={ask.clockAction === 'identify' ? `${displayLabel(who.label)}: confirm it is you` : ask.clockAction ? `${displayLabel(who.label)}: confirm to clock ${ask.clockAction}` : `${displayLabel(who.label)}: your passcode`}
            lede={ask.clockAction === 'identify' ? 'Your own passcode, just to confirm it is you. It does not sign you in or change Coach Mode.' : ask.clockAction ? `Your own passcode, just to confirm it is you. It only clocks you ${ask.clockAction}.` : 'Your personal passcode (not the studio passcode or the shared coach passcode).'}
            onSubmit={async (pin) => {
              // v1.14.64 / v1.14.65 (MIMA_CLOCK_V2 is ON in LIVE): EVERY clock action (clock in,
              // clock out, correcting a time, opening a clock notification) only proves who it is. It never signs in and never turns
              // Coach Mode on or off (signInReviewer would run the iPad's Coach Mode sign-in hook).
              if (ask.clockAction) {
                const c = await identifyClockOnly(who.key, pin, ask.clockAction);
                if (c.ok && c.person) {
                  setWho(null);
                  setClockIdentity(c.person);
                  finishPersonalAsk(c.person.coach);
                }
                return c;
              }
              const r = await signInReviewer(who.key, pin, ask.clockAction);
              if (r.ok) {
                setWho(null);
                finishPersonalAsk(activeReviewer.value);
              }
              return r;
            }}
            onCancel={() => setWho(null)}
          />
        </div>
      )}
    </div>
  );
}
