// Portrait roster card: the full, uncropped
// square photo; the IBJJF belt bar directly under it; then name, badge and subtitle,
// then one row (rates or tenure, star, eye, and in Coach mode the camera; v1.13.0 dropped the 60-day number). Nothing sits over the face
// except the Present check.
import { TEST_MODE, type RosterRow } from '../api';
import { displayName } from '../domain/roles';
import { cardBadge, isHeadCoachRow, tenureStartFor } from '../domain/roster';
import { BADGES, isRegular } from '../domain/attendanceDetail';
import { PhotoMenu } from './PhotoMenu';
import { ratingOf } from '../state/ratings';
import { StarMenu, starState } from './StarMenu';
import { isPlaceholderRow } from '../domain/placeholder';
import { nameWithAge } from '../domain/names';
import { localPhotos, retryErrors, rowsWithErrors, selectedDate, selectedMode, togglePresent } from '../state/store';
import { coachModeOn, openCoachView, openInfoView, rosterMode } from '../state/rosterMode';
import { BeltBar } from './BeltBar';
import { EyeIcon, LockIcon, RetryIcon, StarIcon } from './icons';
import { isMoveOfDay } from '../state/moveOfDay';
import { PhotoMarks, photoMarkClass } from './PhotoMarks';
import { MARK_LABEL, markOf, nextMark } from '../domain/attendanceMark';
import { PhotoImg } from './Photo';
import { cardRatesFor } from '../state/cardRates';
import { CardRates } from './CardRates';
import { CardHint } from './Retention';
import { PausedChip } from './PausedChip';
import { formatTenure, tenureLabel, tenureLine, tenureLineShort } from '../domain/tenure';
import { today } from '../state/store';

export function subtitleFor(row: Pick<RosterRow, 'soundsLike' | 'prefers'>): string | null {
  const parts: string[] = [];
  if (row.soundsLike) parts.push(`Sounds like ${row.soundsLike}`);
  if (row.prefers) parts.push(`Prefers ${row.prefers}`);
  return parts.length ? parts.join(' · ') : null;
}

/**
 * v1.9.0: "2y, 3mo" (short) with "2 years, 3 months" swapped in by a container query when the card is wide enough.
 * Unknown start date -> nothing (never a made-up tenure).
 */
export function Tenure({ start, inline = false }: { start: string | null | undefined; inline?: boolean }) {
  const short = formatTenure(start, today.value, 'short');
  if (!short) return null;
  const long = formatTenure(start, today.value, 'long') ?? short;
  const label = tenureLabel(start, today.value) ?? long;
  return (
    <span class={`tenure ${inline ? 'tenure--inline' : ''} ${short === 'New' ? 'tenure--new' : ''}`} title={label} aria-label={label}>
      <svg class="tenure__icon" viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">
        <rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" stroke-width="1.6" />
        <path d="M2 6.5h12M5.5 1.5v3M10.5 1.5v3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" />
      </svg>
      <span class="tenure__short">{short}</span>
      <span class="tenure__long">{long}</span>
    </span>
  );
}

