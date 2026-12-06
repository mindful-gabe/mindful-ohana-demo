import { BrandWordmark, LogoMark } from './BrandMark';
import { addMonths, formatHeaderDate, formatHeaderDateShort, monthGrid, monthName, monthOf, yearOf } from '../domain/dates';
import { activeCount, datePickerOpen, loadState, modeOf, selectDate, selectedDate, selectedMode, today } from '../state/store';
import { ChevronDownIcon, LockIcon, UnlockIcon } from './icons';
import { SyncChip } from './SyncChip';
import { NotificationsBell } from './Notifications';
import { CoachMenu } from './CoachMenu';
import { coachModeOn, enterCoachMode, exitCoachMode, modeLabel, rosterMode, unlockAttendance } from '../state/rosterMode';
import { useRef, useState } from 'preact/hooks';
import { useHeaderSwipe } from './useHeaderSwipe';
import { coachModeLabel, signedInCoachFirst } from '../state/coachName';
import { AddStudentButton } from './Tabs';
import { pastDatePickerDay, pastDatePickerNote } from './pastDatePicker';

// v1.14.19: past shows no label (Gabe item 3a); future is no longer view only (a coach can change a mark, after "Are you sure?")
const MODE_LABEL = { today: 'Today', past: '', future: 'Planned' } as const;

/** "Friday, November 13" with "2026 · Today" and a chevron under it. Tapping opens the calendar. */
export function DateHeader({ class: cls }: { class?: string }) {
  const d = selectedDate.value;
  return (
    <div class={`dateheader-wrap ${cls ?? ''}`}>
      <button
        class={`dateheader ${datePickerOpen.value ? 'dateheader--open' : ''}`}
        onClick={() => (datePickerOpen.value = !datePickerOpen.value)}
        aria-haspopup="dialog"
        aria-expanded={datePickerOpen.value}
        aria-description="Swipe the header left for the next day, right for the previous day (or use the arrow keys)."
      >
        {/* v1.12.8 (Gabe t289u): phones show the short date ("Thu, Nov 19"); CSS picks one, the other is display:none. */}
        <span class="dateheader__date">
          <span class="dateheader__long">{formatHeaderDate(d)}</span>
          <span class="dateheader__short">{formatHeaderDateShort(d)}</span>
        </span>
        <span class={`dateheader__sub dateheader__sub--${selectedMode.value}`}>
          {/* v1.14.19 (design round 2): an SVG chevron, centred on the line (the text glyph sat low) */}
          {/* v1.14.19 (Gabe item 3a): no "2026 · Past · coach PIN to edit" next to a past date (it is simply locked) */}
          {selectedMode.value !== 'past' && <span class="dateheader__subtext">{yearOf(d)} · {MODE_LABEL[selectedMode.value]}</span>}
          <ChevronDownIcon size={12} class="chev" />
        </span>
      </button>
      {datePickerOpen.value && <DatePicker />}
    </div>
  );
}

const DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

