/** @vitest-environment happy-dom */
// All enrollments: a short, stable enrollment ref only on rows that look identical (pre-merge review 1.14.141, Low).
// Synthetic fixtures only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EnrollmentDirectory } from '../src/admin/EnrollmentDirectory';
import { beltLook, cardDetailValues, enrollmentLookKey, enrollmentRef, enrollmentRowKey, lookalikeEnrollmentRefs } from '../src/admin/enrollmentRefs';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { requestAdmin } from '../src/admin/api';
import { today } from '../src/state/store';
import type { EnrollmentDirectoryRow } from '../src/admin/enrollmentDirectoryTypes';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Admin request failed');
    }
  },
}));

const CLASS_ID = 'recDemoNpDPxVDfPz';
const base: EnrollmentDirectoryRow = {
  id: 'recDemoYUdaplsdTQ', studentId: 'recDemoKsSTcstfsV', studentName: 'Sample Kid Alpha', photos: [], rank: null, startedOn: null,
  classId: CLASS_ID, className: 'Mon 4pm Sample Class', classCode: 'ID_01', dayOfWeek: 'Monday', status: 'Enrolled!', statusGroup: 'Active',
  firstDay: '2025-09-01', lastDay: null, pauseStart: null, pauseEnd: null, countsTowardSpots: true, membershipLinked: true,
  switchedFrom: [], switchedTo: [], rate: { present: 4, possible: 5 },
};
const row = (over: Partial<EnrollmentDirectoryRow>): EnrollmentDirectoryRow => ({ ...base, ...over });
const twinA = row({ id: 'recENRtwin00Qa7Kd2' });
// True twins: identical in every value either layout shows (re-review: the old twinB differed by attendance in the table).
const twinB = row({ id: 'recENRtwin00Zp3Wm9' });
const differsByStatus = row({ id: 'recENRstat00Hx4Tn1', status: 'Enrolled! - For Summer' });
const differsByDates = row({ id: 'recENRdate00Lc8Vb5', firstDay: '2024-06-01', lastDay: '2024-08-15' });
const otherKid = row({ id: 'recENRbeta00Rm2Yq6', studentId: 'recDemoHORfeWpwfv', studentName: 'Sample Kid Beta' });

let host: HTMLDivElement;
let selected: string[];
beforeEach(() => {
  today.value = '2026-11-28';
  clearAdminResourceCache();
  vi.resetAllMocks();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  host = document.createElement('div');
  document.body.append(host);
  selected = [];
});
afterEach(async () => {
  await act(async () => render(null, host));
  host.remove();
  vi.unstubAllGlobals();
});

