/** @vitest-environment happy-dom */
// v1.14.100 (CALAHR on TEST 1.14.95, item 13, LIVE blocker: the coach picker sat on "Loading coaches…" for over 60 s on first load,
// and a plain reload once failed with net::ERR_FAILED). The coach lists give up after 12 s, go ahead of background reads, and a
// timeout is asked once more (like the PIN fix in 1.14.90); if it still fails the picker and the lock screen say so plainly with
// Try again. The service worker never answers a page load with a bare browser error. No network: fetch is a stub; made-up coaches.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpProxyAdapter } from '../src/api/http/httpAdapter';
import { api, NetworkError } from '../src/api';
import { loadReviewers, reviewersError, reviewersInfo } from '../src/state/review';
import { loadLoginCoaches, loginCoaches, loginCoachesError } from '../src/state/coachLogin';
import { askCoachModeSignIn, finishPersonalAsk } from '../src/state/personal';
import { PersonalPinSheet } from '../src/ui/PersonalPinSheet';

const reviewers = { reviewers: [{ key: 'milo', label: 'Milo', first: 'Milo', title: 'Coach', head: false }] };
const hang = (init?: RequestInit) => new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
const saved = HttpProxyAdapter.COACH_LIST_TIMEOUT_MS;
let host: HTMLElement | null = null;
afterEach(async () => {
  HttpProxyAdapter.COACH_LIST_TIMEOUT_MS = saved;
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  finishPersonalAsk(null);
  reviewersInfo.value = null; reviewersError.value = null; loginCoaches.value = null; loginCoachesError.value = null;
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

describe('item 13: the coach lists never hang', () => {
  it('a coach list with no answer in time is asked once more and then loads', async () => {
    HttpProxyAdapter.COACH_LIST_TIMEOUT_MS = 30;
    const fetchStub = vi.fn().mockImplementationOnce((_u: string, init?: RequestInit) => hang(init)).mockResolvedValueOnce(new Response(JSON.stringify(reviewers), { status: 200 }));
    vi.stubGlobal('fetch', fetchStub);
    const out = await new HttpProxyAdapter('', 'mima').getReviewers();
    expect(out.reviewers[0].first).toBe('Milo');
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });
  it('two timeouts in a row: it stops (no third try) with a timeout error, in well under 60 s', async () => {
    HttpProxyAdapter.COACH_LIST_TIMEOUT_MS = 30;
    const fetchStub = vi.fn((_u: string, init?: RequestInit) => hang(init));
    vi.stubGlobal('fetch', fetchStub);
    await expect(new HttpProxyAdapter('', 'mima').loginCoaches()).rejects.toMatchObject({ timedOut: true });
    expect(fetchStub).toHaveBeenCalledTimes(2);
  });
  it('the coach lists have their own shorter timeout; other reads are unchanged', () => {
    expect(HttpProxyAdapter.COACH_LIST_TIMEOUT_MS).toBeLessThanOrEqual(12_000);
    expect(HttpProxyAdapter.COACH_LIST_TIMEOUT_MS).toBeLessThan(HttpProxyAdapter.TIMEOUT_MS);
    for (const p of ['/api/auth/coaches', '/api/review/reviewers']) expect(HttpProxyAdapter.isCoachList(p)).toBe(true);
    for (const p of ['/api/auth/coach', '/api/roster?date=2026-11-28', '/api/review/auth']) expect(HttpProxyAdapter.isCoachList(p)).toBe(false);
  });
});

describe('item 13: a plain error with Try again', () => {
  it('"Who are you?": a failed load says why (not "Loading coaches…"); Try again loads the names', async () => {
    const get = vi.spyOn(api, 'getReviewers').mockRejectedValueOnce(new NetworkError('Request timed out', true)).mockResolvedValueOnce(reviewers as never);
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(PersonalPinSheet, {}), host!));
    await act(async () => { void askCoachModeSignIn('to open Coach Mode'); await new Promise((r) => setTimeout(r, 0)); });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const err = host.querySelector('[data-testid=coach-list-error]');
    expect(err?.textContent).toMatch(/took too long to answer \(the wifi may be fine\)/);
    expect(host.textContent).not.toContain('Loading coaches…');
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=coach-list-retry]')!.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(get).toHaveBeenCalledTimes(2);
    expect(host.querySelector('[data-testid=coach-list-error]')).toBeNull();
    expect(host.querySelector('.coach-tile')?.textContent /* v1.14.137: photo tiles */).toContain('Milo');
  });
  it('while it loads it still says "Loading coaches…"; no wifi says no wifi', async () => {
    reviewersInfo.value = null; reviewersError.value = null;
    vi.spyOn(api, 'getReviewers').mockRejectedValue(new NetworkError());
    await loadReviewers();
    expect(reviewersError.value).toMatch(/no wifi/);
  });
  it('a list that loaded before is kept on a later failure (no error shown)', async () => {
    reviewersInfo.value = reviewers as typeof reviewersInfo.value;
    vi.spyOn(api, 'getReviewers').mockRejectedValue(new NetworkError('Request timed out', true));
    await loadReviewers();
    expect(reviewersInfo.value?.reviewers[0].first).toBe('Milo');
    expect(reviewersError.value).toBeNull();
  });
  it('the login: a failed read is not "no coaches set up": it sets the error (lock screen Try again); a good read clears it', async () => {
    vi.spyOn(api, 'loginCoaches').mockRejectedValueOnce(new NetworkError('Request timed out', true)).mockResolvedValueOnce({ coaches: [{ key: 'milo', first: 'Milo', title: 'Coach' }] } as never);
    await loadLoginCoaches();
    expect(loginCoaches.value).toBeNull();
    expect(loginCoachesError.value).toMatch(/took too long/);
    await loadLoginCoaches();
    expect(loginCoachesError.value).toBeNull();
    expect(loginCoaches.value?.coaches).toHaveLength(1);
  });
  it('the lock screen shows the error with Try again above the passcode pad', () => {
    const app = fs.readFileSync('src/ui/App.tsx', 'utf8');
    expect(app).toMatch(/!loginCoaches\.value && loginCoachesError\.value[\s\S]{0,400}data-testid="login-coaches-retry" onClick=\{\(\) => void loadLoginCoaches\(\)\}/);
  });
});

describe('item 13: a reload never ends on net::ERR_FAILED from the service worker', () => {
  const cfg = fs.readFileSync('vite.config.ts', 'utf8');
  const handler = cfg.slice(cfg.indexOf('handlerDidError'), cfg.indexOf('devOptions'));
  it('the page handler asks the network once more, then the saved page, then a page with Reload; never Response.error()', () => {
    expect(handler).toMatch(/await fetch\(request\)/);
    expect(handler).toMatch(/pathname === '\/index\.html'/);
    expect(handler).toMatch(/<a href="\/"[^>]*>Reload<\/a>/);
    expect(handler).not.toMatch(/\.reload\(/); // loop-safe: the worker never reloads a page (v1.14.47 rule)
    expect(handler).toMatch(/status: 503/);
    expect(handler).not.toMatch(/Response\.error\(\)/);
    expect(handler.indexOf('await fetch(request)')).toBeLessThan(handler.indexOf("pathname === '/index.html'"));
  });
});
