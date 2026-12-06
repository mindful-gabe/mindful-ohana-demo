/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DoTodayScreen } from '../src/admin/DoTodayScreen';
import { requestAdmin } from '../src/admin/api';
import { api, type OfficeItem, type OfficeToday } from '../src/api';
import { addDays } from '../src/domain/dates';
import { officeAdminSession } from '../src/state/adminSession';
import { officeData, officeError, officeGuardians, officeLoading, officeMarks, officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { deviceSession, elevation } from '../src/state/store';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Request failed');
    }
  },
}));

const adminRequest = vi.mocked(requestAdmin);
const TODAY = '2026-11-27';
const SESSION = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };

function makeMember(over: Partial<OfficeItem> & Pick<OfficeItem, 'id' | 'name'>): OfficeItem {
  const parts = over.name.split(' ');
  return {
    firstName: parts[0] ?? null,
    lastName: parts.slice(1).join(' ') || null,
    age: '9yrs',
    enrolled: true,
    types: ['active student'],
    prospect: false,
    warmth: null,
    temp: null,
    leadSource: null,
    inquiryDate: null,
    trialDate: null,
    trialing: false,
    actionNeeded: null,
    actionNeededBy: null,
    lastActionAt: null,
    lastActionOn: null,
    lastActionType: null,
    commNote: null,
    createdOn: null,
    interest: null,
    classes: ['#05_Tue_4pm - Enrolled!'],
    gender: null,
    ...over,
  };
}

function makeFixtureData(today = TODAY): OfficeToday {
  return {
    today,
    complete: true,
    notesOk: true,
    writes: false,
    notes: [],
    items: [
      makeMember({
        id: 'm-overdue-general',
        name: 'Example Overdue General',
        actionNeeded: 'Check in with guardian',
        actionNeededBy: addDays(TODAY, -12),
        lastActionOn: addDays(TODAY, -20),
      }),
      makeMember({
        id: 'm-card-today',
        name: 'Example Card Today',
        actionNeeded: 'Card declined — send Spark card update link',
        actionNeededBy: TODAY,
        lastActionOn: addDays(TODAY, -15),
      }),
      makeMember({
        id: 'm-blank',
        name: 'Example Blank Action',
        actionNeeded: '',
        actionNeededBy: addDays(TODAY, -5),
        lastActionOn: addDays(TODAY, -15),
      }),
      makeMember({
        id: 'm-stale-lifted',
        name: 'Example Stale Lifted',
        actionNeeded: 'Will they continue?',
        actionNeededBy: addDays(TODAY, -195),
        lastActionOn: addDays(TODAY, -1),
        lastActionType: 'Sent SMS text message',
      }),
      makeMember({
        id: 'm-coming-up',
        name: 'Example Coming Up',
        actionNeeded: 'Check in after first month',
        actionNeededBy: addDays(TODAY, 3),
      }),
    ],
  };
}

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  localStorage.clear();
  vi.clearAllMocks();
});

afterEach(async () => {
  await act(async () => {
    render(null, host);
  });
  host.remove();
  officeData.value = null;
  officeError.value = null;
  officeLoading.value = false;
  officeMarks.value = {};
  officeGuardians.value = {};
  officeStatus.value = null;
  officeAdminSession.value = null;
  deviceSession.value = null;
  elevation.value = null;
  reviewerSession.value = null;
  localStorage.clear();
});

