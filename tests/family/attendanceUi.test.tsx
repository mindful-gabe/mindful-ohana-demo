/** @vitest-environment happy-dom */
// Phase 9 UI: the live attendance read replaces the "coming soon" fallback on the child screen. Sample names only.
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
import { createAttendanceReader } from '../../server/family/attendanceHistory.mjs';
// @ts-expect-error plain .mjs server module
import { createMockAttendanceFetch } from '../../server/family/attendanceMock.mjs';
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

function world() {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: 'u'.repeat(40), FAMILY_FLAG_FAMILY_HOME: '1', FAMILY_FLAG_ATTENDANCE_HISTORY: '1' });
  const f = familyFixture('2026-11-18');
  const attendance = createAttendanceReader({ baseId: 'appTESTxxxxxxxxxx', token: 'pat-test', statusSource: 'checkbox', fetchImpl: createMockAttendanceFetch(f, '2026-11-18').fetchImpl, now: () => NOW, sleep: async () => {} });
  let cookie = '';
  const h = createFamilyHandler(cfg, { attendance, directory: memoryDirectory(f), otp: createFakeOtp(), requests: memoryRequestStore(), siteUrl: 'https://family.test', now: () => NOW, onSetCookie: (c: string) => c.startsWith('mima_family=') && (cookie = c.split(';')[0].replace('mima_family=', '')) });
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookie) headers.set('authorization', `Bearer ${cookie}`);
    return h(new Request('https://family.test' + url, { ...init, headers }), { ip: '1.1.1.1' });
  }) as typeof fetch;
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
async function phoneIn(phone: string, kid: string) {
  await until(() => !!byText('button', 'Text me a code'));
  byText('button', 'Text me a code').click();
  await until(() => !!document.querySelector('input[type=tel]'));
  type(document.querySelector<HTMLInputElement>('input[type=tel]')!, phone);
  await tick();
  submit(document.querySelector('input[type=tel]')!);
  await until(() => !!document.querySelector('.f-code'));
  type(document.querySelector<HTMLInputElement>('.f-code')!, '246810');
  await tick();
  submit(document.querySelector('.f-code')!);
  await until(() => !!byText('button', 'Sounds good'));
  byText('button', 'Sounds good').click();
  await until(() => !!byText('.f-kid', kid));
  byText('.f-kid', kid).click();
  await until(() => !!byText('h2', 'Attendance by month'));
}

describe('Phase 9: attendance history on the child screen', () => {
  it('shows the calendar with make-ups and drop-ins marked and the server streak', async () => {
    world();
    mount();
    await phoneIn('808 555 0142', 'Mia');
    await until(() => !!document.querySelector('.f-month'));
    expect(document.body.textContent).not.toContain('coming soon');
    expect(byText('.f-stats div', 'in a row').querySelector('strong')!.textContent).toBe('10');
    expect(document.querySelector('td[aria-label="Sun, Nov 15: present (drop-in)"]')?.classList.contains('is-extra')).toBe(true);
    expect(document.querySelector('td[aria-label*="Nov 16"]')!.getAttribute('aria-label')).toMatch(/no class$/); // assistant row not counted
    const grey = document.querySelector('td[aria-label*="Oct 9"]')!; // neither box ticked: grey, not a miss
    expect(grey.classList.contains('is-unknown')).toBe(true);
    expect(grey.classList.contains('is-out')).toBe(false);
    expect(grey.getAttribute('aria-label')).toMatch(/not marked$/);
    expect(document.body.textContent).toContain('not marked');
    expect(document.body.textContent).toContain('Last 90 days, from the studio');
    render(null, document.getElementById('r')!);
  });
  it('a live read with no classes shows empty calendars (not "coming soon") and a 0 streak', async () => {
    world();
    mount();
    await phoneIn('808 555 0171', 'Pualani');
    await until(() => !!document.querySelector('.f-month'));
    expect(document.body.textContent).not.toContain('coming soon');
    expect(byText('.f-stats div', 'in a row').querySelector('strong')!.textContent).toBe('0');
    expect(document.querySelectorAll('.f-month td.is-in, .f-month td.is-out')).toHaveLength(0);
    render(null, document.getElementById('r')!);
  });
});
