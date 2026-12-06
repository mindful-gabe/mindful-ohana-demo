/** @vitest-environment happy-dom */
// v1.14.95 (MIMA_ACTION_ITEMS_REDRAFT): the item says what Redraft does before the tap, and what it did after: applied (new reply shown,
// old one kept in the bot's context, nothing sent) or only requested (left for the bot, with the server's reason). Mock API; made-up item.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type ActionItemDetail } from '../src/api';
import { ActionItemDetailSheet } from '../src/ui/ActionItems';
import { actionItemsWrites, openActionItem, resetActionItems } from '../src/state/actionItems';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';

const detail = (over: Partial<ActionItemDetail> = {}): ActionItemDetail => ({ id: 'recDemolnJaOeXWwl', title: 'Call back about Tuesday', detail: '', studentIds: [], students: ['Sample Kid'], category: 'Concern', priority: 'High', neededBy: null, whenDue: null, source: null, assignedTo: null, draftedBy: null, status: 'Open', created: null, section: 'today', overdue: false,
  studentType: null, guardian1: 'Pat Guardian', guardian2: null, guardian1Log: '', guardian2Log: '', aiLog: 'Bot: drafted.', proposedSms: 'Aloha Pat! Tuesday works.', proposedActions: '', actionReport: '', sentAt: null, quoSent: false, addResponse: '', sendValue: null, actValue: null, ...over } as ActionItemDetail);
let host: HTMLDivElement | null = null;
const tick = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function open(status: Record<string, unknown>) {
  officeStatus.value = { enabled: true, actionItems: true, actionItemsWrites: true, ...status } as never;
  const expiresAt = Date.now() + 60_000;
  reviewerSession.value = { token: 'personal-fixture', expiresAt, reviewer: { key: 'gabe', label: 'Head Coach Gabe', first: 'Gabe', title: 'Head Coach', head: true } };
  elevation.value = { token: 'coach-fixture', role: 'coach', gymId: 'demo', expiresAt };
  vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail(), writes: true });
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => render(h(ActionItemDetailSheet, {}), host!));
  await act(async () => { await openActionItem('recDemolnJaOeXWwl'); });
  actionItemsWrites.value = true;
  await tick();
  const box = host.querySelector<HTMLTextAreaElement>('textarea.ai-detail__reply')!;
  await act(async () => { box.value = 'Say Tuesday at 4 works.'; box.dispatchEvent(new Event('input', { bubbles: true })); });
  return host;
}
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  vi.restoreAllMocks(); resetActionItems(); reviewerSession.value = null; elevation.value = null; officeStatus.value = null; document.body.innerHTML = '';
});

describe('Redraft in the item (v1.14.95)', () => {
  it('flag on: says Redraft rewrites now; after it, the new reply shows and it says the old one is kept, nothing sent', async () => {
    const root = await open({ actionItemsRedraft: true });
    expect(root.querySelector('[data-testid=ai-redraft-hint]')!.textContent).toMatch(/rewrites the suggested reply now/);
    const write = vi.spyOn(api, 'writeActionItem').mockResolvedValue({ ok: true, id: 'recDemolnJaOeXWwl', previousStatus: 'Open', redraft: 'applied',
      item: detail({ proposedSms: 'Aloha Pat! Tuesday at 4 works. See you then!', aiLog: 'Bot: drafted.\n\n[Nov 27, 2026 4:05 PM HST] Previous suggested reply (replaced by redraft, Gabe): Aloha Pat! Tuesday works.', addResponse: 'Say Tuesday at 4 works.' }) });
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [], writes: true } as never);
    await act(async () => { root.querySelector<HTMLButtonElement>('[data-testid=ai-redraft]')!.click(); });
    await tick();
    expect(write).toHaveBeenCalledWith('recDemolnJaOeXWwl', { op: 'response', text: 'Say Tuesday at 4 works.', redraft: true }, 'coach-fixture', 'personal-fixture');
    expect(root.querySelector('[data-testid=ai-redraft-applied]')!.textContent).toMatch(/Redrafted ✓.*Nothing was sent/);
    expect(root.querySelector('[data-testid=ai-reply]')!.textContent).toContain('Tuesday at 4 works');
    expect(root.textContent).toContain('Previous suggested reply (replaced by redraft, Gabe)');
  });
  it('only requested (no AI / AI failed): shows the server\'s reason', async () => {
    const root = await open({ actionItemsRedraft: true });
    vi.spyOn(api, 'writeActionItem').mockResolvedValue({ ok: true, id: 'recDemolnJaOeXWwl', previousStatus: 'Open', redraft: 'requested',
      message: "The AI redraft didn't work this time. Your request is saved for the bot.", item: detail({ redraftRequested: true, addResponse: 'Say Tuesday at 4 works.' } as never) });
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [], writes: true } as never);
    await act(async () => { root.querySelector<HTMLButtonElement>('[data-testid=ai-redraft]')!.click(); });
    await tick();
    expect(root.querySelector('[data-testid=ai-redraft-requested]')!.textContent).toMatch(/saved for the bot/);
  });
  it('flag off: no "rewrites now" promise (the request-only wording stays)', async () => {
    const root = await open({});
    expect(root.querySelector('[data-testid=ai-redraft-hint]')).toBeNull();
  });
});

