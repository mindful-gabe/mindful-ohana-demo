import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError } from './api';
import { Icon } from './icons';
import { config, loadAll } from './store';
import { Logo } from './ui';

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (o: unknown) => void;
          renderButton: (el: HTMLElement, o: unknown) => void;
          prompt: () => void;
        };
      };
    };
  }
}

type Step = 'start' | 'password' | 'pwreset' | 'pwresetsent' | 'pwchecking' | 'pwset' | 'pwgone' | 'phone' | 'code' | 'email' | 'emailcode' | 'invite' | 'invitecode' | 'inviteGone' | 'nomatch' | 'linked' | 'magic';

/** Read and clear a one-time token from the address bar fragment (#invite=… or #ml=…). Fragments never reach servers or logs. */
export function takeFragment(key: string): string | null {
  if (typeof location === 'undefined') return null;
  const m = new RegExp('[#&]' + key + '=([A-Za-z0-9_.-]+)').exec(location.hash);
  if (!m) return null;
  try {
    history.replaceState(null, '', location.pathname + location.search);
  } catch {
    /* old browsers */
  }
  return m[1];
}

export function SignIn() {
  const cfg = config.value;
  const [step, setStep] = useState<Step>('start');
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkName, setLinkName] = useState('');
  const [emailAddr, setEmailAddr] = useState('');
  const [linkSent, setLinkSent] = useState(false);
  const [pwInput, setPwInput] = useState('');
  const [pwToken, setPwToken] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [invite, setInvite] = useState<{
    token: string;
    firstName: string;
    via: 'phone' | 'email';
    sentTo: string;
    ready: boolean;
  } | null>(null);

  // One-time password link (#pw=), one-tap email link (#ml=), or studio invite (#invite=) in the address bar.
  useEffect(() => {
    const fromHash = () => {
      const pw = takeFragment('pw');
      const ml = pw ? null : takeFragment('ml');
      const inv = pw || ml ? null : takeFragment('invite');
      if (pw) {
        setPwToken(pw);
        setPwNew('');
        setPwConfirm('');
        setError(null);
        setStep('pwchecking');
        api
          .passwordResetCheck(pw)
          .then(() => setStep('pwset'))
          .catch((e) => {
            setPwToken('');
            setStep('pwgone');
            setError(e instanceof ApiError ? e.message : 'This password link has expired or was already used.');
          });
      } else if (ml) {
        setStep('magic');
        api
          .emailLink(ml)
          .then(() => loadAll())
          .catch((e) => (setStep('email'), setError(e instanceof ApiError ? e.message : 'That link did not work. Ask for a new code.')));
      } else if (inv) {
        api
          .inviteOpen(inv)
          .then((r) => (setInvite({ token: inv, ...r }), setStep('invite')))
          .catch((e) => (setStep('inviteGone'), setError(e instanceof ApiError ? e.message : 'This invite did not work.')));
      }
    };
    fromHash();
    // The link can also land in a tab that is already open on this page (same-document navigation).
    addEventListener('hashchange', fromHash);
    return () => removeEventListener('hashchange', fromHash);
  }, []);
  const [linkKids, setLinkKids] = useState('');
  const gRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!cfg?.auth.google || !cfg.auth.googleClientId || step !== 'start') return;
    const init = () => {
      if (!window.google || !gRef.current) return;
      window.google.accounts.id.initialize({
        client_id: cfg.auth.googleClientId,
        callback: async (r: { credential: string }) => {
          setBusy(true);
          setError(null);
          try {
            const out = await api.google(r.credential);
            if (!out.ok) setStep('nomatch');
            else await loadAll();
          } catch (e) {
            setError(e instanceof ApiError ? e.message : 'Google sign-in failed.');
          } finally {
            setBusy(false);
          }
        },
      });
      window.google.accounts.id.renderButton(gRef.current, {
        theme: 'outline',
        size: 'large',
        shape: 'pill',
        width: 320,
        text: 'continue_with',
      });
    };
    if (window.google) init();
    else {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = init;
      document.head.appendChild(s);
    }
  }, [cfg, step]);

  async function sendCode(e?: Event) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const r = await api.phoneStart(phone);
      setSentTo(r.sentTo);
      setStep('code');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not send a code.');
    } finally {
      setBusy(false);
    }
  }
  async function verify(e?: Event) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.phoneVerify(phone, code);
      await loadAll();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'That code did not work.');
    } finally {
      setBusy(false);
    }
  }
  async function run(fn: () => Promise<unknown>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : fallback);
    } finally {
      setBusy(false);
    }
  }
  const sendEmail = (e?: Event) => (
    e?.preventDefault(),
    run(async () => {
      const r = await api.emailStart(emailAddr);
      setSentTo(r.sentTo);
      setLinkSent(r.link);
      setCode('');
      setStep('emailcode');
    }, 'Could not send a code.')
  );
  const verifyEmail = (e?: Event) => (
    e?.preventDefault(),
    run(async () => {
      await api.emailVerify(emailAddr, code);
      await loadAll();
    }, 'That code did not work.')
  );
  const loginPassword = (e?: Event) => (
    e?.preventDefault(),
    run(async () => {
      await api.passwordLogin(emailAddr, pwInput);
      setPwInput('');
      await loadAll();
    }, "That email or password didn't match.")
  );
  const requestPasswordLink = (e?: Event) => (
    e?.preventDefault(),
    run(async () => {
      const r = await api.passwordResetStart(emailAddr);
      setSentTo(r.sentTo);
      setStep('pwresetsent');
    }, 'Could not send a password link right now.')
  );
  async function saveNewPassword(e?: Event) {
    e?.preventDefault();
    if (pwNew.length < 10) {
      setError('Use at least 10 characters for your password.');
      return;
    }
    if (pwNew !== pwConfirm) {
      setError("Those two passwords don't match yet.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await api.passwordSet(pwToken, pwNew);
      setPwToken('');
      setPwNew('');
      setPwConfirm('');
      await loadAll();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'bad_link') {
        setPwToken('');
        setStep('pwgone');
      }
      setError(err instanceof ApiError ? err.message : 'Could not save your password.');
    } finally {
      setBusy(false);
    }
  }
  const sendInvite = (e?: Event) => (
    e?.preventDefault(),
    run(async () => {
      const r = await api.inviteStart(invite!.token);
      setSentTo(r.sentTo);
      setLinkSent(r.link);
      setCode('');
      setStep('invitecode');
    }, 'Could not send a code.')
  );
  const verifyInvite = (e?: Event) => (
    e?.preventDefault(),
    run(async () => {
      await api.inviteVerify(invite!.token, code);
      await loadAll();
    }, 'That code did not work.')
  );
  const codeInput = (
    <label class="f-field">
      <span>6-digit code</span>
      <input
        key="code"
        class="f-code"
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        maxLength={6}
        placeholder="••••••"
        value={code}
        onInput={(e) => setCode((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))}
        autoFocus
      />
    </label>
  );

  async function askLink(e: Event) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.linkRequest(linkName, linkKids);
      setStep('linked');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="f-signin">
      <div class="f-signin__hero">
        <Logo size={64} />
        <div class="f-wordmark">Mindful Martial Arts</div>
        <div class="f-tagline">Focus, Discipline, Confidence</div>
      </div>
      <div class="f-signin__card">
        {step === 'start' && (
          <>
            <h1>Aloha! Welcome to {cfg?.studio.appName ?? 'Mindful Ohana'}</h1>
            <p class="f-muted">See your keiki's progress, book make-ups and send requests to the studio — all in one calm place.</p>
            {(cfg?.flags.passwordAuth || cfg?.auth.password) && (
              <>
                <button class="f-btn f-btn--primary" type="button" onClick={() => (setError(null), setPwInput(''), setStep('password'))}>
                  <Icon name="lock" /> Email and password
                </button>
                <button class="f-btn f-btn--soft" type="button" onClick={() => (setError(null), setStep('pwreset'))}>
                  Set or reset my password
                </button>
                <div class="f-or">
                  <span>or</span>
                </div>
              </>
            )}
            {cfg?.auth.google && cfg.auth.googleClientId ? (
              <div class="f-google" ref={gRef} />
            ) : (
              <button class="f-btn f-btn--google" type="button" onClick={() => setError('Google sign-in is being set up. Please use email or your phone number for now.')}>
                <GoogleG /> Continue with Google
              </button>
            )}
            {!(cfg?.flags.passwordAuth || cfg?.auth.password) && (
              <div class="f-or">
                <span>or</span>
              </div>
            )}
            <button class={`f-btn ${cfg?.flags.passwordAuth || cfg?.auth.password ? 'f-btn--soft' : 'f-btn--primary'}`} type="button" onClick={() => (setError(null), setStep('phone'))} disabled={!cfg?.auth.phone}>
              <Icon name="phone" /> Text me a code
            </button>
            {cfg?.auth.email && (
              <button class="f-btn f-btn--soft" type="button" onClick={() => (setError(null), setStep('email'))}>
                <Icon name="mail" /> Email me a code
              </button>
            )}
            <p class="f-fine">Use the email or mobile number the studio has on file for you. No smartphone or Gmail needed: any email address works.</p>
          </>
        )}
        {step === 'password' && (
          <form onSubmit={loginPassword}>
            <h1>Email and password</h1>
            <p class="f-muted">Use the email address the studio has on file for you.</p>
            <label class="f-field">
              <span>Email</span>
              <input
                key="pw-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellcheck={false}
                placeholder="name@example.com"
                value={emailAddr}
                onInput={(e) => setEmailAddr((e.target as HTMLInputElement).value)}
                autoFocus
              />
            </label>
            <label class="f-field">
              <span>Password</span>
              <input
                key="pw-pass"
                type="password"
                autoComplete="current-password"
                placeholder="Your password"
                value={pwInput}
                onInput={(e) => setPwInput((e.target as HTMLInputElement).value)}
              />
            </label>
            <button class="f-btn f-btn--primary" disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailAddr.trim()) || !pwInput}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
            <button class="f-btn f-btn--soft" type="button" onClick={() => (setError(null), setPwInput(''), setStep('pwreset'))}>
              Set or reset my password
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => (setError(null), setPwInput(''), setStep('start'))}>
              Back
            </button>
          </form>
        )}
        {step === 'pwreset' && (
          <form onSubmit={requestPasswordLink}>
            <h1>Set or reset your password</h1>
            <p class="f-muted">Enter the email address the studio has on file for you. We'll send you a one-time link that works for 30 minutes.</p>
            <label class="f-field">
              <span>Email</span>
              <input
                key="pw-reset-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellcheck={false}
                placeholder="name@example.com"
                value={emailAddr}
                onInput={(e) => setEmailAddr((e.target as HTMLInputElement).value)}
                autoFocus
              />
            </label>
            <button class="f-btn f-btn--primary" disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailAddr.trim())}>
              {busy ? 'Sending…' : 'Email my password link'}
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => (setError(null), setStep('start'))}>
              Back
            </button>
          </form>
        )}
        {step === 'pwresetsent' && (
          <>
            <h1>Check your email</h1>
            <p class="f-muted">If {sentTo} is on file with us, a one-time password link is on its way. It works once and expires in 30 minutes — check spam too.</p>
            {cfg?.auth.mockEmail && <p class="f-demo">Demo build: nothing is emailed. The message is in the local dev outbox.</p>}
            <button class="f-btn f-btn--primary" type="button" onClick={() => (setError(null), setStep('password'))}>
              Back to email and password
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => (setError(null), setStep('start'))}>
              All sign-in options
            </button>
          </>
        )}
        {step === 'pwchecking' && (
          <>
            <h1>Checking your link…</h1>
            <p class="f-muted">One moment while we check your password link.</p>
          </>
        )}
        {step === 'pwset' && (
          <form onSubmit={saveNewPassword}>
            <h1>Choose your password</h1>
            <p class="f-muted">Use at least 10 characters. A phrase of a few words is easy to remember and hard to guess.</p>
            <label class="f-field">
              <span>New password</span>
              <input
                key="pw-new"
                type="password"
                autoComplete="new-password"
                minLength={10}
                placeholder="At least 10 characters"
                value={pwNew}
                onInput={(e) => setPwNew((e.target as HTMLInputElement).value)}
                autoFocus
              />
            </label>
            <label class="f-field">
              <span>Confirm password</span>
              <input
                key="pw-confirm"
                type="password"
                autoComplete="new-password"
                minLength={10}
                placeholder="Type it one more time"
                value={pwConfirm}
                onInput={(e) => setPwConfirm((e.target as HTMLInputElement).value)}
              />
            </label>
            <button class="f-btn f-btn--primary" disabled={busy || !pwNew || !pwConfirm}>
              {busy ? 'Saving…' : 'Save password and sign in'}
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => (setError(null), setPwToken(''), setPwNew(''), setPwConfirm(''), setStep('start'))}>
              Back to sign in
            </button>
          </form>
        )}
        {step === 'pwgone' && (
          <>
            <h1>This password link has ended</h1>
            <p class="f-muted">Password links work once and expire after 30 minutes. Ask for a fresh link to set or reset your password.</p>
            <button class="f-btn f-btn--primary" type="button" onClick={() => (setError(null), setStep('pwreset'))}>
              Send a new password link
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => (setError(null), setStep('start'))}>
              Back to sign in
            </button>
          </>
        )}
        {step === 'phone' && (
          <form onSubmit={sendCode}>
            <h1>Your mobile number</h1>
            <p class="f-muted">We'll text you a 6-digit code. Message and data rates may apply.</p>
            <label class="f-field">
              <span>Mobile number</span>
              <input key="phone" type="tel" inputMode="tel" autoComplete="tel" placeholder="(808) 555-0123" value={phone} onInput={(e) => setPhone((e.target as HTMLInputElement).value)} autoFocus />
            </label>
            <button class="f-btn f-btn--primary" disabled={busy || phone.replace(/\D/g, '').length < 10}>
              {busy ? 'Sending…' : 'Send my code'}
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => setStep('start')}>
              Back
            </button>
          </form>
        )}
        {step === 'code' && (
          <form onSubmit={verify}>
            <h1>Enter your code</h1>
            <p class="f-muted">If {sentTo} is on file with us, a code is on its way.</p>
            <label class="f-field">
              <span>6-digit code</span>
              <input
                key="phone-code"
                class="f-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="••••••"
                value={code}
                onInput={(e) => setCode((e.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 6))}
                autoFocus
              />
            </label>
            {cfg?.auth.fakeOtp && <p class="f-demo">Demo build: no text is sent. Use code 246810.</p>}
            <button class="f-btn f-btn--primary" disabled={busy || code.length !== 6}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => setStep('phone')}>
              Use a different number
            </button>
          </form>
        )}
        {step === 'email' && (
          <form onSubmit={sendEmail}>
            <h1>Your email address</h1>
            <p class="f-muted">
              We'll email you a 6-digit code
              {cfg?.auth.emailLink ? ' and a one-tap sign-in link' : ''}. Use the address the studio has for you.
            </p>
            <label class="f-field">
              <span>Email</span>
              <input
                key="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                spellcheck={false}
                placeholder="name@example.com"
                value={emailAddr}
                onInput={(e) => setEmailAddr((e.target as HTMLInputElement).value)}
                autoFocus
              />
            </label>
            <button class="f-btn f-btn--primary" disabled={busy || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(emailAddr.trim())}>
              {busy ? 'Sending…' : 'Email my code'}
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => setStep('start')}>
              Back
            </button>
          </form>
        )}
        {step === 'emailcode' && (
          <form onSubmit={verifyEmail}>
            <h1>Check your email</h1>
            <p class="f-muted">
              If {sentTo} is on file with us, a code is on its way
              {linkSent ? '. You can also tap the link in the email' : ''}. It can take a minute; check spam too.
            </p>
            {codeInput}
            {cfg?.auth.mockEmail && <p class="f-demo">Demo build: nothing is emailed. The message is in the local dev outbox.</p>}
            <button class="f-btn f-btn--primary" disabled={busy || code.length !== 6}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => setStep('email')}>
              Use a different email
            </button>
          </form>
        )}
        {step === 'magic' && (
          <>
            <h1>Signing you in…</h1>
            <p class="f-muted">One moment while we check your link.</p>
          </>
        )}
        {step === 'invite' && invite && (
          <form onSubmit={sendInvite}>
            <h1>Aloha {invite.firstName || 'there'}!</h1>
            <p class="f-muted">
              {cfg?.studio.adminName ?? 'The studio'} set up {cfg?.studio.appName ?? 'Mindful Ohana'} for you. To keep your keiki's info private, we'll send a one-time code to the {invite.via === 'email' ? 'email' : 'mobile number'}{' '}
              we have for you:
            </p>
            <p class="f-sentto">
              <Icon name={invite.via === 'email' ? 'mail' : 'phone'} /> {invite.sentTo}
            </p>
            <button class="f-btn f-btn--primary" disabled={busy || !invite.ready}>
              {busy ? 'Sending…' : invite.via === 'email' ? 'Email my code' : 'Text my code'}
            </button>
            {!invite.ready && <p class="f-fine">Sign-in codes are not switched on yet. Please try again soon.</p>}
            <button class="f-btn f-btn--ghost" type="button" onClick={() => (setInvite(null), setStep('start'))}>
              That's not me / sign in another way
            </button>
          </form>
        )}
        {step === 'invitecode' && invite && (
          <form onSubmit={verifyInvite}>
            <h1>Enter your code</h1>
            <p class="f-muted">
              We sent it to {sentTo}.{linkSent ? ' You can also tap the link in the email.' : ''}
            </p>
            {codeInput}
            {cfg?.auth.fakeOtp && invite.via === 'phone' && <p class="f-demo">Demo build: no text is sent. Use code 246810.</p>}
            {cfg?.auth.mockEmail && invite.via === 'email' && <p class="f-demo">Demo build: nothing is emailed. The message is in the local dev outbox.</p>}
            <button class="f-btn f-btn--primary" disabled={busy || code.length !== 6}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => sendInvite()}>
              Send a new code
            </button>
          </form>
        )}
        {step === 'inviteGone' && (
          <>
            <h1>This link has ended</h1>
            <p class="f-muted">Invite links work once and for 7 days. You can still sign in with your phone or email.</p>
            <button class="f-btn f-btn--primary" type="button" onClick={() => (setError(null), setStep('start'))}>
              Sign in
            </button>
          </>
        )}
        {step === 'nomatch' && (
          <form onSubmit={askLink}>
            <h1>We couldn't find you yet</h1>
            <p class="f-muted">That email isn't on your family's record. Tell us who you are and {cfg?.studio.adminName ?? 'the studio'} will connect you.</p>
            <label class="f-field">
              <span>Your name</span>
              <input value={linkName} onInput={(e) => setLinkName((e.target as HTMLInputElement).value)} />
            </label>
            <label class="f-field">
              <span>Your keiki's names</span>
              <input value={linkKids} onInput={(e) => setLinkKids((e.target as HTMLInputElement).value)} />
            </label>
            <button class="f-btn f-btn--primary" disabled={busy || !linkName.trim()}>
              Ask the studio to connect me
            </button>
            <button class="f-btn f-btn--ghost" type="button" onClick={() => setStep('start')}>
              Try another way
            </button>
          </form>
        )}
        {step === 'linked' && (
          <>
            <h1>Mahalo!</h1>
            <p class="f-muted">
              We got your note. {cfg?.studio.adminName ?? 'The studio'} will connect your account and text you, {cfg?.studio.replyPromise}.
            </p>
            <p class="f-signoff">{cfg?.studio.signOff}</p>
          </>
        )}
        {error && (
          <p class="f-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <p class="f-privacy">
        <Icon name="shield" size={16} /> We only show you your own family. Changes to memberships are always confirmed by a person at the studio.
      </p>
    </div>
  );
}

function GoogleG() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.5l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.8 6C12.3 13.5 17.6 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.5 5.8c4.4-4.1 7.1-10.1 7.1-17.5z" />
      <path fill="#FBBC05" d="M10.4 28.7c-.5-1.4-.8-3-.8-4.7s.3-3.3.8-4.7l-7.8-6C.9 16.6 0 20.2 0 24s.9 7.4 2.6 10.7l7.8-6z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.9 2.3-8.4 2.3-6.4 0-11.7-4-13.6-9.8l-7.8 6C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
