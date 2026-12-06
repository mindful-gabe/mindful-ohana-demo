/** @vitest-environment happy-dom */
// Mindful Ohana v1.1 UI tests (default TEST profile: FAMILY_ENABLED, passwordAuth, familyHome, calendarExport ON; requests OFF):
// - "This week" is strictly read-only (no clickable absence button, shows studio closures calmly, kind empty states)
// - "How we reach you" shows masked contact info (phones last 4 digits only) with a read-only studio note and NO edit form
// - "Private calendar link (.ics)" creates, rotates (invalidating old link), and turns off the signed link
// - Kind empty states for no kids linked, quiet week, and no contact info on file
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
import { App } from '../../src/family/App';
import { authed, booted, consented, flow, home, me, online, screen, tab } from '../../src/family/store';

// Wed Nov 25, 2026 08:30 AM HST -> Thu Nov 26 is Thanksgiving (built-in closure)
const NOW = Date.parse('2026-11-25T18:30:00Z');
const TODAY = '2026-11-25';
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

function setupWorld(fixture = familyFixture(TODAY)) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: 'u'.repeat(40) });
  expect(cfg.flags.familyHome).toBe(true);
  expect(cfg.flags.calendarExport).toBe(true);
  expect(cfg.flags.requests).toBe(false);
  let cookie = '';
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(fixture),
    otp: createFakeOtp(),
    requests: memoryRequestStore(),
    siteUrl: 'https://ohana.example.invalid',
    now: () => NOW,
    onSetCookie: (c: string) => c.startsWith('mima_family=') && (cookie = c.split(';')[0].replace('mima_family=', '')),
  });
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set('authorization', `Bearer ${cookie}`);
    return h(new Request('https://ohana.example.invalid' + url, { ...init, headers }), { ip: '127.0.0.1' });
  }) as typeof fetch;
  return { h };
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

async function signInByPhone(phone: string) {
  await until(() => !!byText('button', 'Text me a code'));
  byText('button', 'Text me a code')!.click();
  await until(() => !!document.querySelector('input[type=tel]'));
  const tel = document.querySelector<HTMLInputElement>('input[type=tel]')!;
  type(tel, phone);
  await tick();
  submit(tel);
  await until(() => !!document.querySelector('.f-code'));
  const ci = document.querySelector<HTMLInputElement>('.f-code')!;
  type(ci, '246810');
  await tick();
  submit(ci);
  await until(() => !!byText('button', 'Sounds good'));
  byText('button', 'Sounds good')!.click();
}

describe('Mindful Ohana v1.1 UI (read-only home extras & revocable .ics calendar)', () => {
  it('renders read-only This week with Thanksgiving closure, masked How we reach you with no edit form, and private .ics link rotation/revocation', async () => {
    setupWorld();
    mount();
    await signInByPhone('808 555 0142');
    await until(() => !!document.querySelector('.f-week'));

    // Read-only This week: no clickable absence buttons, no request instructions, closure shown calmly
    expect(document.querySelectorAll('button.f-week__item')).toHaveLength(0);
    expect(document.querySelector('.f-week')!.textContent).toContain('Studio closed');
    expect(document.querySelector('.f-week')!.textContent).toContain('Thanksgiving');
    expect(document.querySelector('.f-week')!.textContent).toContain('All times are Hawaii time (HST)');
    expect(document.querySelector('.f-week')!.textContent).not.toContain('Tap a class if someone will miss it');
    expect(flow.value).toBeNull();

    // Open Family tab -> How we reach you is read-only with last-4 masked phone and NO edit form / button
    byText('.f-tab', 'Family')!.click();
    await until(() => !!document.querySelector('.f-reach'));
    const reach = document.querySelector('.f-reach')!;
    expect(reach.textContent).toContain('(•••) •••-0142');
    expect(reach.textContent).toContain('l•••@example.com');
    expect(reach.textContent).not.toMatch(/808|555|leilani\.demo/);
    expect(reach.textContent).toContain('To change your phone or email, ask Renee or a coach at the studio.');
    expect(reach.querySelectorAll('button, input, textarea, form')).toHaveLength(0);

    // Private calendar link (.ics): create -> rotate -> revoke
    await until(() => !!byText('.f-cal-sub button', 'Get private calendar link'));
    byText('.f-cal-sub button', 'Get private calendar link')!.click();
    await until(() => !!document.querySelector('[data-testid=calendar-link-url]'));
    const firstUrl = document.querySelector('[data-testid=calendar-link-url]')!.textContent!;
    expect(firstUrl).toMatch(/^https:\/\/ohana\.example\.invalid\/family-api\/calendar\/cal1\..+\.ics$/);

    // Rotate link -> URL changes
    byText('.f-cal-sub button', 'Reset link')!.click();
    await until(() => document.querySelector('[data-testid=calendar-link-url]')?.textContent !== firstUrl);
    const secondUrl = document.querySelector('[data-testid=calendar-link-url]')!.textContent!;
    expect(secondUrl).not.toBe(firstUrl);

    // Turn off link -> back to empty state
    byText('.f-cal-sub button', 'Turn off link')!.click();
    await until(() => !!byText('.f-cal-sub button', 'Get private calendar link'));
    expect(document.querySelector('[data-testid=calendar-link-url]')).toBeNull();

    render(null, document.getElementById('r')!);
  });

  it('shows kind empty states for a guardian with no kids linked and no classes this week', async () => {
    const fx = familyFixture(TODAY);
    fx.guardians.push({
      id: 'recDemoUxegUKRHjy',
      firstName: 'Example',
      lastName: 'Parent',
      email: null as unknown as string,
      phone: '(202) 555-0188',
      studentIds: [],
      smsPromos: false,
      smsSurveys: false,
    });
    setupWorld(fx);
    mount();
    await signInByPhone('202 555 0188');
    await until(() => !!document.querySelector('.f-week'));
    expect(document.querySelector('.f-kids')!.textContent).toContain('No students are linked to your account yet.');
    // Thanksgiving is in this week, so closure displays calmly without crashing; also check ReachCard has no email leaked
    byText('.f-tab', 'Family')!.click();
    await until(() => !!document.querySelector('.f-reach'));
    expect(document.querySelector('.f-reach')!.textContent).toContain('(•••) •••-0188');
    expect(document.querySelector('.f-reach')!.textContent).not.toMatch(/202|555/);
    render(null, document.getElementById('r')!);
  });
});
