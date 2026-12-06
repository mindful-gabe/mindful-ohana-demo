/** @vitest-environment happy-dom */
// Two-pane Work Items & Office Inbox UI + domain + sidebar integration tests.
// Synthetic test data only (example.invalid emails, 202-555-01xx numbers to verify redaction).
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TwoPaneWorkspace } from '../src/admin/TwoPaneWorkspace';
import {
  buildActionPlanCard,
  buildOfficeInboxThreads,
  redactContactText,
  simulateGoOnWorkItem,
  TWO_PANE_MISSING_FIELDS,
  type WorkItemRecord,
} from '../src/admin/twoPaneModel';
import {
  resetTwoPaneStore,
  seedTwoPaneStore,
  setWorkItemOpenClosed,
  twoPaneWorkItems,
} from '../src/admin/twoPaneStore';
import {
  buildAdminSidebarTree,
  MAX_SIDEBAR_OPTIONS_PER_LIST,
  validateSidebarNestingLimit,
} from '../src/admin/adminSidebarModel';
import * as actionItemsState from '../src/state/actionItems';
import { officeStatus } from '../src/state/office';
import { elevation } from '../src/state/store';

function makeWorkItem(overrides: Partial<WorkItemRecord> & { id: string; rawTitle: string; workItemTitle: string }): WorkItemRecord {
  return {
    isAirtableRecord: true,
    studentName: null,
    studentFirst: null,
    studentType: null,
    guardian1: null,
    guardian1First: null,
    guardian2: null,
    category: 'Billing',
    priority: 'Normal',
    neededBy: null,
    source: 'Spark Bot',
    draftedBy: 'Bot',
    airtableStatus: 'Open',
    light: 'red',
    openClosed: 'Open',
    actionPlan: '',
    convo: '',
    commToAi: '',
    savedAddResponse: '',
    commsEntries: [],
    detailLoaded: true,
    detailLoading: false,
    localEdited: false,
    busy: false,
    addBusy: false,
    lastGoSummary: null,
    hasNewConvo: false,
    pendingAiProposal: null,
    ...overrides,
  };
}

function syntheticFixtures(): WorkItemRecord[] {
  const invoicesTitle = 'Stale Spark Invoices / Billing';
  const pauseTitle = 'Sample Kid / Pat - Pause';
  const waitingTitle = 'Sample Wait / Casey - Attendance';

  return [
    makeWorkItem({
      id: 'recDemoqOreQyjXka',
      rawTitle: 'Stale Spark Invoices',
      workItemTitle: invoicesTitle,
      category: 'Billing',
      priority: 'High',
      source: 'Spark Bot',
      light: 'red',
      actionPlan: buildActionPlanCard({
        workItemTitle: invoicesTitle,
        context: 'Spark Bot found 9 old invoices still open. Decide: close by adjustment, or chase.',
        actions: ['Close by adjustment - all 9'],
        message: 'SAMPLE: Renee, close the 9 stale invoices by adjustment.',
        keepCommIndices: [0],
        nextAction: 'Confirm in Spark - all 9 show closed',
      }),
      convo: '[Mon Nov 30 · Spark Bot] Listed 9 stale invoices.',
      commsEntries: [
        {
          id: 'c1',
          when: 'Nov 30',
          who: 'Spark Bot',
          text: 'SAMPLE: 9 old invoices found. Contact pat@example.invalid or 202-555-0199 redacted.',
          links: [{ label: 'Spark scan form responses', href: '#form-response', placeholder: true }],
        },
      ],
    }),
    makeWorkItem({
      id: 'recDemowNdCdhIxBe',
      rawTitle: 'December Hold',
      workItemTitle: pauseTitle,
      studentName: 'Sample Kid',
      studentFirst: 'Sample',
      studentType: 'Active student',
      guardian1: 'Pat Sample',
      guardian1First: 'Pat',
      category: 'Pause',
      priority: 'Critical',
      source: 'Quo',
      light: 'red',
      actionPlan: buildActionPlanCard({
        workItemTitle: pauseTitle,
        context: 'Pat asked to hold December classes.',
        actions: ['Set December pause in Spark'],
        message: 'SAMPLE: Aloha Pat! December hold is all set.',
        keepCommIndices: [1],
        nextAction: null,
      }),
      pendingAiProposal: {
        ctx: 'Check in mid-December about January.',
        action: 'Mid-December check-in - ask about January',
        message: 'SAMPLE: Aloha Pat, checking in about January.',
      },
      convo: '[Tue Dec 1 · Bot] Waiting on pause form.',
      commsEntries: [
        {
          id: 'c2',
          when: 'Nov 19',
          who: 'Pat (text in)',
          text: 'SAMPLE: Can we pause December?',
          links: [{ label: 'Pause form responses', href: '#form-response', placeholder: true }],
        },
      ],
    }),
    makeWorkItem({
      id: 'recDemocQgMbUQami',
      rawTitle: 'Excused Absence',
      workItemTitle: waitingTitle,
      studentName: 'Sample Wait',
      studentFirst: 'Sample',
      studentType: 'Active student',
      guardian1: 'Casey Sample',
      guardian1First: 'Casey',
      category: 'Attendance',
      priority: 'Low',
      source: 'Quo',
      light: 'green',
      actionPlan: '',
      convo: '[Tue Dec 1 · Grok Bot · SIMULATED] Waiting on Casey. Action Plan cleared.',
    }),
  ];
}

