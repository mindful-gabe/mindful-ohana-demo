/** @vitest-environment happy-dom */
// Gabe 23 Nov 2026 (6:47 AM review): Do today scroll + "NaN yo", billing student counts, billing by student = active only,
// and the stale-build reload behind "on test it won't even log in".
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const root = process.cwd();
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoTodayScreen } from '../src/admin/DoTodayScreen';
import { BillingOverview } from '../src/admin/BillingOverview';
import { isActiveBillingStudent, summarizeBilling } from '../src/admin/billingSummary';
import type { AdminBilling, AdminMembership } from '../src/admin/types';
import { demoOffice } from '../src/api/mock/officeFixtures';
import { ageChipText } from '../src/domain/names';
import { isStaleChunkError, reloadForStaleChunk } from '../src/lib/staleChunk';
// @ts-expect-error plain .mjs server module
import { headersFile } from '../server/siteHeaders.mjs';

let host: HTMLElement;
beforeEach(() => { host = document.createElement('div'); document.body.appendChild(host); });
afterEach(() => { render(null, host); host.remove(); });

describe('Do today: age chip only with a known birthday', () => {
  it('ageChipText hides NaN and empty ages', () => {
    expect(ageChipText('7yrs')).toBe('7 yo');
    expect(ageChipText('7')).toBe('7 yo');
    expect(ageChipText(12)).toBe('12 yo');
    for (const none of ['NaNyrs', 'NaN', '', null, undefined, 'yrs', 'about 5']) expect(ageChipText(none)).toBeNull();
  });

  it('a card with "NaNyrs" shows no age chip, a card with "6yrs" shows "6 yo"', async () => {
    const today = '2026-11-23';
    const data = demoOffice(today);
    data.items = data.items.map((item, i) => ({ ...item, age: i % 2 ? 'NaNyrs' : '6yrs' }));
    await act(async () => { render(<DoTodayScreen audience="prospects" session={{ coachToken: 'x' } as never} initialData={data} onSelectStudent={vi.fn()} />, host); });
    const text = host.textContent ?? '';
    expect(text).not.toMatch(/NaN/);
    const chips = [...host.querySelectorAll('[data-testid=dotoday-age]')].map((e) => e.textContent);
    expect(chips.length).toBeGreaterThan(0);
    expect(chips.every((c) => c === '6 yo')).toBe(true);
  });
});

describe('Do today: the list does not trap scrolling', () => {
  const css = readFileSync(join(root, 'src/admin/do-today.css'), 'utf8');
  const rule = (selector: string) => {
    const at = css.indexOf(`${selector} {`);
    expect(at, selector).toBeGreaterThanOrEqual(0);
    return css.slice(at, css.indexOf('}', at));
  };
  it('the one-column list pane is not its own scroller (the Admin main pane scrolls)', () => {
    const base = rule('.mima-dotoday-list-pane');
    expect(base).not.toMatch(/overflow/);
    expect(base).not.toMatch(/overscroll-behavior/);
  });
  it('only the two-pane layout scrolls the list by itself', () => {
    expect(rule('.mima-dotoday-layout--split .mima-dotoday-list-pane')).toMatch(/overflow-y:\s*auto/);
    expect(css).not.toMatch(/\.mima-dotoday-list-pane\s*\{[^}]*overscroll-behavior:\s*contain/);
  });
});

const plan = (id: string, status = 'Active'): AdminMembership => ({ id, name: `Plan ${id}`, status, monthlyRate: 100, billingSystem: 'Spark', enrollments: [] });
const billing: AdminBilling = {
  students: [
    { id: 's1', name: 'Kid One', enrolled: true, memberships: [plan('m1')] },
    { id: 's2', name: 'Kid Two', enrolled: true, memberships: [plan('m2')] },
    { id: 's3', name: 'Kid Three', enrolled: true, memberships: [] },
    { id: 's4', name: 'Kid Four', enrolled: true, memberships: [plan('old', 'Ended')] },
    { id: 's5', name: '"Children" Victor', enrolled: false, memberships: [] },
    { id: 's6', name: '5 yr old Kula El student', enrolled: false, memberships: [] },
    { id: 's7', name: 'Not enrolled but still billed', enrolled: false, memberships: [plan('m7')] },
  ],
};

