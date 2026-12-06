// v1.12.0 (Gabe t266u, 18 Nov 2026): the six Coach-mode tools (Admin, Links, Check-ins, Clock in, Promotions,
// My hours) sit under ONE three-line menu button instead of all open in the header. Greyed "Coming soon" tiles stay
// greyed inside the menu (same SoonTile, same flags). A small gold dot on the menu button = something inside has a count.
// A3 (Gabe's 7-option rule, MIMA_COACH_MENU_NESTED): when on (TEST default, LIVE off), top level has <= 7 options with
// an in-menu "More ▸" sub-list and a "‹ Coach tools" back control; nested badges bubble up onto "More".
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import '../styles/coach-menu-nested.css';
import { ClockInTile, MyHoursTile } from './PayrollClock';
import { clockState, clockV2On, menuClock, menuClockOn, payrollOn } from '../state/payrollClock';
import { clockTime } from './ClockNotice';
import { SoonTile } from './Disabled';
import { OfficeButton } from './Office';
import { CheckinsButton } from './Retention';
import { PromotionsButton } from './Promotions';
import { LinksButton } from './LinksButton';
import { MenuIcon, PlusIcon } from './icons';
import { openFeedback } from './FeedbackSheet';
import { activeClass, addStudentOpen, ensureCanEdit, selectedDate, selectedMode, signOutThisDevice } from '../state/store';
import { coachModeOn, coachToolsVisible, enterCoachMode, rosterMode, unlockAttendance } from '../state/rosterMode';
import { openAddWalkIn } from '../state/studentPicker';
import { displayClassLabel } from '../domain/className';
import { v15 } from '../config/v15';
import { changePinOpen, loadLoginCoaches } from '../state/coachLogin';
import { activeReviewer } from '../state/review';
import { dueCount, officeData, officeStatus } from '../state/office';
import { openConcernCount, retentionStudents } from '../state/retention';
import { promotionBoard } from '../state/promotions';
import { AuditLogTile, auditAttention } from './AuditLogSheet';
import { AdminAppHost, AdminAppTile, adminAppVisible, officeOpensAdmin } from './AdminAppHook';
import { AdminHubTile, adminHubCount, adminHubOn } from './AdminHub';
import { knownNonAdmin, signedInCoachKey } from '../state/adminAccess';

/** A3 (MIMA_COACH_MENU_NESTED): TEST on, LIVE off. Flag off = flat menu unchanged. */
export const coachMenuNestedOn = () => officeStatus.value?.coachMenuNested === true;

/** v1.14.66: is the coach using this menu (the signed-in one) clocked in on this device's record? */
export function myClockIn(): boolean {
  const me = signedInCoachKey();
  return !!me && !!clockState.value[me];
}

/**
 * When both separate Admin tiles would appear (MIMA_ADMIN_HUB off, MIMA_ADMIN_OFFICE off, MIMA_ADMIN_APP on),
 * keep the primary Admin tile at top level and place Admin settings inside More so top level stays <= 7.
 */
function isOfficeButtonNested(): boolean {
  const st = officeStatus.value;
  if (!st || adminHubOn() || knownNonAdmin()) return false;
  return adminAppVisible() && !officeOpensAdmin();
}

/** Whether the Add student action can run for the currently selected date and class. */
function addStudentAvailable(): boolean {
  const current = activeClass.value;
  if (!current || selectedMode.value === 'future') return false;
  if (v15.attendanceOnly) {
    const mode = rosterMode.value;
    const pastLocked = mode === 'locked' && selectedMode.value === 'past';
    return mode === 'coach' || mode === 'student' || pastLocked;
  }
  return coachToolsVisible.value;
}

async function openAddStudentFromMenu(): Promise<void> {
  const current = activeClass.value;
  if (!current || selectedMode.value === 'future') return;
  if (v15.attendanceOnly) {
    const mode = rosterMode.value;
    const pastLocked = mode === 'locked' && selectedMode.value === 'past';
    const open = () => openAddWalkIn(current.id, displayClassLabel(current.label), selectedDate.value);
    if (pastLocked) {
      if (await unlockAttendance()) open();
    } else {
      const inCoach = mode === 'coach' && coachModeOn.value;
      if (inCoach || (await enterCoachMode())) open();
    }
    return;
  }
  if (await ensureCanEdit(selectedDate.value)) addStudentOpen.value = true;
}

