/** @vitest-environment happy-dom */
// A3 (Gabe's 7-option rule, Nov 22 2026): Coach menu nesting behind MIMA_COACH_MENU_NESTED.
// Synthetic fixture data only.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { OfficeStatus } from '../src/api';
import { CoachMenu, coachMenuNestedOn, moreBadgeCount } from '../src/ui/CoachMenu';
import { officeData, officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { activeClassId, addStudentOpen, classes, elevation, selectedDate, today } from '../src/state/store';
import { coachSessionUntil } from '../src/state/rosterMode';
import { clockState } from '../src/state/clockNotice';
import { auditLines } from '../src/platform/auditLog';
import { changePinOpen } from '../src/state/coachLogin';
import { feedbackOpen } from '../src/ui/FeedbackSheet';
import { openConcernCount, retentionStudents } from '../src/state/retention';
import { promotionBoard } from '../src/state/promotions';

let host: HTMLDivElement | null = null;

const tick = async () => {
  for (let i = 0; i < 4; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
};

async function mountMenu() {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
  }
  host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => {
    render(<CoachMenu />, host!);
  });
  await tick();
  return host;
}

async function click(selector: string) {
  const el = host!.querySelector<HTMLElement>(selector);
  expect(el, selector).toBeTruthy();
  await act(async () => {
    el!.click();
  });
  await tick();
}

function setCoach(key: 'gabe' | 'milo', inCoachMode = true) {
  const expiresAt = Date.now() + 600_000;
  reviewerSession.value = {
    token: `fixture-personal-${key}`,
    expiresAt,
    reviewer: {
      key,
      label: key === 'gabe' ? 'Head Coach Gabe' : 'Coach Milo',
      first: key === 'gabe' ? 'Gabe' : 'Milo',
      title: key === 'gabe' ? 'Head Coach' : 'Coach',
      head: key === 'gabe',
    },
  };
  elevation.value = { token: 'fixture-coach-session', role: 'coach', gymId: 'fixture', expiresAt };
  coachSessionUntil.value = inCoachMode ? expiresAt : 0;
}

function setActiveClass(enabled: boolean) {
  selectedDate.value = today.value;
  if (enabled) {
    classes.value = [{ id: 'cls_example_1', label: 'Mon 4:00pm Example Class', rosterChangeCount: 0 }];
    activeClassId.value = 'cls_example_1';
  } else {
    classes.value = [];
    activeClassId.value = '';
  }
}

function itemFingerprint(el: Element): string {
  const tid = el.getAttribute('data-testid');
  if (tid) return `testid:${tid}`;
  if (el.classList.contains('checkins-btn')) return 'class:checkins-btn';
  if (el.classList.contains('promo-btn')) return 'class:promo-btn';
  if (el.classList.contains('links-btn')) return 'class:links-btn';
  if (el.classList.contains('audit-tile')) return 'class:audit-tile';
  if (el.classList.contains('feedback-tile')) return 'class:feedback-tile';
  const label = el.querySelector('.office-btn__label')?.textContent?.trim() ?? el.textContent?.trim() ?? '';
  return `label:${label}`;
}

afterEach(async () => {
  if (host) {
    await act(async () => render(null, host!));
    host.remove();
    host = null;
  }
  vi.restoreAllMocks();
  officeStatus.value = null;
  officeData.value = null;
  reviewerSession.value = null;
  elevation.value = null;
  coachSessionUntil.value = 0;
  clockState.value = {};
  auditLines.value = [];
  changePinOpen.value = null;
  feedbackOpen.value = false;
  addStudentOpen.value = false;
  retentionStudents.value = null;
  promotionBoard.value = null;
  classes.value = [];
  activeClassId.value = '';
  selectedDate.value = today.value;
});

