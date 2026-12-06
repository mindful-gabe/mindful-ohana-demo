/** @vitest-environment happy-dom */
// v1.9.4 Office > Memberships on the iPad: READ only, admin session, search by last name, totals.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, mockApi } from '../src/api';
import { elevation } from '../src/state/store';
import { officeStatus } from '../src/state/office';
import * as ms from '../src/state/memberships';
import { attentionOf, buildViews, money, scholarshipOf, totalsOf, unusualRates } from '../src/domain/memberships';
import { demoMemberships } from '../src/api/mock/membershipFixtures';
import { OfficeMemberships } from '../src/ui/Memberships';
import type { OfficeMembership } from '../src/api';

const flush = () => new Promise((r) => setTimeout(r, 0));
const one = (x: Partial<OfficeMembership>) => ({ ...demoMemberships().memberships[0], ...x }) as OfficeMembership;

describe('v1.9.4 Office > Memberships (domain)', () => {
  it('totals: active count, expected monthly from monthly_rate, scholarships blank where list_rate is blank', () => {
    const d = demoMemberships();
    const t = totalsOf(buildViews(d));
    expect(t.active).toBe(8);
    expect(t.inactive).toBe(1);
    // 142 + 213 + 0 + 71 + 108 + 95.14 + 129 + 142 (the Cancelled one is left out)
    expect(t.monthly).toBe(900.14);
    expect(t.scholarshipRows).toBe(2);
    expect(t.scholarshipUnknown).toBe(1); // 100% scholarship with no list_rate: blank, not guessed
    expect(t.scholarship).toBe(71); // 50% of list 142
    expect(t.byBilling.find((b) => b.system === 'Spark')).toMatchObject({ count: 6 });
    const onlyBlank = totalsOf(buildViews({ ...d, memberships: [d.memberships[2]] }));
    expect(onlyBlank.scholarship).toBeNull();
  });
  it('scholarship per row: amount, else list × percent, else list − rate; null when list_rate is blank', () => {
    expect(scholarshipOf(one({ discounts: [], scholarshipPercent: null, scholarshipAmount: null }))).toBe(0);
    expect(scholarshipOf(one({ discounts: ['Scholarship'], listRate: null, scholarshipPercent: 1 }))).toBeNull();
    expect(scholarshipOf(one({ discounts: ['Scholarship'], listRate: 142, scholarshipAmount: 40 }))).toBe(40);
    expect(scholarshipOf(one({ discounts: [], listRate: 142, scholarshipPercent: 0.25 }))).toBe(35.5);
    expect(scholarshipOf(one({ discounts: ['Scholarship'], listRate: 142, monthlyRate: 100, scholarshipPercent: null, scholarshipAmount: null }))).toBe(42);
  });
  it('needs attention: rate_check not OK (grouped), members_check, billable enrollments with no membership, unusual rates', () => {
    const d = demoMemberships();
    const a = attentionOf(buildViews(d), d);
    expect(a.rateWarnings.map((g) => [g.check, g.rows.length])).toEqual([['⚠ rate differs by -13', 1]]);
    // v1.9.5: "enrollment rates missing" is expected for now: one collapsed line, not in the count.
    expect(a.expected.map((g) => [g.check, g.rows.length])).toEqual([['⚠ enrollment rates missing', 2]]);
    expect(a.rateInfo.map((g) => g.check)).toEqual(['n/a – teen/adult (prices not confirmed)']);
    expect(a.membersWarnings.map((v) => v.m.id)).toEqual(['recDemojNuASsXFvn']);
    expect(a.unbilled.map((e) => e.student?.name)).toEqual(['Rin Tanaka', 'Lani Kahale']);
    expect(a.unusual.map((v) => [v.m.id, v.unusual])).toEqual([
      ['recDemoBXAklCYvos', 'Only membership at $108'],
      ['recDemooDUycUUNyb', 'Odd amount ($95.14)'],
    ]); // 0007 ($129, one-off) is already under rate_check
    expect(a.count).toBe(1 + 1 + 2 + 2);
  });
  it('unusual rates: blank, $0 without scholarship, odd cents, one-off rate without a discount (active only)', () => {
    const rows = [142, 142, 142, 129, 129].map((r, i) => one({ id: `r${i}`, monthlyRate: r, discounts: [] }));
    const u = unusualRates([...rows, one({ id: 'blank', monthlyRate: null, discounts: [] }), one({ id: 'zero', monthlyRate: 0, discounts: [] }), one({ id: 'odd', monthlyRate: 32.25, discounts: [] }), one({ id: 'solo', monthlyRate: 178, discounts: [] }), one({ id: 'sib', monthlyRate: 190, discounts: ['Sibling'] }), one({ id: 'gone', monthlyRate: 1, active: false })]);
    expect(Object.fromEntries(u)).toEqual({ blank: 'Monthly rate is blank', zero: '$0 with no scholarship', odd: 'Odd amount ($32.25)', solo: 'Only membership at $178' });
    expect(money(95.14)).toBe('$95.14');
    expect(money(142)).toBe('$142');
    expect(money(null)).toBe('—');
  });
});

