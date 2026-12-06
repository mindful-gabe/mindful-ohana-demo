/** @vitest-environment happy-dom */
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FamiliesDirectory } from '../src/admin/FamiliesDirectory';
import { familiesCsv } from '../src/admin/familiesCsv';
import type { FamiliesDirectoryReport } from '../src/admin/familiesDirectoryTypes';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { requestAdmin, AdminRequestError } from '../src/admin/api';
import { downloadCsv } from '../src/ui/OfficePrint';
import { adminDestinations } from '../src/admin/AdminMenu';
import { buildAdminSidebarTree, collectReachableDestinations, validateSidebarNestingLimit } from '../src/admin/adminSidebarModel';
import { groupAdminDestinations } from '../src/admin/adminMenuGroups';
import { buildAdminHomeDestinations, groupAdminHomeDestinations } from '../src/admin/adminHomeModel';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Request failed');
    }
  },
}));
vi.mock('../src/ui/OfficePrint', () => ({ downloadCsv: vi.fn() }));

const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };

function makeReport(includeTrials = false, membershipsAvailable = true): FamiliesDirectoryReport {
  const families: FamiliesDirectoryReport['families'] = [
    {
      id: 'fam:recLani',
      label: 'Tanaka family',
      sortKey: 'tanaka',
      students: [
        {
          studentId: 'recLani',
          studentName: 'Lani Tanaka',
          firstName: 'Lani',
          lastName: 'Tanaka',
          photo: 'https://v5.airtableusercontent.com/sample/lani.jpg',
          rank: 'Gray Belt, 1 White Stripe',
          age: 9,
          startedOn: '2024-08-15',
          classes: [
            {
              id: 'recClsMon',
              name: 'Samurai Squad',
              day: 'Monday',
              time: '4:00 PM',
              code: 'ID_01',
              status: 'Active: Current',
              dayOfWeek: 'Monday',
              enrollmentId: 'recEnrLani',
              contactStatus: 'Active',
            },
          ],
          guardianIds: ['recGrdKenji'],
        },
        {
          studentId: 'recKoa',
          studentName: 'Koa Tanaka',
          firstName: 'Koa',
          lastName: 'Tanaka',
          photo: null,
          rank: 'White Belt',
          age: 7,
          startedOn: '2026-11-25',
          classes: [
            {
              id: 'recClsTue',
              name: 'Little Ninjas',
              day: 'Tuesday',
              time: '3:10 PM',
              code: 'ID_02',
              status: 'Active: Current',
              dayOfWeek: 'Tuesday',
              enrollmentId: 'recEnrKoa',
              contactStatus: 'Active',
            },
          ],
          guardianIds: ['recGrdKenji'],
        },
      ],
      guardians: [
        {
          id: 'recGrdKenji',
          name: 'Kenji Tanaka',
          relationships: ['Dad'],
          phone: '202-555-0101',
          email: 'kenji@example.invalid',
          missingPhone: false,
          missingEmail: false,
        },
      ],
      memberships: membershipsAvailable
        ? [
            {
              id: 'recMem1',
              name: 'Family 2-Child Plan',
              status: 'Active',
              monthlyRate: 320,
              billingSystem: 'Spark',
              active: true,
              coveredStudentIds: ['recLani', 'recKoa'],
            },
          ]
        : [],
      flags: {
        noGuardian: false,
        missingPhone: false,
        missingEmail: false,
        duplicatePhoneFamilies: 0,
      },
    },
    {
      id: 'fam:recMaya',
      label: 'Sato family',
      sortKey: 'sato',
      students: [
        {
          studentId: 'recMaya',
          studentName: 'Maya Sato',
          firstName: 'Maya',
          lastName: 'Sato',
          photo: null,
          rank: null,
          age: 10,
          startedOn: null,
          classes: [
            {
              id: 'recClsMon',
              name: 'Samurai Squad',
              day: 'Monday',
              time: '4:00 PM',
              code: 'ID_01',
              status: 'Active: Current',
              dayOfWeek: 'Monday',
              enrollmentId: 'recEnrMaya',
              contactStatus: 'Switching soon',
            },
          ],
          guardianIds: ['recGrdYuki'],
        },
      ],
      guardians: [
        {
          id: 'recGrdYuki',
          name: 'Yuki Sato',
          relationships: ['Mom'],
          phone: '202-555-0199',
          email: null,
          missingPhone: false,
          missingEmail: true,
        },
      ],
      memberships: [],
      flags: {
        noGuardian: false,
        missingPhone: false,
        missingEmail: true,
        duplicatePhoneFamilies: 0,
      },
    },
  ];

  if (includeTrials) {
    families.push({
      id: 'fam:recTrial',
      label: 'TrialParent family',
      sortKey: 'trialparent',
      students: [
        {
          studentId: 'recTrial',
          studentName: 'Nalu Trial',
          firstName: 'Nalu',
          lastName: 'Trial',
          photo: null,
          rank: null,
          age: 8,
          startedOn: '2026-11-26',
          classes: [
            {
              id: 'recClsTue',
              name: 'Little Ninjas',
              day: 'Tuesday',
              time: '3:10 PM',
              code: 'ID_02',
              status: 'Active: Current',
              dayOfWeek: 'Tuesday',
              enrollmentId: 'recEnrTrial',
              contactStatus: 'Trial',
            },
          ],
          guardianIds: [],
        },
      ],
      guardians: [],
      memberships: [],
      flags: { noGuardian: true, missingPhone: false, missingEmail: false, duplicatePhoneFamilies: 0 },
    });
  }

  return {
    asOf: '2026-11-28',
    families,
    staff: [{ id: 'gabe', name: 'Gabe', role: 'Head Coach' }],
    membershipsAvailable,
    totals: {
      families: families.length,
      multiChildFamilies: 1,
      students: families.reduce((sum, f) => sum + f.students.length, 0),
      guardians: 2,
      familiesWithIssues: includeTrials ? 2 : 1,
      activeMonthlyTotalCents: membershipsAvailable ? 32000 : null,
    },
  };
}