export function StudentCard({ row }: { row: RosterRow }) {
  // v1.14: regular students get a REGULAR pill, so every card has the same layout.
  const badge = cardBadge(row) ?? (row.role === 'student' && isRegular(row.attendanceDetail) ? BADGES.REGULAR : null);
  // v1.13.0 (Gabe t291u): the 60-day number (count60) is gone from the card; the percentages stay in Coach mode.
  const error = rowsWithErrors.value.has(row.id);
  const sub = subtitleFor(row);
  const name = displayName(row.studentName, row.role);
  // v1.7.4: "Finn Rowan, 7yo" on student cards; no age known -> just the name.
  const title = row.role === 'student' ? nameWithAge(name, row.age) : name;
  const local = row.studentId ? localPhotos.value.get(row.studentId) : null;
  const planned = selectedMode.value === 'future';
  const locked = rosterMode.value === 'locked';
  const mark = markOf(row);
  const coach = rosterMode.value === 'coach';
  // v1.14; v1.14.10 (Gabe): one tenure line for everyone; v1.14.128: "Member since 2022 (4 yrs, 4 mos)" (phones: "(4y, 4mo)").
  const head = isHeadCoachRow(row);
  const tenureStart = tenureStartFor(row); // v1.14.136: the one rule, shared with the details views
  const tenure = tenureLine({ role: row.role, headCoach: head, start: tenureStart, today: today.value });
  const tenureShort = tenureLineShort({ start: tenureStart, today: today.value });

  // v1.14: ONE star at the photo's top left (Coach mode) opens the coach marks: Excellent / Poor / Unacceptable
  // behavior (ratings store, coach-only) and, separately, Move of the Day (its own store; everyone sees the gold badge).
  const motd = isMoveOfDay(row.id);
  const canMark = coach && row.role === 'student' && !planned && !isPlaceholderRow(row);
  const canRate = canMark && !!row.studentId && !isPlaceholderRow(row);
  const rating = canRate ? ratingOf(row) : null;
  // v1.14.7 (Gabe 20 Nov 2026 3:25 PM): the star on the LOCKED / student screen too (today's cards). Its menu: "Achieved Move of
  // the Day" (no PIN: students tap it after the last activity, before the mindful moment) and "Assign performance rating"
  // (behind the coach PIN). Performance ratings are never shown here (no colour, no label): only Move of the Day is.
  const picking = starState(row, 'card').picking;
  // v1.14.58 (Gabe 3:11 PM): the camera shows in Student Mode too, unlocked with a coach PIN (PhotoMenu pinFirst).
  // v1.14.137 (CALAHR on TEST 1.14.135 item 7): not in Student Mode on a locked past date
  const canPhoto = !!row.studentId && !isPlaceholderRow(row) && (coach || (row.role === 'student' && !planned && !(locked && selectedMode.value === 'past')));
  // v1.14: the eye sits on the photo's bottom-right corner (the check mark stays top right).
  // Student mode: Students' View (no PIN). Coach mode: Coach view (Coach mode is already on, so no second PIN).
  const onEye = (e: MouseEvent) => {
    e.stopPropagation();
    if (coach || coachModeOn.value) void openCoachView(row);
    else openInfoView(row);
  };

  return (
    <div class={`card card--v114 ${coach ? 'card--coach-eye' : ''} ${rating ? `card--rated card--rate-${rating}` : ''} ${picking ? 'card--picking' : ''} ${motd ? 'card--motd' : ''} card--mark-${mark} ${mark === 'present' ? 'card--present' : ''} ${mark === 'absent' ? 'card--absent' : ''} ${error ? 'card--error' : ''} ${planned ? 'card--planned' : ''} ${locked ? 'card--locked' : ''}`} data-row={row.id}>
      <div class="card__photowrap">
        <button
          class={`card__photo ${photoMarkClass(mark)}`}
          onClick={() => {
            // v1.14.19 (Gabe 9:09 PM): a planned (future) date can be changed by a coach, after "Are you sure?"
            if (!locked) void togglePresent(row.id);
          }}
          aria-pressed={mark === 'present'}
          aria-disabled={locked || undefined}
          aria-label={`${name}. ${MARK_LABEL[mark]}. ${locked ? 'Attendance completed, view only.' : planned ? 'Planned date: a coach can change it.' : `Tap to mark ${MARK_LABEL[nextMark(mark)]}.`}`}
        >
          <PhotoImg photos={row.photos} localUrl={local} name={name} mark={mark} />
          <PhotoMarks mark={mark} />
          {motd && (
            <span class="motd-badge" title="Move of the Day" aria-label="Move of the Day">
              <StarIcon size={14} filled /> Move of the Day
            </span>
          )}
          {TEST_MODE && !row.isTest && (
            <span class="live-pill" title="Phase 1 never writes to live rows">
              <LockIcon size={9} /> LIVE · READ-ONLY
            </span>
          )}
        </button>
        {/* v1.14.70: the star + its menu live in StarMenu.tsx (shared with Student details and Student view; Purchase options
            only with purchasing on AND Coach Mode). */}
        <StarMenu row={row} name={name} where="card" />
        <button
          type="button"
          class="card__eye card__eye--photo"
          onClick={onEye}
          aria-label={coach ? `Coach view for ${name}` : `Students' View for ${name}`}
          title={coach ? 'Coach view' : "Students' View"}
        >
          <EyeIcon size={20} />
        </button>
        {/* v1.14.21 (design review item 5): the camera sits on the photo, bottom-left, on the iPad AND the phone (it was in the
            card's bottom row on the iPad and pulled onto the photo by a fixed offset on the phone) */}
        {canPhoto && <PhotoMenu row={row} name={name} size={17} class="card__camera card__camera--photo" pinFirst={!coach} />}
      </div>
      <BeltBar rank={row.rank} class="card__belt" />
      {error && (
        <button class="card__error" onClick={() => retryErrors(row.id)}>
          <RetryIcon size={11} /> Not saved · Retry
        </button>
      )}
      <div class="card__meta">
        <div class="card__text">
          <div class="card__name">{title}</div>
          {badge && (
            <span class={`badge${badge.label === BADGES.REGULAR.label || badge.label === BADGES.MAKEUP.label ? " badge--class-type" : ""}`} style={{ color: badge.fg, background: badge.bg }}>
              {badge.label}
            </span>
          )}
          <PausedChip row={row} compact />
          {tenure && (
            <div class="card__tenure" aria-label={tenure}>
              <span class="card__tenure-long">{tenure}</span>
              <span class="card__tenure-short" aria-hidden="true">
                {tenureShort}
              </span>
            </div>
          )}
          {/* v1.9.1: Coach mode only: on the We-miss-you list, or a stripe check by attendance. */}
          {coach && row.role === 'student' && !/trial/i.test(badge?.label ?? '') && <CardHint studentId={row.studentId} />}
          {sub && <div class="card__sub">{sub}</div>}
        </div>
        {/* Coach mode: "this class / all classes" and the photo menu (v1.14 C1: Take new photo / Edit current photo). */}
        {coach && (
          <div class="card__row">
            <CardRates rates={cardRatesFor(row.id, selectedDate.value, row.classId, row)} />
            <span class="card__spacer" />
          </div>
        )}
      </div>
    </div>
  );
}