async function mount(rows: EnrollmentDirectoryRow[], personLineEnabled = false, { actions = false } = {}) {
  vi.mocked(requestAdmin).mockResolvedValue(rows);
  act(() => render(<EnrollmentDirectory session={{ coachToken: 'c' }} onUnauthorized={() => {}}
    onSelect={(student) => selected.push(student.enrollmentId)} personLineEnabled={personLineEnabled}
    enrollmentActions={actions ? { enabled: true, onOpen: () => {} } : undefined} />, host));
  await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(rows.length));
}
const refText = (el: Element) => el.querySelector('[data-testid="enrollment-ref"]')?.textContent ?? null;
/** enrollment record id -> ref shown in the table row (the row click reports which record it is). */
function tableRefsById(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const tr of host.querySelectorAll<HTMLTableRowElement>('tbody tr')) {
    selected = [];
    act(() => tr.click());
    out[selected[0]] = refText(tr);
  }
  return out;
}
/** enrollment record id -> ref shown on the compact card (the student button reports which record it is). */
function cardRefsById(): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const card of host.querySelectorAll('.mima-admin-enrollment-card')) {
    selected = [];
    act(() => card.querySelector<HTMLButtonElement>('h3 button')!.click());
    out[selected[0]] = refText(card.querySelector('.mima-admin-enrollment-card-meta')!);
  }
  return out;
}
function sortBy(label: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>('.mima-admin-enrollment-sort')].find((b) => b.textContent?.startsWith(label))!;
  act(() => button.click());
}
function search(text: string) {
  const input = host.querySelector<HTMLInputElement>('input[type=search]')!;
  act(() => {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('All enrollments: refs on identical-looking rows only', () => {
  it('two identical rows show distinct, labelled refs in the table and the compact card; rows that differ by status or dates get none', async () => {
    await mount([twinA, twinB, differsByStatus, differsByDates, otherKid]);
    const expected = {
      [twinA.id]: 'Enrollment ref ENRtwin00Qa7Kd2',
      [twinB.id]: 'Enrollment ref ENRtwin00Zp3Wm9',
      [differsByStatus.id]: null,
      [differsByDates.id]: null,
      [otherKid.id]: null,
    };
    expect(tableRefsById()).toEqual(expected);
    expect(cardRefsById()).toEqual(expected);
    expect(host.querySelectorAll('[data-testid="enrollment-ref"]')).toHaveLength(4); // 2 rows x (table + card)
    // Short form only: never the full record id.
    expect(host.textContent).not.toContain(twinA.id);
    expect(host.textContent).not.toContain(twinB.id);
  });

  it('also shows the ref beside the person line when person lines are on', async () => {
    await mount([twinA, twinB], true);
    expect(tableRefsById()).toEqual({ [twinA.id]: 'Enrollment ref ENRtwin00Qa7Kd2', [twinB.id]: 'Enrollment ref ENRtwin00Zp3Wm9' });
    expect(cardRefsById()).toEqual({ [twinA.id]: 'Enrollment ref ENRtwin00Qa7Kd2', [twinB.id]: 'Enrollment ref ENRtwin00Zp3Wm9' });
  });

  it('refs stay with their records after sorting, filtering, and a reload in another order', async () => {
    const rows = [twinA, twinB, differsByStatus, differsByDates, otherKid];
    await mount(rows);
    const first = tableRefsById();
    for (const label of ['Present / possible', 'Present / possible', 'Student', 'Last day']) {
      sortBy(label);
      expect(tableRefsById()).toEqual(first);
      expect(cardRefsById()).toEqual(first);
    }
    search('Alpha');
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(4));
    const filtered = tableRefsById();
    expect(filtered[twinA.id]).toBe(first[twinA.id]);
    expect(filtered[twinB.id]).toBe(first[twinB.id]);
    expect(filtered[otherKid.id]).toBeUndefined();

    await act(async () => render(null, host));
    clearAdminResourceCache();
    await mount([...rows].reverse());
    expect(tableRefsById()).toEqual(first);
    expect(cardRefsById()).toEqual(first);
  });

  it('three or more identical rows all get refs', async () => {
    const twinC = row({ id: 'recENRtwin00Gt5Sj8' });
    await mount([twinA, differsByStatus, twinB, twinC]);
    const refs = tableRefsById();
    expect(refs).toEqual({
      [twinA.id]: 'Enrollment ref ENRtwin00Qa7Kd2', [twinB.id]: 'Enrollment ref ENRtwin00Zp3Wm9', [twinC.id]: 'Enrollment ref ENRtwin00Gt5Sj8', [differsByStatus.id]: null,
    });
    expect(cardRefsById()).toEqual(refs);
  });
});

describe('All enrollments: lookalikes are found across every page of the current filter', () => {
  it('with more than 50 identical rows, a visible row whose twin is on a later page shows its ref, and Load more keeps every value', async () => {
    const pageSize = 50;
    const gamma = row({ id: 'recENRgamma0Ke4Hu7', studentId: 'recDemoGJjJnjEkjE', studentName: 'Sample Kid Gamma' });
    const gammaTwin = row({ ...gamma, id: 'recENRgamma0Wd9Fs1' });
    const bulk = Array.from({ length: 53 }, (_, i) => row({ id: `recENRbulk${String(i).padStart(7, '0')}` }));
    const rows = [gamma, ...bulk, gammaTwin]; // 55 rows: gamma is first, its twin is last (page 2)
    vi.mocked(requestAdmin).mockResolvedValue(rows);
    act(() => render(<EnrollmentDirectory session={{ coachToken: 'c' }} onUnauthorized={() => {}}
      onSelect={(student) => selected.push(student.enrollmentId)} />, host));
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(pageSize));
    expect(host.textContent).toContain('55 enrollments');

    const page1 = tableRefsById();
    expect(Object.keys(page1)).toHaveLength(pageSize);
    expect(page1[gamma.id]).toBe('Enrollment ref ENRgamma0Ke4Hu7'); // its only twin is not on this page
    expect(page1[gammaTwin.id]).toBeUndefined();
    for (const b of bulk.slice(0, pageSize - 1)) expect(page1[b.id]).toBe(`Enrollment ref ${b.id.replace(/^rec/, '')}`);
    expect(new Set(Object.values(page1)).size).toBe(pageSize);
    expect(cardRefsById()).toEqual(page1);

    const loadMore = [...host.querySelectorAll('button')].find((b) => b.textContent === 'Show more enrollments')!;
    act(() => loadMore.click());
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(rows.length));
    const all = tableRefsById();
    for (const [id, ref] of Object.entries(page1)) expect(all[id], id).toBe(ref);
    expect(all[gammaTwin.id]).toBe('Enrollment ref ENRgamma0Wd9Fs1');
    expect(Object.values(all).every(Boolean)).toBe(true);
    expect(cardRefsById()).toEqual(all);

    sortBy('Student'); // a sort returns to the first page (existing behavior); every shown ref keeps its value
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(pageSize));
    for (const [id, ref] of Object.entries(tableRefsById())) expect(ref, id).toBe(all[id]);
    search('Gamma');
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(2));
    expect(tableRefsById()).toEqual({ [gamma.id]: all[gamma.id], [gammaTwin.id]: all[gammaTwin.id] });
  });

  it('a search that leaves a row without any lookalike drops its ref (expected)', async () => {
    await mount([twinA, otherKid, row({ ...otherKid, id: 'recENRbeta00Tj1Ux4' })]);
    expect(tableRefsById()[twinA.id]).toBeNull();
    search('Beta');
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(2));
    expect(Object.values(tableRefsById())).toEqual(['Enrollment ref ENRbeta00Rm2Yq6', 'Enrollment ref ENRbeta00Tj1Ux4']);
    search('Alpha');
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(1));
    expect(tableRefsById()).toEqual({ [twinA.id]: null });
  });
});

