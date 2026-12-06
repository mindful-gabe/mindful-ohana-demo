// Mindful Ohana — First-run guardian welcome (FAMILY_FLAG_WELCOME, ON in TEST, OFF in LIVE).
// Renders nothing and makes zero network requests when config.flags.welcome is off.
// Shows a calm first-run welcome card on Home (until completed or dismissed), a 3-step guided tour Sheet,
// and a replay entry on the Family tab. Strictly read-only over Airtable; zero sends; iPadOS 15 Safari safe.
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type PublicConfig, type WelcomeState, type WelcomeStepId } from './api';
import { memberSince } from './domain';
import { reachSentence } from './FamilyHome';
import { Icon } from './icons';
import { config, home, me, showToast } from './store';
import { Avatar, BeltProgress, Sheet, sortedChildren } from './ui';

export interface WelcomeFeatureItem {
  key: string;
  icon: string;
  title: string;
  detail: string;
}

const STEPS: WelcomeStepId[] = ['keiki', 'tour', 'privacy'];

const welcomeCache = signal<{ familyId: string; state: WelcomeState } | null>(null);

export function resetWelcomeCache() {
  welcomeCache.value = null;
}

/**
 * Apply a welcome state from the server unless it is older than the one already shown (pre-merge review, High:
 * step posts are not awaited, so a late step reply could replace the newer "completed" reply and re-show the banner).
 * The server bumps `rev` on every saved update, so the highest rev is always the newest saved state.
 */
export function applyWelcomeState(familyId: string, state: WelcomeState): boolean {
  const current = welcomeCache.value;
  if (current && current.familyId === familyId && (current.state.rev ?? 0) > (state.rev ?? 0)) return false;
  welcomeCache.value = { familyId, state };
  return true;
}

export function signInViaLabel(via: string): string {
  if (via === 'password') return 'email and password';
  if (via === 'google') return 'Google';
  if (via === 'email') return 'your email';
  if (via === 'phone') return 'your phone';
  return 'your account';
}

/** Build the tour feature list dynamically so only features that are actually enabled are promised. */
export function welcomeTourFeatures(flags: PublicConfig['flags'] | undefined, adminName = 'Renee'): WelcomeFeatureItem[] {
  const f = flags || ({} as PublicConfig['flags']);
  const items: WelcomeFeatureItem[] = [
    {
      key: 'keiki',
      icon: 'user',
      title: 'My keiki',
      detail: 'Tap any child on Home to see their belt progress, tenure, and classes.',
    },
  ];
  if (f.familyHome) {
    items.push({
      key: 'week',
      icon: 'calendar',
      title: 'This week',
      detail: 'Your next 7 days of classes in Hawaii time (HST), with studio closures skipped automatically.',
    });
  }
  if (f.childSchedule || f.studioCalendar) {
    items.push({
      key: 'schedule',
      icon: 'clock',
      title: 'Schedule & studio calendar',
      detail: 'Weekly classes, the next 4 weeks per child, and upcoming studio events and closures.',
    });
  }
  if (f.beltJourney) {
    items.push({
      key: 'belt',
      icon: 'sparkle',
      title: 'Belt & promotion journey',
      detail: 'Belt history, 60-day attendance readiness, and upcoming belt test dates.',
    });
  }
  if (f.attendanceHistory) {
    items.push({
      key: 'attendance',
      icon: 'check',
      title: 'Attendance history',
      detail: "Day-by-day attendance. Sessions where attendance wasn't taken never count against your percentage.",
    });
  }
  if (f.showBilling) {
    items.push({
      key: 'billing',
      icon: 'card_update',
      title: 'Membership & billing',
      detail: 'A read-only summary of memberships you pay for on the Family tab. Nothing ever charges or changes here.',
    });
  }
  if (f.messages) {
    items.push({
      key: 'messages',
      icon: 'question',
      title: 'Messages with the studio',
      detail: 'Send a note anytime and read coach-reviewed replies right here in the app.',
    });
  }
  if (f.calendarFeed || f.calendarExport) {
    items.push({
      key: 'calendar',
      icon: 'calendar',
      title: 'Add classes to your calendar',
      detail: 'Subscribe with a private calendar link or download this week in Apple or Google Calendar.',
    });
  }
  if (f.requests) {
    items.push({
      key: 'requests',
      icon: 'list',
      title: 'Requests',
      detail: `Ask for make-ups, pauses, or class changes — ${adminName} confirms every billing change with you first.`,
    });
  }
  return items;
}

