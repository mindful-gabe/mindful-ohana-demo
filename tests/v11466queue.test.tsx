/** @vitest-environment happy-dom */
// v1.14.66 (Gabe Nov 26 queue): CALAHR 1.14.64 findings + Gemini 1.14.64 review findings. Made-up coaches and students.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { CoachMenu, myClockIn } from '../src/ui/CoachMenu';
import { adminHubCount } from '../src/ui/AdminHub';
import { MessagesSheet } from '../src/ui/Messages';
import { actionItems, resetActionItems, todayActionItems, urgentActionItems } from '../src/state/actionItems';
import { clockState } from '../src/state/clockNotice';
import { messages, messagesOpen } from '../src/state/messages';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { elevation } from '../src/state/store';

let host: HTMLDivElement | null = null;
const tick = async () => { for (let i = 0; i < 8; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
const mount = async (node: preact.VNode) => {
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => render(node, host!)); await tick();
  return host;
};
const signIn = (key: string, first: string) => {
  const expiresAt = Date.now() + 60_000;
  reviewerSession.value = { token: `demo-reviewer-${key}`, expiresAt, reviewer: { key, label: `Coach ${first}`, first, title: 'Coach', head: false } };
  elevation.value = { token: 'fixture-coach', role: 'coach', gymId: 'demo', expiresAt };
};
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  vi.restoreAllMocks(); reviewerSession.value = null; elevation.value = null; officeStatus.value = null; clockState.value = {};
  messages.value = []; messagesOpen.value = false; resetActionItems(); document.body.innerHTML = '';
});

