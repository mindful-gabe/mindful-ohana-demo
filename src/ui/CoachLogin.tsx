// v1.14.25 (Gabe 22 Nov 2026, 10:01 + 10:04 AM): the coach login (pick your name, enter YOUR coach passcode: that one passcode signs
// into the app and opens Coach Mode), "Change my passcode" (any coach, at the login and in Coach Mode; current passcode first; any 4
// letters or digits; never a trivial one) and the optional "suggest changing your passcode" (server flag, OFF by default; never
// forced). The Admin PIN stays separate. State: src/state/coachLogin.ts.
import type { FunctionComponent } from 'preact';
import { useState } from 'preact/hooks';
import { changeMyPin, changePinOpen, loginCoaches, pinSuggestion, signInCoach } from '../state/coachLogin';
import { CoachTile } from './CoachFace';
import { PinPad } from './PinPad';

type Coach = { key: string; first: string; title: string };

function CoachPicker({ coaches, onPick, heading, lede, onCancel }: { coaches: Coach[]; onPick: (c: Coach) => void; heading: string; lede: string; onCancel?: () => void }) {
  return (
    <div class="review-pick coach-login" role="dialog" aria-modal="true" aria-label={heading} onClick={(e) => e.stopPropagation()}>
      <h2>{heading}</h2>
      <p class="review-pick__lede">{lede}</p>
      {/* v1.14.133 (Gabe 28 Nov): photo tiles with the name underneath (initials tile when there is no photo), big iPad targets */}
      <div class="coach-tiles" data-testid="coach-tiles">
        {coaches.map((c) => <CoachTile key={c.key} coach={c} onPick={() => onPick(c)} />)}
      </div>
      {onCancel && (
        <button type="button" class="msg-btn msg-btn--ghost" onClick={onCancel}>
          Cancel
        </button>
      )}
    </div>
  );
}

/** The lock screen's coach login (replaces "Enter Studio Passcode" when personal passcodes exist). */
export const CoachLoginPanel: FunctionComponent<{ onStudioUnlock?: () => void }> = ({ onStudioUnlock }) => {
  const [who, setWho] = useState<Coach | null>(null);
  const info = loginCoaches.value;
  if (!info) return null;
  return (
    <div class="coach-login-wrap">
      {!who ? (
        <CoachPicker
          coaches={info.coaches}
          onPick={setWho}
          heading="Who's coaching?"
          lede="Pick your name and enter your own coach passcode. The same passcode opens Coach Mode."
        />
      ) : (
        <PinPad
          title={`${who.first}: your passcode`}
          lede="Your own 4-digit coach passcode."
          checkingLabel="Checking passcode…"
          onSubmit={(pin) => signInCoach(who.key, pin)}
          onCancel={() => setWho(null)}
        />
      )}
      <div class={onStudioUnlock ? 'coach-login__actions coach-login__actions--studio' : 'coach-login__actions'}>
        <button type="button" class="msg-btn msg-btn--ghost" onClick={() => (changePinOpen.value = { coach: who?.key ?? '' })}>
          Change my passcode
        </button>
        {onStudioUnlock && <button type="button" class="msg-btn msg-btn--ghost" onClick={onStudioUnlock}>Use studio passcode</button>}
      </div>
    </div>
  );
};

