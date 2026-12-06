/** @vitest-environment happy-dom */
// Phase 8 UI: a kid signs in with their OWN email (guardian-approved) and sees "My training": belt, streak,
// this month, next classes. Against the REAL handler with the mock email outbox. Nothing leaves the test.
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
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { createEmailAuth, createMockEmailSender, memoryCodeStore } from '../../server/family/emailAuth.mjs';
import { KidsApp } from '../../src/family/KidsApp';
import { online } from '../../src/family/store';

const NOW = Date.parse('2026-11-18T18:00:00Z');
const STAFF = 's'.repeat(40);
const rid = (s: string) => ('recDemo' + s + 'X'.repeat(10)).slice(0, 17);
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

async function world(flag = true) {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: 'u'.repeat(40), FAMILY_STAFF_TOKEN: STAFF, FAMILY_FLAG_KIDS: '1', FAMILY_EMAIL_PROVIDER: 'mock', ...(flag ? { FAMILY_FLAG_KID_TRAINING: '1' } : {}) });
  const mail = createMockEmailSender();
  const email = createEmailAuth(cfg, { store: memoryCodeStore(), siteUrl: 'https://family.test', mockSender: mail, now: () => NOW });
  const jar = { g: '', kc: '' };
  const h = createFamilyHandler(cfg, { onSetCookie: (c: string) => (c.startsWith('mima_family=') ? (jar.g = c.split(';')[0].slice(12)) : c.startsWith('mima_kid=') ? (jar.kc = c.split(';')[0].slice(9)) : null), directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests: memoryRequestStore(), kids: memoryKidsStore(), email, siteUrl: 'https://family.test', now: () => NOW });
  const code = (to: string) => /\b(\d{6})\b/.exec(mail.outbox.filter((m: any) => m.to === to).at(-1)!.subject)![1];
  // grown-up side by API: sign in, consent, staff verifies, make the account, add + confirm the kid's own email
  const gcall = async (method: string, path: string, body?: unknown, staff = false) => {
    const res: Response = await h(new Request('https://family.test' + path, { method, headers: { 'content-type': 'application/json', ...(staff ? { authorization: `Bearer ${STAFF}` } : jar.g ? { authorization: `Bearer ${jar.g}` } : {}) }, body: body ? JSON.stringify(body) : undefined }), { ip: '3.3.3.3' });
    return res.json();
  };
  await gcall('POST', '/family-api/auth/phone/start', { phone: '8085550142' });
  await gcall('POST', '/family-api/auth/phone/verify', { phone: '8085550142', code: '246810' });
  const c = await gcall('POST', '/family-api/kids/guardian/consent', { studentId: rid('STUkai'), agree: true, version: 'kids-v1' });
  await gcall('POST', `/family-api/kids/staff/consents/${c.id}/verify`, { staffName: 'Renee', minorConfirmed: true, guardianIdChecked: true }, true);
  const k = await gcall('POST', '/family-api/kids/guardian/kids', { studentId: rid('STUkai'), username: 'kaisurf', pin: '480913', avatar: 'shark' });
  await gcall('POST', `/family-api/kids/guardian/kids/${k.id}/email`, { email: 'kai.kid@example.org' });
  await gcall('POST', `/family-api/kids/guardian/kids/${k.id}/email/confirm`, { code: code('kai.kid@example.org') });
  // the kid's browser
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (jar.kc) headers.set('authorization', `Kid ${jar.kc}`);
    return h(new Request('https://family.test' + url, { ...init, headers }), { ip: '1.1.1.1' });
  }) as typeof fetch;
  return { code, mail };
}
async function kidEmailSignIn(w: Awaited<ReturnType<typeof world>>) {
  document.body.innerHTML = '<div id="r"></div>';
  online.value = true;
  render(<KidsApp />, document.getElementById('r')!);
  await until(() => !!byText('button', 'Sign in with my email'));
  byText('button', 'Sign in with my email').click();
  await until(() => !!document.querySelector('input[type=email]'));
  const input = document.querySelector<HTMLInputElement>('input[type=email]')!;
  type(input, 'kai.kid@example.org');
  await tick();
  submit(input);
  await until(() => !!document.querySelector('input[autocomplete=one-time-code]'));
  const ci = document.querySelector<HTMLInputElement>('input[autocomplete=one-time-code]')!;
  type(ci, w.code('kai.kid@example.org'));
  await tick();
  submit(ci);
  await until(() => !!document.querySelector('.k-head'));
}

describe('Phase 8 kid app: My training', () => {
  it('kid signs in with their own email and sees belt, streak, this month and next classes', async () => {
    const w = await world();
    await kidEmailSignIn(w);
    await until(() => !!document.querySelector('.k-train'));
    const card = document.querySelector('.k-train')!;
    expect(card.textContent).toContain('training since 2023');
    expect(card.textContent).toContain('Gray-White belt');
    expect(card.textContent).toContain('in a row');
    expect(card.textContent).toContain('this month');
    expect([...card.querySelectorAll('.k-next li')].map((l) => l.textContent)).toEqual(['Today4pm Samurai Squad', 'Thu, Nov 194pm Samurai Squad', 'Wed, Nov 254pm Samurai Squad']);
    expect(card.querySelector('.k-train__dots')!.getAttribute('aria-label')).toMatch(/My last 8 classes: \d on the mat/);
    expect(card.textContent).not.toMatch(/%|missed|Meadow/);
    online.value = false;
    await until(() => !!document.querySelector('.k-offline'));
    online.value = true;
    render(null, document.getElementById('r')!);
  });
  it('flag off: no My training card, the rest of the kid home still works', async () => {
    const w = await world(false);
    await kidEmailSignIn(w);
    await tick(80);
    expect(document.querySelector('.k-train')).toBeNull();
    expect(byText('h2', 'Friends')).toBeTruthy();
    render(null, document.getElementById('r')!);
  });
});