describe('CALAHR 1.14.64', () => {
  const css = readFileSync('src/styles/v11463.css', 'utf8');
  it('absent photos: true grayscale, darker (no yellow-brown tint) in every view, Student details .sv__photo included', () => {
    expect(css).toMatch(/\.sv__photo\.photo-mark\.photo-mark--absent \.photo-img, \.sv__photo\.photo-mark\.photo-mark--absent \.photo-initials \{\s*\/\*[^*]*\*\/\s*filter: grayscale\(1\) brightness\(0\.5\) !important/);
    expect(css).not.toMatch(/grayscale\(0\.3\)/);
    for (const st of ['blank', 'present']) expect(css).toContain(`.sv__photo.photo-mark.photo-mark--${st} .photo-img`);
    expect(readFileSync('src/ui/StudentSection.tsx', 'utf8')).toMatch(/class=\{`sv__photo \$\{photoMarkClass\(markOf\(row\)\)\}`\}/);
  });
  it('absent initials tiles: the letters are hidden behind the ABSENT badge', () => {
    expect(css).toMatch(/\.sv__photo\.photo-mark\.photo-mark--absent \.photo-initials \{\s*color: transparent !important/);
    expect(css).toContain('.grid .card.card--absent .card__photo.photo-mark .photo-initials,');
  });
  it('Student Mode pill says what the tap does', () => {
    const src = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    expect(src).toContain("<small>{coach ? 'Tap for student mode' : 'tap for Coach Mode'}</small>");
    expect(src).toContain("'Student Mode. Tap for Coach Mode (coach PIN).'");
  });
});

describe('Gemini 1.14.64', () => {
  it('"Admin Kelly" is gone (Renee), on screen and from the server', () => {
    expect(readFileSync('src/ui/PlaceholderResolveSheet.tsx', 'utf8')).toContain('Duplicate. Tell Renee (Admin).');
    expect(readFileSync('server/secure.mjs', 'utf8')).toContain("message: 'Duplicate. Tell Renee (Admin).'");
  });
  it('Clock in ✓ is for the signed-in coach, not "anyone is clocked in"', async () => {
    officeStatus.value = { enabled: true, payrollClock: true, clockV2: true } as never;
    signIn('milo', 'Milo');
    clockState.value = { gabe: { name: 'Gabe', since: new Date().toISOString() } };
    expect(myClockIn()).toBe(false);
    const root = await mount(h(CoachMenu, {}));
    await act(async () => { root.querySelector<HTMLButtonElement>('[data-testid=coach-menu]')!.click(); }); await tick();
    const btn = root.querySelector('[data-testid=menu-clock-in]')!;
    expect(btn.getAttribute('aria-pressed')).toBe('false');
    expect(btn.textContent).toBe('Clock in');
    expect(root.querySelector('[data-testid=menu-clocked-in-since]')?.textContent).toContain('Gabe clocked in since');
    clockState.value = { ...clockState.value, milo: { name: 'Milo', since: new Date().toISOString() } };
    await tick();
    expect(btn.getAttribute('aria-pressed')).toBe('true');
    expect(btn.textContent).toBe('Clock in ✓');
  });
  it('Action Items: the badge counts every Today item (v1.14.72; was urgent / overdue only) and loads with the coach session (v1.14.67: app-level loader)', async () => {
    const { ActionItemsBadgeLoader } = await import('../src/ui/ActionItems');
    const get = vi.spyOn(api, 'getActionItems').mockResolvedValue({ complete: true, writes: false, items: [
      { id: 'recDemolnJaOeXWwl', priority: 'Critical', section: 'today', category: 'Other' }, { id: 'recDemoRygDRlDSJd', priority: 'High', section: 'today', category: 'Other' },
      { id: 'recDemoZIOZpratTZ', priority: 'Normal', section: 'today', category: 'Other' }, { id: 'recDemoujXsQXfUlo', priority: 'Low', section: 'today', overdue: true, category: 'Other' },
      { id: 'recDemoiimhRBaCRO', priority: 'Critical', section: 'upcoming', category: 'Other' },
    ] as never });
    officeStatus.value = { enabled: true, adminHub: true, actionItems: true } as never;
    signIn('milo', 'Milo');
    await mount(h(ActionItemsBadgeLoader, {})); // nothing opened
    expect(get).toHaveBeenCalledTimes(1);
    expect(actionItems.value).toHaveLength(5);
    expect(urgentActionItems.value).toBe(3); // Critical + High + the overdue Low; not the Normal, not the Upcoming one
    // v1.14.72 (CALAHR bug 5): the badge now counts every Today row the list shows (4), so the badge and the list agree
    expect(todayActionItems.value).toBe(4);
    expect(adminHubCount()).toBe(4);
  });
  it('MessagesSheet: focus moves in, Tab stays inside, Escape closes it', async () => {
    messagesOpen.value = true;
    const outside = document.createElement('button'); outside.textContent = 'outside'; document.body.appendChild(outside); outside.focus();
    const root = await mount(h(MessagesSheet, {}));
    const sheet = root.querySelector<HTMLElement>('.msg-sheet')!;
    expect(sheet.contains(document.activeElement)).toBe(true);
    const focusables = [...sheet.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary')];
    focusables.at(-1)!.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    document.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(focusables[0]);
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    await tick();
    expect(messagesOpen.value).toBe(false);
    expect(root.querySelector('.msg-sheet')).toBeNull();
    expect(document.activeElement).toBe(outside);
  });
});

describe('Gemini 1.14.65 review', () => {
  it('HIGH: Renee (saved title "Office") signs "Aloha, Renee (drafted with some AI help)"; parents never see "Office" (app == server)', async () => {
    const { signReviewedText: clientSign, signatureName } = await import('../src/domain/reviewSignature');
    // @ts-expect-error plain .mjs server module
    const { signReviewedText: serverSign, signatureName: serverName } = await import('../server/reviewers.mjs');
    const renee = { key: 'renee', first: 'Renee', title: 'Office' };
    const out = serverSign('Thanks for letting us know!', renee);
    expect(out).toBe('Thanks for letting us know!\nAloha, Renee (drafted with some AI help)');
    expect(clientSign('Thanks for letting us know!', { label: 'Office Renee', head: false })).toBe(out);
    expect(serverSign('Thanks!', renee, undefined, null, true)).toBe('Thanks!\nAloha, Renee');
    expect(serverSign('We missed Sam!', renee, undefined, 'absence-checkin')).not.toMatch(/Office/);
    expect(serverName({ first: 'Renee', title: 'Admin' })).toBe('Renee');
    expect(serverName({ first: 'Gabe', title: 'Head Coach' })).toBe('Coach Gabe');
    expect(serverName({ first: 'Milo', title: 'Coach' })).toBe('Coach Milo');
    expect(signatureName({ label: 'Office Renee', head: false })).toBe('Renee');
    expect(signatureName({ label: 'Head Coach Gabe', head: true })).toBe('Coach Gabe');
    expect(readFileSync('src/ui/Messages.tsx', 'utf8')).toContain("reviewedSignatureTemplate.replace('{reviewer}', signatureName(who))");
  });
  it('the PIN step for "identify" reads as words, never "clock identify"', () => {
    const src = readFileSync('src/ui/PersonalPinSheet.tsx', 'utf8');
    expect(src).toContain("ask.clockAction === 'identify' ? `${displayLabel(who.label)}: confirm it is you`");
    expect(src).toContain("'Your own passcode, just to confirm it is you. It does not sign you in or change Coach Mode.'");
  });
  it('menu Clock in when already clocked in keeps the proof: correcting the time asks no second PIN', async () => {
    const { menuClock } = await import('../src/state/payrollClock');
    const { clockNoticeOwner } = await import('../src/state/clockNotice');
    const personal = await import('../src/state/personal');
    officeStatus.value = { enabled: true, payrollClock: true, clockV2: true } as never;
    vi.spyOn(api, 'getPayrollMe').mockResolvedValue({ open: { id: 'sh1', inAt: new Date().toISOString(), outAt: null }, shifts: [], month: '2026-11' } as never);
    const milo = { coach: { key: 'milo', label: 'Coach Milo', first: 'Milo', title: 'Coach', head: false }, token: 'demo-reviewer-milo' };
    vi.spyOn(personal, 'identifyForClock').mockResolvedValue(milo as never);
    await menuClock('in');
    expect(clockNoticeOwner.value).toEqual({ key: 'milo', person: milo });
  });
  it('Inbox: Copy reply says when the copy failed; the Quo app link opens in place (no new tab)', async () => {
    const { copyText } = await import('../src/admin/OfficeInboxThread');
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    expect(await copyText('x')).toBe(false);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('denied'); } }, configurable: true });
    expect(await copyText('x')).toBe(false);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} }, configurable: true });
    expect(await copyText('x')).toBe(true);
    const src = readFileSync('src/admin/OfficeInboxThread.tsx', 'utf8');
    expect(src).toContain(`"Couldn't copy: select the text"`);
    expect(src).toContain("{...(/^https?:/.test(quo) ? { target: '_blank', rel: 'noopener noreferrer' } : {})}");
  });
  it('Undo of an AI rewrite puts back "typed by hand" (no AI note)', async () => {
    const m = await import('../src/state/messages');
    messages.value = [{ id: 'm1', kind: 'why-absent', rowId: 'recDemoCECyvsZdPY', studentName: 'Kid', classLabel: 'C', date: '2026-11-26', guardianName: 'Pat', guardianPhone: null, text: 'Draft', prevText: null, status: 'proposed', createdAt: Date.now(), note: '' } as never];
    m.editText('m1', 'My own words');
    elevation.value = { token: 'fixture-coach', role: 'coach', gymId: 'demo', expiresAt: Date.now() + 60_000 };
    vi.spyOn(api, 'aiRewrite').mockResolvedValue('AI words');
    expect(await m.aiRewriteMessage('m1', 'shorter')).toBe(true);
    expect(messages.value[0].handEdited).toBe(false);
    m.undoRewrite('m1');
    expect(messages.value[0]).toMatchObject({ text: 'My own words', handEdited: true });
  });
});
