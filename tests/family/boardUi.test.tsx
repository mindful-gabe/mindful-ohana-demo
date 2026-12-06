/** @vitest-environment happy-dom */
// Phase 4 UI against the REAL family handler: Google sign-in (stubbed GIS + locally signed token), studio-event RSVP,
// the Opportunities board, and the staff approval screen.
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
import { createMockGoogle } from '../../server/family/devAuthMock.mjs';
import { App } from '../../src/family/App';
import { StaffApp } from '../../src/family/Staff';
import { screen, tab } from '../../src/family/store';

const NOW = Date.parse('2026-11-18T18:30:00Z');
const STAFF = 's'.repeat(40);
const CLIENT = 'ui-test.apps.googleusercontent.com';
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 3000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + document.body.textContent?.slice(0, 400));
    await tick(15);
  }
}
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text))!;

function world() {
  const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: 'u'.repeat(40), FAMILY_STAFF_TOKEN: STAFF, FAMILY_GOOGLE_CLIENT_ID: CLIENT, FAMILY_FLAG_STUDIO_EVENTS: '1', FAMILY_FLAG_OPPORTUNITIES: '1' });
  const g = createMockGoogle({ clientId: CLIENT, now: () => NOW });
  const requests = memoryRequestStore();
  const board = memoryBoardStore();
  let cookie = '';
  const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests, board, now: () => NOW, googleVerify: g.verify, onSetCookie: (c: string) => c.startsWith('mima_family=') && (cookie = c.split(';')[0].replace('mima_family=', '')) });
  const call = (method: string, path: string, body?: unknown) => h(new Request('https://family.test' + path, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${STAFF}` }, body: body ? JSON.stringify(body) : undefined }), { ip: '2.2.2.2' }).then((r: Response) => r.json());
  globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    if (cookie && !headers.has('authorization')) headers.set('authorization', `Bearer ${cookie}`);
    return h(new Request('https://family.test' + url, { ...init, headers }), { ip: '1.1.1.1' });
  }) as typeof fetch;
  return { g, h, call, requests, board };
}

describe('Phase 4 family UI', () => {
  it('Google sign-in → home teaser RSVP → Opportunities interest becomes a request', async () => {
    const w = world();
    await w.call('POST', '/family-api/staff/board/events', { kind: 'potluck', title: 'Holiday potluck', date: '2026-12-12', time: '17:30', publish: true });
    await w.call('POST', '/family-api/staff/board/opportunities', { category: 'schools', type: 'enrichment', title: 'Ocean science Saturdays', org: 'Sample Reef Program', summary: 'Hands-on reef science for keiki.', ageMin: 7, ageMax: 12 });
    let cb: ((r: { credential: string }) => void) | null = null;
    (window as any).google = { accounts: { id: { initialize: (o: any) => (cb = o.callback), renderButton: (el: HTMLElement) => (el.innerHTML = '<button>Continue with Google</button>'), prompt: () => {} } } };
    localStorage.clear();
    screen.value = { name: 'tab' };
    tab.value = 'home';
    document.body.innerHTML = '<div id="family"></div>';
    render(<App />, document.getElementById('family')!);
    await until(() => !!cb);
    cb!({ credential: w.g.mint({ email: 'leilani.demo@example.com' }) });
    await until(() => !!document.querySelector('.f-consent') || document.querySelectorAll('.f-kid').length > 0);
    byText('button', 'Sounds good')?.click();
    await until(() => !!document.querySelector('.b-event'));
    expect(document.body.textContent).toContain('Coming up at the studio');
    expect(document.body.textContent).toContain('Holiday potluck');
    const going = [...document.querySelectorAll<HTMLElement>('.b-rsvp')].find((g) => g.textContent?.includes('Mia'))!.querySelector('button')!;
    going.click();
    await until(() => going.getAttribute('aria-pressed') === 'true');
    expect(document.body.textContent).toContain('1 going');

    screen.value = { name: 'opportunities' };
    await until(() => !!document.querySelector('.b-opp'));
    expect(document.body.textContent).toContain('Alternative schools and programs');
    (document.querySelector('.b-opp') as HTMLElement).click();
    await until(() => !!byText('button', "I'm interested"));
    byText('.f-sheet button', 'Mia').click();
    await tick();
    byText('button', "I'm interested").click();
    await until(() => !!document.querySelector('.f-done'));
    const reqs = await w.requests.listAll();
    expect(reqs).toEqual([expect.objectContaining({ type: 'opportunity', studentName: 'Mia Meadow', status: 'new' })]);
    expect(document.body.textContent).not.toMatch(/555-0|@example\.com/);
    delete (window as any).google;
  });

  it('staff approve a business suggestion only after all three checks', async () => {
    const w = world();
    // a member family suggests a business listing (signed in by phone through the same handler)
    const post = (p: string, b: unknown) => fetch(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
    expect((await post('/family-api/auth/phone/start', { phone: '8085550142' })).status).toBe(200);
    expect((await post('/family-api/auth/phone/verify', { phone: '8085550142', code: '246810' })).status).toBe(200);
    const sug = await (await post('/family-api/board/opportunities', { category: 'business', type: 'apprenticeship', title: 'Surfboard shop helper', org: 'Sample Surf Co', summary: 'Kids help wax boards with a parent there.' })).json();
    expect(sug.status).toBe('pending');
    // staff UI (Bearer staff token; happy-dom can't send cookies)
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      headers.set('authorization', `Bearer ${STAFF}`);
      return w.h(new Request('https://family.test' + url, { ...init, headers }), { ip: '3.3.3.3' });
    }) as typeof fetch;
    history.replaceState(null, '', '/family-staff');
    document.body.innerHTML = '<div id="family"></div>';
    render(<StaffApp />, document.getElementById('family')!);
    await until(() => !!byText('.s-nav', 'Opportunities'));
    byText('.s-nav', 'Opportunities').click();
    await until(() => !!document.querySelector('.s-opp'));
    expect(document.body.textContent).toContain('Suggested by Leilani');
    const approve = byText('.s-opp button', 'Approve') as HTMLButtonElement;
    expect(approve.disabled).toBe(true);
    const boxes = [...document.querySelectorAll<HTMLInputElement>('.s-opp input[type=checkbox]')];
    expect(boxes).toHaveLength(3);
    for (const b of boxes) {
      b.checked = true;
      b.dispatchEvent(new Event('change', { bubbles: true }));
      await tick();
    }
    expect((byText('.s-opp button', 'Approve') as HTMLButtonElement).disabled).toBe(false);
    byText('.s-opp button', 'Approve').click();
    await until(() => document.body.textContent!.includes('Showing to families'));
    const stored = await w.board.get('opp', sug.id);
    expect(stored.checks).toEqual({ orgVerified: true, guardianInvolved: true, laborRulesOk: true });
  });
});
