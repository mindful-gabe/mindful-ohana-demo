/** @vitest-environment happy-dom */
// Family UI end-to-end in happy-dom against the REAL family handler (fixture directory, fake OTP).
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

const NOW = Date.parse('2026-11-18T18:30:00Z');
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + document.body.textContent?.slice(0, 300));
    await tick(15);
  }
}
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text))!;
function type(el: Element, value: string) {
  (el as HTMLInputElement).value = value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('family app UI', () => {
  it('signs in with a phone code, shows tenure + belts sorted by rank, and sends a pause request', async () => {
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_FLAG_REQUESTS: '1', FAMILY_SESSION_SECRET: 'u'.repeat(40) });
    const requests = memoryRequestStore();
    let cookie = '';
    const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests, now: () => NOW, onSetCookie: (c: string) => (cookie = c.split(';')[0].replace('mima_family=', '')) });
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (cookie) headers.set('authorization', `Bearer ${cookie}`); // happy-dom forbids Cookie headers
      const res: Response = await h(new Request('https://family.test' + url, { ...init, headers }), { ip: '1.1.1.1' });
      return res;
    }) as typeof fetch;
    localStorage.clear();
    document.body.innerHTML = '<div id="family"></div>';
    render(<App />, document.getElementById('family')!);
    await until(() => !!document.querySelector('.f-signin'));
    byText('button', 'Text me a code').click();
    await tick();
    type(document.querySelector('input[type=tel]')!, '808 555 0142');
    await tick();
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !!document.querySelector('.f-code'));
    expect(document.body.textContent).toContain('246810'); // demo hint only because the fake provider is on
    type(document.querySelector('.f-code')!, '246810');
    await tick();
    (document.querySelector('form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !!document.querySelector('.f-consent'));
    byText('button', 'Sounds good').click();
    await until(() => document.querySelectorAll('.f-kid').length === 2);
    const names = [...document.querySelectorAll('.f-kid h3')].map((e) => e.textContent);
    expect(names).toEqual(['Kai Meadow', 'Mia Meadow']); // Gray-White outranks White
    const tenures = [...document.querySelectorAll('.f-tenure')].map((e) => e.textContent);
    expect(tenures).toEqual(['3y, 10mo', '2y, 3mo']);
    expect(document.body.textContent).toContain('Next: 4th red stripe');
    expect(document.body.textContent).not.toMatch(/Other Family|555-01/);

    byText('.f-action', 'Pause').click();
    await until(() => !!document.querySelector('input[type=date]'));
    expect(document.body.textContent).toContain('This is a request.');
    (document.querySelector('.f-sheet form') as HTMLFormElement).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await until(() => !!document.querySelector('.f-done'));
    expect(document.body.textContent).toContain('Mahalo!');
    expect(document.body.textContent).toContain('Nothing in your membership or billing changes');
    const stored = await requests.listAll();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ type: 'pause', risk: 'billing', status: 'new', studentName: 'Kai Meadow' });
  });
});
