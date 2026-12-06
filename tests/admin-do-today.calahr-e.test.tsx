/** @vitest-environment happy-dom */
// CALAHR review, TEST v1.14.41, 23 Nov 2026 8:13 AM HST, items E (Do today) and F (one count definition: Do today +
// sidebar). Made-up fixtures only.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DoTodayScreen } from '../src/admin/DoTodayScreen';
import type { OfficeItem, OfficeToday } from '../src/api/contract';
import { demoOffice } from '../src/api/mock/officeFixtures';
import { addDays, formatMonthDayYear } from '../src/domain/dates';
import { countDoTodayDue, isHiddenDoTodayName, overdueLabel, rankDoTodayList, scoreDoTodayItem } from '../src/domain/doToday';
import { displayPersonName } from '../src/domain/names';
import { STAGE_LABEL, relDayLong } from '../src/domain/pipeline';
import { officeMarks } from '../src/state/office';

const TODAY = '2026-11-23';
function item(over: Partial<OfficeItem> & Pick<OfficeItem, 'id' | 'name'>): OfficeItem {
  return {
    firstName: over.name.split(' ')[0], lastName: null, age: null, enrolled: false, types: ['active prospect'], prospect: true,
    warmth: null, temp: null, leadSource: null, inquiryDate: null, trialDate: null, trialing: false, actionNeeded: null,
    actionNeededBy: null, lastActionAt: null, lastActionOn: null, lastActionType: null, commNote: null, createdOn: null,
    interest: null, classes: [], gender: null, ...over,
  };
}
const overdue = (id: string, name: string, days: number, over: Partial<OfficeItem> = {}) =>
  item({ id, name, lastActionOn: addDays(TODAY, -days - 7), actionNeededBy: addDays(TODAY, -days), ...over });

describe('E. Due now = due within about 14 days; older goes to Old & stale and is not counted', () => {
  it('14 days overdue is Due now; 15 days is Old & stale', () => {
    const p = rankDoTodayList([overdue('recA', 'Ana Kahale', 14), overdue('recB', 'Ben Kahale', 15), overdue('recC', 'Cy Kahale', 0)], 'prospects', TODAY);
    expect(p.dueNow.map((c) => c.item.id).sort()).toEqual(['recA', 'recC']);
    expect(p.stale.map((c) => c.item.id)).toEqual(['recB']);
    expect(countDoTodayDue({ items: [overdue('recA', 'Ana Kahale', 14), overdue('recB', 'Ben Kahale', 15)], today: TODAY, notes: [] } as unknown as OfficeToday).prospects).toBe(1);
  });

  it('a "new lead" from years ago is not new: no New-lead boost, and it sits in Old & stale', () => {
    const ancient = item({ id: 'recOLD', name: 'Old Lead', createdOn: '2020-03-01', inquiryDate: '2020-03-01' });
    const fresh = item({ id: 'recNEW', name: 'Fresh Lead', createdOn: addDays(TODAY, -2) });
    const p = rankDoTodayList([ancient, fresh], 'prospects', TODAY);
    expect(p.dueNow.map((c) => c.item.id)).toEqual(['recNEW']);
    expect(p.stale.map((c) => c.item.id)).toEqual(['recOLD']);
    const old = p.stale[0];
    expect(old.allReasons.map((r) => r.label)).not.toContain('New lead, not answered yet');
    expect(old.allReasons.map((r) => r.label)).toContain('Overdue 6+ yrs');
    expect(p.dueNow[0].allReasons.map((r) => r.label)).toContain('New lead, not answered yet');
  });

  it('a stale task with a live event (recent trial) stays in Due now', () => {
    const t = overdue('recT', 'Tia Kahale', 40, { trialDate: addDays(TODAY, -5) });
    expect(rankDoTodayList([t], 'prospects', TODAY).dueNow.map((c) => c.item.id)).toEqual(['recT']);
  });

  it('hides TEST / sample / duplicate / placeholder leads, but not real names that merely contain those letters', () => {
    for (const n of ['Child of Test Student', 'Child of Gabe Sample', 'Child of Gabe Livecheck', 'Child of Zap TEST - delete me (switch-over check)', 'This is a duplicate for Sample Lead', 'Placeholder Kid']) {
      expect(isHiddenDoTodayName(n)).toBe(true);
    }
    for (const n of ['Ana Testa', 'Samples Kahale', 'Owen Field-Clover', 'Child of Tessa Wren']) expect(isHiddenDoTodayName(n)).toBe(false);
    const p = rankDoTodayList([item({ id: 'recX', name: 'Child of Test Student', createdOn: TODAY }), item({ id: 'recY', name: 'Ana Testa', createdOn: TODAY })], 'prospects', TODAY);
    expect(p.all.map((c) => c.item.id)).toEqual(['recY']);
  });

  it('a recent trial shows as a trial, not "New lead", even when the trial is only in the notes', () => {
    const it1 = item({ id: 'recN', name: 'Keola Kahale', createdOn: '2026-11-11', actionNeededBy: '2026-11-11', commNote: "11/11/26 1:42 PM HST: Texted Mom about Keola's trial Mon 11/16 3:10 PM. Awaiting her reply." });
    const card = scoreDoTodayItem(it1, 'prospects', TODAY);
    expect(STAGE_LABEL[card.stage]).toBe('Trial done');
    expect(card.allReasons.map((r) => r.label)).not.toContain('New lead, not answered yet');
    const booked = scoreDoTodayItem({ ...it1, commNote: '11/22/26 9:00 AM HST: Texted Mom. Trial Wed 11/25 4:00 PM.' }, 'prospects', TODAY);
    expect(STAGE_LABEL[booked.stage]).toBe('Trial booked');
  });

  it('title-cases names for display', () => {
    expect(displayPersonName('OWEN FIELD-CLOVER')).toBe('Owen Field-Clover');
    expect(displayPersonName('sarah  lee')).toBe('Sarah Lee');
    expect(displayPersonName("KEANU O'NEIL")).toBe("Keanu O'Neil");
    expect(displayPersonName('Sarah JONES')).toBe('Sarah Jones');
    expect(displayPersonName('Dane McFarland')).toBe('Dane McFarland');
    expect(displayPersonName('Mona de Cairn')).toBe('Mona de Cairn');
    expect(displayPersonName('JC (Gabe’s Friend)')).toBe('JC (Gabe’s Friend)');
    expect(displayPersonName('Clara  Finch')).toBe('Clara Finch');
  });

  it('old dates read as years, not "2458 days ago", and carry their year', () => {
    expect(relDayLong('2020-03-01', TODAY)).toBe('over 6 years ago');
    expect(relDayLong('2023-11-13', TODAY)).toBe('over 3 years ago');
    expect(relDayLong('2026-07-01', TODAY)).toBe('about 5 months ago');
    expect(relDayLong('2026-11-11', TODAY)).toBe('12 days ago');
    expect(formatMonthDayYear('2020-03-01', TODAY)).toBe('Mar 1, 2020');
    expect(formatMonthDayYear('2026-11-11', TODAY)).toBe('Nov 11');
    expect(overdueLabel(12)).toBe('Overdue 12d');
    expect(overdueLabel(110)).toBe('Overdue 4 mo');
    expect(overdueLabel(450)).toBe('Overdue 1+ yr');
    expect(overdueLabel(2458)).toBe('Overdue 6+ yrs');
  });
});

