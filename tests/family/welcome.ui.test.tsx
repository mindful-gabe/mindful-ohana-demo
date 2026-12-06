/** @vitest-environment happy-dom */
// Mindful Ohana — First-run guardian welcome UI tests (FAMILY_FLAG_WELCOME).
// Verifies:
// - flag OFF renders nothing and makes zero /family-api/welcome calls
// - flag ON (TEST default) shows the calm first-run card on Home, walks through all 3 steps
//   (own keiki with tenure/belt only, dynamic flag-accurate features, privacy + masked reach + Add to Home Screen),
//   persists completion across remounts, supports Dismiss, and replays from the Family tab.
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { memoryWelcomeStore } from '../../server/family/welcome.mjs';
import { App } from '../../src/family/App';
import { applyWelcomeState, resetWelcomeCache, signInViaLabel, welcomeTourFeatures } from '../../src/family/GuardianWelcome';
import { authed, booted, consented, flow, home, me, online, screen, tab } from '../../src/family/store';

const NOW = Date.parse('2026-11-28T18:30:00Z');
const TODAY = '2026-11-28';
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + document.body.textContent?.slice(0, 600));
    await tick(15);
  }
}
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text));
const type = (el: HTMLInputElement, v: string) => ((el.value = v), el.dispatchEvent(new Event('input', { bubbles: true })));
const submit = (el: Element) => el.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

function mountApp(env: Record<string, string> = {}, { delayStepRepliesMs = 0 } = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: 'w'.repeat(40), ...env });
  const welcome = memoryWelcomeStore();
  let cookie = '';
  const fetchedUrls: string[] = [];
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(familyFixture(TODAY)),
    otp: createFakeOtp({ code: '246810' }),
    requests: memoryRequestStore(),
    welcome,
    now: () => NOW,
    onSetCookie: (c: string) => c.startsWith('mima_family=') && (cookie = c.split(';')[0].replace('mima_family=', '')),
  });
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    fetchedUrls.push(`${init.method || 'GET'} ${url}`);
    const headers = new Headers(init.headers);
    if (cookie) headers.set('authorization', `Bearer ${cookie}`);
    const res = await h(new Request('https://ohana.example.invalid' + url, { ...init, headers }), { ip: '127.0.0.1' });
    // Stale-reply case: the server has saved the step, but its reply reaches the page late (after newer replies).
    if (delayStepRepliesMs && url === '/family-api/welcome' && init.method === 'POST' && String(init.body).includes('"step"') && !String(init.body).includes('"complete"')) {
      await tick(delayStepRepliesMs);
    }
    return res;
  }) as typeof fetch;

  function renderFresh(keepCookie = false) {
    if (!keepCookie) {
      cookie = '';
      localStorage.clear();
      consented.value = false;
    }
    resetWelcomeCache();
    screen.value = { name: 'tab' };
    me.value = null;
    home.value = null;
    flow.value = null;
    authed.value = false;
    booted.value = false;
    online.value = true;
    tab.value = 'home';
    document.body.innerHTML = '<div id="family"></div>';
    render(<App />, document.getElementById('family')!);
  }

  async function signIn(phone = '808 555 0142') {
    await until(() => !!byText('button', 'Text me a code'));
    byText('button', 'Text me a code')!.click();
    await until(() => !!document.querySelector('input[type=tel]'));
    const tel = document.querySelector<HTMLInputElement>('input[type=tel]')!;
    type(tel, phone);
    await tick();
    submit(tel);
    await until(() => !!document.querySelector('.f-code'));
    const codeInput = document.querySelector<HTMLInputElement>('.f-code')!;
    type(codeInput, '246810');
    await tick();
    submit(codeInput);
    await until(() => !!byText('button', 'Sounds good'));
    byText('button', 'Sounds good')!.click();
    await until(() => document.querySelectorAll('.f-kid').length > 0);
  }

  return { fetchedUrls, renderFresh, signIn, unmount: () => render(null, document.getElementById('family')!) };
}

