/** @vitest-environment happy-dom */
// Phase 7 UI against the REAL family handler with the mock email outbox: an email-only grandparent's home,
// "This week" → absence request, How we reach you, email contact prefs, attendance by month, offline banner, focus.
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
import { App } from '../../src/family/App';
import { authed, booted, consented, flow, home, me, online, screen, tab } from '../../src/family/store';

const NOW = Date.parse('2026-11-18T18:30:00Z');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + document.body.textContent?.slice(0, 600));
    await tick(15);
  }
}
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text))!;
const type = (el: HTMLInputElement, v: string) => ((el.value = v), el.dispatchEvent(new Event('input', { bubbles: true })));
const submit = (el: Element) => el.closest('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));

function world(flagOn = true) {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_FLAG_REQUESTS: '1', FAMILY_SESSION_SECRET: 'u'.repeat(40), FAMILY_EMAIL_PROVIDER: 'mock', ...(flagOn ? { FAMILY_FLAG_FAMILY_HOME: '1' } : {}) });
  const mail = createMockEmailSender();
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://family.test', mockSender: mail, now: () => NOW });
  const requests = memoryRequestStore();
  let cookie = '';
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests, email, siteUrl: 'https://family.test', now: () => NOW, onSetCookie: (c: string) => c.startsWith('mima_family=') && (cookie = c.split(';')[0].replace('mima_family=', '')) });
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set('authorization', `Bearer ${cookie}`);
    return h(new Request('https://family.test' + url, { ...init, headers }), { ip: '1.1.1.1' });
  }) as typeof fetch;
  const code = (to: string) => /\b(\d{6})\b/.exec(mail.outbox.filter((m: any) => m.to === to).at(-1)!.subject)![1];
  return { mail, requests, code };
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
  document.body.innerHTML = '<div id="r"></div>';
  render(<App />, document.getElementById('r')!);
}
async function signInMele(w: ReturnType<typeof world>) {
  await until(() => !!byText('button', 'Email me a code'));
  byText('button', 'Email me a code').click();
  await until(() => !!document.querySelector('input[type=email]'));
  const input = document.querySelector<HTMLInputElement>('input[type=email]')!;
  type(input, 'mele.tutu@example.com');
  await tick();
  submit(input);
  await until(() => !!document.querySelector('input[autocomplete=one-time-code]'));
  const ci = document.querySelector<HTMLInputElement>('input[autocomplete=one-time-code]')!;
  type(ci, w.code('mele.tutu@example.com'));
  await tick();
  submit(ci);
  await until(() => !!byText('button', 'Sounds good'));
  byText('button', 'Sounds good').click();
  await until(() => !!document.querySelector('.f-kid'));
}