/** Sum of badge counts on items nested inside "More ▸" (bubbles up onto the More button). */
export function moreBadgeCount(): number {
  let n = coachModeOn.value ? auditAttention() : 0;
  const st = officeStatus.value;
  if (isOfficeButtonNested() && st?.enabled && officeData.value) n += dueCount.value;
  return n;
}

function badgeCount(): number {
  // v1.13.0 (t291u): failed / waiting writes from This iPad's changes also light the dot.
  let n = auditAttention();
  const st = officeStatus.value;
  if (!st) return n;
  // v1.14.80 (CALAHR item 1): with the Admin hub, the menu's number IS the one open-items count (failed writes only light the dot)
  if (adminHubOn()) return adminHubCount() || (n > 0 ? n : 0);
  if (st.enabled && officeData.value) n += dueCount.value;
  if (st.retention && retentionStudents.value) n += openConcernCount.value;
  if (st.promotions) n += promotionBoard.value?.due.length ?? 0;
  return n;
}

function enabledMenuItems(list: HTMLElement): HTMLElement[] {
  return [...list.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(
    (el) => !(el as HTMLButtonElement).disabled && el.getAttribute('aria-disabled') !== 'true',
  );
}

export function CoachMenu() {
  const [open, setOpen] = useState(false);
  const [level, setLevel] = useState<'root' | 'more'>('root');
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focusTargetRef = useRef<'first' | 'more' | null>(null);
  const nested = coachMenuNestedOn();
  const effectiveLevel = nested ? level : 'root';

  const closeMenu = (restoreTriggerFocus = false) => {
    setOpen(false);
    setLevel('root');
    focusTargetRef.current = null;
    if (restoreTriggerFocus) triggerRef.current?.focus();
  };

  // v1.14.127 (CALAHR 1.14.124 item d: "More closes the whole menu on tap; only opens by keyboard"): Preact re-renders between the
  // button's click and the list's bubbling click, reusing the tapped button for another item, so the list thought an ordinary item
  // was tapped and closed the menu. More / Back now stop their click from reaching the list.
  const openMore = () => {
    focusTargetRef.current = 'first';
    setLevel('more');
  };

  const backToRoot = () => {
    focusTargetRef.current = 'more';
    setLevel('root');
  };

  useEffect(() => {
    if (!nested && level !== 'root') setLevel('root');
  }, [nested, level]);

  // v1.14.66 loaded the Action Items here; v1.14.67 loads them with the coach session for the whole app
  // (ActionItemsBadgeLoader in App.tsx), so the bell and this tile are right without opening anything.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (nested && level === 'more') {
        e.preventDefault();
        backToRoot();
        return;
      }
      if (nested) e.preventDefault();
      closeMenu(nested);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, nested, level]);

  // Keep menuitem roles synced for child tile components (including AdminHubTile) and apply requested focus moves.
  useLayoutEffect(() => {
    if (!open || !nested) return;
    const list = listRef.current;
    if (!list) return;
    for (const el of list.querySelectorAll<HTMLElement>('button, a')) {
      if (el.getAttribute('role') !== 'menuitem') el.setAttribute('role', 'menuitem');
    }
    const target = focusTargetRef.current;
    if (!target) return;
    focusTargetRef.current = null;
    if (target === 'more') {
      const moreBtn = list.querySelector<HTMLElement>('[data-testid="coach-menu-more"]');
      if (moreBtn) {
        moreBtn.focus();
        return;
      }
    }
    enabledMenuItems(list)[0]?.focus();
  });

  const onMenuKeyDown = (e: KeyboardEvent) => {
    if (!nested) return;
    const list = listRef.current;
    if (!list) return;
    if (e.key === 'ArrowRight' && effectiveLevel === 'root') {
      const active = document.activeElement as HTMLElement | null;
      if (active?.getAttribute('data-testid') === 'coach-menu-more') {
        e.preventDefault();
        openMore();
      }
      return;
    }
    if (e.key === 'ArrowLeft' && effectiveLevel === 'more') {
      e.preventDefault();
      backToRoot();
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') return;
    const items = enabledMenuItems(list);
    if (!items.length) return;
    e.preventDefault();
    const cur = items.indexOf(document.activeElement as HTMLElement);
    let next = 0;
    if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = items.length - 1;
    else if (e.key === 'ArrowDown') next = cur < 0 ? 0 : (cur + 1) % items.length;
    else next = cur <= 0 ? items.length - 1 : cur - 1;
    items[next]?.focus();
  };

  const n = badgeCount();
  const moreCount = nested ? moreBadgeCount() : 0;
  const officeNested = nested && isOfficeButtonNested();

  const feedbackButton = (
    <button type="button" role={nested ? 'menuitem' : undefined} class="office-btn feedback-tile" onClick={openFeedback} aria-label="Give app feedback" title="Give app feedback">
      <svg {...glyph}>
        <path d="M4 5h16v11H9l-5 4z" />
        <path d="M8 9h8M8 12h5" />
      </svg>
      <span class="office-btn__label">App feedback</span>
    </button>
  );

  const changePinButton = (
    <button type="button" role={nested ? 'menuitem' : undefined} class="office-btn change-pin-tile" data-testid="change-my-pin" onClick={() => { void loadLoginCoaches(); changePinOpen.value = { coach: activeReviewer.value?.key ?? '' }; }}>
      <svg {...glyph}>
        <rect x="5" y="10" width="14" height="10" rx="2" />
        <path d="M8 10V7a4 4 0 0 1 8 0v3" />
      </svg>
      <span class="office-btn__label">Change my PIN</span>
    </button>
  );

  const signOutButton = (
    <button
      type="button"
      role={nested ? 'menuitem' : undefined}
      class="office-btn signout-tile"
      data-testid="sign-out-device"
      onClick={() => {
        if (confirm('Sign out this device? A coach will need to sign in again with their name and passcode.')) void signOutThisDevice();
      }}
    >
      <svg {...glyph}>
        <path d="M15 4h4v16h-4" />
        <path d="M10 8l-4 4 4 4M6 12h10" />
      </svg>
      <span class="office-btn__label">Sign out this device</span>
    </button>
  );

  const clockControls = (
    <>
      {/* v1.14.64: also for ANY coach with MIMA_ANY_COACH_CLOCK (own PIN; Coach Mode stays as it is) */}
      {menuClockOn() && <>
        {/* v1.14.66 (Gemini review): the ✓ is for the coach using the menu (the one signed in), never "someone is clocked in";
            everyone clocked in is listed underneath. With nobody signed in there is no ✓. */}
        <button type="button" role={nested ? 'menuitem' : undefined} class="office-btn" data-testid="menu-clock-in" aria-pressed={myClockIn()} onClick={() => void menuClock('in')}>
          Clock in{myClockIn() ? ' ✓' : ''}
        </button>
        <button type="button" role={nested ? 'menuitem' : undefined} class="office-btn" data-testid="menu-clock-out" onClick={() => void menuClock('out')}>Clock out</button>
        {Object.keys(clockState.value).length > 0 && (
          <p class="office__hint" data-testid="menu-clocked-in-since">
            {Object.values(clockState.value).map((c) => `${c.name} clocked in since ${clockTime(c.since)}`).join(' · ')}
          </p>
        )}
      </>}
    </>
  );

  const legacyClockTile = menuClockOn() || clockV2On() ? null : payrollOn() ? <ClockInTile /> : <SoonTile label="Clock in" icon={<ClockGlyph />} testId="soon-clockin" />;
  const myHoursTile = payrollOn() ? <MyHoursTile /> : <SoonTile label="My hours" icon={<ReceiptGlyph />} testId="soon-payroll" />;

  return (
    <div class={`coach-menu ${open ? 'coach-menu--open' : ''}`}>
      <button
        ref={triggerRef}
        type="button"
        class={`coach-menu__btn ${n ? 'coach-menu__btn--badge' : ''}`}
        onClick={() => {
          if (open) closeMenu(false);
          else {
            if (nested) focusTargetRef.current = 'first';
            setLevel('root');
            setOpen(true);
          }
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={n ? `Coach tools menu, ${n} to look at` : 'Coach tools menu'}
        title="Coach tools"
        data-testid="coach-menu"
      >
        <MenuIcon size={18} />
        {n > 0 && <span class="coach-menu__dot" aria-hidden="true" />}
      </button>
      {open && (
        <>
          <div class="coach-menu__scrim" onClick={() => closeMenu(false)} />
          {/* A tap on any tile opens its screen; the menu closes behind it (greyed tiles are disabled and do nothing). */}
          <div
            ref={listRef}
            class={`coach-menu__list ${nested ? 'coach-menu__list--nested' : ''}`}
            role="menu"
            aria-label={effectiveLevel === 'more' ? 'More coach tools' : 'Coach tools'}
            data-menu-level={nested ? effectiveLevel : undefined}
            onKeyDown={onMenuKeyDown}
            onClick={(e) => {
              const t = e.target as HTMLElement | null;
              const hit = t?.closest?.('button, a');
              if (!hit) return;
              if (hit.hasAttribute('data-menu-nav')) return;
              if (!(hit as HTMLButtonElement).disabled) setTimeout(() => closeMenu(false), 0);
            }}
          >
            {nested ? (
              effectiveLevel === 'root' ? (
                <>
                  {clockControls}
                  {legacyClockTile}
                  {adminHubOn() ? null : <CheckinsButton />}
                  {adminHubOn() ? null : <PromotionsButton />}
                  {addStudentAvailable() && (
                    <button
                      type="button"
                      role="menuitem"
                      class="office-btn menu-add-student-tile"
                      data-testid="menu-add-student"
                      onClick={() => void openAddStudentFromMenu()}
                      aria-label="Add student"
                    >
                      <PlusIcon size={18} />
                      <span class="office-btn__label">Add student</span>
                    </button>
                  )}
                  {adminHubOn() ? <AdminHubTile /> : officeNested ? <AdminAppTile /> : <><OfficeButton /><AdminAppTile /></>}
                  <button
                    type="button"
                    role="menuitem"
                    aria-haspopup="menu"
                    aria-expanded={false}
                    class={`office-btn coach-menu__more ${moreCount ? 'office-btn--badge' : ''}`}
                    data-testid="coach-menu-more"
                    data-menu-nav="1"
                    aria-label={moreCount ? `More, ${moreCount} to look at` : 'More'}
                    onClick={(e) => { e.stopPropagation(); openMore(); }}
                  >
                    <MoreGlyph />
                    <span class="office-btn__label">More</span>
                    {moreCount > 0 && <span class="office-btn__count" data-testid="coach-menu-more-badge">{moreCount}</span>}
                    <span class="coach-menu__chev" aria-hidden="true">▸</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    class="office-btn coach-menu__back"
                    data-testid="coach-menu-back"
                    data-menu-nav="1"
                    aria-label="Back to Coach tools"
                    onClick={(e) => { e.stopPropagation(); backToRoot(); }}
                  >
                    <span class="coach-menu__back-chev" aria-hidden="true">‹</span>
                    <span class="office-btn__label">Coach tools</span>
                  </button>
                  {officeNested && <OfficeButton />}
                  {myHoursTile}
                  <AuditLogTile />
                  <LinksButton />
                  {feedbackButton}
                  {changePinButton}
                  {signOutButton}
                </>
              )
            ) : (
              <>
                {clockControls}
                {/* v1.14.64 (MIMA_ADMIN_HUB): ONE "Admin" tile for every coach (Check-ins, Promotions, Messages; Gabe
                    and Renee also get the Admin console). Flag off (LIVE today): the separate tiles as before. */}
                {adminHubOn() ? <AdminHubTile /> : <OfficeButton />}
                <LinksButton />
                {adminHubOn() ? null : <CheckinsButton />}
                {legacyClockTile}
                {adminHubOn() ? null : <PromotionsButton />}
                {myHoursTile}
                {/* v1.13.0 (Gabe t291u): This iPad's changes moved here from the chip above the cards. */}
                <AuditLogTile />
                {/* Admin entry. Personal authorization is checked inside the app. */}
                {adminHubOn() ? null : <AdminAppTile />}
                {/* t269u (Gabe): Feedback moved here from the crowded footer. */}
                {feedbackButton}
                {/* v1.14.25 (Gabe 22 Nov) / v1.14.34 (item 7): "Change my PIN": every signed-in coach (current PIN, new, new again). */}
                {changePinButton}
                {/* v1.14.13 (Gabe): this device stays signed in (no daily passcode, the phone remembers its coach) until this. */}
                {signOutButton}
              </>
            )}
          </div>
        </>
      )}
      <AdminAppHost />
    </div>
  );
}

const glyph = { width: 18, height: 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': true } as const;
export function ClockGlyph() {
  return (
    <svg {...glyph}>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}
export function ReceiptGlyph() {
  return (
    <svg {...glyph}>
      <path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" />
      <path d="M9 8h6M9 12h6" />
    </svg>
  );
}
function MoreGlyph() {
  return (
    <svg {...glyph}>
      <circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}
