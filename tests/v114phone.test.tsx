/** @vitest-environment happy-dom */
// v1.14: phone footer and sharp logo, auto-update at sign-in + "Tap to update" by the LIVE badge,
// App feedback (dictation with a fallback, photo without location data, head coach -> build queue). Mock data only.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('virtual:pwa-register', () => ({ registerSW: () => () => undefined }));

const read = (p: string) => readFileSync(p, 'utf8');
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
});
afterEach(() => {
  render(null, host);
  document.body.innerHTML = '';
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('D phone footer and sharp logo', () => {
  it('the footer wraps (no fixed height, safe-area padding), the legend steps aside, the button reads "Mark completed" at 44 px', () => {
    const css = read('src/styles/v114.css');
    const phone = css.slice(css.indexOf('/* ---------------- v1.14 phone fixes'));
    expect(phone).toMatch(/@media \(max-width: 600px\)/);
    expect(phone).toMatch(/height: auto; min-height: calc\(var\(--footer-h\) \+ env\(safe-area-inset-bottom\)\); flex-wrap: wrap;/);
    expect(phone).toMatch(/padding-bottom: max\(6px, env\(safe-area-inset-bottom\)\)/);
    expect(phone).toMatch(/\.footer > \* \{ position: static; \}/);
    expect(phone).toMatch(/\.footer \.complete-bar \.btn-complete--big \{ min-height: 44px;/);
    expect(phone).toMatch(/\.btn-complete__short \{ display: inline; \}/);
    expect(phone).toMatch(/transform: none !important; will-change: auto !important; filter: none !important;/);
    const tabs = read('src/ui/Tabs.tsx');
    expect(tabs).toMatch(/<span class="btn-complete__long">\{v15\.modeLabels\.complete\}<\/span>/);
    expect(tabs).toMatch(/Mark completed/);
    expect(tabs).toMatch(/aria-label=\{v15\.modeLabels\.complete\}/);
  });
});

describe('E updates', () => {
  it('at sign-in a newer version is applied with no prompt, after the offline queue is saved', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ version: '99.0.0' }), { status: 200 }));
    const reload = vi.fn();
    const { updateAtSignIn, updateStatus } = await import('../src/state/appUpdate');
    const order: string[] = [];
    // no service worker in this test browser -> a plain (v1.14.25: cache-busted) reload loads the new files
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, pathname: '/', reload: () => (order.push('reload'), reload()), replace: (u: string) => (order.push(u.startsWith('/?v=99.0.0&t=') ? 'reload' : u), reload()) } });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const p = updateAtSignIn(async () => {
      order.push('persist');
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(await p).toBe('applied');
    vi.useRealTimers();
    expect(order).toEqual(['persist', 'reload']);
    expect(updateStatus.peek().kind).toBe('applying');
  });
  it('nothing newer -> no reload', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ version: '0.0.1' }), { status: 200 }));
    const { updateAtSignIn } = await import('../src/state/appUpdate');
    const persist = vi.fn(async () => undefined);
    expect(await updateAtSignIn(persist)).toBe('none');
    expect(persist).not.toHaveBeenCalled();
  });
  it('the sign-in hook runs after a successful studio sign-in; "Tap to update" sits next to the LIVE badge on every screen', async () => {
    const store = await import('../src/state/store');
    const { api } = await import('../src/api');
    vi.spyOn(api, 'auth').mockResolvedValue({ token: 't', role: 'device', gymId: 'mima', expiresAt: Date.now() + 60_000 });
    const hook = vi.fn();
    store.setSignInHook(hook);
    expect((await store.unlockWithPin('1357')).ok).toBe(true);
    expect(hook).toHaveBeenCalledTimes(1);
    store.setSignInHook(null);
    const footer = read('src/ui/Footer.tsx');
    expect(footer).toMatch(/<EnvBadge \/>\s*<span class="footer__version">v\{APP_VERSION\}<\/span>\s*\{\/\*[^]*?\*\/\}\s*<UpdatePrompt variant="footer" \/>/);
    const prompt = read('src/ui/UpdateBanner.tsx');
    expect(prompt).not.toMatch(/route\.value\.name === 'roster'\) return null/);
    expect(prompt).toMatch(/'Tap to update'/);
    expect(read('src/ui/App.tsx')).toMatch(/setSignInHook\(\(\) => void updateAtSignIn\(persistQueue\)\)/);
  });
});