describe('All enrollments: per-layout looks (re-review Medium)', () => {
  it('a pair that looks identical only in the collapsed card shows refs on the cards and not in the table', async () => {
    const cardOnlyA = row({ id: 'recENRcard00Ab1Cd2', rate: { present: 4, possible: 5 }, pauseStart: '2026-10-01', pauseEnd: '2026-10-15' });
    const cardOnlyB = row({ id: 'recENRcard00Ef3Gh4', rate: { present: 9, possible: 9 }, countsTowardSpots: false, membershipLinked: false });
    await mount([cardOnlyA, cardOnlyB]);
    expect(tableRefsById()).toEqual({ [cardOnlyA.id]: null, [cardOnlyB.id]: null });
    expect(cardRefsById()).toEqual({ [cardOnlyA.id]: 'Enrollment ref ENRcard00Ab1Cd2', [cardOnlyB.id]: 'Enrollment ref ENRcard00Ef3Gh4' });
  });

  it('each table-only column (pause window, spots, membership, present / possible, switched) tells a pair apart in the table', async () => {
    const variants: Partial<EnrollmentDirectoryRow>[] = [
      { pauseStart: '2026-11-01', pauseEnd: '2026-11-20' }, { countsTowardSpots: false }, { membershipLinked: false },
      { rate: { present: 1, possible: 2 } }, { switchedTo: ['Tue 5pm Sample Class'] },
    ];
    for (const [i, change] of variants.entries()) {
      await act(async () => render(null, host));
      clearAdminResourceCache();
      const a = row({ id: `recENRcol${i}00Mn5Op6` });
      const b = row({ ...change, id: `recENRcol${i}00Qr7St8` });
      await mount([a, b]);
      expect(tableRefsById(), JSON.stringify(change)).toEqual({ [a.id]: null, [b.id]: null });
      expect(Object.values(cardRefsById()).every(Boolean), JSON.stringify(change)).toBe(true);
    }
  });

  it('a same-name pair with a different belt or tenure shows no refs in either layout when person lines are on', async () => {
    const delta1 = row({ id: 'recENRdelt00Uv9Wx1', studentId: 'recDemofVXTqPPFCR', studentName: 'Sample Kid Delta', rank: 'White Belt', startedOn: '2025-09-01' });
    const delta2 = row({ id: 'recENRdelt00Yz2Ab3', studentId: 'recDemofmHUIMjOWT', studentName: 'Sample Kid Delta', rank: 'Gray Belt, 1 White Stripe', startedOn: '2025-09-01' });
    const delta3 = row({ id: 'recENRdelt00Cd4Ef5', studentId: 'recDemoDEwddSRRgJ', studentName: 'Sample Kid Delta', rank: 'White Belt', startedOn: '2023-01-15' });
    await mount([delta1, delta2, delta3], true);
    expect(tableRefsById()).toEqual({ [delta1.id]: null, [delta2.id]: null, [delta3.id]: null });
    expect(cardRefsById()).toEqual({ [delta1.id]: null, [delta2.id]: null, [delta3.id]: null });
    // Without person lines nothing on screen tells the three apart, so they all get refs.
    await act(async () => render(null, host));
    clearAdminResourceCache();
    await mount([delta1, delta2, delta3], false);
    expect(Object.values(tableRefsById()).every(Boolean)).toBe(true);
    expect(Object.values(cardRefsById()).every(Boolean)).toBe(true);
  });
});

