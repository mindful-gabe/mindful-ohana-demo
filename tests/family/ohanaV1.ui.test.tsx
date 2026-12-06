/** @vitest-environment happy-dom */
// Mindful Ohana v1 end-to-end UI flow (pure v1 flags: only FAMILY_ENABLED via TEST profile; all non-v1 flags OFF).
// Sign in with fake guardian -> see only own children with "Member since ..." tenure -> open a child -> see enrolled classes & read-only attendance history.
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

const NOW = Date.parse('2026-11-18T18:30:00Z');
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

describe('Mindful Ohana v1 end-to-end UI (read-only My kids)', () => {
  it('signs in as a fake guardian, shows only own children with Member since tenure, opens child with classes + attendance history, and hides non-v1 request actions', async () => {
    // Pure v1 config: TEST profile enables FAMILY_ENABLED automatically; every non-v1 flag stays OFF
    const cfg = loadFamilyConfig({ FAMILY_PROFILE: 'test', FAMILY_SESSION_SECRET: 'u'.repeat(40) });
    expect(cfg.enabled).toBe(true);
    expect(cfg.flags.requests).toBe(false);
    let cookie = '';
    const h = createFamilyHandler(cfg, {
      directory: memoryDirectory(familyFixture('2026-11-18')),
      otp: createFakeOtp(),
      requests: memoryRequestStore(),
      now: () => NOW,
      onSetCookie: (c: string) => c.startsWith('mima_family=') && (cookie = c.split(';')[0].replace('mima_family=', '')),
    });
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (cookie) headers.set('authorization', `Bearer ${cookie}`);
      return h(new Request('https://ohana.example.invalid' + url, { ...init, headers }), { ip: '127.0.0.1' });
    }) as typeof fetch;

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
    document.body.innerHTML = '<div id="family"></div>';
    render(<App />, document.getElementById('family')!);

    await until(() => !!byText('button', 'Text me a code'));
    byText('button', 'Text me a code')!.click();
    await until(() => !!document.querySelector('input[type=tel]'));
    const tel = document.querySelector<HTMLInputElement>('input[type=tel]')!;
    type(tel, '808 555 0142');
    await tick();
    submit(tel);

    await until(() => !!document.querySelector('.f-code'));
    const codeInput = document.querySelector<HTMLInputElement>('.f-code')!;
    type(codeInput, '246810');
    await tick();
    submit(codeInput);

    await until(() => !!byText('button', 'Sounds good'));
    byText('button', 'Sounds good')!.click();

    await until(() => document.querySelectorAll('.f-kid').length === 2);
    // Only Leilani's own children shown; SOP "Member since ..." wording shown; no non-v1 request grid or Requests tab
    const names = [...document.querySelectorAll('.f-kid h3')].map((e) => e.textContent);
    expect(names).toEqual(['Kai Meadow', 'Mia Meadow']);
    expect(document.body.textContent).toContain('Member since 2024 (2 yrs 3 mo)');
    expect(document.body.textContent).toContain('Member since 2023 (3 yrs 10 mo)');
    expect(document.body.textContent).not.toMatch(/Other Family|Noa Silva|What do you need\?/);
    expect(byText('.f-tab', 'Requests')).toBeUndefined();

    // Open Mia's child screen -> loads GET /family-api/children/:id with classes, next class, and read-only Attendance history
    byText('.f-kid', 'Mia Meadow')!.click();
    await until(() => !!byText('h2', 'Attendance history'));
    expect(document.body.textContent).toContain('Member since 2024 (2 yrs 3 mo)');
    expect(document.body.textContent).toContain('Tue 4pm Samurai Squad');
    expect(document.body.textContent).toContain('Next class:');
    expect(document.body.textContent).toContain('Present');
    // Read-only: no Switch / Add a class / Pause / Thinking about stopping buttons
    expect(byText('button', 'Switch')).toBeUndefined();
    expect(byText('button', 'Add a class')).toBeUndefined();
    expect(byText('button', 'Pause')).toBeUndefined();
    expect(byText('button', 'Thinking about stopping?')).toBeUndefined();

    render(null, document.getElementById('family')!);
  });
});
