/** @vitest-environment happy-dom */
// Mindful Ohana — Read-only Upcoming Studio Events & Closures Calendar UI tests (FAMILY_FLAG_STUDIO_CALENDAR):
//  - Flag OFF: renders nothing on Schedule tab and makes zero /studio-calendar API calls
//  - Flag ON (TEST default): displays closures (with affected own children) and studio events, supports client-side filter chips, strictly read-only
//  - Empty state: shows calm message when no upcoming studio events or closures exist in the window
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

// Sat Nov 28, 2026 08:00 AM HST (Christmas Dec 25 & New Year's Jan 1 are inside the 90-day window)
const NOW = Date.parse('2026-11-28T18:00:00Z');
const TODAY = '2026-11-28';
// Mon Feb 1, 2027 08:00 AM HST (no built-in holidays in Feb–Apr 2027 -> empty state test)
const QUIET_NOW = Date.parse('2027-02-01T18:00:00Z');
const QUIET_TODAY = '2027-02-01';
const CLS_MIA = 'recDemoCLSID05XXX';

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

function setupWorld({ env = {}, board = memoryBoardStore(), closures = null as unknown, now = NOW, today = TODAY } = {}) {
  const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: 'v'.repeat(40), ...env });
  let cookie = '';
  const requestedUrls: string[] = [];
  const h = createFamilyHandler(cfg, {
    directory: memoryDirectory(familyFixture(today)),
    otp: createFakeOtp(),
    requests: memoryRequestStore(),
    board,
    closures,
    siteUrl: 'https://ohana.example.invalid',
    now: () => now,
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

async function openScheduleTab() {
  const navBtn = byText('.f-tabs button', 'Schedule');
  if (!navBtn) throw new Error('Schedule tab button not found');
  navBtn.click();
  await until(() => document.querySelector('h1')?.textContent?.trim() === 'Schedule');
}

describe('Mindful Ohana Upcoming Studio Events & Closures Calendar UI', () => {
  it('hides the calendar section and makes zero /studio-calendar calls when FAMILY_FLAG_STUDIO_CALENDAR is OFF', async () => {
    const { requestedUrls } = setupWorld({ env: { FAMILY_FLAG_STUDIO_CALENDAR: '0' } });
    mount();
    await signInByPhone('808-555-0142');
    await openScheduleTab();
    await tick(80);
    expect(document.querySelector('.f-scal')).toBeNull();
    expect(document.body.textContent).not.toContain('Upcoming events & closures');
    expect(requestedUrls.some((u) => u.includes('/studio-calendar'))).toBe(false);
  });

  it('renders upcoming events and closures on Schedule tab with client-side filters and zero write controls', async () => {
    const board = memoryBoardStore();
    await board.put('sevent', {
      id: 'se_ui0000000000001',
      kind: 'belt_test',
      status: 'published',
      title: 'Winter Belt Ceremony',
      date: '2026-12-12',
      time: '10:00',
      endTime: '11:30',
      place: 'MiMA Studio, Kihei',
      ages: 'Samurai Squad',
      details: 'Bring a clean gi.',
      forClassIds: [CLS_MIA],
      rsvps: {},
    });
    const closures = {
      list: async () => [{ date: '2026-12-22', title: 'Winter Break', source: 'calendar' }],
    };

    const { requestedUrls } = setupWorld({ board, closures });
    mount();
    await signInByPhone('808-555-0142');
    await openScheduleTab();
    await until(() => !!document.querySelector('.f-scal__list'));

    const section = document.querySelector('.f-scal')!;
    const txt = section.textContent || '';
    expect(txt).toContain('Upcoming events & closures');
    expect(txt).toContain('Winter Belt Ceremony');
    expect(txt).toContain('10:00 AM–11:30 AM');
    expect(txt).toContain('For Mia');
    expect(txt).toContain('Winter Break');
    expect(txt).toContain('No regular class for Mia.');
    expect(txt).toContain('Christmas Day');
    expect(txt).toContain("New Year's Day");

    // Only the 3 read-only filter chips are buttons; zero inputs, forms, or links
    expect(section.querySelectorAll('input, form, a').length).toBe(0);
    expect(section.querySelectorAll('.f-scal__chip').length).toBe(3);

    // Filter to Closures only
    const beforeCalls = requestedUrls.length;
    byText('.f-scal__chip', 'Closures')!.click();
    await tick(30);
    expect(section.textContent).not.toContain('Winter Belt Ceremony');
    expect(section.textContent).toContain('Winter Break');
    expect(section.textContent).toContain('Christmas Day');

    // Filter to Events only
    byText('.f-scal__chip', 'Events')!.click();
    await tick(30);
    expect(section.textContent).toContain('Winter Belt Ceremony');
    expect(section.textContent).not.toContain('Christmas Day');
    // Filtering is purely client-side (no extra network calls, no writes)
    expect(requestedUrls.length).toBe(beforeCalls);
  });

  it('shows a calm empty state when no events or closures fall in the next 90 days', async () => {
    setupWorld({ now: QUIET_NOW, today: QUIET_TODAY });
    mount();
    await signInByPhone('808-555-0142');
    await openScheduleTab();
    await until(() => (document.querySelector('.f-scal')?.textContent || '').includes('No upcoming studio events or closures'));

    const section = document.querySelector('.f-scal')!;
    expect(section.textContent).toContain('Regular classes are running as scheduled.');
    expect(section.querySelectorAll('button, input, a').length).toBe(0);
  });
});