describe('All enrollments: shown refs never change while a row is still a lookalike (re-review Low)', () => {
  it('hiding one of two records that share the short suffix keeps the remaining refs exactly the same', async () => {
    const peerA = row({ id: 'recDemoAaaaQa7Kd2' });
    const peerB = row({ id: 'recDemoBbbbQa7Kd2', countsTowardSpots: false }); // spots only show in the table
    const third = row({ id: 'recDemoCcccZz9Yy8' });
    await mount([peerA, peerB, third]);
    const cards = cardRefsById();
    expect(cards).toEqual({
      [peerA.id]: 'Enrollment ref DemoAaaaQa7Kd2', [peerB.id]: 'Enrollment ref DemoBbbbQa7Kd2', [third.id]: 'Enrollment ref DemoCcccZz9Yy8',
    });
    const spots = [...host.querySelectorAll('label')].find((l) => l.textContent?.includes('Spots-counting only'))!.querySelector('input')!;
    act(() => {
      spots.checked = true;
      spots.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(2));
    expect(cardRefsById()).toEqual({ [peerA.id]: cards[peerA.id], [third.id]: cards[third.id] });
    expect(tableRefsById()).toEqual({ [peerA.id]: cards[peerA.id], [third.id]: cards[third.id] });
    sortBy('Student');
    expect(cardRefsById()).toEqual({ [peerA.id]: cards[peerA.id], [third.id]: cards[third.id] });
  });
});

describe('All enrollments: second-pass fixes (8 PM re-review)', () => {
  // Two active rows that both read "Unknown class": one with an unresolved class link, one with no class link.
  const linked = row({ id: 'recENRlink00Gh6Jk7', className: 'Unknown class', classId: 'recDemopdJTLLeLPX' });
  const unlinked = row({ id: 'recENRlink00Lm8Np9', className: 'Unknown class', classId: null });
  const actionsOf = (el: Element) => [...el.querySelectorAll<HTMLElement>('[data-enroll-action]')].map((b) => b.dataset.enrollAction);

  it('(a) with the action bar on, rows whose action buttons differ get no refs in either layout', async () => {
    await mount([linked, unlinked], false, { actions: true });
    const rowsShown = [...host.querySelectorAll('tbody tr')];
    expect(rowsShown.map(actionsOf).sort()).toEqual([['pause', 'move', 'waitlist', 'remove'], ['waitlist']].sort());
    expect([...host.querySelectorAll('.mima-admin-enrollment-card')].map(actionsOf).sort())
      .toEqual([['pause', 'move', 'waitlist', 'remove'], ['waitlist']].sort());
    expect(tableRefsById()).toEqual({ [linked.id]: null, [unlinked.id]: null });
    expect(cardRefsById()).toEqual({ [linked.id]: null, [unlinked.id]: null });
  });

  it('(a) with the action bar off, the same pair looks alike and gets refs in both layouts', async () => {
    await mount([linked, unlinked], false, { actions: false });
    expect(host.querySelectorAll('[data-enroll-action]')).toHaveLength(0);
    const expected = { [linked.id]: 'Enrollment ref ENRlink00Gh6Jk7', [unlinked.id]: 'Enrollment ref ENRlink00Lm8Np9' };
    expect(tableRefsById()).toEqual(expected);
    expect(cardRefsById()).toEqual(expected);
  });

  it('(a) identical rows with identical action buttons still get refs with the action bar on', async () => {
    await mount([twinA, twinB], false, { actions: true });
    expect(tableRefsById()).toEqual({ [twinA.id]: 'Enrollment ref ENRtwin00Qa7Kd2', [twinB.id]: 'Enrollment ref ENRtwin00Zp3Wm9' });
    expect(cardRefsById()).toEqual({ [twinA.id]: 'Enrollment ref ENRtwin00Qa7Kd2', [twinB.id]: 'Enrollment ref ENRtwin00Zp3Wm9' });
  });

  it('(b) rank aliases that draw the same belt (Grey Belt / Gray Belt) look alike on the person line and get refs', async () => {
    expect(beltLook('Grey Belt')).toBe(beltLook('Gray Belt'));
    expect(beltLook('Grey Belt')).not.toBe('none');
    const grey = row({ id: 'recENRbelt00Qw1Er2', studentId: 'recDemokqwhAUdvaA', studentName: 'Sample Kid Zeta', rank: 'Grey Belt', startedOn: '2025-09-01' });
    const gray = row({ id: 'recENRbelt00Ty3Ui4', studentId: 'recDemoLspKnofHKv', studentName: 'Sample Kid Zeta', rank: 'Gray Belt', startedOn: '2025-09-01' });
    await mount([grey, gray], true);
    const expected = { [grey.id]: 'Enrollment ref ENRbelt00Qw1Er2', [gray.id]: 'Enrollment ref ENRbelt00Ty3Ui4' };
    expect(tableRefsById()).toEqual(expected);
    expect(cardRefsById()).toEqual(expected);
  });

  it('(b) every rank that draws no belt shares one look; a really different drawn belt still separates', () => {
    expect(beltLook(null)).toBe('none');
    expect(beltLook('')).toBe('none');
    expect(beltLook('Nonsense rank')).toBe('none');
    expect(beltLook('White Belt')).not.toBe(beltLook('Gray Belt'));
    expect(beltLook('Gray Belt')).not.toBe(beltLook('Gray Belt, 1 White Stripe'));
    const opts = { personLine: true, today: '2026-11-28' };
    const none1 = row({ id: 'recENRnone00Aa1Bb2', rank: null });
    const none2 = row({ id: 'recENRnone00Cc3Dd4', rank: '' });
    const white = row({ id: 'recENRnone00Ee5Ff6', rank: 'White Belt' });
    for (const layout of ['table', 'card'] as const) {
      expect(enrollmentLookKey(none1, layout, opts)).toBe(enrollmentLookKey(none2, layout, opts));
      expect(enrollmentLookKey(none1, layout, opts)).not.toBe(enrollmentLookKey(white, layout, opts));
    }
  });

  it('(c) switching Scope from All records to Current only never changes the current lookalikes\' refs', async () => {
    const current1 = row({ id: 'recENRscopeAQa7Kd2' });
    const current2 = row({ id: 'recENRscopeBXc5Vb6' });
    const historical = row({ id: 'recENRscopeCQa7Kd2', status: 'Previously Enrolled', statusGroup: 'Ended / other' }); // same last 6 as current1
    vi.mocked(requestAdmin).mockImplementation(async (path: string) => (path.includes('scope=current') ? [current1, current2] : [current1, current2, historical]) as never);
    act(() => render(<EnrollmentDirectory session={{ coachToken: 'c' }} onUnauthorized={() => {}}
      onSelect={(student) => selected.push(student.enrollmentId)} />, host));
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(3));
    const allTable = tableRefsById();
    const allCards = cardRefsById();
    expect(allTable[current1.id]).toBe('Enrollment ref ENRscopeAQa7Kd2');
    expect(allTable[current2.id]).toBe('Enrollment ref ENRscopeBXc5Vb6');
    expect(allCards[current1.id]).toBe(allTable[current1.id]);

    const scope = [...host.querySelectorAll<HTMLSelectElement>('select')].find((el) => [...el.options].some((o) => o.value === 'current'))!;
    act(() => {
      scope.value = 'current';
      scope.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.querySelectorAll('tbody tr')).toHaveLength(2));
    expect(host.textContent).toContain('Current enrollments');
    expect(tableRefsById()).toEqual({ [current1.id]: allTable[current1.id], [current2.id]: allTable[current2.id] });
    expect(cardRefsById()).toEqual({ [current1.id]: allCards[current1.id], [current2.id]: allCards[current2.id] });
  });
});

