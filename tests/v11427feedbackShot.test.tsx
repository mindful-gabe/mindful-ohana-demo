/** @vitest-environment happy-dom */
// v1.14.27 (Gabe 22 Nov 2026, item 6): App feedback: "Include screenshot of current screen" checkbox, ON by default, with a
// thumbnail of the screen behind the dialog (the dialog left out); photo upload is a small secondary link. Mock API.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';

const SHOT = 'data:image/jpeg;base64,' + 'A'.repeat(200);
const capture = vi.fn(async (_exclude: (el: Element) => boolean) => SHOT);
vi.mock('../src/ui/screenCapture', () => ({ captureScreen: (ex: (el: Element) => boolean) => capture(ex) }));

import { FeedbackSheet, feedbackOpen } from '../src/ui/FeedbackSheet';
import { reviewerSession } from '../src/state/review';
import { api } from '../src/api';
import { setTestTool } from '../src/testTools';

let host: HTMLDivElement;
const flush = async () => {
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
};
beforeEach(() => {
  setTestTool('latencyMs', 0);
  host = document.createElement('div');
  document.body.appendChild(host);
  reviewerSession.value = { token: 'p', expiresAt: Date.now() + 60_000, reviewer: { key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true } } as never;
});
afterEach(async () => {
  feedbackOpen.value = false;
  await act(async () => render(null, host));
  host.remove();
  reviewerSession.value = null;
  capture.mockClear();
  vi.restoreAllMocks();
});
async function openSheet() {
  await act(async () => render(<FeedbackSheet />, host));
  await act(async () => {
    feedbackOpen.value = true;
  });
  await flush();
}
const box = () => host.querySelector('.feedback__shotcheck input') as HTMLInputElement;
async function typeAndSend(text: string) {
  const ta = host.querySelector('textarea') as HTMLTextAreaElement;
  ta.value = text;
  await act(async () => {
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const send = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Send with my PIN') as HTMLButtonElement;
  await act(async () => {
    send.click();
  });
  await flush();
}

describe('v1.14.27 feedback screenshot checkbox', () => {
  it('ON by default with a thumbnail; the old "Add a photo" button is gone; a photo is a small link', async () => {
    await openSheet();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain('Include screenshot of current screen');
    expect(box().checked).toBe(true);
    expect((host.querySelector('.feedback__thumb') as HTMLImageElement).getAttribute('src')).toBe(SHOT);
    expect(host.textContent).not.toContain('Add a photo (camera or library, optional)');
    expect(host.querySelector('.feedback__photolink')?.textContent).toContain('or attach a photo instead');
  });
  it('the dialog itself is left out of the picture', async () => {
    await openSheet();
    const exclude = capture.mock.calls[0][0];
    const wrap = host.querySelector('.feedback-wrap') as Element;
    expect(wrap).toBeTruthy();
    expect(exclude(wrap)).toBe(true);
    expect(exclude(document.body)).toBe(false);
  });
  it('sent with the feedback when ticked', async () => {
    const spy = vi.spyOn(api, 'sendFeedback');
    await openSheet();
    await typeAndSend('The date swipe is slow');
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.mock.calls[0][0].screenshot).toBe(SHOT);
  });
  it('not sent when unticked (and the thumbnail hides)', async () => {
    const spy = vi.spyOn(api, 'sendFeedback');
    await openSheet();
    await act(async () => {
      box().checked = false;
      box().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('.feedback__thumb')).toBeNull();
    await typeAndSend('No picture please');
    expect(spy.mock.calls[0][0].screenshot).toBeNull();
  });
  it('the capture uses html2canvas-pro, loaded only when feedback opens, and stays under the server limit', () => {
    const src = readFileSync('src/ui/screenCapture.ts', 'utf8');
    expect(src).toMatch(/await import\('html2canvas-pro'\)/);
    expect(src).toMatch(/MAX_CHARS = 650_000/);
    expect(JSON.parse(readFileSync('package.json', 'utf8')).dependencies['html2canvas-pro']).toBe('2.6.3');
  });
});