describe('Billing overview: active students vs memberships', () => {
  it('counts enrolled students separately from students on active memberships', () => {
    expect(summarizeBilling(billing)).toMatchObject({
      memberships: 3, studentsWithActiveMemberships: 3, activeStudents: 4, activeStudentsWithoutMembership: 2,
      // Gemini H3: the parts add up. 4 enrolled = 2 with + 2 without; 3 on memberships = 2 enrolled + 1 not enrolled.
      enrolledWithActiveMembership: 2, notEnrolledWithActiveMembership: 1, sharedMemberships: 0,
    });
  });
  it('shows the Enrolled students tile and an explanation whose numbers add up (Gemini H3)', async () => {
    await act(async () => { render(<BillingOverview billing={billing} onViewStudents={vi.fn()} onRefresh={vi.fn()} />, host); });
    expect(host.querySelector('[data-testid=billing-active-students]')?.textContent).toBe('Enrolled students4');
    const note = host.querySelector('[data-testid=billing-active-students-note]')?.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(note).toMatch(/4 enrolled students: 2 with an active membership linked in Airtable and 2 without one yet\./);
    expect(note).toMatch(/1 student is on an active membership but not marked enrolled\./);
    expect(note).not.toMatch(/each membership is linked to one student/);
  });
  it('always shows the Enrolled students tile, even when the totals happen to match (Gemini H3)', async () => {
    // 2 enrolled without a membership offset by 2 billed students who are not enrolled: totals match, the note explains.
    const even: AdminBilling = {
      students: [
        { id: 'e1', name: 'Kid A', enrolled: true, memberships: [] },
        { id: 'e2', name: 'Kid B', enrolled: true, memberships: [] },
        { id: 'n1', name: 'Kid C', enrolled: false, memberships: [plan('mc')] },
        { id: 'n2', name: 'Kid D', enrolled: false, memberships: [plan('md')] },
      ],
    };
    await act(async () => { render(<BillingOverview billing={even} onViewStudents={vi.fn()} onRefresh={vi.fn()} />, host); });
    expect(host.querySelector('[data-testid=billing-active-students]')?.textContent).toBe('Enrolled students2');
    const note = host.querySelector('[data-testid=billing-active-students-note]')?.textContent?.replace(/\s+/g, ' ') ?? '';
    expect(note).toMatch(/2 enrolled students: 0 with an active membership linked in Airtable and 2 without one yet\. 2 students are on an active membership but not marked enrolled\./);
  });
  it('mentions shared (family) memberships instead of claiming one student each', async () => {
    const fam = plan('fam');
    const shared: AdminBilling = { students: [
      { id: 'f1', name: 'Kid E', enrolled: true, memberships: [fam] },
      { id: 'f2', name: 'Kid F', enrolled: true, memberships: [fam] },
      { id: 'f3', name: 'Kid G', enrolled: true, memberships: [] },
    ] };
    expect(summarizeBilling(shared)).toMatchObject({ memberships: 1, sharedMemberships: 1, enrolledWithActiveMembership: 2, activeStudentsWithoutMembership: 1 });
    await act(async () => { render(<BillingOverview billing={shared} onViewStudents={vi.fn()} onRefresh={vi.fn()} />, host); });
    expect(host.querySelector('[data-testid=billing-active-students-note]')?.textContent?.replace(/\s+/g, ' ')).toMatch(/1 membership covers more than one student\./);
  });
  it('no extra tile when the server sends no enrolled flag (older server)', async () => {
    const old: AdminBilling = { students: billing.students.map(({ enrolled: _e, ...s }) => s) };
    expect(summarizeBilling(old)).toMatchObject({ activeStudents: null });
    await act(async () => { render(<BillingOverview billing={old} onViewStudents={vi.fn()} onRefresh={vi.fn()} />, host); });
    expect(host.querySelector('[data-testid=billing-active-students]')).toBeNull();
  });
});

