/** @vitest-environment happy-dom */
// Mindful Ohana — Belt & Promotion Journey UI tests (FAMILY_FLAG_BELT_JOURNEY):
//  - Flag OFF: renders nothing on ChildScreen and makes zero /promotions API requests
//  - Flag ON (TEST default): shows 60-day readiness, upcoming belt test dates, promotion timeline, and honors (strictly read-only)
//  - Empty state: shows calm messages when no upcoming belt test or promotion history is on file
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
import { App } from '../../src/family/App';
import { authed, booted, consented, flow, home, me, online, screen, tab } from '../../src/family/store';

const NOW = Date.parse('2026-11-27T18:00:00Z');
const TODAY = '2026-11-27';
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

function setupWorld({ env = {}, board = memoryBoardStore() } = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: 'u'.repeat(40), ...env });
  let cookie = '';
  const requestedUrls: string[] = [];
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(familyFixture(TODAY)),
    otp: createFakeOtp(),
    requests: memoryRequestStore(),
    board,
    siteUrl: 'https://ohana.example.invalid',
    now: () => NOW,
    onSetCookie: (c: string) => c.startsWith('mima_family=') && (cookie = c.split(';')[0].replace('mima_family=', '')),
  });
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    requestedUrls.push(String(url));
    const headers = new Headers(init.headers);
    if (cookie) headers.set('authorization', `Bearer ${cookie}`);
    return h(new Request('https://ohana.example.invalid' + url, { ...init, headers }), { ip: '127.0.0.1' });
  }) as typeof fetch;
  return { cfg, requestedUrls };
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
  await until(() => !!document.querySelector('.f-hello'));
}

describe('Mindful Ohana Belt & Promotion Journey UI', () => {
  it('hides the Belt & promotion journey section and makes zero /promotions calls when FAMILY_FLAG_BELT_JOURNEY is OFF', async () => {
    const { requestedUrls } = setupWorld({ env: { FAMILY_FLAG_BELT_JOURNEY: '0' } });
    mount();
    await signInByPhone('808-555-0142');
    await until(() => !!byText('.f-kid', 'Mia Meadow'));
    byText('.f-kid', 'Mia Meadow')!.click();
    await until(() => document.querySelector('h1')?.textContent?.includes('Mia Meadow') === true);
    await tick(80);
    expect(document.querySelector('.f-journey')).toBeNull();
    expect(document.body.textContent).not.toContain('Belt & promotion journey');
    expect(requestedUrls.some((u) => u.includes('/promotions'))).toBe(false);
  });

  it('renders readiness, upcoming belt tests, promotion history, and awards strictly read-only when ON', async () => {
    const board = memoryBoardStore();
    await board.put('sevent', {
      id: 'se_beltui0000000001',
      kind: 'belt_test',
      status: 'published',
      title: 'Winter Belt Ceremony',
      date: '2026-12-12',
      time: '10:00',
      endTime: '11:30',
      place: 'MiMA Studio, Kihei',
      ages: 'All ages',
      details: 'Bring a clean gi.',
      forClassIds: [],
      rsvps: {},
    });

    setupWorld({ board });
    mount();
    await signInByPhone('808-555-0142');
    await until(() => !!byText('.f-kid', 'Mia Meadow'));
    byText('.f-kid', 'Mia Meadow')!.click();
    await until(() => !!document.querySelector('.f-journey__timeline'));

    const section = document.querySelector('.f-journey')!;
    const txt = section.textContent || '';
    expect(txt).toContain('Belt & promotion journey');
    expect(txt).toContain('On track');
    expect(txt).toContain('Last promoted Oct 6, 2026');
    expect(txt).toContain('Winter Belt Ceremony');
    expect(txt).toContain('10:00 AM–11:30 AM');
    expect(txt).toContain('White Belt, 3 Red Stripes');
    expect(txt).toContain('White Belt, 4 Yellow Stripes');
    expect(txt).toContain('Mindful Warrior of the Month (Mar 2026)');
    // Strictly read-only: zero buttons, inputs, or links inside the BeltJourney card
    expect(section.querySelectorAll('button, input, a').length).toBe(0);
  });

  it('shows calm empty states when no upcoming belt test or promotion history is on file', async () => {
    setupWorld();
    mount();
    await signInByPhone('808-555-0199'); // Noa Silva (no record.promotions, no awards, no belt tests)
    await until(() => !!byText('.f-kid', 'Noa Silva'));
    byText('.f-kid', 'Noa Silva')!.click();
    await until(() => (document.querySelector('.f-journey')?.textContent || '').includes('No belt test date'));

    const txt = document.querySelector('.f-journey')!.textContent || '';
    expect(txt).toContain('No belt test date is on the studio calendar yet');
    expect(txt).toContain('No past promotions are recorded yet');
    expect(txt).not.toContain('Honors & awards');
  });
});
