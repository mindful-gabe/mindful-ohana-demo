/** @vitest-environment happy-dom */
// v1.14.64: Office merged into Admin, called "Admin" everywhere. With MIMA_ADMIN_HUB on, Coach
// tools has ONE "Admin" tile. Milo and Thea keep Check-ins, Promotions and Messages inside it; only Gabe and Renee get the
// Admin console. Messages lists the Airtable Action Items (read only unless the server turns writes on). Made-up data.
import 'fake-indexeddb/auto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { CoachMenu } from '../src/ui/CoachMenu';
import { AdminHubSheet, adminHubOpen } from '../src/ui/AdminHub';
import { ActionItemsToday } from '../src/ui/ActionItems';
import { loadActionItems, resetActionItems, writeActionItem } from '../src/state/actionItems';
import { reviewerSession } from '../src/state/review';
import { elevation, toast } from '../src/state/store';
import { officeOpen, officeStatus } from '../src/state/office';
import { retentionOpen } from '../src/state/retention';
import { promotionsOpen } from '../src/state/promotions';

let host: HTMLDivElement;
const tick = async () => { for (let i = 0; i < 6; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(node: preact.ComponentChildren) {
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => { render(node, host); }); await tick();
}
async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button, selector).toBeTruthy();
  await act(async () => { button!.click(); }); await tick();
}
const ITEMS = [
  { id: 'recDemolnJaOeXWwl', title: 'Call back about class time', detail: '', studentIds: [], students: ['Kid Alpha'], category: 'Concern', priority: 'High', neededBy: '2026-11-28', whenDue: null, source: null, assignedTo: null, draftedBy: null, status: 'Open', created: null, section: 'today', overdue: false },
  { id: 'recDemoRygDRlDSJd', title: 'Low one', detail: '', studentIds: [], category: 'Other', priority: 'Low', neededBy: null, whenDue: null, source: null, assignedTo: null, draftedBy: null, status: 'Open', created: null, section: 'today', overdue: false },
] as const;
function signIn(key: string, extra: Record<string, unknown> = {}) {
  const expiresAt = Date.now() + 60_000;
  reviewerSession.value = { token: 'fixture-personal-session', expiresAt, reviewer: { key, label: key, first: key, title: 'Coach', head: false } };
  elevation.value = { token: 'fixture-coach-session', role: 'coach', gymId: 'fixture', expiresAt };
  officeStatus.value = { enabled: true, adminApp: true, adminPeople: ['gabe', 'renee'], adminOffice: true, adminHub: true, retention: true, promotions: true, actionItems: true, ...extra } as never;
}
afterEach(async () => {
  if (host) { await act(async () => { render(null, host); }); host.remove(); }
  vi.restoreAllMocks(); reviewerSession.value = null; elevation.value = null; adminHubOpen.value = false;
  officeStatus.value = null; officeOpen.value = false; toast.value = null; retentionOpen.value = false; promotionsOpen.value = false;
  resetActionItems();
});

describe('one "Admin" tile (MIMA_ADMIN_HUB on)', () => {
  it('Milo: one Admin tile; no separate Office / Check-ins / Promotions / Admin tiles; never the word "Office"', async () => {
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [], complete: true, writes: false });
    signIn('milo');
    await mount(<CoachMenu />); await click('[data-testid=coach-menu]');
    const labels = [...host.querySelectorAll('.coach-menu__list .office-btn__label')].map((e) => e.textContent);
    expect(labels.filter((l) => l === 'Admin')).toHaveLength(1);
    expect(host.querySelector('[data-testid=admin-hub-tile]')).toBeTruthy();
    expect(host.querySelector('[data-testid=admin-app-tile]')).toBeNull();
    expect(host.querySelector('.checkins-btn, .promo-btn')).toBeNull();
    expect(host.querySelector('.coach-menu__list')!.textContent).not.toMatch(/Office/);
  });
  it('Milo keeps Check-ins, Promotions and Messages inside Admin, but no Admin console', async () => {
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [...ITEMS] as never, complete: true, writes: false });
    signIn('milo');
    adminHubOpen.value = true;
    await mount(<AdminHubSheet />);
    const keys = [...host.querySelectorAll('[data-testid^=admin-hub-]')].map((e) => e.getAttribute('data-testid'));
    expect(keys).toEqual(['admin-hub-checkins', 'admin-hub-promotions', 'admin-hub-messages']);
    expect(host.textContent).not.toMatch(/Office/);
    await click('[data-testid=admin-hub-checkins]');
    expect(retentionOpen.value).toBe(true);
    expect(adminHubOpen.value).toBe(false);
  });
  it('Gabe and Renee also get the Admin console', async () => {
    for (const who of ['gabe', 'renee']) {
      signIn(who);
      adminHubOpen.value = true;
      await mount(<AdminHubSheet />);
      expect(host.querySelector('[data-testid=admin-hub-console]'), who).toBeTruthy();
      await act(async () => { render(null, host); }); host.remove();
    }
  });
  it('flag off (LIVE today): the old separate tiles, renamed (no "Office" label)', async () => {
    signIn('gabe', { adminHub: false });
    await mount(<CoachMenu />); await click('[data-testid=coach-menu]');
    expect(host.querySelector('[data-testid=admin-hub-tile]')).toBeNull();
    expect(host.querySelector('.checkins-btn')).toBeTruthy();
    expect(host.querySelector('.coach-menu__list')!.textContent).not.toMatch(/Office/);
  });
  it('the Promotions and Messages items open their screens', async () => {
    signIn('milo');
    adminHubOpen.value = true;
    await mount(<AdminHubSheet />);
    await click('[data-testid=admin-hub-promotions]');
    expect(promotionsOpen.value).toBe(true);
  });
});

