/** @vitest-environment happy-dom */
// Phase 5 UI against the REAL family handler with the mock email outbox: email-only sign-in (code + magic link),
// and a staff invite → code → welcome walkthrough. Nothing leaves the test.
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
import { memoryBoardStore } from '../../server/family/board.mjs';
// @ts-expect-error plain .mjs server module
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { createEmailAuth, createMockEmailSender, memoryCodeStore } from '../../server/family/emailAuth.mjs';
import { App } from '../../src/family/App';
import { authed, booted, consented, me, screen, tab } from '../../src/family/store';

const NOW = Date.parse('2026-11-18T18:30:00Z');
const STAFF = 's'.repeat(40);
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + document.body.textContent?.slice(0, 500));
    await tick(15);
  }
}
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text))!;
const type = (el: HTMLInputElement | HTMLTextAreaElement, v: string) => ((el.value = v), el.dispatchEvent(new Event('input', { bubbles: true })));
const submit = (el: Element) => el.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

function world() {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: 'u'.repeat(40), FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_KIDS: '1', FAMILY_FLAG_INVITES: '1', FAMILY_EMAIL_PROVIDER: 'mock', FAMILY_EMAIL_MAGIC_LINK: '1' });
  const mail = createMockEmailSender();
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://family.test', mockSender: mail, now: () => NOW });
  let cookie = '';
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests: memoryRequestStore(), kids: memoryKidsStore(), board: memoryBoardStore(), email, siteUrl: 'https://family.test', now: () => NOW, onSetCookie: (c: string) => c.startsWith('mima_family=') && (cookie = c.split(';')[0].replace('mima_family=', '')) });
  const call = (method: string, path: string, body?: unknown) => h(new Request('https://family.test' + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${STAFF}` }, body: body ? JSON.stringify(body) : undefined }), { ip: '2.2.2.2' }).then((r: Response) => r.json());
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookie && !headers.has('authorization')) headers.set('authorization', `Bearer ${cookie}`);
    return h(new Request('https://family.test' + url, { ...init, headers }), { ip: '1.1.1.1' });
  }) as typeof fetch;
  const code = (to: string) => /\b(\d{6})\b/.exec(mail.outbox.filter((m: any) => m.to === to).at(-1)!.subject)![1];
  return { mail, call, code };
}
function mount() {
  screen.value = { name: 'tab' };
  me.value = null;
  authed.value = false;
  booted.value = false;
  consented.value = false;
  localStorage.clear();
  tab.value = 'home';
  document.body.innerHTML = '<div id="r"></div>';
  render(<App />, document.getElementById('r')!);
}

describe('Phase 5 family UI: email sign-in and invites', () => {
  it('an email-only guardian signs in with an emailed code (no phone, no Google)', async () => {
    const w = world();
    history.replaceState(null, '', '/family');
    mount();
    await until(() => !!byText('button', 'Email me a code'));
    byText('button', 'Email me a code').click();
    await until(() => !!document.querySelector('input[type=email]'));
    const input = document.querySelector<HTMLInputElement>('input[type=email]')!;
    type(input, 'Mele.Tutu@example.com');
    await tick();
    submit(input);
    await until(() => !!byText('h1', 'Check your email'));
    expect(document.body.textContent).not.toContain('mele.tutu@'); // only the masked address is shown
    const ci = document.querySelector<HTMLInputElement>('input[autocomplete=one-time-code]')!;
    type(ci, w.code('mele.tutu@example.com'));
    await tick();
    submit(ci);
    // invites flag on + onboarding not done → the welcome walkthrough comes first
    await until(() => !!byText('button', 'Sounds good'));
    render(null, document.getElementById('r')!);
  });

  it('the magic link in the email signs in once; the fragment is cleared from the address bar', async () => {
    const w = world();
    await fetch('/family-api/auth/email/start', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'mele.tutu@example.com' }) });
    const link = /(#ml=\S+)/.exec(w.mail.outbox.at(-1)!.text)![1];
    history.replaceState(null, '', '/family' + link);
    mount();
    await until(() => !!byText('button', 'Sounds good'));
    expect(location.hash).toBe('');
    render(null, document.getElementById('r')!);
  });

  it('staff invite → guardian opens the link → emailed code → welcome steps (with a "someone missing" note)', async () => {
    const w = world();
    const inv = await w.call('POST', '/family-api/staff/invites', { contact: 'mele.tutu@example.com', queue: false });
    expect(w.mail.outbox).toHaveLength(0);
    history.replaceState(null, '', '/family' + inv.url.slice(inv.url.indexOf('#')));
    mount();
    await until(() => !!byText('h1', 'Aloha Mele'));
    expect(location.hash).toBe('');
    expect(document.querySelector('.f-sentto')!.textContent).not.toContain('mele.tutu');
    byText('button', 'Email my code').click();
    await until(() => !!byText('h1', 'Enter your code'));
    const ci = document.querySelector<HTMLInputElement>('input[autocomplete=one-time-code]')!;
    type(ci, w.code('mele.tutu@example.com'));
    await tick();
    submit(ci);
    await until(() => !!byText('button', 'Sounds good'));
    byText('button', 'Sounds good').click();
    await until(() => !!byText('button', 'Someone missing'));
    byText('button', 'Someone missing').click();
    await until(() => !!document.querySelector('textarea'));
    type(document.querySelector('textarea')!, 'My nephew Kai also trains on Saturdays');
    await tick();
    byText('.f-btn--primary', '').click();
    await until(() => !!byText('li', 'Add to Home Screen'));
    byText('.f-btn--primary', 'Next').click();
    await until(() => !!byText('button', 'Maybe later'));
    byText('button', 'Maybe later').click();
    await until(() => !document.querySelector('.f-welcome'));
    const reqs = await w.call('GET', '/family-api/staff/requests');
    expect(reqs.requests.some((r: any) => r.type === 'account_link' && r.summary.includes('Welcome check'))).toBe(true);
    const list = await w.call('GET', '/family-api/staff/invites');
    expect(list.invites[0].status).toBe('used');
    render(null, document.getElementById('r')!);
  });
});