let host: HTMLDivElement;

beforeEach(() => {
  host = document.createElement('div');
  host.className = 'mima-admin';
  document.body.appendChild(host);
  resetTwoPaneStore();
  officeStatus.value = { enabled: true, admin: true, adminPinSet: true, actionItems: true, adminTwoPane: true, adminTwoPaneWrites: false };
});

afterEach(async () => {
  await act(async () => render(null, host));
  host.remove();
  resetTwoPaneStore();
  officeStatus.value = null;
  elevation.value = null;
  vi.restoreAllMocks();
});

describe('Two-pane domain model (Go outcomes, privacy, linked threads)', () => {
  it('simulates Outcome 1 (next action kept -> redrafts card, stays Open, red dot)', () => {
    const [invoices] = syntheticFixtures();
    const res = simulateGoOnWorkItem(invoices);
    expect(res.outcome).toBe(1);
    expect(res.nextLight).toBe('red');
    expect(res.nextActionPlan).toContain('WORK ITEM: Stale Spark Invoices / Billing');
    expect(res.nextActionPlan).toContain('Confirm in Spark - all 9 show closed');
    expect(res.convoEntry).toContain('SIMULATED SEND, not actually sent');
    expect(res.convoEntry).toContain('Work Item stays Open. Only Gabe closes it.');
  });

  it('simulates Outcome 2 (no next action + AI proposal -> refills card, red dot)', () => {
    const [, pause] = syntheticFixtures();
    const res = simulateGoOnWorkItem(pause);
    expect(res.outcome).toBe(2);
    expect(res.nextLight).toBe('red');
    expect(res.nextActionPlan).toContain('Mid-December check-in');
    expect(res.convoEntry).toContain('SIMULATED SCHEDULE, not actually scheduled');
  });

  it('simulates Outcome 3 (no next action + no AI proposal -> clears card, green dot)', () => {
    const [, pause] = syntheticFixtures();
    const res = simulateGoOnWorkItem({ ...pause, pendingAiProposal: null });
    expect(res.outcome).toBe(3);
    expect(res.nextLight).toBe('green');
    expect(res.nextActionPlan).toBe('');
  });

  it('stops and asks a question when multiple send lines are kept (card unchanged)', () => {
    const [invoices] = syntheticFixtures();
    const ambiguous = {
      ...invoices,
      actionPlan: buildActionPlanCard({
        workItemTitle: invoices.workItemTitle,
        context: 'Ambiguous send choices.',
        actions: ['Do step one'],
        message: 'SAMPLE: Hello there.',
        keepCommIndices: [0, 1],
      }),
    };
    const res = simulateGoOnWorkItem(ambiguous);
    expect(res.outcome).toBe('question');
    expect(res.nextLight).toBe('red');
    expect(res.nextActionPlan).toBe(ambiguous.actionPlan);
    expect(res.convoEntry).toContain('2 send lines were kept');
  });

  it('redacts phone numbers and emails defensively', () => {
    const cleaned = redactContactText('Call 202-555-0142 or email sample.parent@example.invalid today');
    expect(cleaned).not.toContain('202-555-0142');
    expect(cleaned).not.toContain('sample.parent@example.invalid');
    expect(cleaned).toContain('[phone hidden]');
    expect(cleaned).toContain('[email hidden]');
  });

  it('pins Renee ↔ Gabe first and shares one Work Item with its linked topic thread', () => {
    const items = syntheticFixtures();
    const threads = buildOfficeInboxThreads(items, []);
    expect(threads[0].pinned).toBe(true);
    expect(threads[0].title).toBe('Renee ↔ Gabe');
    const shared = threads.filter((t) => t.workItemId === threads[0].workItemId);
    expect(shared.length).toBe(2);
  });
});