describe('E + F on screen: names, dates, and one Due-now count shared with the sidebar', () => {
  let host: HTMLDivElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.append(host);
    localStorage.clear();
  });
  afterEach(async () => {
    await act(async () => render(null, host));
    host.remove();
    officeMarks.value = {};
    localStorage.clear();
  });
  const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };
  const data = (): OfficeToday => {
    const d = demoOffice(TODAY);
    return {
      ...d,
      items: [
        ...d.items,
        item({ id: 'recCAPS', name: 'KEOLA  KAHALE', createdOn: addDays(TODAY, -1) }),
        item({ id: 'recANCIENT', name: 'Malia Old', createdOn: '2020-03-01', inquiryDate: '2020-03-01' }),
        item({ id: 'recJUNK', name: 'Child of Test Student', createdOn: TODAY }),
      ],
    };
  };
  const dueNumberInSubtitle = () => Number(/(\d+) tasks? due now/.exec(host.textContent ?? '')?.[1] ?? NaN);
  const tabCount = (id: string) => Number(host.querySelector(`[data-testid="dotoday-tab-${id}"] .mima-dotoday-tab-count`)?.textContent ?? NaN);

  for (const audience of ['prospects', 'members'] as const) {
    it(`${audience}: the sidebar count, the header line and the Due now tab are the same number`, async () => {
      const d = data();
      await act(async () => render(<DoTodayScreen audience={audience} session={session} initialData={d} />, host));
      const sidebar = countDoTodayDue(d, {})[audience];
      expect(dueNumberInSubtitle()).toBe(sidebar);
      expect(tabCount('due')).toBe(sidebar);
      expect(host.querySelectorAll('[data-testid="dotoday-card"]').length).toBe(sidebar);
    });
  }

  it('shows Title Case names, no TEST leads, and the old lead only under Old & stale with its year', async () => {
    await act(async () => render(<DoTodayScreen audience="prospects" session={session} initialData={data()} />, host));
    expect(host.textContent).toContain('Keola Kahale');
    expect(host.textContent).not.toContain('KEOLA');
    expect(host.textContent).not.toContain('Child of Test Student');
    expect(host.querySelector('[data-student-id="recANCIENT"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-stale"]')!.click());
    // v1.14.47 (CALAHR round 2, item 6): more than a year overdue folds under "Very old" until it is opened.
    expect(host.querySelector('[data-student-id="recANCIENT"]')).toBeNull();
    const toggle = host.querySelector<HTMLButtonElement>('[data-testid="dotoday-very-old-toggle"]')!;
    expect(toggle.textContent).toContain('Very old: 1');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await act(async () => toggle.click());
    const old = host.querySelector<HTMLElement>('[data-student-id="recANCIENT"]')!;
    expect(old.textContent).toContain('Was due over 6 years ago (Mar 1, 2020)');
    expect(old.textContent).not.toMatch(/\d{3,} days ago/);
  });
});
