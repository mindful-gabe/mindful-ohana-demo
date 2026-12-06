/** @vitest-environment happy-dom */
// v1.14.72 (CALAHR review of TEST 1.14.71): client side. Made-up people; no network.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow } from '../src/api';
import { officeStatus } from '../src/state/office';
import { today } from '../src/state/store';
import { StudentsViewBody } from '../src/ui/AttendanceViews';
import { StorePicker, openStorePicker, storePicker } from '../src/ui/StorePicker';
import { guardianName } from '../src/ui/ActionItems';
import { todayListCount } from '../src/domain/messagesList';

const row = (over: Partial<RosterRow> = {}): RosterRow => ({
  id: 'recDemoCECyvsZdPY', gymId: 'mima', isTest: true, date: today.value, classId: 'recDemoKoyFYhEdqr', studentId: 'recDemoToVcDoAwpu', studentName: 'Sample Kid',
  firstName: 'Sample', soundsLike: null, prefers: null, photos: [], rank: 'White Belt', role: 'student', enrollmentId: null,
  presents60ThisEnrollment: 4, presents60AnyClass: 3, attendanceDetail: 'Regular', present: false, absent: false, age: null, className: 'Mon 3:10pm', startedOn: '2022-07-01', ...over,
});
let host: HTMLDivElement | null = null;
const draw = async (v: preact.VNode<any>) => { host = document.createElement('div'); document.body.appendChild(host); await act(async () => render(v, host!)); return host; }; // eslint-disable-line @typescript-eslint/no-explicit-any
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  officeStatus.value = null; storePicker.value = null; vi.restoreAllMocks();
});

describe('blocker 1: Share My Contact Info is where coaches look', () => {
  it('Student details: the button shows (flag on) up by the parents, before My classes; flag off: no button', async () => {
    officeStatus.value = { enabled: true, contactShare: true } as never;
    const root = await draw(h(StudentsViewBody, { row: row(), data: null, loading: false }));
    const btn = root.querySelector('[data-testid=share-contact-btn]')!;
    expect(btn.textContent).toBe('Share My Contact Info');
    const text = root.textContent!;
    expect(text.indexOf('Share My Contact Info')).toBeLessThan(text.indexOf('My classes'));
    await act(async () => render(null, host!));
    officeStatus.value = { enabled: true, contactShare: false } as never;
    await act(async () => render(h(StudentsViewBody, { row: row(), data: null, loading: false }), host!));
    expect(host!.querySelector('[data-testid=share-contact-btn]')).toBeNull();
  });
  it('Coach details (Coach Mode) has it in the top actions, without opening the Students\' View tab', () => {
    const src = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    const coach = src.slice(src.indexOf('export function AttendanceCoachView'), src.indexOf('export function HideConfirmSheet'));
    expect(coach).toMatch(/<div class="cv-top__actions">[\s\S]{0,400}<ShareContactButton row=\{row\} name=\{name\} guardians=\{data\?\.guardians\}/);
  });
  it('not for coaches / staff rows or placeholders', async () => {
    officeStatus.value = { enabled: true, contactShare: true } as never;
    const root = await draw(h(StudentsViewBody, { row: row({ role: 'coach' as never }), data: null, loading: false }));
    expect(root.querySelector('[data-testid=share-contact-btn]')).toBeNull();
  });
});

describe('bug 3: the store never shows a category with nothing to sell', () => {
  it('no T-shirts / Belts in the store\'s category list, and no pending (greyed) items anywhere', async () => {
    vi.spyOn(api, 'getStorePrices').mockResolvedValue({ live: false, prices: {} });
    const root = await draw(h(StorePicker, {}));
    await act(async () => openStorePicker('Sample Kid', { studentId: 'recDemoToVcDoAwpu' }));
    const cats = [...root.querySelectorAll('.store__nav .cv-nav__item')].map((b) => b.textContent!.replace('common', '').trim());
    expect(cats).not.toContain('T-shirts');
    expect(cats).not.toContain('Belts');
    expect(cats).toContain('Rentals');
    for (const label of cats.filter((c) => c !== 'Charge replies')) {
      await act(async () => { [...root.querySelectorAll<HTMLButtonElement>('.store__nav .cv-nav__item')].find((b) => b.textContent!.startsWith(label))!.click(); });
      expect(root.querySelector('.store__item.is-pending')).toBeNull();
      expect(root.querySelectorAll('.store__item').length).toBeGreaterThan(0);
    }
  });
});

describe('bug 4 / 5: Messages', () => {
  it('a guardian shows as a name; a raw record id is never shown', () => {
    expect(guardianName('Pat Guardian')).toBe('Pat Guardian');
    expect(guardianName('recDemoBsIaQwzWbc')).toBeNull();
    expect(guardianName('recDemoBsIaQwzWbc, recDemoKGMojyKFSq')).toBeNull();
    expect(guardianName('')).toBeNull();
    const src = readFileSync('src/ui/ActionItems.tsx', 'utf8');
    expect(src).not.toMatch(/\{d\.guardian[12]\}|\$\{d\.guardian[12]\}|\[d\.guardian1, d\.guardian2\]/);
  });
  it('the Messages badge counts every Today row the list shows (items and Admin Inbox threads), so the two agree', () => {
    const items = [
      { id: 'recDemolnJaOeXWwl', priority: 'High', section: 'today', category: 'Other' },
      { id: 'recDemoRygDRlDSJd', priority: 'Normal', section: 'today', category: 'Other' },
      { id: 'recDemoZIOZpratTZ', priority: 'Critical', section: 'upcoming', category: 'Other' },
    ] as never;
    expect(todayListCount(items, [], Date.now(), today.value)).toBe(2);
  });
});