let host: HTMLElement;

beforeEach(() => {
  clearAdminResourceCache();
  vi.clearAllMocks();
  host = document.createElement('div');
  document.body.appendChild(host);
  vi.mocked(requestAdmin).mockImplementation(async (path) =>
    path === 'families/status' ? { enabled: true } : makeReport(path.endsWith('=1')),
  );
});

afterEach(() => {
  act(() => render(null, host));
  host.remove();
});

describe('FamiliesDirectory UI', () => {
  it('renders household cards with roster-style photos, initials fallback, belt images, Member since tenure, guardians and memberships', async () => {
    const onSelect = vi.fn();
    const onGuardians = vi.fn();
    const onContacts = vi.fn();

    act(() => {
      render(
        h(FamiliesDirectory, { session, onUnauthorized: vi.fn(), onSelect, onGuardians, onContacts }),
        host,
      );
    });

    await vi.waitFor(() => expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(2));

    const cards = host.querySelectorAll('[data-testid="family-household-card"]');
    expect(host.textContent).toContain('Tanaka family');
    expect(host.textContent).toContain('Sato family');
    expect(host.textContent).toContain('$320.00');

    // Roster-style student cards: photo, initials fallback, BeltBar, and Member since tenure
    const studentCards = host.querySelectorAll('[data-testid="family-student-card"]');
    expect(studentCards).toHaveLength(3);

    const laniCard = studentCards[0];
    const laniImg = laniCard.querySelector<HTMLImageElement>('img');
    expect(laniImg).not.toBeNull();
    expect(laniImg!.getAttribute('src')).toBe('https://v5.airtableusercontent.com/sample/lani.jpg');
    expect(laniCard.querySelector('svg.belt')).not.toBeNull();
    expect(laniCard.textContent).toContain('Member since 2024 (2 yrs, 3 mos)');
    expect(laniCard.textContent).toContain('Age 9 · Gray Belt, 1 White Stripe');

    // Broken image falls back cleanly to initials
    act(() => { laniImg!.dispatchEvent(new Event('error')); });
    expect(laniCard.querySelector('.mima-admin-family-initials')?.textContent).toBe('LT');

    // Koa has no photo -> initials fallback + "New member"
    const koaCard = studentCards[1];
    expect(koaCard.querySelector('.mima-admin-family-initials')?.textContent).toBe('KT');
    expect(koaCard.querySelector('svg.belt')).not.toBeNull();
    expect(koaCard.textContent).toContain('New member');

    // Maya has no rank / no startedOn -> quiet empty belt band and no fabricated Member since text
    const mayaCard = studentCards[2];
    expect(mayaCard.querySelector('.belt--none')).not.toBeNull();
    expect(mayaCard.textContent).not.toContain('Member since');

    // Shared membership lists covered children
    expect(cards[0].textContent).toContain('Family 2-Child Plan');
    expect(cards[0].textContent).toContain('Covers: Lani, Koa');

    // Read-only safety: no tel:, mailto:, or SMS send links anywhere
    expect(host.querySelectorAll('a[href^="tel:"], a[href^="mailto:"], a[href^="sms:"]')).toHaveLength(0);

    // Tapping a student name jumps to StudentDetail
    const laniBtn = laniCard.querySelector<HTMLButtonElement>('button.mima-admin-family-student-name')!;
    act(() => laniBtn.click());
    expect(onSelect).toHaveBeenCalledWith({ id: 'recLani', name: 'Lani Tanaka', enrollmentId: 'recEnrLani' });

    // Download CSV button invokes downloadCsv
    const csvBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Download CSV')!;
    act(() => csvBtn.click());
    expect(downloadCsv).toHaveBeenCalledWith('families-2026-11-28.csv', expect.stringContaining('Tanaka family'));

    // Shortcuts work
    const guardBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Guardian directory')!;
    act(() => guardBtn.click());
    expect(onGuardians).toHaveBeenCalledTimes(1);
    const contactsBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Contacts by class')!;
    act(() => contactsBtn.click());
    expect(onContacts).toHaveBeenCalledTimes(1);
  });

  it('supports quick views, phone/name search, includeTrials refetch, and Reset filters', async () => {
    act(() => {
      render(h(FamiliesDirectory, { session, onUnauthorized: vi.fn(), onSelect: vi.fn(), onGuardians: vi.fn() }), host);
    });
    await vi.waitFor(() => expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(2));

    // Multi-child quick view shows only Tanaka
    const multiBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Multi-child'))!;
    act(() => multiBtn.click());
    expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(1);
    expect(host.textContent).toContain('Tanaka family');

    // Needs attention quick view shows only Sato
    const issuesBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Needs attention'))!;
    act(() => issuesBtn.click());
    expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(1);
    expect(host.textContent).toContain('Sato family');
    expect(host.textContent).toContain('Guardian missing email');

    // Reset filters restores all families
    const resetBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Reset filters')!;
    act(() => resetBtn.click());
    expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(2);

    // Search by normalized phone digits finds Sato
    const search = host.querySelector<HTMLInputElement>('#admin-families-search')!;
    act(() => {
      search.value = '5550199';
      search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(1);
    expect(host.textContent).toContain('Sato family');

    // Clear search and toggle Include trials
    const clearSearch = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === 'Clear search')!;
    act(() => clearSearch.click());
    const trialBox = host.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    act(() => {
      trialBox.checked = true;
      trialBox.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await vi.waitFor(() => expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(3));
    expect(host.textContent).toContain('TrialParent family');
  });

  it('shows unavailable membership note when Billing_Memberships is inaccessible, and retries on read error', async () => {
    let calls = 0;
    vi.mocked(requestAdmin).mockImplementation(async (path) => {
      if (path === 'families/status') return { enabled: true };
      calls += 1;
      if (calls === 1) throw new AdminRequestError(503);
      return makeReport(false, false);
    });

    act(() => {
      render(h(FamiliesDirectory, { session, onUnauthorized: vi.fn(), onSelect: vi.fn(), onGuardians: vi.fn() }), host);
    });

    await vi.waitFor(() => expect(host.textContent).toContain('Retry'));
    const retryBtn = [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Retry'))!;
    act(() => retryBtn.click());

    await vi.waitFor(() => expect(host.textContent).toContain('Billing memberships are unavailable on this Airtable base.'));
    expect(host.textContent).not.toContain('Active monthly');
  });

  it('shows a Reducing soon chip and offers it as a Status filter (no Paused filter)', async () => {
    vi.mocked(requestAdmin).mockImplementation(async (path) => {
      if (path === 'families/status') return { enabled: true };
      const report = makeReport(false);
      const maya = report.families.flatMap((f) => f.students).find((st) => st.studentId === 'recMaya')!;
      maya.classes = [
        { ...maya.classes[0], contactStatus: 'Reducing soon' },
        { ...maya.classes[0], id: 'recClsTue', name: 'Little Ninjas', day: 'Tuesday', dayOfWeek: 'Tuesday', enrollmentId: 'recEnrMaya2', contactStatus: 'Active' },
      ];
      return report;
    });
    act(() => {
      render(h(FamiliesDirectory, { session, onUnauthorized: vi.fn(), onSelect: vi.fn(), onGuardians: vi.fn() }), host);
    });
    await vi.waitFor(() => expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(2));
    const chips = [...host.querySelectorAll('.mima-admin-family-status-chip')].map((c) => c.textContent);
    expect(chips).toEqual(['Reducing soon']);

    const select = host.querySelector<HTMLSelectElement>('select[aria-label="Status"]')!;
    expect([...select.options].map((o) => o.value)).toEqual(['', 'Active', 'Switching soon', 'Cancelling soon', 'Reducing soon']);
    for (const value of ['Reducing soon']) {
      act(() => {
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
      });
      expect(host.querySelectorAll('[data-testid="family-household-card"]')).toHaveLength(1);
      expect(host.textContent).toContain('Sato family');
    }
  });

  it('renders nothing when MIMA_ADMIN_FAMILIES is disabled', async () => {
    vi.mocked(requestAdmin).mockResolvedValueOnce({ enabled: false });
    act(() => {
      render(h(FamiliesDirectory, { session, onUnauthorized: vi.fn(), onSelect: vi.fn(), onGuardians: vi.fn() }), host);
    });
    await vi.waitFor(() => expect(requestAdmin).toHaveBeenCalledWith('families/status', session, expect.anything()));
    expect(host.innerHTML).toBe('');
  });
});

describe('familiesCsv & Admin navigation registration', () => {
  it('generates safe CSV with students, tenure, guardians, memberships, and staff', () => {
    const report = makeReport(false);
    const csv = familiesCsv(report, report.families);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('Tanaka family');
    expect(csv).toContain('Member since 2024 (2 yrs, 3 mos)');
    expect(csv).toContain('Family 2-Child Plan');
    expect(csv).toContain('$320.00');
    expect(csv).toContain('Staff,Gabe');
  });

  it('places families in Students & families across sidebar (classic & nested <= 7), decluttered home, and unified home', () => {
    const withFamilies = [
      ...adminDestinations,
      { key: 'families', label: 'Families', detail: 'Households with sibling cards, guardians, memberships and contact issues' },
    ];

    for (const nestedEnabled of [false, true]) {
      const tree = buildAdminSidebarTree({
        canViewAdminDoToday: true,
        developerPagesVisible: true,
        trendsEnabled: true,
        contactsEnabled: true,
        flagsViewEnabled: true,
        waitlistEnabled: true,
        birthdaysEnabled: true,
        officeEnabled: true,
        doTodayEnabled: true,
        groupTextsEnabled: true,
        nestedEnabled,
        destinations: withFamilies,
      });
      expect(validateSidebarNestingLimit(tree)).toEqual([]);
      expect(collectReachableDestinations(tree)).toContain('families');
    }

    const declutteredGroups = groupAdminDestinations(withFamilies, { trendsEnabled: true });
    const studentsGroup = declutteredGroups.find((g) => g.id === 'students-families')!;
    expect(studentsGroup.items.map((i) => i.key)).toContain('families');

    const homeDests = buildAdminHomeDestinations({
      baseDestinations: adminDestinations,
      developerPagesVisible: true,
      canOpenPayAndHours: true,
      trendsEnabled: true,
      contactsEnabled: true,
      familiesEnabled: true,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      groupTextsEnabled: true,
      officeStatus: { enabled: true, admin: true, adminPinSet: true },
    });
    const homeSections = groupAdminHomeDestinations(homeDests);
    expect(homeSections.find((s) => s.id === 'students-families')?.items.map((i) => i.key)).toContain('families');

    // Flag off omits families from unified home
    const homeOff = buildAdminHomeDestinations({
      baseDestinations: adminDestinations,
      developerPagesVisible: true,
      canOpenPayAndHours: true,
      trendsEnabled: true,
      contactsEnabled: true,
      familiesEnabled: false,
      flagsViewEnabled: true,
      waitlistEnabled: true,
      birthdaysEnabled: true,
      groupTextsEnabled: true,
      officeStatus: { enabled: true, admin: true, adminPinSet: true },
    });
    expect(homeOff.map((d) => d.key)).not.toContain('families');
  });
});
