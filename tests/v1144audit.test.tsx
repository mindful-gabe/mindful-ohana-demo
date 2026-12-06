/** @vitest-environment happy-dom */
// v1.14.4 gap audit: fixes for the partial items. Mock data only.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { messages, messagesOpen, smsStatus, type ProposedMessage } from '../src/state/messages';
import { MessagesSheet } from '../src/ui/Messages';

const css = readFileSync('src/styles/v114.css', 'utf8');

describe('C6 photo states on EVERY big photo (Student details, Coach details, Coach view), not only the cards', () => {
  for (const box of ['sv2__photo', 'cv-top__photo', 'essentials__photo']) {
    it(`${box}: unmarked = full grayscale, absent = 50% darker + black border, present = bold green border`, () => {
      expect(css).toMatch(new RegExp(`\\.${box}\\.photo-mark--blank \\.photo-img[^{]*\\{ filter: grayscale\\(1\\) !important`));
      expect(css).toMatch(new RegExp(`\\.${box}\\.photo-mark--absent \\.photo-img[^{]*\\{ filter: brightness\\(0\\.5\\) !important`));
      expect(css).toMatch(new RegExp(`\\.${box}\\.photo-mark--absent::after[^{]*\\{ box-shadow: inset 0 0 0 4px #000; \\}`));
      expect(css).toMatch(new RegExp(`\\.${box}\\.photo-mark--present::after[^{]*\\{ box-shadow: inset 0 0 0 6px #00E676`));
    });
  }
  it('the future-day (planned) cards are not touched: the rules name the details boxes only, never .card__photo', () => {
    const block = css.slice(css.indexOf('v1.14.4 (gap audit, Gabe t300u C6'));
    expect(block.slice(0, block.indexOf('v1.14.4 (gap audit): phone Student details header'))).not.toMatch(/card__photo|\.photo-mark--blank \.photo-img,\s*\.photo-mark/);
  });
  it('phone Student details header: the mode pill sits under the name and the class line gets its own row', () => {
    expect(css).toMatch(/@media \(max-width: 600px\) \{\s*\.cv \.cv__head \{ grid-template-columns: auto minmax\(0, 1fr\);/);
    expect(css).toMatch(/\.cv \.cv__head \.cv__when \{ grid-column: 1 \/ -1;/);
  });
});

const draft = (over: Partial<ProposedMessage> = {}): ProposedMessage => ({
  id: 'm1', kind: 'absence-checkin', rowId: 'recDemoZGfORcYmmY', studentName: 'Sample Kid', classLabel: 'Thu 4pm Samurai Squad', date: '2026-11-19',
  guardianName: 'Pat Sample', guardianPhone: '(808) 555-0100', text: 'Aloha Pat, we missed Sample in the Samurai Squad class yesterday!', prevText: null,
  status: 'proposed', createdAt: Date.now(), note: 'made-up', ...over,
});
let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  messages.value = [draft()];
  messagesOpen.value = true;
});
afterEach(() => {
  render(null, host);
  host.remove();
  messages.value = [];
  messagesOpen.value = false;
  smsStatus.value = null;
});

describe('A8 Ask AI before ANTHROPIC_API_KEY is set', () => {
  it('says "not set up yet" up front and disables both Ask AI boxes (no PIN asked, no failed request)', () => {
    smsStatus.value = { enabled: false, testOnly: true, ai: false };
    render(h(MessagesSheet, {}), host);
    expect(host.textContent).toMatch(/Ask AI isn't set up on this site yet/);
    const asks = [...host.querySelectorAll('.msg-card__ask')] as HTMLInputElement[];
    expect(asks.length).toBeGreaterThanOrEqual(2);
    expect(asks.every((x) => x.disabled)).toBe(true);
    const btn = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Ask AI') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
  });
  it('with the key set (or an older server that does not say), Ask AI looks as before', () => {
    smsStatus.value = { enabled: false, testOnly: true, ai: true };
    render(h(MessagesSheet, {}), host);
    expect(host.textContent).not.toMatch(/isn't set up on this site yet/);
    expect(([...host.querySelectorAll('.msg-card__ask')] as HTMLInputElement[]).some((x) => !x.disabled)).toBe(true);
  });
});