describe('All enrollments: ref layout (third-pass Low)', () => {
  it('keeps the ref code on one line in the table only; cards may still wrap it', async () => {
    const style = document.createElement('style');
    style.textContent = readFileSync(join(process.cwd(), 'src/admin/enrollment-directory.css'), 'utf8');
    document.head.append(style);
    try {
      await mount([twinA, twinB]);
      const tableCodes = [...host.querySelectorAll('tbody .mima-admin-enrollment-ref-code')];
      const cardCodes = [...host.querySelectorAll('.mima-admin-enrollment-card .mima-admin-enrollment-ref-code')];
      expect(tableCodes).toHaveLength(2);
      expect(cardCodes).toHaveLength(2);
      for (const code of tableCodes) expect(getComputedStyle(code).whiteSpace).toBe('nowrap');
      for (const code of cardCodes) {
        expect(getComputedStyle(code).whiteSpace).not.toBe('nowrap');
        expect(getComputedStyle(code.parentElement!).overflowWrap).toBe('anywhere');
      }
      // Visible text is unchanged.
      expect(tableCodes[0].parentElement!.textContent).toBe('Enrollment ref ENRtwin00Qa7Kd2');
      // The table keeps its own horizontal scroll container for the extra width.
      expect(getComputedStyle(host.querySelector('.mima-admin-enrollment-table')!).overflowX).toBe('auto');
    } finally {
      style.remove();
    }
  });
});