type Step = 'current' | 'new' | 'confirm' | 'done';
/** "Change my passcode": pick (or preselected) -> current passcode -> new passcode -> new passcode again -> done. Global sheet. */
export function ChangePinSheet() {
  const open = changePinOpen.value;
  const [who, setWho] = useState<Coach | null>(null);
  const forced = open?.forced ?? null;
  const [step, setStep] = useState<Step>('current');
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  // v1.14.34 (Gabe item 7): after a reset the coach already typed the starting PIN at the login: go straight to the new one
  const [forcedFor, setForcedFor] = useState<string | null>(null);
  if (forced && forcedFor !== open!.coach) {
    setForcedFor(open!.coach);
    setCurrent(forced.current);
    setStep('new');
  }
  if (!open) return null;
  const coaches = loginCoaches.value?.coaches ?? [];
  const preset = open.coach ? coaches.find((c) => c.key === open.coach) ?? { key: open.coach, first: open.coach.slice(0, 1).toUpperCase() + open.coach.slice(1), title: '' } : null;
  const person = who ?? preset;
  const close = () => {
    changePinOpen.value = null;
    setWho(null);
    setStep('current');
    setCurrent('');
    setNext('');
    setForcedFor(null);
  };
  return (
    // v1.14.65 (Gemini review 11462): centred over a strong dim, never pinned to the top over the logo and the "Who's coaching?" grid
    <div class="modal-wrap modal-wrap--center scrim--strong" data-testid="change-pin-sheet" style={{ zIndex: 96 }} onClick={close}>
      {!person ? (
        <CoachPicker coaches={coaches} onPick={setWho} heading="Change my PIN" lede="Who are you?" onCancel={close} />
      ) : step === 'done' ? (
        <div class="review-pick" role="dialog" aria-modal="true" aria-label="PIN changed" onClick={(e) => e.stopPropagation()}>
          <h2>PIN changed</h2>
          <p class="review-pick__lede">{person.first}, your new PIN works from now on, for signing in and for Coach Mode.</p>
          <button type="button" class="btn btn--dark" onClick={close}>Done</button>
        </div>
      ) : (
        <div onClick={(e) => e.stopPropagation()}>
          <PinPad
            key={step}
            alpha
            keypad
            title={step === 'current' ? `${person.first}: your current PIN` : step === 'new' ? (forced ? `${person.first}: choose a new PIN` : 'Your new PIN') : 'Your new PIN again'}
            lede={step === 'current' ? 'First your current PIN.' : step === 'new' ? `${forced ? 'The head coach reset your PIN, so choose a new one to continue. ' : ''}Any 4 numbers (not 1234, 1111 or the like).` : 'Type the new PIN once more.'}
            onCancel={close}
            onSubmit={async (pin) => {
              if (step === 'current') {
                setCurrent(pin);
                setStep('new');
                return { ok: true };
              }
              if (step === 'new') {
                setNext(pin);
                setStep('confirm');
                return { ok: true };
              }
              const r = await changeMyPin(person.key, current, next, pin);
              if (r.ok) {
                // v1.14.34: after a forced change, sign straight in with the new PIN (nothing is kept afterwards)
                if (forced) {
                  const key = person.key;
                  close();
                  await signInCoach(key, pin);
                  return { ok: true };
                }
                setStep('done');
                return { ok: true };
              }
              // wrong current passcode -> back to the start; anything else (too simple, clash, mismatch) -> choose again
              if (r.error === 'wrong_current') setStep('current');
              else setStep('new');
              return { ok: false, message: r.message };
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Behind MIMA_SUGGEST_PIN_CHANGE (OFF by default): a gentle, dismissable suggestion. Changing is never forced. */
export function PinSuggestion() {
  const key = pinSuggestion.value;
  if (!key) return null;
  return (
    <div class="modal-wrap scrim--dim" style={{ zIndex: 94 }} onClick={() => (pinSuggestion.value = null)}>
      <div class="review-pick" role="dialog" aria-modal="true" aria-label="Change your passcode?" onClick={(e) => e.stopPropagation()}>
        <h2>Want your own passcode?</h2>
        <p class="review-pick__lede">You're still using your starting passcode. You can pick your own any time (optional).</p>
        <button type="button" class="btn btn--dark" onClick={() => { pinSuggestion.value = null; changePinOpen.value = { coach: key }; }}>
          Change my passcode
        </button>
        <button type="button" class="msg-btn msg-btn--ghost" onClick={() => (pinSuggestion.value = null)}>
          Not now
        </button>
      </div>
    </div>
  );
}