describe('Messages: Airtable Action Items', () => {
  it('lists today\'s items grouped by Category, most urgent first; no write buttons when writes are off (v1.14.67 list)', async () => {
    const get = vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [...ITEMS] as never, complete: true, writes: false });
    signIn('milo');
    await loadActionItems(true);
    expect(get).toHaveBeenCalledWith('fixture-coach-session');
    await mount(<ActionItemsToday />);
    const cards = [...host.querySelectorAll('[data-testid=action-item]')];
    expect(cards).toHaveLength(2);
    expect(cards[0].textContent).toContain('Call back about class time');
    expect(cards[0].textContent).toContain('Kid Alpha');
    expect([...host.querySelectorAll('.action-group__title')].map((e) => e.textContent)).toEqual(['Concern', 'Other']);
    expect(host.querySelector('.action-item__close, [data-testid=ai-close]')).toBeNull();
  });
  it('the server saying writes:true is not enough when the status flag is off: nothing is written', async () => {
    vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [...ITEMS] as never, complete: true, writes: true });
    const w = vi.spyOn(api, 'writeActionItem');
    signIn('milo');
    await loadActionItems(true);
    expect(await writeActionItem('recDemolnJaOeXWwl', { op: 'close' })).toBe(false);
    expect(w).not.toHaveBeenCalled();
  });
  it('only the server\'s action_items_off says "off"; any other failure (e.g. an Airtable 404) says it could not load', async () => {
    const { ApiError } = await import('../src/api');
    const { actionItemsError } = await import('../src/state/actionItems');
    signIn('milo');
    vi.spyOn(api, 'getActionItems').mockRejectedValueOnce(new ApiError(404, 'not_found', 'Not found.'));
    await loadActionItems(true);
    expect(actionItemsError.value).toMatch(/Couldn't load action items/);
    vi.spyOn(api, 'getActionItems').mockRejectedValueOnce(new ApiError(404, 'action_items_off', 'Off.'));
    await loadActionItems(true);
    expect(actionItemsError.value).toBe('Action items are off on this site.');
  });
  it('off (flag off): nothing is read and nothing shows', async () => {
    const get = vi.spyOn(api, 'getActionItems');
    signIn('milo', { actionItems: false });
    await loadActionItems(true);
    expect(get).not.toHaveBeenCalled();
    await mount(<ActionItemsToday />);
    expect(host.querySelector('[data-testid=action-items]')).toBeNull();
  });
  it('the Messages sheet includes the Action Items sections and loads them when Messages opens', () => {
    const src = readFileSync('src/ui/Messages.tsx', 'utf8');
    expect(src).toMatch(/<ActionItemsToday \/>\s*<ActionItemsLaterSections \/>/);
    expect(src).toMatch(/void loadActionItems\(true\);/);
  });
});

describe('"Admin" everywhere, never "Office" (user-visible strings in src/)', () => {
  // String literals and JSX text only; comments, imports and identifiers (OfficePanel, officeStatus, ...) are internal.
  // Kept: the stored coach job title 'Office' (server/coachPins.mjs COACH_TITLES and the demo list; a data value).
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(tsx?|mjs)$/.test(f) ? [p] : [];
  });
  it('no quoted string or JSX text says "Office"', () => {
    const hits: string[] = [];
    for (const f of files('src')) {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n')
        .filter((l) => !/^\s*(\/\/|import |\*)/.test(l)).map((l) => l.replace(/\s\/\/.*$/, ''));
      code.forEach((l, i) => {
        const strings = [...l.matchAll(/'([^'\\]*(?:\\.[^'\\]*)*)'|"([^"\\]*(?:\\.[^"\\]*)*)"|`([^`]*)`|>([^<>{}]+)</g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? '');
        if (/titles: \[[^\]]*'Office'/.test(l)) return; // the stored coach job title (demo list)
        for (const s of strings) if (/\bOffice\b/.test(s)) hits.push(`${f}:${i + 1}: ${s.trim().slice(0, 80)}`);
      });
      // v1.14.66 (Gemini review of 1.14.64): JSX text that spans lines ("<span /> Checking Office access…"), and "the office" in
      // sentences. The whole file at once, comments removed.
      const flat = code.join('\n');
      for (const m of flat.matchAll(/>([^<>{}]*)</g)) if (/\bOffice\b|\bthe office\b/i.test(m[1]) && /\s/.test(m[1].trim()) && !/[=;?'"`]/.test(m[1])) hits.push(`${f}: JSX text: ${m[1].trim().slice(0, 80)}`);
      for (const m of flat.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)) {
        const t = m[1] ?? m[2] ?? m[3] ?? '';
        if (/\b(the|ask the|for the) office\b|\boffice (actions|staff)\b/i.test(t)) hits.push(`${f}: "${t.slice(0, 80)}"`);
      }
    }
    // the server's messages reach the screen too
    for (const f of files('server')) {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/.*$/, ''));
      code.forEach((l, i) => {
        if (/COACH_TITLES/.test(l)) return;
        for (const m of l.matchAll(/(?:message|text|error|label)\s*:\s*'([^']*)'|(?:message|text|label)\s*:\s*"([^"]*)"/g)) {
          const t = m[1] ?? m[2] ?? '';
          if (/\bOffice\b|\bthe office\b|Kelly\b/i.test(t)) hits.push(`${f}:${i + 1}: ${t.slice(0, 80)}`);
        }
        if (/'[^']*\b(Admin Kelly|the office)\b[^']*'/i.test(l)) hits.push(`${f}:${i + 1}: ${l.trim().slice(0, 80)}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