describe('All enrollments: open card details are part of that card\'s look (independent-verification Medium)', () => {
  // The review's pair: identical on the collapsed card, attendance 3 / 5 vs 4 / 5 (so the table already tells them apart).
  const att3 = row({ id: 'recENRopen00Aa3Bb5', rate: { present: 3, possible: 5 } });
  const att4 = row({ id: 'recENRopen00Cc4Dd5', rate: { present: 4, possible: 5 } });
  /** The card for a record (its student button reports which record it is). */
  function cardFor(id: string): HTMLElement {
    for (const card of host.querySelectorAll<HTMLElement>('.mima-admin-enrollment-card')) {
      selected = [];
      act(() => card.querySelector<HTMLButtonElement>('h3 button')!.click());
      if (selected[0] === id) return card;
    }
    throw new Error(`no card for ${id}`);
  }
  /** Open or close a card's Enrollment details the way staff do: a tap on its summary (the details' own toggle). */
  function setDetails(id: string, open: boolean) {
    const details = cardFor(id).querySelector('details')!;
    if (details.open !== open) act(() => details.querySelector('summary')!.click());
    expect(details.open).toBe(open);
  }
  const detailsText = (id: string) => cardFor(id).querySelector('details dl')!.textContent;

  it('collapsed -> both expanded (details differ) -> re-collapsed: card refs, then none, then the same refs again', async () => {
    await mount([att3, att4]);
    // 1. Both collapsed: the cards look identical, the table does not.
    const collapsed = cardRefsById();
    expect(collapsed).toEqual({ [att3.id]: 'Enrollment ref ENRopen00Aa3Bb5', [att4.id]: 'Enrollment ref ENRopen00Cc4Dd5' });
    expect(tableRefsById()).toEqual({ [att3.id]: null, [att4.id]: null });
    // 2. Both expanded: the open details show 3 / 5 vs 4 / 5, so no card refs.
    setDetails(att3.id, true);
    setDetails(att4.id, true);
    expect(detailsText(att3.id)).toContain('3 / 5');
    expect(detailsText(att4.id)).toContain('4 / 5');
    expect(cardRefsById()).toEqual({ [att3.id]: null, [att4.id]: null });
    expect(tableRefsById()).toEqual({ [att3.id]: null, [att4.id]: null });
    // 5. Re-collapsed: the refs return with the same record-id values.
    setDetails(att3.id, false);
    setDetails(att4.id, false);
    expect(cardRefsById()).toEqual(collapsed);
  });

  it('both expanded with identical details keep their card refs; then only one expanded: that pair loses them', async () => {
    await mount([twinA, twinB]);
    const collapsed = cardRefsById();
    expect(collapsed).toEqual({ [twinA.id]: 'Enrollment ref ENRtwin00Qa7Kd2', [twinB.id]: 'Enrollment ref ENRtwin00Zp3Wm9' });
    // 3. Both expanded, identical details: still identical, refs stay (same values).
    setDetails(twinA.id, true);
    setDetails(twinB.id, true);
    expect(detailsText(twinA.id)).toBe(detailsText(twinB.id));
    expect(cardRefsById()).toEqual(collapsed);
    // 4. Only one expanded: the open card shows its details list and the collapsed one doesn't, so they no longer
    //    look alike and neither card shows a ref (expected: the expanded card shows more).
    setDetails(twinB.id, false);
    expect(cardRefsById()).toEqual({ [twinA.id]: null, [twinB.id]: null });
    expect(tableRefsById()).toEqual({ [twinA.id]: 'Enrollment ref ENRtwin00Qa7Kd2', [twinB.id]: 'Enrollment ref ENRtwin00Zp3Wm9' }); // table unchanged
  });

  it('4. only one of three identical cards expanded: the two collapsed ones still look alike and keep their refs', async () => {
    const twinC = row({ id: 'recENRtwin00Gt5Sj8' });
    await mount([twinA, twinB, twinC]);
    const collapsed = cardRefsById();
    setDetails(twinA.id, true);
    expect(cardRefsById()).toEqual({ [twinA.id]: null, [twinB.id]: collapsed[twinB.id], [twinC.id]: collapsed[twinC.id] });
    // The open state survives a sort (the card is re-ordered, not reset), and the refs follow it.
    sortBy('Student');
    sortBy('Student');
    expect(cardFor(twinA.id).querySelector('details')!.open).toBe(true);
    expect(cardRefsById()).toEqual({ [twinA.id]: null, [twinB.id]: collapsed[twinB.id], [twinC.id]: collapsed[twinC.id] });
    setDetails(twinA.id, false);
    expect(cardRefsById()).toEqual(collapsed);
  });

  it('the open-card look adds the painted detail values; collapsed and table looks ignore openCards', () => {
    const opts = { personLine: false, today: '2026-11-28' };
    const open = { ...opts, openCards: new Set([enrollmentRowKey(att3), enrollmentRowKey(att4)]) };
    expect(cardDetailValues(row({ id: 'recENRnull00Ee1Ff2', status: '', firstDay: null, countsTowardSpots: false, membershipLinked: false })))
      .toEqual(['Not recorded', '—', '—', '—', '—', '—', '4 / 5', '—']);
    expect(cardDetailValues(att3)).toEqual(['Enrolled!', 'Sep 1, 2025', '—', '—', 'Yes', 'Linked', '3 / 5', '—']);
    expect(enrollmentLookKey(att3, 'card', opts)).toBe(enrollmentLookKey(att4, 'card', opts));
    expect(enrollmentLookKey(att3, 'card', open)).not.toBe(enrollmentLookKey(att4, 'card', open));
    expect(enrollmentLookKey(att3, 'card', open)).not.toBe(enrollmentLookKey(att3, 'card', opts));
    expect(enrollmentLookKey(att3, 'table', open)).toBe(enrollmentLookKey(att3, 'table', opts));
    expect(lookalikeEnrollmentRefs([att3, att4], 'card', open).size).toBe(0);
    expect(lookalikeEnrollmentRefs([att3, att4], 'card', opts).size).toBe(2);
  });
});