describe('DoTodayScreen under MIMA_DO_TODAY_RELMILOCE (ON vs OFF)', () => {
  it('shows Most relevant / Due date sort toggle (default Most relevant), why chips, and fresh-action stale lift when flag is ON', async () => {
    const data = makeFixtureData(TODAY);
    const writeSpies = (['officeAction', 'officeUndo', 'sendSms', 'reviewSend'] as const).map((k) => vi.spyOn(api, k));

    await act(async () =>
      render(<DoTodayScreen audience="members" session={SESSION} initialData={data} relevanceEnabled={true} />, host),
    );

    const section = host.querySelector<HTMLElement>('[data-testid="dotoday-screen-members"]')!;
    expect(section.getAttribute('data-relevance-v1')).toBe('true');
    expect(section.getAttribute('data-sort')).toBe('relevance');

    // Sort toggle has exactly "Most relevant" and "Due date", defaulting to Most relevant
    const sortButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid^="dotoday-sort-"]'));
    expect(sortButtons.map((b) => b.textContent?.trim())).toEqual(['Most relevant', 'Due date']);
    const mostRelevantBtn = host.querySelector<HTMLButtonElement>('[data-testid="dotoday-sort-relevance"]')!;
    const dueDateBtn = host.querySelector<HTMLButtonElement>('[data-testid="dotoday-sort-due-date"]')!;
    expect(mostRelevantBtn.getAttribute('aria-pressed')).toBe('true');
    expect(dueDateBtn.getAttribute('aria-pressed')).toBe('false');

    const cardIds = () =>
      Array.from(host.querySelectorAll<HTMLElement>('[data-testid="dotoday-card"]')).map((el) => el.getAttribute('data-student-id'));

    // Most relevant order:
    // 1. m-card-today (37: Card link +22, Due today +15)
    // 2. m-stale-lifted (30.8: Fresh action yesterday +28, Overdue 7 mo +2, Continue +0.8) — lifted from stale into Due now!
    // 3. m-blank (27.5: Overdue 5 days +17.5, No action text +10)
    // 4. m-overdue-general (20: Overdue 12 days +20)
    expect(cardIds()).toEqual(['m-card-today', 'm-stale-lifted', 'm-blank', 'm-overdue-general']);

    // Every card has 1-3 why chips
    for (const card of Array.from(host.querySelectorAll<HTMLElement>('[data-testid="dotoday-card"]'))) {
      const chips = card.querySelectorAll('[data-testid="dotoday-why-chip"]');
      expect(chips.length).toBeGreaterThanOrEqual(1);
      expect(chips.length).toBeLessThanOrEqual(3);
    }

    // Specific short why chips on cards
    const liftedCard = host.querySelector<HTMLElement>('[data-student-id="m-stale-lifted"]')!;
    expect(liftedCard.querySelector('[data-testid="dotoday-why"]')?.textContent).toContain('Fresh action yesterday');
    const blankCard = host.querySelector<HTMLElement>('[data-student-id="m-blank"]')!;
    expect(blankCard.querySelector('[data-testid="dotoday-why"]')?.textContent).toContain('No action text');
    const overdueCard = host.querySelector<HTMLElement>('[data-student-id="m-overdue-general"]')!;
    expect(overdueCard.querySelector('[data-testid="dotoday-why"]')?.textContent).toContain('Overdue 12 days');

    // Toggle to Due date: earliest due date first (m-stale-lifted -195d, m-overdue-general -12d, m-blank -5d, m-card-today today)
    await act(async () => dueDateBtn.click());
    expect(dueDateBtn.getAttribute('aria-pressed')).toBe('true');
    expect(mostRelevantBtn.getAttribute('aria-pressed')).toBe('false');
    expect(localStorage.getItem('mima.dotoday.relevanceSort')).toBe('due-date');
    expect(cardIds()).toEqual(['m-stale-lifted', 'm-overdue-general', 'm-blank', 'm-card-today']);

    // Toggle back to Most relevant
    await act(async () => mostRelevantBtn.click());
    expect(mostRelevantBtn.getAttribute('aria-pressed')).toBe('true');
    expect(cardIds()).toEqual(['m-card-today', 'm-stale-lifted', 'm-blank', 'm-overdue-general']);

    // Zero writes or sends
    for (const spy of writeSpies) expect(spy).not.toHaveBeenCalled();
  });

  it('moves Coming up items into Due now automatically when their due date arrives', async () => {
    const dueDate = addDays(TODAY, 3);
    const beforeData = makeFixtureData(TODAY);
    await act(async () =>
      render(<DoTodayScreen audience="members" session={SESSION} initialData={beforeData} relevanceEnabled={true} />, host),
    );

    // Before dueDate: m-coming-up is in Coming up, NOT Due now
    expect(host.querySelector('[data-student-id="m-coming-up"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-coming-up"]')!.click());
    expect(host.querySelector('[data-student-id="m-coming-up"]')).not.toBeNull();

    // Advance today to dueDate: m-coming-up moves into Due now and Coming up becomes empty
    const onDateData = makeFixtureData(dueDate);
    await act(async () =>
      render(<DoTodayScreen audience="members" session={SESSION} initialData={onDateData} relevanceEnabled={true} />, host),
    );
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-due"]')!.click());
    const arrivedCard = host.querySelector<HTMLElement>('[data-student-id="m-coming-up"]')!;
    expect(arrivedCard).not.toBeNull();
    expect(arrivedCard.querySelector('[data-testid="dotoday-why"]')?.textContent).toContain('Due today');

    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-coming-up"]')!.click());
    expect(host.querySelector('[data-student-id="m-coming-up"]')).toBeNull();
  });

  it('flag OFF matches today exact behaviour (legacy sort buttons, stale task stays in Old & stale)', async () => {
    const data = makeFixtureData(TODAY);
    await act(async () =>
      render(<DoTodayScreen audience="members" session={SESSION} initialData={data} relevanceEnabled={false} />, host),
    );

    const section = host.querySelector<HTMLElement>('[data-testid="dotoday-screen-members"]')!;
    expect(section.getAttribute('data-relevance-v1')).toBe('false');

    // Legacy 3-button sort bar: Relevance, Due date ↑, Due date ↓
    const sortButtons = Array.from(host.querySelectorAll<HTMLButtonElement>('[data-testid^="dotoday-sort-"]'));
    expect(sortButtons.map((b) => b.textContent?.trim())).toEqual(['Relevance', 'Due date ↑', 'Due date ↓']);

    // In legacy behaviour, m-stale-lifted (195d overdue, no external event) stays in Old & stale, NOT Due now
    expect(host.querySelector('[data-student-id="m-stale-lifted"]')).toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('[data-testid="dotoday-tab-stale"]')!.click());
    expect(host.querySelector('[data-student-id="m-stale-lifted"]')).not.toBeNull();
  });

  it('fetches /admin-api/do-today/relevance-status automatically when mounted with live Office data', async () => {
    const expiresAt = Date.now() + 60_000;
    deviceSession.value = { role: 'device', token: 'device-session', expiresAt } as never;
    elevation.value = { role: 'coach', token: 'coach-session', expiresAt } as never;
    reviewerSession.value = { token: 'personal-session', expiresAt, reviewer: { key: 'renee', head: false, first: 'Renee' } } as never;
    officeAdminSession.value = { role: 'admin', token: 'admin-session', expiresAt } as never;
    officeData.value = makeFixtureData(TODAY);
    adminRequest.mockImplementation(async (path) => {
      if (path === 'do-today/relevance-status') return { enabled: true } as never;
      return {} as never;
    });

    await act(async () => render(<DoTodayScreen audience="members" session={SESSION} />, host));
    await vi.waitFor(() =>
      expect(host.querySelector('[data-testid="dotoday-screen-members"]')?.getAttribute('data-relevance-v1')).toBe('true'),
    );
    expect(host.querySelector('[data-testid="dotoday-sort-due-date"]')?.textContent?.trim()).toBe('Due date');
  });

  it('enforces zero server/ imports and zero write/send calls in new src/ files', () => {
    for (const file of ['src/domain/doTodayRelevance.ts', 'src/admin/useDoTodayRelevance.ts', 'src/admin/DoTodayScreen.tsx']) {
      const src = readFileSync(file, 'utf8');
      expect(src).not.toMatch(/from\s+['"][^'"]*server\//);
      expect(src).not.toMatch(/\b(officeAction|officeUndo|sendSms|reviewSend)\b/);
    }
  });
});
