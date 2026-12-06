/** @vitest-environment happy-dom */
// v1.14.69 (queue E phase 3): the Action Item detail shows the family's Quo texts (read only) and Open in Quo opens on the parent's
// number with the SIGNED reply filled in. Flag off = no Quo call and the v1.14.67 behaviour. Mock API, made-up people, 555 numbers.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type ActionItemDetail } from '../src/api';
import { ActionItemDetailSheet } from '../src/ui/ActionItems';
import { openActionItem, resetActionItems } from '../src/state/actionItems';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';

const detail = (): ActionItemDetail => ({ id: 'recDemolnJaOeXWwl', title: 'Call back about Tuesday', detail: '', studentIds: ['recDemoToVcDoAwpu'], students: ['Sample Kid'], category: 'Concern', priority: 'High', neededBy: null, whenDue: null, source: null, assignedTo: null, draftedBy: null, status: 'Open', created: null, section: 'today', overdue: false,
  studentType: null, guardian1: 'Pat Guardian', guardian2: null, guardian1Log: '', guardian2Log: '', aiLog: '', proposedSms: 'Aloha Pat! Tuesday works.', proposedActions: '', actionReport: '', sentAt: null, quoSent: false, addResponse: '', sendValue: null, actValue: null });
let host: HTMLDivElement | null = null;
const tick = async () => { for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const signIn = () => {
  const expiresAt = Date.now() + 60_000;
  reviewerSession.value = { token: 'demo-reviewer-gabe', expiresAt, reviewer: { key: 'gabe', label: 'Head Coach Gabe', first: 'Gabe', title: 'Head Coach', head: true } };
  elevation.value = { token: 'fixture-coach', role: 'coach', gymId: 'demo', expiresAt };
};
const open = async () => {
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => render(h(ActionItemDetailSheet, {}), host!));
  await act(async () => { await openActionItem('recDemolnJaOeXWwl'); });
  await tick();
  return host;
};
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  vi.restoreAllMocks(); resetActionItems(); reviewerSession.value = null; elevation.value = null; officeStatus.value = null; document.body.innerHTML = '';
});

describe('Quo history in the item detail', () => {
  it('flag on: the texts show newest first; Open in Quo opens the parent\'s number with the signed reply (in place, no new tab)', async () => {
    officeStatus.value = { enabled: true, actionItems: true, actionItemsQuo: true } as never;
    signIn();
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail(), writes: false });
    const recent = vi.spyOn(api, 'getActionItemRecent').mockResolvedValue({ complete: true, days: 30, quoTo: [{ name: 'Pat Guardian', phone: '+18085550100' }], messages: [
      { guardian: 'Pat Guardian', direction: 'outgoing', text: 'Let me check!', at: '2026-11-25T19:30:00.000Z' },
      { guardian: 'Pat Guardian', direction: 'incoming', text: 'Can Sample do Tuesdays?', at: '2026-11-25T19:10:00.000Z' },
    ] });
    const root = await open();
    expect(recent).toHaveBeenCalledWith('recDemolnJaOeXWwl', 'fixture-coach');
    const items = [...root.querySelectorAll('[data-testid=ai-quo-history] .ai-quo__msg p')].map((p) => p.textContent);
    expect(items).toEqual(['Let me check!', 'Can Sample do Tuesdays?']);
    const a = root.querySelector<HTMLAnchorElement>('[data-testid=ai-quo]')!;
    expect(a.textContent).toBe('Open in Quo (Pat Guardian)');
    expect(a.getAttribute('target')).toBeNull();
    const href = a.getAttribute('href')!;
    expect(href.startsWith('openphone://message?number=%2B18085550100')).toBe(true);
    expect(decodeURIComponent(href)).toContain('text=Aloha Pat! Tuesday works.\nAloha, Coach Gabe (drafted with some AI help)');
  });
  it('flag on but no Quo key on the site: says which settings are missing; the Airtable log still shows', async () => {
    officeStatus.value = { enabled: true, actionItems: true, actionItemsQuo: true } as never;
    signIn();
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail(), writes: false });
    const { ApiError } = await import('../src/api');
    vi.spyOn(api, 'getActionItemRecent').mockRejectedValue(new ApiError(503, 'quo_not_configured', 'Quo history needs QUO_API_KEY and QUO_FROM_NUMBER on this site.'));
    const root = await open();
    expect(root.querySelector('[data-testid=ai-quo-error]')!.textContent).toMatch(/QUO_API_KEY and QUO_FROM_NUMBER/);
    expect(root.querySelector('[data-testid=ai-no-history]')).toBeTruthy();
  });
  it('flag off: no Quo call; Open in Quo is the web inbox as before', async () => {
    officeStatus.value = { enabled: true, actionItems: true } as never;
    signIn();
    vi.spyOn(api, 'getActionItem').mockResolvedValue({ item: detail(), writes: false });
    const recent = vi.spyOn(api, 'getActionItemRecent');
    const root = await open();
    expect(recent).not.toHaveBeenCalled();
    expect(root.querySelector('[data-testid=ai-quo-history]')).toBeNull();
    expect(root.querySelector<HTMLAnchorElement>('[data-testid=ai-quo]')!.getAttribute('href')).toBe('https://my.quo.com/');
  });
});