describe('v1.9.4 Office > Memberships (state + screen)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    ms.membershipsData.value = null;
    ms.membershipsError.value = null;
    ms.membershipsQuery.value = '';
    ms.membershipsView.value = 'members';
    ms.membershipsShowInactive.value = false;
    officeStatus.value = { enabled: true, admin: true, adminPinSet: true, memberships: true };
    elevation.value = { token: 'admin-tok', role: 'admin', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
  });
  it('loads with the admin session only; a coach session gets the timeout message and no call', async () => {
    const get = vi.spyOn(api, 'getOfficeMemberships').mockResolvedValue(demoMemberships());
    elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    await ms.loadMemberships();
    expect(get).not.toHaveBeenCalled();
    expect(ms.membershipsError.value).toMatch(/Admin timed out/);
    elevation.value = { token: 'admin-tok', role: 'admin', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    await ms.loadMemberships();
    expect(get).toHaveBeenCalledWith('admin-tok');
    expect(ms.membershipsData.value?.memberships).toHaveLength(9);
  });
  it('search by student or guardian last name; families group siblings under the payer', async () => {
    ms.membershipsData.value = demoMemberships();
    expect(ms.membershipFamilies.value.length).toBe(7); // Kim is Cancelled (hidden by default)
    ms.membershipsQuery.value = 'kah';
    expect(ms.membershipFamilies.value.map((g) => [g.label, g.rows.length, g.monthly])).toEqual([['Kahale family (payer Malia Kahale)', 2, 355]]);
    ms.membershipsQuery.value = 'Nakamura'; // guardian AND student last name
    expect(ms.membershipFamilies.value).toHaveLength(1);
    ms.membershipsQuery.value = 'kim';
    expect(ms.membershipFamilies.value).toHaveLength(0);
    ms.membershipsShowInactive.value = true;
    expect(ms.membershipFamilies.value).toHaveLength(1);
    ms.membershipsQuery.value = 'tanaka';
    expect(ms.attentionFiltered.value?.unbilled.map((e) => e.student?.name)).toEqual(['Rin Tanaka']);
  });
  it('renders the three views with badges and NO write buttons', async () => {
    vi.spyOn(api, 'getOfficeMemberships').mockResolvedValue(demoMemberships());
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(OfficeMemberships, {}), root);
    await flush();
    await flush();
    expect(root.textContent).toContain('Kahale family');
    expect(root.textContent).toContain('Scholarship 100%');
    expect(root.textContent).toContain('Sibling');
    expect(root.textContent).toContain('Read only.');
    const labels = () => [...root.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '');
    for (const l of labels()) expect(l).toMatch(/^(Families|Needs attention\d*|Totals|Reload|Loading…)$/);
    ms.membershipsView.value = 'attention';
    await flush();
    expect(root.textContent).toContain('Rate check: ⚠ enrollment rates missing');
    expect(root.textContent).toContain('Billable enrollments with no membership');
    expect(root.textContent).toContain('Unusual rates');
    ms.membershipsView.value = 'totals';
    await flush();
    expect(root.textContent).toContain('$900.14');
    expect(root.textContent).toContain('1 blank (no list_rate)');
    for (const l of labels()) expect(l).toMatch(/^(Families|Needs attention\d*|Totals|Reload|Loading…)$/);
    render(null, root);
  });
  it('demo adapter needs the Admin PIN session; the source has no write calls', async () => {
    await expect(mockApi.getOfficeMemberships('nope')).rejects.toMatchObject({ status: 403 });
    const src = readFileSync('src/ui/Memberships.tsx', 'utf8') + readFileSync('src/state/memberships.ts', 'utf8');
    expect(src).not.toMatch(/officeAction|patch|POST|sendSms|reviewSend|queueProposal/);
    const srv = readFileSync('server/memberships.mjs', 'utf8');
    expect(srv).not.toMatch(/'PATCH'|'POST'|'DELETE'/);
  });
});