/** In the date picker, past days carry a lock, today is filled, future days are plain. */
export function DatePicker() {
  const sel = selectedDate.value;
  const [view, setView] = useState({ year: yearOf(sel), monthIndex: monthOf(sel) });
  const weeks = monthGrid(view.year, view.monthIndex);
  const isTodayView = selectedMode.value === 'today';
  const go = (delta: number) => setView(addMonths(view.year, view.monthIndex, delta));

  return (
    <>
      <div class="scrim" onClick={() => (datePickerOpen.value = false)} />
      <div class="datepicker" role="dialog" aria-label="Choose a date">
        <div class="datepicker__head">
          <div>
            <div class="datepicker__month">
              {monthName(view.monthIndex)} {view.year}
            </div>
            <div class="datepicker__lede">{isTodayView ? 'Today. Viewing any date is fine.' : 'Viewing any date is fine.'}</div>
          </div>
          <div class="datepicker__nav">
            <button class="icon-btn" onClick={() => go(-1)} aria-label="Previous month">‹</button>
            <button class="datepicker__today" onClick={() => selectDate(today.value)}>Today</button>
            <button class="icon-btn" onClick={() => go(1)} aria-label="Next month">›</button>
          </div>
        </div>
        <div class="datepicker__grid" role="grid">
          {DOW.map((d) => (
            <div key={d} class="datepicker__dow">
              {d}
            </div>
          ))}
          {weeks.flat().map((date, i) => {
            if (!date) return <div key={`e${i}`} />;
            const mode = modeOf(date);
            const pastMeta = pastDatePickerDay(date, mode);
            return (
              <button
                key={date}
                class={`day day--${mode} ${pastMeta?.extraClass ?? ''} ${date === sel && mode !== 'today' ? 'day--selected' : ''}`}
                onClick={() => selectDate(date)}
                aria-label={`${formatHeaderDate(date)}${pastMeta ? pastMeta.ariaSuffix : mode === 'past' ? ', past, coach PIN to edit' : mode === 'future' ? ', planned' : ', today'}`}
                aria-current={mode === 'today' ? 'date' : undefined}
              >
                {Number(date.slice(8))}
                {pastMeta?.showClassDot && <span class="day__class-dot" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <ul class="datepicker__note">
          <li><strong>Past dates</strong><span>{pastDatePickerNote()}</span></li>
          <li><strong>Future dates</strong><span>View the planned roster. Coaches can change planned marks after confirming.</span></li>
        </ul>
      </div>
    </>
  );
}

/** v1.5.0-dev: small top-bar pill with the roster mode. */
export function ModePill() {
  const mode = rosterMode.value;
  if (!mode) return null;
  return (
    <span class={`mode-pill mode-pill--${mode}`} role="status" aria-label={`Roster mode: ${modeLabel(mode)}`}>
      {modeLabel(mode)}
    </span>
  );
}

/** v1.5.2-dev: big mode banner between the date and the count (Student Check-in / Coach Check-in). */
export function ModeBanner() {
  const mode = rosterMode.value;
  if (mode !== 'student' && mode !== 'coach') return null;
  return (
    <div class={`mode-banner-wrap mode-banner-wrap--${mode}`}>
      <div class={`mode-banner mode-banner--${mode}`} role="status" aria-label={`Roster mode: ${modeLabel(mode)}`}>
        <span class="mode-banner__title">{modeLabel(mode)}</span>
      </div>
    </div>
  );
}

/**
 * v1.6.0 (Gabe, 16 Nov 2026): on a locked roster, "Attendance Completed · Locked" and Coach unlock
 * are docked at the bottom of the screen, under the roster, so they never cover a card. The cards
 * still scroll and their i / gear views still open; only Present/Absent can't change.
 * No automatic unlock (and no "will unlock at" text).
 */
export function LockedDock({ variant = 'dock' }: { variant?: 'dock' | 'footer' } = {}) {
  if (rosterMode.value !== 'locked') return null;
  // v1.13.0 (Gabe t294u, 19 Nov 2026): the iPad footer was two rows once attendance was completed. The lock text and
  // Coach unlock now sit on the footer's single bottom row, right of the LIVE pill + version (variant "footer",
  // rendered by Footer). Same unlockAttendance() as before (coach PIN, unchanged).
  return (
    <div class={`locked-dock ${variant === 'footer' ? 'locked-dock--footer' : ''}`}>
      <div class="locked-dock__label" role="status" aria-label={`Roster: ${modeLabel('locked')}`}>
        <LockIcon size={variant === 'footer' ? 15 : 20} /> <span class="locked-dock__long">{modeLabel('locked')}</span>
        {variant === 'footer' && <span class="locked-dock__short">Locked</span>}
      </div>
      <button class="btn-unlock btn-brand" onClick={() => void unlockAttendance()}>
        <UnlockIcon size={variant === 'footer' ? 16 : 22} /> Coach unlock
      </button>
    </div>
  );
}
/** Old name kept for imports. */
export const LockedCenter = LockedDock;

/**
 * v1.6.1 (Gabe, 16 Nov): while Coach mode is on, a "Coach Mode" button sits at the top right.
 * Tapping it returns to Student view (it also ends by itself after 5 minutes with no taps).
 * v1.7.3: back to the larger size of the v1.5.2 Coach Check-in banner, centered between the date
 * and the right-hand stack (see Header).
 */
/** v1.14.19 (Gabe item 3e) / v1.14.27 (item 4): "Coach Mode · Gabe" (src/state/coachName.ts). */
export { coachModeLabel };

export function CoachModeButton() {
  if (!coachModeOn.value) return null;
  const first = signedInCoachFirst.value ?? '';
  const label = coachModeLabel(first);
  return (
    <button class={`coach-mode-btn ${first ? 'coach-mode-btn--named' : ''}`} onClick={() => exitCoachMode()} aria-label={`${label} is on.`}>
      <span class="coach-mode-btn__dot" aria-hidden="true" />
      <span class="coach-mode-btn__text">
        <b>{label}</b>
        <small>tap to exit</small>
      </span>
      {/* v1.14.19: the one-row phone bar has no room for one long line: "Coach Mode" small, the coach's name under it */}
      <span class="coach-mode-btn__phone" aria-hidden="true">
        <small>Coach Mode</small>
        {first && <b>{first}</b>}
      </span>
    </button>
  );
}

/**
 * v1.8.0 (Gabe, 17 Nov 2026): in Student view the same badge sits in the same place, reading "Student Mode",
 * with small text "Tap to enter coach mode". Tapping it asks for the coach PIN and turns Coach mode on.
 */
export function StudentModeButton() {
  if (coachModeOn.value || (rosterMode.value !== 'student' && !(rosterMode.value === 'locked' && selectedMode.value === 'past'))) return null;
  return (
    <button class="coach-mode-btn coach-mode-btn--student" onClick={() => void enterCoachMode()} aria-label="Student Mode. Tap to enter coach mode (coach PIN).">
      <span class="coach-mode-btn__dot" aria-hidden="true" />
      <span class="coach-mode-btn__text">
        <b>Student Mode</b>
        <small>Tap to enter coach mode</small>
      </span>
    </button>
  );
}

/** v1.5.2-dev: MiMA logo + wordmark in company colors, top left of every screen. */
export function BrandLockup() {
  return (
    <div class="brand brand--mima">
      <div class="logo" aria-label="MiMA">
        <LogoMark className="logo__mark" />
      </div>
      <BrandWordmark compact />
    </div>
  );
}

function PresentBox() {
  const c = activeCount.value;
  // v1.14.52 (CALAHR round 4, item 2): never "0 of 0 present" while the roster is still loading.
  if (loadState.value === 'loading' && !c.total)
    return (
      <div class="present-box present-box--loading" aria-live="polite">
        <span class="present-box__word">Loading…</span>
      </div>
    );
  return (
    <div class="present-box" aria-live="polite">
      {/* v1.14.17 (design review): spans so a phone can show "2/5" in the one-row header; the text stays "2 of 5 present". */}
      <b>{c.present}</b>
      <span class="present-box__of"> of </span>
      <span class="present-box__total">{c.total}</span>
      <span class="present-box__word"> present</span>
    </div>
  );
}

/**
 * v1.7.3 (Gabe, 16 Nov 2026, Screen 60): in Coach mode the header is
 *   logo · date · [Coach Mode badge, centered in the space left] · one centered stack.
 * v1.12.0 (Gabe t266u): the six Coach tools (Office, Links, Check-ins, Clock in, Promotions, My hours) moved under ONE
 * three-line menu button at the start of the stack's top row. Student mode now uses the SAME tidy stack
 * (bell + Synced, "X of N present", + Add student), so going back to Student mode no longer re-shuffles the header.
 * The menu button only shows in Coach mode. With neither badge (locked / no modes) the header is unchanged.
 */
export function Header() {
  const mode = rosterMode.value;
  const coach = coachModeOn.value;
  // v1.14.47 (CALAHR round 2, item 7): a locked past date keeps the same header as today (badge, stack, + Add student, date).
  const studentBadge = !coach && (mode === 'student' || (mode === 'locked' && selectedMode.value === 'past'));
  // v1.9.0: swipe the header left = next day, right = previous day.
  const ref = useRef<HTMLElement>(null);
  useHeaderSwipe(ref);
  return (
    <header ref={ref} class={`topbar ${mode ? `topbar--${mode}` : ''} ${coach || studentBadge ? 'topbar--coach-on' : ''} ${studentBadge ? 'topbar--student-badge' : ''}`}>
      <BrandLockup />
      <DateHeader />
      {coach || studentBadge ? (
        // v1.13.0 (Gabe t291u): one end block: the mode badge (it slides over into the freed space), the stack
        // [bell + Synced] / [N of M present] / [+ Add student] at one width, then the three-line menu to its right.
        // On phones the block is display: contents, so phone.css still places each piece on its own grid area.
        <div class="topbar__end">
          <div class="coach-mode-slot">{coach ? <CoachModeButton /> : <StudentModeButton />}</div>
          <div class={`count-stack count-stack--coach count-stack--tidy ${coach ? '' : 'count-stack--student'}`}>
            <div class="count-stack__row">
              <NotificationsBell />
              <SyncChip />
            </div>
            <PresentBox />
            <AddStudentButton />
          </div>
          {coach && <CoachMenu />}
        </div>
      ) : (
        <div class="topbar__right">
          <div class="count-stack">
            <PresentBox />
            <div class="count-stack__row">
              <NotificationsBell />
              <SyncChip />
            </div>
          </div>
        </div>
      )}
    </header>
  );
}
