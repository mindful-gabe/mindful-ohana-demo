/** @vitest-environment happy-dom */
// Mindful Ohana email + password sign-in UI tests against the real family handler + mock email outbox.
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
import { createEmailAuth, createMockEmailSender, memoryCodeStore } from '../../server/family/emailAuth.mjs';
// @ts-expect-error plain .mjs server module
import { memoryPasswordStore } from '../../server/family/passwordAuth.mjs';
import { App } from '../../src/family/App';
import { authed, booted, consented, flow, home, me, online, screen, tab } from '../../src/family/store';

const NOW = Date.parse('2026-11-27T18:30:00Z');
const tick = (ms = 25) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + document.body.textContent?.slice(0, 500));
    await tick(15);
  }
}
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text));
const type = (el: HTMLInputElement, v: string) => ((el.value = v), el.dispatchEvent(new Event('input', { bubbles: true })));
const submit = (el: Element) => el.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

function setupWorld(envExtra: Record<string, string> = {}) {
  const cfg = loadFamilyConfig({
    FAMILY_PROFILE: 'test',
    FAMILY_SESSION_SECRET: 'w'.repeat(48),
    FAMILY_EMAIL_PROVIDER: 'mock',
    ...envExtra,
  });
  const mail = createMockEmailSender({ now: () => NOW });
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://ohana.example.invalid', mockSender: mail, now: () => NOW });
  const passwords = memoryPasswordStore();
  let cookie = '';
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(familyFixture('2026-11-27')),
    otp: createFakeOtp(),
    requests: memoryRequestStore(),
    email,
    passwords,
    siteUrl: 'https://ohana.example.invalid',
    now: () => NOW,
    onSetCookie: (c: string) => {
      if (c.startsWith('mima_family=')) cookie = c.split(';')[0].replace('mima_family=', '');
    },
  });
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookie && !headers.has('authorization')) headers.set('authorization', `Bearer ${cookie}`);
    return h(new Request('https://ohana.example.invalid' + url, { ...init, headers }), { ip: '203.0.113.77' });
  }) as typeof fetch;
  return { mail, clearCookie: () => (cookie = '') };
}

function mount() {
  screen.value = { name: 'tab' };
  me.value = null;
  home.value = null;
  flow.value = null;
  authed.value = false;
  booted.value = false;
  consented.value = false;
  online.value = true;
  localStorage.clear();
  tab.value = 'home';
  document.body.innerHTML = '<div id="ohana-pw"></div>';
  render(<App />, document.getElementById('ohana-pw')!);
}

describe('Mindful Ohana email + password UI', () => {
  it('shows Email and password first when flag is on, sets password from #pw link, then signs in with email + password', async () => {
    const w = setupWorld();
    history.replaceState(null, '', '/family');
    mount();

    // 1. "Email and password" is the first button on the sign-in screen, followed by "Set or reset my password" and existing options
    await until(() => !!byText('button', 'Email and password'));
    const buttons = [...document.querySelectorAll<HTMLButtonElement>('.f-signin__card button')].map((b) => b.textContent?.trim() || '');
    expect(buttons[0]).toContain('Email and password');
    expect(buttons[1]).toContain('Set or reset my password');
    expect(buttons.some((t) => t.includes('Text me a code'))).toBe(true);
    expect(buttons.some((t) => t.includes('Email me a code'))).toBe(true);

    // 2. Request a set-password link
    byText('button', 'Set or reset my password')!.click();
    await until(() => !!byText('h1', 'Set or reset your password'));
    const resetEmail = document.querySelector<HTMLInputElement>('input[type=email]')!;
    type(resetEmail, 'leilani.demo@example.com');
    await tick();
    submit(resetEmail);
    await until(() => !!byText('h1', 'Check your email'));
    expect(document.body.textContent).toContain('l•••@example.com');
    expect(w.mail.outbox).toHaveLength(1);

    // 3. Open the emailed #pw=<token> link -> hash is cleared -> set password page appears
    const hash = /(#pw=[A-Za-z0-9_.-]+)/.exec(w.mail.outbox[0].text)![1];
    render(null, document.getElementById('ohana-pw')!);
    history.replaceState(null, '', '/family' + hash);
    mount();
    await until(() => !!byText('h1', 'Choose your password'));
    expect(location.hash).toBe('');

    // Weak / common password shows clear error without burning the link
    const pwInputs = [...document.querySelectorAll<HTMLInputElement>('input[type=password]')];
    type(pwInputs[0], 'password123');
    type(pwInputs[1], 'password123');
    await tick();
    submit(pwInputs[0]);
    await until(() => !!document.querySelector('.f-error'));
    expect(document.querySelector('.f-error')!.textContent).toMatch(/too common/i);

    // Good password saves and signs guardian in
    type(pwInputs[0], 'maui ocean breeze 2026');
    type(pwInputs[1], 'maui ocean breeze 2026');
    await tick();
    submit(pwInputs[0]);
    await until(() => !!byText('button', 'Sounds good'));
    byText('button', 'Sounds good')!.click();
    await until(() => document.querySelectorAll('.f-kid').length === 2);

    // 4. Sign out and sign back in with Email and password
    byText('.f-tab', 'Family')!.click();
    await until(() => !!byText('button', 'Sign out'));
    expect(document.body.textContent).toContain('Signed in with email and password');
    byText('button', 'Sign out')!.click();
    w.clearCookie();
    await until(() => !!byText('button', 'Email and password'));

    byText('button', 'Email and password')!.click();
    await until(() => !!document.querySelector('input[autocomplete=current-password]'));
    const em = document.querySelector<HTMLInputElement>('input[type=email]')!;
    const pw = document.querySelector<HTMLInputElement>('input[type=password]')!;
    type(em, 'leilani.demo@example.com');
    type(pw, 'wrong password attempt');
    await tick();
    submit(pw);
    await until(() => !!document.querySelector('.f-error'));
    expect(document.querySelector('.f-error')!.textContent).toMatch(/didn't match/i);

    type(pw, 'maui ocean breeze 2026');
    await tick();
    submit(pw);
    await until(() => !!byText('.f-tab', 'Home'));
    byText('.f-tab', 'Home')!.click();
    await until(() => document.querySelectorAll('.f-kid').length === 2);

    render(null, document.getElementById('ohana-pw')!);
  });

  it('hides email + password options when FAMILY_FLAG_PASSWORD_AUTH is off, and handles expired/reused links kindly', async () => {
    // Flag off: no password button
    setupWorld({ FAMILY_FLAG_PASSWORD_AUTH: '0' });
    history.replaceState(null, '', '/family');
    mount();
    await until(() => !!byText('button', 'Text me a code'));
    expect(byText('button', 'Email and password')).toBeUndefined();
    expect(byText('button', 'Set or reset my password')).toBeUndefined();
    render(null, document.getElementById('ohana-pw')!);

    // Flag on + tampered #pw= link -> friendly "This password link has ended" screen
    setupWorld();
    history.replaceState(null, '', '/family#pw=pw1.invalid.token');
    mount();
    await until(() => !!byText('h1', 'This password link has ended'));
    expect(location.hash).toBe('');
    expect(byText('button', 'Send a new password link')).toBeTruthy();
    render(null, document.getElementById('ohana-pw')!);
  });
});
