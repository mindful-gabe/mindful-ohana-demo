// Phase 5: first-sign-in welcome walkthrough. Shown once per family while FAMILY_FLAG_INVITES is on.
// Steps: privacy promises → "are these your keiki?" → how we'll reach you → (kids flag) kid accounts → done.
import { useState } from 'preact/hooks';
import { api, ApiError } from './api';
import { Icon } from './icons';
import { acceptConsent, config, me, screen } from './store';
import { Avatar, BeltProgress, Logo, sortedChildren } from './ui';

export function Welcome({ onDone }: { onDone: () => void }) {
  const m = me.value!;
  const cfg = config.value;
  const st = cfg?.studio;
  const kidsOn = !!cfg?.flags.kids;
  const steps = ['privacy', 'kids', 'contact', ...(kidsOn ? ['kidAccounts'] : [])];
  const [i, setI] = useState(0);
  const [missing, setMissing] = useState('');
  const [showMissing, setShowMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = m.guardians[0]?.firstName;
  const kids = sortedChildren(m.children);
  const step = steps[i];

  async function next(extra: { missing?: string } = {}, then?: () => void) {
    setBusy(true);
    setError(null);
    try {
      const last = i === steps.length - 1;
      await api.onboardingStep({ step, ...extra, ...(last ? { done: true } : {}) });
      if (step === 'privacy') acceptConsent();
      if (last) {
        if (then) then();
        onDone();
      } else setI(i + 1);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="f-consent f-welcome">
      <Logo size={44} />
      <ol class="f-steps" aria-label={`Step ${i + 1} of ${steps.length}`}>
        {steps.map((s, j) => <li key={s} class={j < i ? 'is-done' : j === i ? 'is-on' : ''} aria-current={j === i ? 'step' : undefined}><span class="s-sr">Step {j + 1}</span></li>)}
      </ol>
      {step === 'privacy' && (
        <>
          <h1>Aloha{first ? `, ${first}` : ''}! Welcome to Mindful Ohana</h1>
          <ul class="f-consent__list">
            <li><Icon name="shield" /> <span>You'll only ever see your own family: names, photos, classes, belts and attendance.</span></li>
            <li><Icon name="check" /> <span>Pauses, class changes, cancellations and card updates are requests. {st?.adminName} confirms each one with you; nothing in your billing changes on its own.</span></li>
            <li><Icon name="question" /> <span>Every message from us is checked by a coach before it's sent.</span></li>
            <li><Icon name="x" /> <span>We never show phone numbers, birthdays or notes, and you can sign out any time.</span></li>
          </ul>
          <button class="f-btn f-btn--primary" disabled={busy} onClick={() => next()}>Sounds good</button>
        </>
      )}
      {step === 'kids' && (
        <>
          <h1>Are these your keiki?</h1>
          <p class="f-muted">This is who the studio has linked to you.</p>
          <ul class="f-welcome__kids">
            {kids.map((c) => (
              <li key={c.id}>
                <Avatar child={c} size={52} />
                <div>
                  <strong>{c.firstName} {c.lastName}</strong>
                  <BeltProgress rank={c.rank} compact />
                </div>
              </li>
            ))}
            {kids.length === 0 && <li><span class="f-muted">No students are linked yet.</span></li>}
          </ul>
          {showMissing ? (
            <label class="f-field">
              <span>Who's missing or shouldn't be here?</span>
              <textarea rows={3} maxLength={200} value={missing} placeholder="e.g. Keola (age 7) also trains on Saturdays" onInput={(e) => setMissing((e.target as HTMLTextAreaElement).value)} />
            </label>
          ) : (
            <button class="f-link" type="button" onClick={() => setShowMissing(true)}>Someone missing, or not yours?</button>
          )}
          <button class="f-btn f-btn--primary" disabled={busy} onClick={() => next(missing.trim() ? { missing } : {})}>
            {missing.trim() ? `Send to ${st?.adminName ?? 'the studio'} and continue` : 'Yes, that’s us'}
          </button>
        </>
      )}
      {step === 'contact' && (
        <>
          <h1>How we'll reach you</h1>
          <ul class="f-consent__list">
            <li><Icon name={m.via === 'email' ? 'mail' : 'phone'} /> <span>You signed in with {m.via === 'email' ? 'your email' : m.via === 'google' ? 'Google' : 'your phone'}. Next time, use the same way (or any other the studio has on file).</span></li>
            <li><Icon name="question" /> <span>Replies come from the studio, signed by the coach who checked them.{st?.replyPromise && ` You'll hear back, ${st.replyPromise}.`}</span></li>
            <li><Icon name="sparkle" /> <span>On an iPad or iPhone: tap Share, then “Add to Home Screen” to open the app like any other.</span></li>
          </ul>
          <button class="f-btn f-btn--primary" disabled={busy} onClick={() => next()}>{kidsOn ? 'Next' : 'Go to my family'}</button>
        </>
      )}
      {step === 'kidAccounts' && (
        <>
          <h1>Kid accounts (optional)</h1>
          <p class="f-muted">Keiki can have their own app to chat with mat friends you approve. You can read every chat. Many kids have an email but no phone: you can turn on email sign-in for them, and nothing works until you OK it.</p>
          <button class="f-btn f-btn--primary" disabled={busy} onClick={() => next({}, () => (screen.value = { name: 'kids' }))}>Set up kid accounts</button>
          <button class="f-btn f-btn--ghost" disabled={busy} onClick={() => next()}>Maybe later</button>
        </>
      )}
      {error && <p class="f-error" role="alert">{error}</p>}
    </div>
  );
}