describe('enrollmentRefs helper', () => {
  const opts = { personLine: false, today: '2026-11-28' };
  it('derives the ref from the record id only, and the look from what each layout shows', () => {
    expect(enrollmentRef('recENRtwin00Qa7Kd2')).toBe('ENRtwin00Qa7Kd2');
    expect(enrollmentRef('recABC')).toBe('ABC');
    for (const layout of ['table', 'card'] as const) {
      expect(enrollmentLookKey(twinA, layout, opts)).toBe(enrollmentLookKey(twinB, layout, opts));
      expect(enrollmentLookKey(twinA, layout, opts)).not.toBe(enrollmentLookKey(differsByStatus, layout, opts));
      expect(enrollmentLookKey(twinA, layout, opts)).not.toBe(enrollmentLookKey(differsByDates, layout, opts));
      expect(enrollmentLookKey(twinA, layout, opts)).not.toBe(enrollmentLookKey(otherKid, layout, opts));
    }
    const attendance = row({ id: 'recENRatt000Kk1Ll2', rate: { present: 1, possible: 1 } });
    expect(enrollmentLookKey(twinA, 'card', opts)).toBe(enrollmentLookKey(attendance, 'card', opts)); // only in collapsed details
    expect(enrollmentLookKey(twinA, 'table', opts)).not.toBe(enrollmentLookKey(attendance, 'table', opts));
  });

  it('two different students with the same name in the same class look identical (person lines off) and get refs', () => {
    const namesake = row({ id: 'recENRsame00Pw6Nc3', studentId: 'recDemorkQuIcSfgu' });
    for (const layout of ['table', 'card'] as const) {
      expect([...lookalikeEnrollmentRefs([twinA, namesake], layout, opts).values()]).toEqual(['ENRtwin00Qa7Kd2', 'ENRsame00Pw6Nc3']);
    }
  });

  it('a ref is the record id without "rec", whatever other rows are loaded or grouped with it (was: short/long decided over loaded rows)', () => {
    const a = row({ id: 'recDemoAaaaQa7Kd2' });
    const b = row({ id: 'recDemoBbbbQa7Kd2', studentName: 'Sample Kid Epsilon' }); // shares a's last 6, different look
    const c = row({ id: 'recDemoCcccZz9Yy8' });
    const refsWith = lookalikeEnrollmentRefs([a, b, c], 'card', opts);
    const refsWithout = lookalikeEnrollmentRefs([a, c], 'card', opts);
    expect(Object.fromEntries(refsWith)).toEqual(Object.fromEntries(refsWithout));
    expect([...refsWithout.values()]).toEqual(['DemoAaaaQa7Kd2', 'DemoCcccZz9Yy8']);
    expect(lookalikeEnrollmentRefs([a, b, otherKid], 'table', opts).size).toBe(0);
  });
});