describe('Mindful Ohana first-run guardian welcome UI', () => {
  it('renders nothing and makes zero /family-api/welcome calls when FAMILY_FLAG_WELCOME is OFF', async () => {
    const w = mountApp({ FAMILY_FLAG_WELCOME: '0' });
    w.renderFresh();
    await w.signIn();
    await tick(60);

    expect(document.querySelector('.f-welcome-card')).toBeNull();
    expect(document.body.textContent).not.toContain('Take the 1-minute tour');

    byText('.f-tab', 'Family')!.click();
    await until(() => !!byText('h1', 'Family'));
    expect(document.querySelector('.f-welcome-guide')).toBeNull();
    expect(w.fetchedUrls.filter((u) => u.includes('/welcome'))).toEqual([]);
    w.unmount();
  });

  it('walks through all 3 welcome steps, hides after completion across reload, and replays from the Family tab', async () => {
    const w = mountApp();
    w.renderFresh();
    await w.signIn('808 555 0142');

    await until(() => !!document.querySelector('.f-welcome-card'));
    expect(document.querySelector('.f-welcome-card')!.textContent).toContain('Welcome to Mindful Ohana, Leilani!');

    // Open the 1-minute tour Sheet
    byText('button', 'Take the 1-minute tour')!.click();
    await until(() => !!document.querySelector('.f-sheet'));

    // Step 1: own keiki with photo/initials, belt bar, and SOP "Member since ..." tenure — zero other families
    const step1 = document.querySelector('.f-sheet')!.textContent || '';
    expect(step1).toContain('Kai Meadow');
    expect(step1).toContain('Mia Meadow');
    expect(step1).toContain('Member since 2024 (2 yrs 3 mo)');
    expect(step1).toContain('Member since 2023 (3 yrs 10 mo)');
    expect(step1).not.toMatch(/Other Family|Noa Silva|Ema/);

    // Step 2: dynamic enabled features only (no Requests when requests flag is off)
    byText('.f-sheet button', 'Next')!.click();
    await until(() => !!byText('.f-sheet h2', 'What you can see here'));
    const step2 = document.querySelector('.f-sheet')!.textContent || '';
    expect(step2).toContain('This week');
    expect(step2).toContain('Belt & promotion journey');
    expect(step2).toContain('Messages with the studio');
    expect(step2).not.toContain('Ask for make-ups, pauses, or class changes');

    // Step 3: privacy promises, masked reach (never full phone/email), Add to Home Screen tip
    byText('.f-sheet button', 'Next')!.click();
    await until(() => !!byText('.f-sheet h2', 'Privacy & tips'));
    const step3 = document.querySelector('.f-sheet')!.textContent || '';
    expect(step3).toContain('Only your own family');
    expect(step3).toContain('Signed in with your phone');
    expect(step3).toContain('(•••) •••-0142');
    expect(step3).not.toContain('555-0142');
    expect(step3).not.toContain('leilani.demo@example.com');
    expect(step3).toContain('Add to Home Screen');

    // Finish tour -> persists completed, closes sheet, removes welcome card from Home
    byText('.f-sheet button', 'All set')!.click();
    await until(() => !document.querySelector('.f-sheet'));
    expect(document.querySelector('.f-welcome-card')).toBeNull();

    // Remounting with the same signed-in session stays completed (card does not return)
    w.renderFresh(true);
    await until(() => document.querySelectorAll('.f-kid').length === 2);
    await tick(60);
    expect(document.querySelector('.f-welcome-card')).toBeNull();

    // Family tab lets guardian replay the tour anytime
    byText('.f-tab', 'Family')!.click();
    await until(() => !!document.querySelector('.f-welcome-guide'));
    byText('.f-welcome-guide button', 'Open the welcome tour')!.click();
    await until(() => !!document.querySelector('.f-sheet'));
    expect(document.querySelector('.f-sheet')!.textContent).toContain('Mia Meadow');
    byText('.f-sheet button', 'Close')!.click();
    await until(() => !document.querySelector('.f-sheet'));

    expect(w.fetchedUrls.some((u) => u.startsWith('POST /family-api/welcome'))).toBe(true);
    w.unmount();
  });

  it('dismisses the first-run welcome card in one tap and stays dismissed on reload', async () => {
    const w = mountApp();
    w.renderFresh();
    await w.signIn('808 555 0199'); // Noa's guardian

    await until(() => !!document.querySelector('.f-welcome-card'));
    byText('.f-welcome-card button', 'Dismiss')!.click();
    await until(() => !document.querySelector('.f-welcome-card'));

    // Reload keeps it dismissed
    w.renderFresh(true);
    await until(() => document.querySelectorAll('.f-kid').length === 1);
    await tick(60);
    expect(document.querySelector('.f-welcome-card')).toBeNull();
    w.unmount();
  });

  it('late step replies arriving after "All set" never bring the welcome card back (pre-merge review)', async () => {
    const w = mountApp({}, { delayStepRepliesMs: 250 });
    w.renderFresh();
    await w.signIn('808 555 0142');
    await until(() => !!document.querySelector('.f-welcome-card'));
    byText('button', 'Take the 1-minute tour')!.click();
    await until(() => !!document.querySelector('.f-sheet'));
    byText('.f-sheet button', 'Next')!.click();
    await until(() => !!byText('.f-sheet h2', 'What you can see here'));
    byText('.f-sheet button', 'Next')!.click();
    await until(() => !!byText('.f-sheet h2', 'Privacy & tips'));
    byText('.f-sheet button', 'All set')!.click();
    await until(() => !document.querySelector('.f-sheet'));
    expect(document.querySelector('.f-welcome-card')).toBeNull();
    await tick(400); // both delayed step replies (older revisions, status pending) have now arrived
    expect(document.querySelector('.f-welcome-card')).toBeNull();
    w.renderFresh(true);
    await until(() => document.querySelectorAll('.f-kid').length === 2);
    await tick(60);
    expect(document.querySelector('.f-welcome-card')).toBeNull();
    w.unmount();
  });

  it('applyWelcomeState keeps the newest revision per family', () => {
    resetWelcomeCache();
    const st = (status: 'pending' | 'completed', rev: number) => ({ version: 1, rev, status, completedAt: null, dismissedAt: null, stepsSeen: [], replayCount: 0 });
    expect(applyWelcomeState('fam-a', st('completed', 3))).toBe(true);
    expect(applyWelcomeState('fam-a', st('pending', 2))).toBe(false);
    expect(applyWelcomeState('fam-a', st('completed', 3))).toBe(true);
    expect(applyWelcomeState('fam-b', st('pending', 1))).toBe(true); // another family replaces the cache
    resetWelcomeCache();
  });

  it('helpers label every sign-in method accurately and match enabled flags only', () => {
    expect(signInViaLabel('password')).toBe('email and password');
    expect(signInViaLabel('google')).toBe('Google');
    expect(signInViaLabel('email')).toBe('your email');
    expect(signInViaLabel('phone')).toBe('your phone');

    const minimal = welcomeTourFeatures({ selfServeMakeups: false, selfServeContactPrefs: false, showBilling: false });
    expect(minimal.map((x) => x.key)).toEqual(['keiki']);

    const full = welcomeTourFeatures({
      selfServeMakeups: false,
      selfServeContactPrefs: false,
      showBilling: true,
      familyHome: true,
      childSchedule: true,
      beltJourney: true,
      attendanceHistory: true,
      messages: true,
      calendarFeed: true,
      requests: true,
    });
    expect(full.map((x) => x.key)).toEqual([
      'keiki',
      'week',
      'schedule',
      'belt',
      'attendance',
      'billing',
      'messages',
      'calendar',
      'requests',
    ]);
  });
});