describe('Phase 7 family home UI', () => {
  it('email-only grandparent: sees replies come by email, This week, and can tell the coach Ema will miss Thursday', async () => {
    const w = world();
    mount();
    await signInMele(w);
    await until(() => !!document.querySelector('.f-week'));
    expect(document.querySelector('.f-reachline')!.textContent).toContain('Replies come by email to m•••@example.com');
    expect(document.body.textContent).not.toContain('mele.tutu@');
    const item = byText('.f-week__item', 'Ema');
    expect(item.getAttribute('aria-label')).toContain('Ema, 4pm Samurai Squad');
    item.click();
    await until(() => !!document.querySelector('.f-sheet'));
    // the tapped date is preselected
    expect(document.querySelector('.f-chip.is-on')!.textContent).toContain('Thu, Nov 19');
    submit(document.querySelector('.f-sheet form')!);
    await until(() => !!document.querySelector('.f-done'));
    const stored = await w.requests.listAll();
    expect(stored[0]).toMatchObject({ type: 'absence', status: 'new', payload: { date: '2026-11-19' } });
    byText('button', 'Done').click();
    await until(() => !!byText('.f-week__item', 'Coach knows: away'));
    expect(w.mail.outbox.filter((m: any) => !/code/i.test(m.subject))).toHaveLength(0); // nothing but the sign-in code was emailed
    render(null, document.getElementById('r')!);
  });

  it('Family tab: How we reach you + email-news choice (a request, nothing auto-applied); focus moves to the new heading', async () => {
    const w = world();
    mount();
    await signInMele(w);
    await until(() => !!home.value);
    byText('.f-tab', 'Family').click();
    await until(() => !!document.querySelector('.f-reach'));
    await tick(20);
    expect(document.activeElement?.tagName).toBe('H1');
    expect(document.querySelector('.f-reach')!.textContent).toContain("You don't have a mobile number with us, so we'll email you at m•••@example.com.");
    byText('.f-row', 'Studio news').click();
    await until(() => !!byText('button', 'Yes, email me studio news'));
    expect(document.body.textContent).not.toContain('Studio news & offers by text');
    byText('button', 'Yes, email me studio news').click();
    await tick();
    submit(document.querySelector('.f-sheet form')!);
    await until(() => !!document.querySelector('.f-done'));
    const stored = await w.requests.listAll();
    expect(stored[0]).toMatchObject({ type: 'contact_prefs', status: 'new', payload: { email: true } });
    render(null, document.getElementById('r')!);
  });

  it('child screen shows attendance by month as a labelled calendar; offline banner appears and retries', async () => {
    const w = world();
    mount();
    await signInMele(w);
    document.querySelector<HTMLElement>('.f-kid')!.click();
    await until(() => !!document.querySelector('.f-month'));
    const caps = [...document.querySelectorAll('.f-month caption')].map((c) => c.textContent);
    expect(caps[0]).toContain('November 2026');
    expect(caps[1]).toContain('October 2026');
    expect(document.querySelector('td[aria-label="Thu, Nov 19: class day"]')).toBeTruthy();
    expect(document.querySelectorAll('.f-month td.is-in').length + document.querySelectorAll('.f-month td.is-out').length).toBeGreaterThan(4);
    online.value = false;
    await until(() => !!document.querySelector('.f-offline'));
    expect(document.querySelector('.f-offline')!.getAttribute('role')).toBe('status');
    byText('.f-offline button', 'Try again').click();
    await until(() => !document.querySelector('.f-offline'));
    render(null, document.getElementById('r')!);
  });

  it('flag off: none of the Phase 7 pieces show and /home is never needed', async () => {
    const w = world(false);
    mount();
    await signInMele(w);
    await tick(60);
    expect(document.querySelector('.f-week, .f-reachline')).toBeNull();
    document.querySelector<HTMLElement>('.f-kid')!.click();
    await until(() => !!byText('h2', 'Attendance'));
    expect(document.querySelector('.f-month')).toBeNull();
    expect(home.value).toBeNull();
    render(null, document.getElementById('r')!);
  });
  it('robustness: with no day-by-day attendance (live Airtable today) the month view says so and the streak shows a dash', async () => {
    world();
    mount();
    await until(() => !!byText('button', 'Text me a code'));
    byText('button', 'Text me a code').click();
    await until(() => !!document.querySelector('input[type=tel]'));
    type(document.querySelector<HTMLInputElement>('input[type=tel]')!, '808 555 0171');
    await tick();
    submit(document.querySelector('input[type=tel]')!);
    await until(() => !!document.querySelector('.f-code'));
    type(document.querySelector<HTMLInputElement>('.f-code')!, '246810');
    await tick();
    submit(document.querySelector('.f-code')!);
    await until(() => !!byText('button', 'Sounds good'));
    byText('button', 'Sounds good').click();
    await until(() => !!document.querySelector('.f-kid'));
    document.querySelector<HTMLElement>('.f-kid')!.click();
    await until(() => !!byText('h2', 'Attendance by month'));
    expect(document.body.textContent).toContain('Day-by-day attendance is coming soon. Pualani has been to 10 classes in the last 60 days.');
    expect(document.querySelector('.f-month, .f-dots')).toBeNull();
    expect(byText('.f-stats div', 'in a row').querySelector('strong')!.textContent).toBe('—');
    render(null, document.getElementById('r')!);
  });
});