/** Home tab: calm first-run welcome banner shown only while welcome status is 'pending'. */
export function WelcomeCard() {
  const enabled = !!config.value?.flags.welcome;
  const m = me.value;
  const familyId = m?.familyId || '';
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled || !familyId) return;
    if (welcomeCache.value && welcomeCache.value.familyId === familyId) return;
    let alive = true;
    api
      .welcome()
      .then((state) => {
        if (alive) applyWelcomeState(familyId, state);
      })
      .catch(() => {
        /* stay quiet if offline or unavailable */
      });
    return () => {
      alive = false;
    };
  }, [enabled, familyId]);

  if (!enabled || !m) return null;
  const cached = welcomeCache.value && welcomeCache.value.familyId === familyId ? welcomeCache.value.state : null;
  if (!cached || cached.status !== 'pending') return null;

  const first = m.guardians[0]?.firstName;
  const appName = config.value?.studio.appName || 'Mindful Ohana';

  async function dismiss() {
    setBusy(true);
    try {
      const next = await api.welcomeUpdate({ action: 'dismiss' });
      applyWelcomeState(familyId, next);
      showToast('Welcome dismissed. You can open the tour anytime on the Family tab.');
    } catch (e) {
      showToast(e instanceof ApiError ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <section class="f-card f-welcome-card" aria-labelledby="f-welcome-card-h">
        <div class="f-welcome-card__top">
          <span class="f-pill f-pill--blue">First visit</span>
          <h2 id="f-welcome-card-h">
            Welcome to {appName}
            {first ? `, ${first}` : ''}!
          </h2>
          <p class="f-muted">
            Everything for your keiki in one calm place — classes, attendance, belts, and updates from the studio.
          </p>
        </div>
        <div class="f-welcome-card__actions">
          <button class="f-btn f-btn--primary" type="button" disabled={busy} onClick={() => setOpen(true)}>
            Take the 1-minute tour
          </button>
          <button class="f-btn f-btn--soft" type="button" disabled={busy} onClick={dismiss}>
            Dismiss
          </button>
        </div>
      </section>
      {open && (
        <WelcomeTourSheet
          familyId={familyId}
          replay={false}
          onClose={() => setOpen(false)}
          onUpdated={(state) => {
            applyWelcomeState(familyId, state);
          }}
        />
      )}
    </>
  );
}

/** Family tab: replay entry so guardians can review the welcome tour & Add to Home Screen tip anytime. */
export function WelcomeGuideCard() {
  const enabled = !!config.value?.flags.welcome;
  const m = me.value;
  const [open, setOpen] = useState(false);

  if (!enabled || !m) return null;
  const appName = config.value?.studio.appName || 'Mindful Ohana';

  function openReplay() {
    setOpen(true);
    api
      .welcomeUpdate({ action: 'replay' })
      .then((state) => {
        applyWelcomeState(m!.familyId, state);
      })
      .catch(() => {
        /* replay tracking is best-effort */
      });
  }

  return (
    <>
      <section class="f-card f-welcome-guide" aria-labelledby="f-welcome-guide-h">
        <h2 id="f-welcome-guide-h">Welcome guide</h2>
        <p class="f-muted">
          New to {appName}, or want the Add to Home Screen tip again?
        </p>
        <button class="f-row" type="button" onClick={openReplay}>
          <span>Open the welcome tour</span>
          <Icon name="chevron" />
        </button>
      </section>
      {open && (
        <WelcomeTourSheet
          familyId={m.familyId}
          replay={true}
          onClose={() => setOpen(false)}
          onUpdated={(state) => {
            applyWelcomeState(m.familyId, state);
          }}
        />
      )}
    </>
  );
}

function WelcomeTourSheet({
  familyId,
  replay,
  onClose,
  onUpdated,
}: {
  familyId: string;
  replay: boolean;
  onClose: () => void;
  onUpdated: (state: WelcomeState) => void;
}) {
  const m = me.value!;
  const cfg = config.value;
  const st = cfg?.studio;
  const adminName = st?.adminName || 'Renee';
  const appName = st?.appName || 'Mindful Ohana';
  const kids = sortedChildren(m.children);
  const features = welcomeTourFeatures(cfg?.flags, adminName);
  const reach = home.value?.reach || null;

  const [idx, setIdx] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const step = STEPS[idx];

  function recordStep(s: WelcomeStepId) {
    api
      .welcomeUpdate({ action: 'step', step: s })
      .then(onUpdated)
      .catch(() => {
        /* non-blocking */
      });
  }

  function goNext() {
    setError(null);
    recordStep(step);
    if (idx < STEPS.length - 1) setIdx(idx + 1);
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      const next = await api.welcomeUpdate({ action: 'complete', step: 'privacy' });
      onUpdated(next);
      onClose();
      showToast(replay ? 'Welcome guide closed.' : `Welcome to ${appName}! You can open this guide anytime on the Family tab.`);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  async function skip() {
    if (replay) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const next = await api.welcomeUpdate({ action: 'dismiss' });
      onUpdated(next);
      onClose();
      showToast('Welcome dismissed. You can open the tour anytime on the Family tab.');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  }

  const stepTitle =
    step === 'keiki'
      ? `Welcome to ${appName}`
      : step === 'tour'
        ? 'What you can see here'
        : 'Privacy & tips';

  return (
    <Sheet
      title={stepTitle}
      onClose={onClose}
      footer={
        <div class="f-wtour__foot" data-family={familyId ? 'ok' : ''}>
          {idx > 0 ? (
            <button class="f-btn f-btn--soft" type="button" disabled={busy} onClick={() => setIdx(idx - 1)}>
              Back
            </button>
          ) : (
            <button class="f-btn f-btn--soft" type="button" disabled={busy} onClick={skip}>
              {replay ? 'Close' : 'Skip for now'}
            </button>
          )}
          {idx < STEPS.length - 1 ? (
            <button class="f-btn f-btn--primary" type="button" disabled={busy} onClick={goNext}>
              Next
            </button>
          ) : (
            <button class="f-btn f-btn--primary" type="button" disabled={busy} onClick={finish}>
              {replay ? 'Done' : 'All set'}
            </button>
          )}
        </div>
      }
    >
      <div class="f-wtour">
        <ol class="f-steps" aria-label={`Step ${idx + 1} of ${STEPS.length}`}>
          {STEPS.map((s, j) => (
            <li key={s} class={j < idx ? 'is-done' : j === idx ? 'is-on' : ''} aria-current={j === idx ? 'step' : undefined}>
              <span class="s-sr">Step {j + 1}</span>
            </li>
          ))}
        </ol>

        {step === 'keiki' && (
          <div class="f-wtour__panel">
            <h3>Your keiki at {st?.name || 'Mindful Martial Arts'}</h3>
            <p class="f-muted">This is who is linked to your account. You&apos;ll only ever see your own family.</p>
            <ul class="f-welcome__kids">
              {kids.map((c) => {
                const since = memberSince(c.firstDay, m.today);
                const classCount = c.enrollments.length;
                return (
                  <li key={c.id} class="f-wtour__kid">
                    <Avatar child={c} size={52} />
                    <div class="f-wtour__kid-info">
                      <strong>
                        {c.firstName} {c.lastName}
                      </strong>
                      <small>{since || 'Welcome to the ohana'}</small>
                      <BeltProgress rank={c.rank} compact />
                      <small>
                        {classCount === 0
                          ? 'No regular class booked yet'
                          : `${classCount} weekly class${classCount === 1 ? '' : 'es'}`}
                      </small>
                    </div>
                  </li>
                );
              })}
              {kids.length === 0 && (
                <li>
                  <span class="f-muted">No students are linked to your account yet. Ask {adminName} or a coach at the studio to connect your keiki.</span>
                </li>
              )}
            </ul>
            <p class="f-fine">
              Someone missing or need a detail updated? Ask {adminName} or a coach at the studio
              {cfg?.flags.messages ? ', or send us a note on the Messages tab.' : '.'}
            </p>
          </div>
        )}

        {step === 'tour' && (
          <div class="f-wtour__panel">
            <h3>Everything in one calm place</h3>
            <p class="f-muted">Here&apos;s what is turned on for your family today:</p>
            <ul class="f-wtour__list">
              {features.map((item) => (
                <li key={item.key}>
                  <Icon name={item.icon} size={20} />
                  <div>
                    <strong>{item.title}</strong>
                    <p class="f-muted">{item.detail}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {step === 'privacy' && (
          <div class="f-wtour__panel">
            <h3>Our promises to your family</h3>
            <ul class="f-wtour__list">
              <li>
                <Icon name="shield" size={20} />
                <div>
                  <strong>Only your own family</strong>
                  <p class="f-muted">Other families&apos; children, birthdays, coach notes, and contact details are never shown here.</p>
                </div>
              </li>
              <li>
                <Icon name="lock" size={20} />
                <div>
                  <strong>Signed in with {signInViaLabel(m.via)}</strong>
                  <p class="f-muted">
                    {reach ? reachSentence(reach) : `To update your phone or email, ask ${adminName} or a coach at the studio.`}
                  </p>
                </div>
              </li>
              <li>
                <Icon name="check" size={20} />
                <div>
                  <strong>Private &amp; calm by design</strong>
                  <p class="f-muted">No ads, no trackers, no public feeds, and nothing in your billing changes on its own.</p>
                </div>
              </li>
            </ul>
            <div class="f-welcome__tip">
              <strong>Add to Home Screen (iPhone &amp; iPad):</strong> In Safari, tap the Share button, then tap &ldquo;Add to Home Screen&rdquo; to open {appName} like an app.
            </div>
          </div>
        )}

        {error && (
          <p class="f-error" role="alert">
            {error}
          </p>
        )}
      </div>
    </Sheet>
  );
}