describe('CoachMenu nesting (MIMA_COACH_MENU_NESTED)', () => {
  it('flag off = flat menu unchanged (no More button, no back button, all flat items rendered)', async () => {
    setCoach('gabe', true);
    setActiveClass(true);
    officeStatus.value = {
      enabled: true,
      adminApp: true,
      adminOffice: true,
      adminHub: false,
      adminPeople: ['gabe', 'renee'],
      retention: true,
      promotions: true,
      payrollClock: true,
      coachMenuNested: false,
    } as OfficeStatus;
    expect(coachMenuNestedOn()).toBe(false);

    await mountMenu();
    await click('[data-testid="coach-menu"]');

    expect(host!.querySelector('[data-testid="coach-menu-more"]')).toBeNull();
    expect(host!.querySelector('[data-testid="coach-menu-back"]')).toBeNull();
    expect(host!.querySelector('[data-testid="menu-add-student"]')).toBeNull();
    expect(host!.querySelector('[data-testid="tile-clockin"]')).toBeTruthy();
    expect(host!.querySelector('[data-testid="tile-myhours"]')).toBeTruthy();
    expect(host!.querySelector('[data-testid="change-my-pin"]')).toBeTruthy();
    expect(host!.querySelector('[data-testid="sign-out-device"]')).toBeTruthy();
  });

  it('flag on = A3 top level + in-menu More sub-list in the same popover with "‹ Coach tools" back control', async () => {
    setCoach('gabe', true);
    setActiveClass(true);
    officeStatus.value = {
      enabled: true,
      adminApp: true,
      adminOffice: true,
      adminHub: false,
      adminPeople: ['gabe', 'renee'],
      retention: true,
      promotions: true,
      payrollClock: true,
      clockV2: false,
      anyCoachClock: false,
      coachMenuNested: true,
    } as OfficeStatus;

    await mountMenu();
    await click('[data-testid="coach-menu"]');

    const list = host!.querySelector<HTMLElement>('.coach-menu__list')!;
    expect(list.getAttribute('role')).toBe('menu');
    expect(list.getAttribute('aria-label')).toBe('Coach tools');
    expect(host!.querySelector('[role="dialog"]')).toBeNull();

    const rootItems = [...list.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(rootItems).toHaveLength(6);
    expect(rootItems.map((el) => el.querySelector('.office-btn__label')?.textContent?.trim() ?? el.textContent?.trim())).toEqual([
      'Clock in',
      'Check-ins',
      'Promotions',
      'Add student',
      'Admin',
      'More',
    ]);
    // All buttons/links in the menu have role="menuitem".
    expect(list.querySelectorAll('button, a').length).toBe(rootItems.length);

    // Clicking More switches in-place inside the same popover (not a new modal).
    await click('[data-testid="coach-menu-more"]');
    expect(host!.querySelector('.coach-menu__list')).toBe(list);
    expect(host!.querySelector('[role="dialog"]')).toBeNull();
    expect(list.getAttribute('aria-label')).toBe('More coach tools');

    const backBtn = host!.querySelector<HTMLButtonElement>('[data-testid="coach-menu-back"]')!;
    expect(backBtn).toBeTruthy();
    expect(backBtn.textContent).toContain('‹');
    expect(backBtn.textContent).toContain('Coach tools');

    const moreItems = [...list.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(moreItems.map((el) => el.querySelector('.office-btn__label')?.textContent?.trim() ?? el.textContent?.trim())).toEqual([
      'Coach tools',
      'My hours',
      'This iPad’s changes',
      'Links',
      'App feedback',
      'Change my PIN',
      'Sign out this device',
    ]);
    expect(list.querySelectorAll('button, a').length).toBe(moreItems.length);

    // Clicking back returns to top level in the same popover.
    await click('[data-testid="coach-menu-back"]');
    expect(host!.querySelector('[data-testid="coach-menu-more"]')).toBeTruthy();
    expect(host!.querySelector('[data-testid="coach-menu-back"]')).toBeNull();
  });

  it('focus handling and keyboard navigation: Escape goes back one level then closes, arrows move focus', async () => {
    setCoach('gabe', true);
    setActiveClass(true);
    officeStatus.value = {
      enabled: true,
      adminApp: true,
      adminOffice: true,
      adminHub: true,
      adminPeople: ['gabe', 'renee'],
      retention: true,
      promotions: true,
      payrollClock: true,
      anyCoachClock: true,
      coachMenuNested: true,
    } as OfficeStatus;

    await mountMenu();
    const trigger = host!.querySelector<HTMLButtonElement>('[data-testid="coach-menu"]')!;
    await click('[data-testid="coach-menu"]');

    // Focus moves to the first enabled menuitem when opened.
    expect(document.activeElement).toBe(host!.querySelector('[data-testid="menu-clock-in"]'));

    // Every child button (including AdminHubTile) receives role="menuitem".
    const adminHubBtn = host!.querySelector<HTMLButtonElement>('[data-testid="admin-hub-tile"]')!;
    expect(adminHubBtn.getAttribute('role')).toBe('menuitem');

    // End jumps to More; ArrowRight opens More.
    const list = host!.querySelector<HTMLElement>('.coach-menu__list')!;
    await act(async () => {
      list.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(host!.querySelector('[data-testid="coach-menu-more"]'));

    await act(async () => {
      list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    });
    await tick();
    expect(host!.querySelector('[data-testid="coach-menu-back"]')).toBeTruthy();
    expect(document.activeElement).toBe(host!.querySelector('[data-testid="coach-menu-back"]'));

    // ArrowDown moves to My hours.
    await act(async () => {
      list.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    expect(document.activeElement).toBe(host!.querySelector('[data-testid="tile-myhours"]'));

    // First Escape returns one level to root and restores focus to More (menu stays open).
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    await tick();
    expect(host!.querySelector('.coach-menu__list')).toBeTruthy();
    expect(host!.querySelector('[data-testid="coach-menu-back"]')).toBeNull();
    expect(document.activeElement).toBe(host!.querySelector('[data-testid="coach-menu-more"]'));

    // Second Escape closes the menu and restores focus to the trigger button.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    await tick();
    expect(host!.querySelector('.coach-menu__list')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('badges on nested items bubble up onto "More" (This iPad changes and nested Admin settings)', async () => {
    setCoach('gabe', true);
    officeStatus.value = {
      enabled: true,
      adminApp: true,
      adminOffice: false, // separates AdminAppTile (top) and OfficeButton (nested in More)
      adminHub: false,
      adminPeople: ['gabe', 'renee'],
      retention: true,
      promotions: true,
      payrollClock: true,
      coachMenuNested: true,
    } as OfficeStatus;

    auditLines.value = [
      { key: 'k1', version: 1, at: Date.now(), name: 'Example Student', action: 'Present', state: 'failed' },
      { key: 'k2', version: 1, at: Date.now(), name: 'Example Student 2', action: 'Present', state: 'waiting' },
    ];
    officeData.value = {
      today: '2026-11-27',
      complete: true,
      notesOk: true,
      writes: false,
      notes: [],
      items: [
        {
          id: 'recDemobfHTYFzVHO',
          name: 'Example Prospect',
          firstName: 'Example',
          lastName: 'Prospect',
          age: '8',
          enrolled: false,
          types: ['Active Prospect'],
          prospect: true,
          warmth: null,
          temp: null,
          leadSource: null,
          inquiryDate: '2026-11-20',
          trialDate: null,
          trialing: false,
          actionNeeded: 'Call family',
          actionNeededBy: '2026-11-27',
          lastActionAt: null,
          lastActionOn: null,
          lastActionType: null,
          commNote: null,
          createdOn: '2026-11-20',
          interest: null,
          classes: [],
          gender: null,
        },
      ],
    };

    expect(moreBadgeCount()).toBe(3); // 2 audit attention + 1 due follow-up

    await mountMenu();
    // Top-level menu button gold dot is also lit.
    expect(host!.querySelector('.coach-menu__dot')).toBeTruthy();

    await click('[data-testid="coach-menu"]');
    const moreBtn = host!.querySelector<HTMLButtonElement>('[data-testid="coach-menu-more"]')!;
    expect(moreBtn.getAttribute('aria-label')).toBe('More, 3 to look at');
    expect(host!.querySelector('[data-testid="coach-menu-more-badge"]')?.textContent).toBe('3');
  });

  it('preserves tile behaviours (Add student, Change my PIN, SoonTile disabled) and resets to root on reopen', async () => {
    setCoach('gabe', true);
    setActiveClass(true);
    officeStatus.value = {
      enabled: false,
      pinsOnly: false,
      adminApp: false,
      adminHub: false,
      retention: false,
      promotions: false,
      payrollClock: false,
      coachMenuNested: true,
    } as OfficeStatus;

    await mountMenu();
    await click('[data-testid="coach-menu"]');

    // Disabled SoonTiles remain disabled and do not close the menu.
    const soonClock = host!.querySelector<HTMLButtonElement>('[data-testid="soon-clockin"]')!;
    expect(soonClock.disabled).toBe(true);
    await click('[data-testid="soon-clockin"]');
    expect(host!.querySelector('.coach-menu__list')).toBeTruthy();

    // Open More -> disabled My hours SoonTile stays disabled; Change my PIN opens its sheet and closes the menu.
    await click('[data-testid="coach-menu-more"]');
    expect(host!.querySelector<HTMLButtonElement>('[data-testid="soon-payroll"]')!.disabled).toBe(true);

    await click('[data-testid="change-my-pin"]');
    expect(changePinOpen.value).toEqual({ coach: 'gabe' });
    expect(host!.querySelector('.coach-menu__list')).toBeNull();

    // Reopening starts back at root level.
    await click('[data-testid="coach-menu"]');
    expect(host!.querySelector('[data-testid="coach-menu-more"]')).toBeTruthy();
    expect(host!.querySelector('[data-testid="coach-menu-back"]')).toBeNull();

    // Add student triggers its action and closes the menu.
    await click('[data-testid="menu-add-student"]');
    expect(addStudentOpen.value).toBe(true);
    expect(host!.querySelector('.coach-menu__list')).toBeNull();
  });

  it('touch targets in nested CoachMenu CSS are at least 44px tall and Safari-12 safe', () => {
    const css = readFileSync('src/styles/coach-menu-nested.css', 'utf8');
    const minHeights = [...css.matchAll(/min-height:\s*(\d+)px/g)].map((m) => Number(m[1]));
    expect(minHeights.length).toBeGreaterThan(0);
    for (const h of minHeights) expect(h).toBeGreaterThanOrEqual(44);
    expect(css).not.toMatch(/\binset:/);
  });

  it('exhaustive check: top level has <= 7 items in every flag combination and every flat item remains reachable', async () => {
    type ClockVariant = 'legacy-on' | 'legacy-soon' | 'clock-v2' | 'any-coach-clock' | 'clock-v2-payroll-off';
    const clockVariants: ClockVariant[] = ['legacy-on', 'legacy-soon', 'clock-v2', 'any-coach-clock', 'clock-v2-payroll-off'];

    function clockFlags(v: ClockVariant): Partial<OfficeStatus> {
      switch (v) {
        case 'legacy-on': return { payrollClock: true, clockV2: false, anyCoachClock: false };
        case 'legacy-soon': return { payrollClock: false, clockV2: false, anyCoachClock: false };
        case 'clock-v2': return { payrollClock: true, clockV2: true, anyCoachClock: false };
        case 'any-coach-clock': return { payrollClock: true, clockV2: false, anyCoachClock: true };
        case 'clock-v2-payroll-off': return { payrollClock: false, clockV2: true, anyCoachClock: false };
      }
    }

    const cases: { name: string; status: OfficeStatus | null; coach: 'gabe' | 'milo'; hasClass: boolean; coachMode: boolean }[] = [
      // Unloaded officeStatus
      { name: 'status=null gabe class=on', status: null, coach: 'gabe', hasClass: true, coachMode: true },
      { name: 'status=null milo class=off', status: null, coach: 'milo', hasClass: false, coachMode: false },
      // pinsOnly mode (LIVE Office off, PINs on)
      {
        name: 'pinsOnly=true adminApp=true adminOffice=false',
        status: { enabled: false, pinsOnly: true, adminApp: true, adminOffice: false, adminHub: false, adminPeople: ['gabe', 'renee'], retention: false, promotions: false, payrollClock: true, anyCoachClock: true } as OfficeStatus,
        coach: 'gabe',
        hasClass: true,
        coachMode: true,
      },
      // Retention and promotions off (SoonTiles)
      {
        name: 'all-soon-tiles gabe',
        status: { enabled: false, pinsOnly: false, adminApp: true, adminOffice: false, adminHub: false, adminPeople: ['gabe', 'renee'], retention: false, promotions: false, payrollClock: false, clockV2: false, anyCoachClock: false } as OfficeStatus,
        coach: 'gabe',
        hasClass: true,
        coachMode: true,
      },
    ];

    for (const adminHub of [false, true]) {
      for (const adminOffice of adminHub ? [true] : [false, true]) {
        for (const adminApp of [false, true]) {
          for (const enabled of [false, true]) {
            for (const cv of clockVariants) {
              for (const coach of ['gabe', 'milo'] as const) {
                for (const hasClass of [true, false]) {
                  cases.push({
                    name: `hub=${adminHub} admOff=${adminOffice} admApp=${adminApp} en=${enabled} clk=${cv} ${coach} cls=${hasClass}`,
                    status: {
                      enabled,
                      pinsOnly: false,
                      adminApp,
                      adminOffice,
                      adminHub,
                      adminPeople: ['gabe', 'renee'],
                      retention: true,
                      promotions: true,
                      ...clockFlags(cv),
                    } as OfficeStatus,
                    coach,
                    hasClass,
                    coachMode: true,
                  });
                }
              }
            }
          }
        }
      }
    }

    // Keep reference to avoid unused import warnings on reactive badge helpers.
    void openConcernCount;

    let checked = 0;
    const syncMount = () => {
      if (host) {
        act(() => render(null, host!));
        host.remove();
      }
      host = document.createElement('div');
      document.body.appendChild(host);
      act(() => { render(<CoachMenu />, host!); });
    };
    const syncClick = (selector: string) => {
      const el = host!.querySelector<HTMLElement>(selector);
      expect(el, selector).toBeTruthy();
      act(() => { el!.click(); });
    };

    for (const c of cases) {
      setCoach(c.coach, c.coachMode);
      setActiveClass(c.hasClass);

      // 1. Collect every item shown in the flat menu (flag OFF).
      officeStatus.value = c.status ? ({ ...c.status, coachMenuNested: false } as OfficeStatus) : null;
      syncMount();
      syncClick('[data-testid="coach-menu"]');
      const flatList = host!.querySelector('.coach-menu__list')!;
      const flatItems = [...flatList.querySelectorAll('button, a')].map(itemFingerprint);

      // If status is null, coachMenuNestedOn() is false; verify flat works cleanly then continue to nested check when status exists.
      if (!c.status) {
        expect(flatItems.length).toBeGreaterThan(0);
        checked++;
        continue;
      }

      // 2. Render with flag ON.
      officeStatus.value = { ...c.status, coachMenuNested: true } as OfficeStatus;
      syncMount();
      syncClick('[data-testid="coach-menu"]');
      const nestedList = host!.querySelector('.coach-menu__list')!;
      const topButtons = [...nestedList.querySelectorAll('button, a')];

      // Top level MUST have <= 7 items in EVERY flag combination.
      expect(topButtons.length, `${c.name}: top-level count=${topButtons.length}`).toBeLessThanOrEqual(7);
      for (const btn of topButtons) {
        expect(btn.getAttribute('role'), `${c.name}: top role`).toBe('menuitem');
      }

      const rootFingerprints = topButtons.map(itemFingerprint);
      expect(rootFingerprints, c.name).toContain('testid:coach-menu-more');

      // 3. Open More and collect nested items.
      syncClick('[data-testid="coach-menu-more"]');
      const moreButtons = [...nestedList.querySelectorAll('button, a')];
      for (const btn of moreButtons) {
        expect(btn.getAttribute('role'), `${c.name}: more role`).toBe('menuitem');
      }
      const moreFingerprints = moreButtons.map(itemFingerprint);
      expect(moreFingerprints, c.name).toContain('testid:coach-menu-back');

      // 4. Every single item from the flat menu must be reachable (top level or More).
      const reachable = new Set([...rootFingerprints, ...moreFingerprints]);
      for (const flatItem of flatItems) {
        expect(reachable.has(flatItem), `${c.name}: missing ${flatItem}`).toBe(true);
      }
      checked++;
    }

    expect(checked).toBe(cases.length);
  });
});