describe('F App feedback', () => {
  it('"App feedback" in the coach menu; dictation falls back to a clear note when the device has none', async () => {
    expect(read('src/ui/CoachMenu.tsx')).toMatch(/<span class="office-btn__label">App feedback<\/span>/);
    const { speechRecognizer, NO_DICTATION, FeedbackSheet, feedbackOpen } = await import('../src/ui/FeedbackSheet');
    expect(speechRecognizer({})).toBeNull();
    class Fake {}
    expect(speechRecognizer({ webkitSpeechRecognition: Fake })).toBe(Fake);
    feedbackOpen.value = true;
    render(h(FeedbackSheet, {}), host);
    await new Promise((r) => setTimeout(r, 0));
    const dictate = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Dictate') as HTMLButtonElement;
    dictate.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.textContent).toContain(NO_DICTATION);
    expect(host.textContent).toContain('Include screenshot of current screen'); // v1.14.27 (Gabe item 6)
    expect(host.textContent).toContain('or attach a photo instead');
    feedbackOpen.value = false;
  });
  it('dictation fills the text box when the browser has a recognizer', async () => {
    let inst: { onresult: ((e: unknown) => void) | null; onend: (() => void) | null } | null = null;
    class Rec {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onend: (() => void) | null = null;
      onerror = null;
      start() {
        inst = this;
      }
      stop() {
        this.onend?.();
      }
    }
    vi.stubGlobal('webkitSpeechRecognition', Rec);
    const { FeedbackSheet, feedbackOpen } = await import('../src/ui/FeedbackSheet');
    feedbackOpen.value = true;
    render(h(FeedbackSheet, {}), host);
    await new Promise((r) => setTimeout(r, 0));
    ([...host.querySelectorAll('button')].find((b) => b.textContent === 'Dictate') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(host.textContent).toContain('Listening…');
    inst!.onresult!({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: 'the footer overlaps on my phone' } }] });
    await new Promise((r) => setTimeout(r, 0));
    expect((host.querySelector('textarea') as HTMLTextAreaElement).value).toBe('the footer overlaps on my phone');
    feedbackOpen.value = false;
  });
  it("server: the head coach's feedback goes to the build queue, other coaches' to review", async () => {
    // @ts-expect-error plain .mjs
    const { createFeedbackRoutes } = await import('../server/feedback.mjs');
    // @ts-expect-error plain .mjs
    const { memoryStore } = await import('../server/secure.mjs');
    const store = memoryStore();
    const r = createFeedbackRoutes({ isTestBase: true }, { store, now: () => Date.parse('2026-11-19T20:00:00Z') });
    const item = (id: string) => ({ text: 'x', kind: 'idea', screen: 'roster', appVersion: '1.14.0', requestId: id, screenshot: null });
    expect((await r.add(item('req_gabe_1'), { key: 'gabe', label: 'Head Coach Gabe', head: true })).body.queue).toBe('build');
    expect((await r.add(item('req_milo_1'), { key: 'milo', label: 'Coach Milo', head: false })).body.queue).toBe('review');
  });
  it('the photo is re-drawn on a canvas before sending (that drops EXIF / location data)', () => {
    const src = read('src/ui/FeedbackSheet.tsx');
    expect(src).toMatch(/re-encodes the pixels only, so EXIF data \(GPS location, camera, time\) is never sent/);
    expect(src).toMatch(/c\.getContext\('2d'\)\?\.drawImage\(img, 0, 0, c\.width, c\.height\);[\s\S]*c\.toDataURL\('image\/jpeg', q\)/);
  });
});