describe('v1.14.101: Redraft also redrafts the suggested action (Gabe 28 Nov)', () => {
  it('an item with a suggested action says both are rewritten (nothing sent or acted on), and after it says both are in place', async () => {
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail({ proposedActions: 'Move Finn to Tue 3:10' }), writes: true });
    officeStatus.value = { enabled: true, actionItems: true, actionItemsWrites: true, actionItemsRedraft: true } as never;
    const expiresAt = Date.now() + 60_000;
    reviewerSession.value = { token: 'personal-fixture', expiresAt, reviewer: { key: 'gabe', label: 'Head Coach Gabe', first: 'Gabe', title: 'Head Coach', head: true } };
    elevation.value = { token: 'coach-fixture', role: 'coach', gymId: 'demo', expiresAt };
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(ActionItemDetailSheet, {}), host!));
    await act(async () => { await openActionItem('recDemolnJaOeXWwl'); });
    actionItemsWrites.value = true;
    await tick();
    const box = host.querySelector<HTMLTextAreaElement>('textarea.ai-detail__reply')!;
    await act(async () => { box.value = 'Start Dec 1.'; box.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(host.querySelector('[data-testid=ai-redraft-hint]')!.textContent).toMatch(/and the suggested action too.*nothing is acted on/);
    vi.spyOn(api, 'writeActionItem').mockResolvedValue({ ok: true, id: 'recDemolnJaOeXWwl', previousStatus: 'Open', redraft: 'applied',
      item: detail({ proposedSms: 'Aloha Pat! Dec 1 it is.', proposedActions: 'Move Finn to Tue 3:10 from Dec 1' }) });
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [], writes: true } as never);
    await act(async () => { host!.querySelector<HTMLButtonElement>('[data-testid=ai-redraft]')!.click(); });
    await tick();
    expect(host.querySelector('[data-testid=ai-redraft-applied]')!.textContent).toMatch(/new reply and suggested action are in place.*Nothing was sent/);
  });
  it('the action AI failed: it says the reply was redrafted and the action was not changed', async () => {
    const root = await open({ actionItemsRedraft: true });
    vi.spyOn(api, 'writeActionItem').mockResolvedValue({ ok: true, id: 'recDemolnJaOeXWwl', previousStatus: 'Open', redraft: 'applied',
      message: "The reply was redrafted; the suggested action wasn't changed this time.", item: detail({ proposedSms: 'New', proposedActions: 'Move Finn' }) });
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [], writes: true } as never);
    await act(async () => { root.querySelector<HTMLButtonElement>('[data-testid=ai-redraft]')!.click(); });
    await tick();
    expect(root.querySelector('[data-testid=ai-redraft-applied]')!.textContent).toMatch(/suggested action wasn't changed this time\. Nothing was sent/);
  });
});
