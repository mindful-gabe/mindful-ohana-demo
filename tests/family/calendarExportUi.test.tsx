/** @vitest-environment happy-dom */
// Phase 10 UI: the calendar button. Based on the Phase 7 harness; Phase 7 UI against the REAL family handler with the mock email outbox: an email-only grandparent's home,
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

function world(cal = true) {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: 'u'.repeat(40), FAMILY_EMAIL_PROVIDER: 'mock', FAMILY_FLAG_FAMILY_HOME: '1', ...(cal ? { FAMILY_FLAG_CALENDAR_EXPORT: '1' } : {}) });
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

describe('Phase 10 calendar export UI', () => {
  it('flag on: the button downloads an .ics of the visible week, nothing is sent', async () => {
    const w = world(true);
    mount();
    await signInMele(w);
    await until(() => !!document.querySelector('.f-week'));
    const blobs: Blob[] = [];
    const orig = URL.createObjectURL;
    URL.createObjectURL = ((b: Blob) => (blobs.push(b), 'blob:test')) as typeof URL.createObjectURL;
    const btn = byText('.f-week__cal button', 'Add this week to my calendar');
    expect(btn).toBeTruthy();
    btn.click();
    await tick();
    URL.createObjectURL = orig;
    expect(blobs).toHaveLength(1);
    expect(blobs[0].type).toContain('text/calendar');
    const text = await blobs[0].text();
    expect(text).toContain('BEGIN:VEVENT');
    expect(text).toContain('Ema');
    expect(text).not.toContain('mele.tutu');
    expect(w.mail.outbox.filter((m: any) => !/code/i.test(m.subject))).toHaveLength(0);
    render(null, document.getElementById('r')!);
  });
  it('flag off: no button', async () => {
    const w = world(false);
    mount();
    await signInMele(w);
    await until(() => !!document.querySelector('.f-week'));
    expect(document.querySelector('.f-week__cal')).toBeNull();
    render(null, document.getElementById('r')!);
  });
});