describe('Billing by student: active students only', () => {
  it('keeps enrolled students and anyone still on an active membership; drops placeholders and former students', () => {
    expect(billing.students.filter(isActiveBillingStudent).map((s) => s.id)).toEqual(['s1', 's2', 's3', 's4', 's7']);
  });
  it('an older server without the flag still shows everyone', () => {
    expect(isActiveBillingStudent({ id: 'x', name: 'X', memberships: [] })).toBe(true);
  });
});

describe('Stale build after a deploy: reload once, never loop', () => {
  it('recognises the browsers\' missing-module errors only', () => {
    expect(isStaleChunkError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/AdminApp-abc.js'))).toBe(true);
    expect(isStaleChunkError(new TypeError('Importing a module script failed.'))).toBe(true);
    expect(isStaleChunkError(new Error('no component'))).toBe(false);
  });
  it('reloads once, then not again within a minute', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const reload = vi.fn();
    expect(reloadForStaleChunk({ storage, nameHolder: null, now: 1_000_000, reload })).toBe(true);
    expect(reloadForStaleChunk({ storage, nameHolder: null, now: 1_030_000, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reloadForStaleChunk({ storage, nameHolder: null, now: 1_100_000, reload })).toBe(true);
    expect(reload).toHaveBeenCalledTimes(2);
  });
  // Gemini H2: Private Browsing / blocked storage must not loop.
  it('private browsing (storage throws): the window.name marker stops a second reload', () => {
    const blocked = { getItem: () => { throw new Error('SecurityError'); }, setItem: () => { throw new Error('QuotaExceededError'); } };
    const holder = { name: '' };
    const reload = vi.fn();
    expect(reloadForStaleChunk({ storage: blocked, nameHolder: holder, now: 2_000_000, reload })).toBe(true);
    // The page reloads; same tab, same window.name; storage still blocked:
    expect(reloadForStaleChunk({ storage: blocked, nameHolder: holder, now: 2_005_000, reload })).toBe(false);
    expect(reloadForStaleChunk({ storage: blocked, nameHolder: holder, now: 2_010_000, reload })).toBe(false);
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('no storage and no window.name: never reloads (shows the normal error instead of looping)', () => {
    const reload = vi.fn();
    expect(reloadForStaleChunk({ storage: null, nameHolder: null, now: 3_000_000, reload })).toBe(false);
    const silent = { getItem: () => null, setItem: () => undefined }; // accepts writes but keeps nothing (some private modes)
    expect(reloadForStaleChunk({ storage: silent, nameHolder: null, now: 3_000_000, reload })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
  it('never reloads while marks are queued or being sent', () => {
    const store = new Map<string, string>();
    const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const reload = vi.fn();
    expect(reloadForStaleChunk({ storage, nameHolder: null, now: 4_000_000, reload, hasUnsyncedWork: () => true })).toBe(false);
    expect(reloadForStaleChunk({ storage, nameHolder: null, now: 4_000_000, reload, hasUnsyncedWork: () => { throw new Error('x'); } })).toBe(false);
    expect(reload).not.toHaveBeenCalled();
    expect(reloadForStaleChunk({ storage, nameHolder: null, now: 4_000_000, reload, hasUnsyncedWork: () => false })).toBe(true);
  });
  it('a 404 for a missing build file is not cached for a year (Gemini M1)', () => {
    const file = headersFile() as string;
    const block = file.slice(file.indexOf('/assets/*'));
    expect(block).toMatch(/Cache-Control: public, max-age=3600/);
    expect(block).not.toMatch(/immutable|31536000/);
  });
  it('netlify.toml answers a missing build file with a 404 before the SPA fallback', () => {
    const toml = readFileSync(join(root, 'netlify.toml'), 'utf8');
    const assets = toml.indexOf('from = "/assets/*"');
    expect(assets).toBeGreaterThan(0);
    expect(toml.slice(assets, assets + 120)).toMatch(/status = 404/);
    expect(assets).toBeLessThan(toml.indexOf('from = "/*"'));
  });
});
