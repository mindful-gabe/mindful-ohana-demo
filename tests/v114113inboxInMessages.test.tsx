/** @vitest-environment happy-dom */
// With MIMA_INBOX_IN_MESSAGES enabled, the Admin sidebar opens Messages filtered to the Admin Inbox group.
// "Show all" clears the filter; the standalone Inbox screen stays one tap away (not retired). Made-up items; no network.
// @ts-expect-error plain .mjs server module
import { PROFILES } from '../server/config.mjs';
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { actionItems, inboxThreads, messagesFilter, resetActionItems, shownMessagesList } from '../src/state/actionItems';
import { officeStatus } from '../src/state/office';
import { ActionItemsToday } from '../src/ui/ActionItems';
import { inboxInMessagesEnabled } from '../server/inboxInMessages.mjs';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig } from '../server/secure.mjs';

const today = new Date().toISOString().slice(0, 10);
function fixture() {
  officeStatus.value = { enabled: true, actionItems: true, inboxInMessages: true } as never;
  actionItems.value = [
    { id: 'recDemolnJaOeXWwl', title: 'Call back about Tuesday', priority: 'High', section: 'today', category: 'Concern', studentIds: [], students: [] },
    { id: 'recDemoRygDRlDSJd', title: 'Card on file expired', priority: 'Critical', section: 'today', category: 'Billing', studentIds: [], students: [] },
  ] as never;
  inboxThreads.value = [
    { id: 'th1', kind: 'item', title: 'Call the Sample family about Saturday', status: 'open', urgency: 'today', priority: 'urgent', actionDue: today, actionBy: 'renee', lastEntryAt: new Date().toISOString(), unread: false } as never,
  ];
}
let host: HTMLElement | null = null;
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  messagesFilter.value = null; resetActionItems(); officeStatus.value = null;
});

describe('the flag', () => {
  it('unset: TEST on, LIVE off; explicit wins; MIMA_FLAG_DEFAULTS=0 turns the TEST default off', () => {
    expect(inboxInMessagesEnabled({}, 'test')).toBe(true);
    expect(inboxInMessagesEnabled({}, 'production')).toBe(false);
    expect(inboxInMessagesEnabled({ MIMA_INBOX_IN_MESSAGES: '0' }, 'test')).toBe(false);
    expect(inboxInMessagesEnabled({ MIMA_FLAG_DEFAULTS: '0' }, 'test')).toBe(false);
    expect(inboxInMessagesEnabled({ MIMA_INBOX_IN_MESSAGES: '1' }, 'production')).toBe(true);
  });
  it('the server config carries it (TEST profile)', () => {
    const cfg = loadSecureConfig({ AIRTABLE_PAT: 'patFAKEinbox113.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4719'), MIMA_COACH_PIN_HASH: hashPin('5826'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', AIRTABLE_BASE_ID: PROFILES.test.baseId });
    expect(cfg.inboxInMessages).toBe(true);
  });
});

describe('Messages filtered to the Admin Inbox', () => {
  it('no filter: everything (as before)', () => {
    fixture();
    const t = shownMessagesList.value.find((s) => s.key === 'today')!;
    expect(t.groups.map((g) => g.category)).toEqual(['Concern', 'Billing', 'Admin Inbox']);
  });
  it('filter: only the Admin Inbox group, counts follow; a bar says so with Show all and Open the Inbox screen', async () => {
    fixture();
    messagesFilter.value = 'admin-inbox';
    const t = shownMessagesList.value.find((s) => s.key === 'today')!;
    expect(t.groups.map((g) => g.category)).toEqual(['Admin Inbox']);
    expect(t.count).toBe(1);
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(ActionItemsToday, {}), host!));
    expect(host.querySelector('[data-testid=inbox-filter]')!.textContent).toMatch(/Showing only the Admin Inbox/);
    expect(host.querySelectorAll('[data-testid=inbox-row]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-testid=action-item]')).toHaveLength(0);
    expect(host.querySelector('[data-testid=inbox-filter-screen]')!.textContent).toBe('Open the Inbox screen');
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=inbox-filter-clear]')!.click(); });
    expect(messagesFilter.value).toBeNull();
    expect(host.querySelectorAll('[data-testid=action-item]')).toHaveLength(2);
    expect(host.querySelector('[data-testid=inbox-filter]')).toBeNull();
  });
  it('wiring: only the Admin Inbox entry opens it filtered; every other Messages open clears the filter; the screen still opens', () => {
    const app = fs.readFileSync('src/admin/AdminApp.tsx', 'utf8');
    expect(app).toMatch(/destination === 'office-inbox' && inboxInMessagesOn\(\)\) \{ openInboxInMessages\(onClose\); return; \}/);
    expect(app).toMatch(/m\.openMessages\(\{ filter: 'admin-inbox' \}\)/);
    expect(app).toMatch(/initialScreen === 'office-inbox' \? 'office-inbox'/); // "Open the Inbox screen" lands on the standalone screen
    expect(fs.readFileSync('src/ui/Messages.tsx', 'utf8')).toMatch(/messagesFilter\.value = opts\.filter \?\? null;/);
  });
});