describe('TwoPaneWorkspace UI (Work Items & Office Inbox)', () => {
  it('renders Work Items two-pane layout with filter counts, Action Plan order, Giant Go, Convo Add, Comms placeholder links, and Missing Fields modal', async () => {
    seedTwoPaneStore(syntheticFixtures());
    const onSwitch = vi.fn();
    await act(async () => {
      render(h(TwoPaneWorkspace, { mode: 'work-items', onSwitchMode: onSwitch, simDelayMs: 0 }), host);
    });

    expect(host.querySelector('[data-testid="tp-filter-need"]')?.textContent).toBe('Needs me (2)');
    expect(host.querySelector('[data-testid="tp-filter-wait"]')?.textContent).toBe('Waiting (1)');
    expect(host.querySelector('[data-testid="tp-filter-closed"]')?.textContent).toBe('Closed (0)');
    expect(host.querySelector('[data-testid="tp-filter-all"]')?.textContent).toBe('All (3)');
    expect(host.querySelector('[data-testid="tp-count"]')?.textContent).toBe('2 items · Rows: Medium');

    // Select Stale Spark Invoices row and verify Action Plan order + Giant Go
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-row-recDemoqOreQyjXka"]')?.click();
    });
    const apBox = host.querySelector<HTMLTextAreaElement>('[data-testid="tp-action-plan"]')!;
    const apText = apBox.value;
    expect(apText.indexOf('CONTEXT:')).toBeLessThan(apText.indexOf('Perform the below actions:'));
    expect(apText.indexOf('Perform the below actions:')).toBeLessThan(apText.indexOf('COMMUNICATION'));
    expect(apText.indexOf('COMMUNICATION')).toBeLessThan(apText.indexOf('PROPOSED NEXT ACTION'));
    expect(host.querySelector('[data-testid="tp-go-btn"]')?.textContent).toBe('Go');

    // Press Go -> updates Convo With AI (not Comms), shows inline result + See Convo, stays Open
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-go-btn"]')?.click();
    });
    expect(host.querySelector('[data-testid="tp-go-result"]')?.textContent).toContain('Go ran (simulated):');
    expect(host.querySelector('[data-testid="tp-convo-new-dot"]')).not.toBeNull();
    expect(host.querySelector<HTMLSelectElement>('[data-testid="tp-open-closed-select"]')?.value).toBe('Open');

    // Open Convo With AI via "See Convo" button and test Add Comm
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-see-convo"]')?.click();
    });
    const convoArea = host.querySelector<HTMLTextAreaElement>('[data-testid="tp-convo-text"]')!;
    expect(convoArea.value).toContain('SIMULATED SEND, not actually sent');

    const commInput = host.querySelector<HTMLTextAreaElement>('[data-testid="tp-comm-to-ai"]')!;
    await act(async () => {
      commInput.value = 'Check with Renee first';
      commInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-add-comm-btn"]')?.click();
    });
    expect(host.querySelector<HTMLTextAreaElement>('[data-testid="tp-comm-to-ai"]')!.value).toBe('');
    expect(host.querySelector<HTMLTextAreaElement>('[data-testid="tp-convo-text"]')!.value).toContain('Check with Renee first');

    // Open Comms tab -> placeholder form link shows toast without navigating, Go entry is NOT in Comms
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-pane-tab-comms"]')?.click();
    });
    const commsLog = host.querySelector('[data-testid="tp-comms-log"]')!;
    expect(commsLog.textContent).not.toContain('SIMULATED SEND');
    await act(async () => {
      host.querySelector<HTMLAnchorElement>('[data-testid="tp-placeholder-link"]')?.click();
    });
    expect(host.querySelector('[data-testid="tp-toast"]')?.textContent).toContain('Placeholder link');

    // Open Missing fields modal -> lists all 7 missing Airtable fields
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-schema-btn"]')?.click();
    });
    const modalText = host.querySelector('[data-testid="tp-schema-modal"]')?.textContent || '';
    for (const f of TWO_PANE_MISSING_FIELDS) {
      expect(modalText).toContain(f.field);
    }
    expect(TWO_PANE_MISSING_FIELDS.map((f) => f.field)).toEqual([
      'Status',
      'Topic Category',
      'Action Plan',
      'Convo With AI',
      'Comm to the AI',
      'Open/Closed',
      'Inbox Pinned',
    ]);
  });

  it('Office Inbox shows Renee ↔ Gabe pinned first, shares one Action Plan across linked threads, and syncs Go updates immediately', async () => {
    seedTwoPaneStore(syntheticFixtures());
    const onSwitch = vi.fn();
    await act(async () => {
      render(h(TwoPaneWorkspace, { mode: 'office-inbox', onSwitchMode: onSwitch, simDelayMs: 0 }), host);
    });

    // Attendance bell note is present
    expect(host.querySelector('[data-testid="tp-bell-note"]')?.textContent).toContain('Attendance bell unchanged');

    // First row is pinned Renee ↔ Gabe; h2 heading has NO glued "Pinned" (D5)
    const rows = Array.from(host.querySelectorAll<HTMLButtonElement>('.tp-row'));
    expect(rows[0].textContent).toContain('Pinned');
    expect(rows[0].textContent).toContain('Renee ↔ Gabe');
    const heading = host.querySelector<HTMLHeadingElement>('[data-testid="tp-pane-title"]')!;
    expect(heading.textContent?.trim()).toBe('Renee ↔ Gabe');
    expect(heading.textContent).not.toContain('Pinned');
    expect(host.querySelector('[data-testid="tp-pane-pinned"]')?.textContent?.trim()).toBe('Pinned');

    // Shared Action Plan label confirms one card, one Go across 2 threads
    expect(host.querySelector('[data-testid="tp-ap-header"]')?.textContent).toContain('shared by 2 threads: one card, one Go');

    // Press Go on Renee ↔ Gabe
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-go-btn"]')?.click();
    });

    // Switch to the second thread linked to the same Work Item (Spark Bot · Stale Spark Invoices)
    const sparkRow = rows.find((r) => r.textContent?.includes('Stale Spark Invoices'))!;
    expect(sparkRow).toBeDefined();
    await act(async () => {
      sparkRow.click();
    });

    // Same updated Action Plan & Convo immediately reflected on the second thread AND canonical store!
    const secondAp = host.querySelector<HTMLTextAreaElement>('[data-testid="tp-action-plan"]')!.value;
    expect(secondAp).toContain('Confirm in Spark - all 9 show closed');
    expect(twoPaneWorkItems.value['recDemoqOreQyjXka'].convo).toContain('SIMULATED SEND, not actually sent');
  });

  it('keeps Admin sidebar within the <= 7 options per list rule when twoPaneEnabled is true', () => {
    for (const nestedEnabled of [true, false]) {
      const tree = buildAdminSidebarTree({
        canViewAdminDoToday: true,
        nestedEnabled,
        twoPaneEnabled: true,
        doTodayEnabled: true,
        groupTextsEnabled: true,
        officeInboxEnabled: true,
        trendsEnabled: true,
        contactsEnabled: true,
        flagsViewEnabled: true,
        waitlistEnabled: true,
        birthdaysEnabled: true,
        officeEnabled: true,
        openItems: { count: 4 },
      });
      expect(tree.length).toBeLessThanOrEqual(MAX_SIDEBAR_OPTIONS_PER_LIST);
      expect(validateSidebarNestingLimit(tree)).toEqual([]);
    }
  });

  it('enforces Close only for admin/Gabe (S3) and requires inline confirmation before Close (D7) with Closed filter tab (D8)', async () => {
    const writeSpy = vi.spyOn(actionItemsState, 'writeActionItem').mockResolvedValue(true);
    seedTwoPaneStore(syntheticFixtures());

    // 1. Admin sees Close control and must confirm before Close runs (Cancel does NOT close).
    officeStatus.value = { enabled: true, admin: true, adminPinSet: true, actionItems: true, adminTwoPane: true, adminTwoPaneWrites: true };
    await act(async () => {
      render(h(TwoPaneWorkspace, { mode: 'work-items', onSwitchMode: vi.fn(), simDelayMs: 0 }), host);
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-row-recDemoqOreQyjXka"]')?.click();
    });

    const openClosedSelect = host.querySelector<HTMLSelectElement>('[data-testid="tp-open-closed-select"]');
    expect(openClosedSelect).not.toBeNull();
    expect(openClosedSelect!.value).toBe('Open');

    // Choose Closed -> confirm bar opens, item is STILL Open, writeActionItem NOT called yet.
    await act(async () => {
      openClosedSelect!.value = 'Closed';
      openClosedSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelector('[data-testid="tp-close-confirm"]')?.textContent).toContain('Close this item?');
    expect(twoPaneWorkItems.value['recDemoqOreQyjXka'].openClosed).toBe('Open');
    expect(writeSpy).not.toHaveBeenCalled();

    // Click Cancel -> confirm dismisses, item stays Open, close NOT called.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-close-confirm-cancel"]')?.click();
    });
    expect(host.querySelector('[data-testid="tp-close-confirm"]')).toBeNull();
    expect(twoPaneWorkItems.value['recDemoqOreQyjXka'].openClosed).toBe('Open');
    expect(writeSpy).not.toHaveBeenCalled();

    // Choose Closed again and click Yes, close -> item closes and appears under Closed tab (D8).
    await act(async () => {
      openClosedSelect!.value = 'Closed';
      openClosedSelect!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-close-confirm-yes"]')?.click();
    });
    expect(writeSpy).toHaveBeenCalledWith('recDemoqOreQyjXka', { op: 'close' });
    expect(twoPaneWorkItems.value['recDemoqOreQyjXka'].openClosed).toBe('Closed');
    expect(host.querySelector('[data-testid="tp-filter-closed"]')?.textContent).toBe('Closed (1)');
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-filter-closed"]')?.click();
    });
    expect(host.querySelectorAll('.tp-row').length).toBe(1);
    expect(host.querySelector('[data-testid="tp-row-recDemoqOreQyjXka"]')).not.toBeNull();

    // 2. Non-admin coach sees Status, does NOT see Close control, and cannot trigger Close via store call.
    writeSpy.mockClear();
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, actionItems: true, adminTwoPane: true, adminTwoPaneWrites: true };
    elevation.value = { role: 'coach', token: 'tok', gymId: 'mima-honolulu', expiresAt: Date.now() + 60_000, who: { key: 'milo', first: 'Milo', title: 'Coach' } };
    await act(async () => {
      render(h(TwoPaneWorkspace, { mode: 'work-items', onSwitchMode: vi.fn(), simDelayMs: 0 }), host);
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-filter-need"]')?.click();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-row-recDemowNdCdhIxBe"]')?.click();
    });
    expect(host.querySelector('[data-testid="tp-status-select"]')).not.toBeNull();
    expect(host.querySelector('[data-testid="tp-open-closed-select"]')).toBeNull();
    expect(host.querySelector('[data-testid="tp-open-closed-readonly"]')?.textContent).toContain('Only Gabe closes');

    // Direct store close attempt as non-admin is rejected and never calls writeActionItem.
    const blocked = await setWorkItemOpenClosed('recDemowNdCdhIxBe', 'Closed');
    expect(blocked.ok).toBe(false);
    expect(twoPaneWorkItems.value['recDemowNdCdhIxBe'].openClosed).toBe('Open');
    expect(writeSpy).not.toHaveBeenCalled();

    // Reopen on an already-closed item remains available (reopen behaviour unchanged).
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-filter-closed"]')?.click();
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-row-recDemoqOreQyjXka"]')?.click();
    });
    expect(host.querySelector('[data-testid="tp-reopen-btn"]')).not.toBeNull();
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="tp-reopen-btn"]')?.click();
    });
    expect(writeSpy).toHaveBeenCalledWith('recDemoqOreQyjXka', { op: 'reopen', status: 'Open' });
    expect(twoPaneWorkItems.value['recDemoqOreQyjXka'].openClosed).toBe('Open');
  });

  it('Office Inbox search matches title, sender, and snippet only — not words only in the linked Action Plan body (D6)', async () => {
    const items = syntheticFixtures();
    items[0] = {
      ...items[0],
      actionPlan: buildActionPlanCard({
        workItemTitle: items[0].workItemTitle,
        context: 'Spark Bot found 9 old invoices still open.',
        actions: ['Run xylophone_plan_only_token cleanup step'],
        message: 'SAMPLE: Follow up on invoices.',
        keepCommIndices: [0],
      }),
    };
    seedTwoPaneStore(items);
    await act(async () => {
      render(h(TwoPaneWorkspace, { mode: 'office-inbox', onSwitchMode: vi.fn(), simDelayMs: 0 }), host);
    });

    const searchInput = host.querySelector<HTMLInputElement>('[data-testid="tp-search"]')!;
    // Word ONLY in linked Action Plan body -> 0 matches in Office Inbox.
    await act(async () => {
      searchInput.value = 'xylophone_plan_only_token';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('.tp-row').length).toBe(0);

    // Title match ("Renee") -> matches Renee ↔ Gabe.
    await act(async () => {
      searchInput.value = 'Renee';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('.tp-row').length).toBe(1);
    expect(host.querySelector('.tp-row')?.textContent).toContain('Renee ↔ Gabe');

    // Snippet match ("9 old invoices") -> matches linked invoice threads.
    await act(async () => {
      searchInput.value = '9 old invoices';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('.tp-row').length).toBeGreaterThanOrEqual(1);

    // Sender match ("Pat Sample") -> matches Pat's thread.
    await act(async () => {
      searchInput.value = 'Pat Sample';
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelectorAll('.tp-row').length).toBe(1);
  });

  it('leaves the older attendance Inbox bell screen (src/ui/Inbox.tsx) untouched and meets D1-D4 CSS rules', () => {
    const inboxBellSrc = readFileSync('src/ui/Inbox.tsx', 'utf8');
    expect(inboxBellSrc).toContain('export function InboxBell()');
    expect(inboxBellSrc).not.toContain('TwoPaneWorkspace');

    const css = readFileSync('src/admin/twoPane.css', 'utf8');
    expect(css).toContain('@media (max-width: 700px)');
    expect(css).toContain('grid-template-columns: 300px minmax(0, 1fr)');

    // D1: >= 44px touch targets on buttons, tabs, selects, and search.
    expect(css).toMatch(/\.tp-btn\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/s);
    expect(css).toMatch(/\.tp-tablist button\[role="tab"\]\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/s);
    expect(css).toMatch(/\.tp-pt button\[role="tab"\]\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/s);
    expect(css).toMatch(/\.tp-ph select\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/s);
    expect(css).toMatch(/\.tp-flt input\[type="search"\],\s*\.mima-admin \.tp-flt select\s*\{[^}]*min-height:\s*44px[^}]*min-width:\s*44px/s);

    // D2: body text >= 15px and NO font size smaller than 13px anywhere in twoPane.css.
    const fontSizes = [...css.matchAll(/(?:font-size:\s*|font:\s*)(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
    expect(fontSizes.length).toBeGreaterThan(10);
    expect(Math.min(...fontSizes)).toBeGreaterThanOrEqual(13);
    expect(css).toMatch(/\.tp-shell\s*\{[^}]*font:\s*15px/s);
    expect(css).toMatch(/\.tp-textarea\s*\{[^}]*font:\s*15px/s);

    // D3: header meta line wraps instead of clipping.
    const subBlock = css.match(/\.tp-sub\s*\{[^}]*\}/s)?.[0] ?? '';
    expect(subBlock).toContain('white-space: normal');
    expect(subBlock).not.toContain('white-space: nowrap');
    expect(subBlock).not.toContain('overflow: hidden');

    // D4: CUSTOM_JUDGMENT_LABEL note is neutral/info (not red #a4161a / #fde4e4).
    const custBlock = css.match(/\.tp-goc \.tp-cust\s*\{[^}]*\}/s)?.[0] ?? '';
    expect(custBlock).not.toContain('#a4161a');
    expect(custBlock).not.toContain('#fde4e4');
    const customTagBlock = css.match(/\.tp-tg--custom\s*\{[^}]*\}/s)?.[0] ?? '';
    expect(customTagBlock).not.toContain('#a4161a');
    expect(customTagBlock).not.toContain('#fde4e4');
  });
});
