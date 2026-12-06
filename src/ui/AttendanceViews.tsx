// The two per-card views in the attendance-only (Netlify / production) build.
//   "i"  -> Students' View. No PIN. Read-only.
//   gear -> Coach view for that student, after the coach PIN (openCoachView).
//
// v1.7.4 (Gabe, 16 Nov 2026; mockups v10-screen-01/02/03 and v9-ipad-checkin-absent): both are now the
// full-size views: a large panel with a margin of the dimmed roster around it. Coach view = top section
// (photo with the Present/Absent tap, name + age, attendance type, belt, % this class / all classes, the
// status-dependent button, Suggest as Enrollment, guardian cards) and below it a list (Membership, Coach
// Notes, Details, Students' View, Purchase) that opens its panel on the right.
// Gabe's rule: real or greyed. Real data comes from the read-only proxy routes
// GET /api/attendance/:id/student and /coach; anything without real data or a working backend is drawn in
// the mockup's layout but greyed and disabled (Disabled.tsx). No phones, no coach-note writes.
// The working actions are unchanged: Present/Absent (photo), Change student, Hide from roster.
// This file never imports the mock adapter or its fixtures (scripts/check-prod-bundle.mjs).
import { tenureStartFor } from '../domain/roster';
import { memberSinceLine, monthYear, wholeMonths } from '../domain/tenure';
import { coachModeLabel, signedInCoachFirst } from '../state/coachName';
import { inviteTicked, isTrial, proposeFor, setInviteTicked } from '../state/messages';
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, ApiError, NetworkError, type AttendanceRate, type CoachDetail, type RosterRow, type StudentFacing } from '../api';
import { cardBadge, duplicateRowsOf } from '../domain/roster';
import { displayName } from '../domain/roles';
import { splitRankText } from '../domain/belt';
import { MARK_LABEL, markOf, nextMark } from '../domain/attendanceMark';
import { formatLong, formatMonthDay, formatShortDayYear, yearOf } from '../domain/dates';
// v1.14.136: tenure words come from memberSinceLine (imported above)
import { formatApproxTotal } from '../domain/enrollments';
import { isLowAttendance } from '../domain/attendanceRate';
import { dateLine, extraLabel, extraMakeups, owedLine, possibleAttendedLine, shownAttended, windowText } from '../domain/rateDisplay';
import { displayClassLabel } from '../domain/className';
import { nameWithAge } from '../domain/names';
import { whyButtonFor, whyButtonLabel } from '../domain/whyButton';
import { classes, elevation, hideConfirm, hideRowFromRoster, localPhotos, modeOf, requestPin, route, rowById, rows, selectedMode, today, togglePresent, openShareSheet } from '../state/store';
import { classLocked, coachModeOn, exitCoachMode, openCoachView, openInfoView, rosterMode } from '../state/rosterMode';
import { guardianShareOn } from '../state/guardianShare';
import { purchaseButtonOn } from '../state/purchaseGate';
import { isMoveOfDay, toggleMoveOfDay } from '../state/moveOfDay';
import { StudentParents } from './StudentParents';
import { AttendanceHistoryPanel } from './AttendanceHistory';
import { cachedDetail, detailKey, fetchDetail, putDetail } from '../state/detailPrefetch';
import { openChangeStudent } from '../state/studentPicker';
import { BeltBar } from './BeltBar';
import { chipLabel, COACH_VIEW_MAIN_DETAILS, COACH_VIEW_MORE_DETAILS, DETAIL_EDIT_OPTIONS } from '../domain/attendanceDetail';
import { askDetailChange, cancelDetailChange, confirmDetailChange, detailChange, detailEditEnabled, detailLockReason, detailSaving, probeDetailEdit } from '../state/detailEdit';
import { fileCoachSuggestion, suggestButtonFor, suggestSending } from '../state/suggest';
import { LogoMark } from './BrandMark';
import { Disabled, DisabledButton, Placeholder } from './Disabled';
import { isPlaceholderRow } from '../domain/placeholder';
import { convertEnabled, openConvert, probeConvert } from '../state/placeholderConvert';
import { openResolve } from '../state/placeholderResolve';
import { PhotoImg } from './Photo';
import { PhotoMenu } from './PhotoMenu';
import { StarIcon, CloseIcon, EyeOffIcon, LockIcon, PersonIcon, PlusIcon } from './icons';
import { PhotoMarks, photoMarkClass } from './PhotoMarks';
import { openStorePicker } from './StorePicker';
import { CoachNotesPanel } from './CoachNotesPanel';
import { GuardianContactCards } from './ParentContact';
import { StarMenu } from './StarMenu';
import { prefer } from '../api/http/requestGate';
import { cardRatesFor } from '../state/cardRates';
import { sellableCategories } from '../domain/purchaseCatalog';

function classLabel(row: RosterRow): string {
  return displayClassLabel(row.className || classes.value.find((c) => c.id === row.classId)?.label);
}

const close = () => (route.value = { name: 'roster' });

/**
 * v1.14.103 (CALAHR on TEST 1.14.95, item 16): Escape closes Student details (both views), like every other sheet. Only when this
 * details window is the top open dialog: a confirm, the star menu, a PIN pad or another sheet opened over it closes first.
 */
export function useEscapeCloses(ref: { current: HTMLElement | null }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || !ref.current) return;
      const open = document.querySelectorAll('[role="dialog"][aria-modal="true"], [role="menu"]');
      if (open.length && open[open.length - 1] !== ref.current) return;
      e.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ref]);
}
const MODE_WORD = { today: 'Today', past: 'Past', future: 'Planned' } as const;

// ---------------- data (read-only proxy routes; cached per row for this session) ----------------

type Status = 'loading' | 'ok' | 'offline' | 'error';

/**
 * v1.10.2: Students' View / Coach view data comes from the shared in-memory cache that src/state/detailPrefetch.ts
 * fills in the background after the cards load, so a tap draws at once. Opening still refreshes quietly behind the
 * cached copy; a tap during a background fetch of the same row waits for that same request.
 */
function useViewData<T>(kind: 'student' | 'coach', key: string, load: () => Promise<T>) {
  const first = cachedDetail<T>(kind, key);
  const [data, setData] = useState<T | null>(first?.data ?? null);
  const [status, setStatus] = useState<Status>(first ? 'ok' : 'loading');
  const [message, setMessage] = useState<string | null>(null);
  const run = async (p: () => Promise<T>) => {
    setStatus((s) => (s === 'ok' ? s : 'loading'));
    try {
      const d = await p();
      setData(d);
      setStatus('ok');
      setMessage(null);
    } catch (e) {
      setStatus(e instanceof NetworkError ? 'offline' : 'error');
      setMessage(e instanceof NetworkError ? 'No connection. Details load when wifi is back.' : 'Could not load the details.');
    }
  };
  /** After an edit: always a new request (never the background one that may have started before the edit). */
  const refresh = () =>
    run(async () => {
      const d = await load();
      putDetail(kind, key, d);
      return d;
    });
  useEffect(() => {
    const c = cachedDetail<T>(kind, key);
    setData(c?.data ?? null);
    setStatus(c ? 'ok' : 'loading');
    void run(() => fetchDetail(kind, key, load));
  }, [key]);
  return { data, status, message, refresh };
}

/** Coach view data needs the coach session (asked again only if the 10-minute coach session ran out). */
async function loadCoachDetail(rowId: string): Promise<CoachDetail> {
  const s = await requestPin('coach', 'Coach view details need the coach PIN.');
  if (!s) throw new ApiError(403, 'no_coach_session', 'Coach view details need the coach PIN.');
  try {
    return await api.getCoachDetail(rowId, s.token);
  } catch (e) {
    if (e instanceof ApiError && e.status === 403) elevation.value = null;
    throw e;
  }
}

// ---------------- shared pieces ----------------

const missing = (d: StudentFacing | null, part: string) => !!d?.unavailable?.includes(part);

/**
 * One percent tile: "78%", "7 of 9 classes", label. v1.7.5: make-ups attended count toward the classes
 * attended (v1.7.7: all classes only, never one class's tile); the % stops at 100 and anything above shows as "+ 1 extra make-up".
 * No possible classes -> greyed "—" and "No classes yet".
 */
function RateTile({ rate, label, loading, unknown }: { rate: AttendanceRate | null | undefined; label: string; loading: boolean; unknown: boolean }) {
  if (loading && !rate) {
    // v1.7.8: a skeleton while the numbers load, not a "—" that looks like missing data.
    return (
      <div class="rate-tile rate-tile--skeleton" aria-busy="true" aria-label={`${label}: loading`}>
        <b class="skel skel--big" />
        <span class="skel skel--line" />
        <em>{label}</em>
      </div>
    );
  }
  if (unknown || !rate) {
    return (
      <div class="rate-tile rate-tile--empty is-disabled" aria-disabled="true">
        <b>—</b>
        <span>Not available</span>
        <em>{label}</em>
      </div>
    );
  }
  const extra = extraLabel(extraMakeups(rate));
  if (rate.possible === 0) {
    return (
      <div class="rate-tile rate-tile--empty is-disabled" aria-disabled="true">
        <b>—</b>
        <span>No classes yet</span>
        <em>{label}</em>
        {extra && <span class="rate-tile__extra">{extra}</span>}
      </div>
    );
  }
  return (
    <div class={`rate-tile ${isLowAttendance(rate.percent, rate.possible) ? 'rate--low' : ''}`}>
      <b>{rate.percent}%</b>
      <span>
        {shownAttended(rate)} of {rate.possible} classes
      </span>
      {extra && <span class="rate-tile__extra">{extra}</span>}
      <em>{label}</em>
    </div>
  );
}

/** One part of the attendance pop-up: the count, the make-ups still owed, missed dates, make-up dates. */
function RateInfoPart({ title, rate, sameClass }: { title: string; rate: AttendanceRate | null | undefined; sameClass?: string | null }) {
  if (!rate) {
    return (
      <div class="ainfo__part">
        <h3>{title}</h3>
        <Placeholder text="Not available" />
      </div>
    );
  }
  const owed = owedLine(rate.owed);
  return (
    <div class="ainfo__part">
      <h3>{title}</h3>
      <div class="ainfo__count">{possibleAttendedLine(rate)}</div>
      {owed && <div class={`ainfo__owed ${rate.owed ? '' : 'ainfo__owed--none'}`}>{owed}</div>}
      {(rate.missed || rate.makeupDates) && (
        <div class="ainfo__lists">
          <div>
            <div class="section-label">Missed classes</div>
            {rate.missed?.length ? (
              <ul>
                {rate.missed.map((m) => (
                  <li key={`m-${m.date}-${m.className}`}>{dateLine(m, sameClass)}</li>
                ))}
              </ul>
            ) : (
              <div class="ainfo__none">None</div>
            )}
          </div>
          <div>
            <div class="section-label">Make-up classes attended</div>
            {rate.makeupDates?.length ? (
              <ul>
                {rate.makeupDates.map((m) => (
                  <li key={`u-${m.date}-${m.className}`}>{dateLine(m)}</li>
                ))}
              </ul>
            ) : (
              <div class="ainfo__none">None</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * v1.7.5: the "i" pop-up. Written for families (it will be reused in the guardian portal): for each
 * percentage, "X of Y classes possible attended", the make-ups still owed, the dates of missed regular
 * classes and the dates make-ups were attended. Friendly class names only.
 */
/** Use the roster start date and include the month for memberships under one year. */
function AttendingFor({ start }: { start: string }) {
  const line = memberSinceLine(start, today.value);
  if (!line) return <span>{formatLong(start)}</span>;
  const datedLine = wholeMonths(start, today.value) < 12
    ? line.replace(/^Member since \d{4}/, `Member since ${monthYear(start)}`)
    : line;
  return (
    <span class="attending-for" data-testid="attending-for" title={`Since ${formatLong(start)}`}>
      <span class="attending-for__main">{datedLine}</span>
    </span>
  );
}

export function AttendanceInfoDialog({ data, className, onClose }: { data: StudentFacing | null; className: string; onClose: () => void }) {
  const win = windowText(data?.overallAttendance?.windowStart ?? data?.thisClassAttendance?.windowStart, today.value);
  return (
    <div class="modal-wrap scrim--dim ainfo-wrap" onClick={onClose}>
      <div class="ainfo" role="dialog" aria-modal="true" aria-label="Attendance details" onClick={(e) => e.stopPropagation()}>
        <div class="ainfo__head">
          <h2>Attendance details</h2>
          <button type="button" class="icon-btn" onClick={onClose} aria-label="Close attendance details">
            <CloseIcon size={16} />
          </button>
        </div>
        <p class="ainfo__lede">
          The last 60 days{win ? ` (${win})` : ''}. Make-up classes that were attended count toward attendance for all classes, not
          toward one class. A make-up that was missed doesn't count against it. Percentages stop at 100%. Today's class counts once
          it is marked.
        </p>
        <RateInfoPart title={`This class · ${className}`} rate={missing(data, 'attendance') ? null : data?.thisClassAttendance} sameClass={className} />
        <RateInfoPart title="All classes" rate={missing(data, 'attendance') ? null : data?.overallAttendance} />
      </div>
    </div>
  );
}

/** "% this class / % all classes" with the ⓘ pop-up (real data from the proxy). */
function RateDuo({ data, loading, className, row }: { data: StudentFacing | null; loading: boolean; className: string; row?: RosterRow }) {
  const [info, setInfo] = useState(false);
  const unknown = missing(data, 'attendance');
  // v1.14.82 (CALAHR item 4): until the details arrive, the two numbers the card already has (Coach Mode card rates)
  const card = !data && row ? cardRatesFor(row.id, row.date, row.classId, row) : null;
  const asRate = (c: { percent: number; attended: number; possible: number } | null | undefined) => (c ? { ...c, makeups: 0, since: null } : null);
  return (
    <div class="rate-duo">
      <div class="rate-duo__tiles">
        <RateTile rate={data?.thisClassAttendance ?? asRate(card?.thisClass)} label="this class" loading={loading && !data && !card} unknown={unknown} />
        <span class="rate-duo__slash" aria-hidden="true">
          /
        </span>
        <RateTile rate={data?.overallAttendance ?? asRate(card?.allClasses)} label="all classes" loading={loading && !data && !card} unknown={unknown} />
        <button type="button" class={`info-btn ${info ? 'info-btn--on' : ''}`} aria-label="Attendance details" aria-haspopup="dialog" aria-expanded={info} onClick={() => setInfo(true)}>
          i
        </button>
      </div>
      {/* v1.7.8: say which class and which window the two numbers cover. */}
      <div class="rate-duo__caption">Last 60 days · this class = {className}</div>
      {info && <AttendanceInfoDialog data={data} className={className} onClose={() => setInfo(false)} />}
    </div>
  );
}

/** "Wed 3:10pm Mini Ninjas: 50% (1 of 2) since Nov 11" */
export function myClassLine(label: string, rate: AttendanceRate): string {
  const pct = rate.possible === 0 ? 'no classes yet' : `${rate.percent}% (${shownAttended(rate)} of ${rate.possible})`;
  const extra = extraLabel(extraMakeups(rate));
  return `${label}: ${pct}${extra ? ` ${extra}` : ''}${rate.since ? ` since ${formatMonthDay(rate.since)}` : ''}`;
}

function MyClasses({ data, loading }: { data: StudentFacing | null; loading: boolean }) {
  if (loading && !data) return <div class="enroll-empty" aria-busy="true"><span class="skel skel--line" /><span class="skel skel--line" /></div>;
  if (!data || missing(data, 'enrollments') || missing(data, 'student')) return <Placeholder text="Not available" />;
  if (!data.enrollments.length) return <div class="enroll-empty">No current classes.</div>;
  return (
    <div class="myclasses">
      {data.enrollments.map((e) => {
        const r = e.attendanceRate;
        return (
          <div class={`myclasses__row ${r.possible === 0 ? 'myclasses__row--empty' : ''}`} key={e.classId}>
            <span class={isLowAttendance(r.percent, r.possible) ? 'rate--low' : undefined}>{myClassLine(displayClassLabel(e.label || e.className), r)}</span>
          </div>
        );
      })}
    </div>
  );
}

function ViewHeader({ title, row, onBack, backLabel, extra }: { title: string; row: RosterRow; onBack: () => void; backLabel: 'Close info' | 'Back to roster'; extra?: ComponentChildren }) {
  const name = nameWithAge(displayName(row.studentName, row.role), row.age);
  const mode = modeOf(row.date);
  return (
    <div class="cv__head">
      <span class="cv__logo">
        <LogoMark className="cv__logo-mark" />
      </span>
      <div class={`cv__heading ${extra ? 'cv__heading--extra' : ''}`}>
        <div class="cv__heading-text">
          <h1>{title}</h1>
          <div class="cv__sub">{name}</div>
        </div>
        {extra}
      </div>
      <div class="cv__when">
        <div class="cv__class">
          {classLabel(row)} · {formatMonthDay(row.date)}
        </div>
        <div class="cv__date">
          {yearOf(row.date)} · {MODE_WORD[mode]}
        </div>
      </div>
      {/* v1.14.60 (Gabe 23 Nov): the same clear red Close at the TOP RIGHT in Student and Coach details (the old top-left X / back arrow
          were unlabeled). It leaves this window; nothing inside it is nested, so no back arrow is needed. */}
      <button type="button" class="cv__close" onClick={onBack} aria-label={backLabel === 'Close info' ? 'Close info' : 'Close student details'}>
        <CloseIcon size={20} />
        <span class="cv__close-text">Close</span>
      </button>
    </div>
  );
}

/**
 * v1.14.72 (CALAHR 1.14.71, blocker 1): Share My Contact Info, shown wherever the student's details are (Student details in Student
 * Mode, and Coach details in Coach Mode). Only when the site has contact share on (Office status contactShare, MIMA_CONTACT_SHARE).
 */
export function ShareContactButton({ row, name, guardians, disabled, compact = false }: { row: RosterRow; name: string; guardians?: { id: string | null; name: string; relationship: string | null }[]; disabled?: boolean; compact?: boolean }) {
  if (!guardianShareOn.value || row.role !== 'student' || !row.studentId || isPlaceholderRow(row)) return null;
  return (
    <button type="button" class={compact ? 'cv-share-btn' : 'sv-action sv-action--dark sv2__share'} data-testid="share-contact-btn" disabled={disabled}
      onClick={() => openShareSheet({ studentId: row.studentId!, studentName: name, classId: row.classId, date: row.date,
        guardians: (guardians ?? []).filter((g) => !!g.id).map((g) => ({ id: g.id!, name: g.name, relationship: g.relationship })) })}>
      Share My Contact Info
    </button>
  );
}

/** v1.14.72: "Rentals, classes, uniforms and other." from the categories that have something to sell. */
export function purchaseHint(): string {
  const names = sellableCategories().map((c) => c.label.toLowerCase());
  const list = names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  return list ? `${list[0].toUpperCase()}${list.slice(1)}.` : '';
}

/** The Students' View body (v10-screen-03). A strict subset of Coach view: no phones, no notes, no admin notes. */
export function StudentsViewBody({ row, data, loading, camera = false, parents = false, purchase = false, failed = false }: { row: RosterRow; data: StudentFacing | null; loading: boolean; camera?: boolean; parents?: boolean; /** v1.14.40: show Purchase (only when purchasing is on, in Coach Mode). */ purchase?: boolean; /** v1.14.82: the details read failed (parents say so, not "No parent on file"). */ failed?: boolean }) {
  const name = displayName(row.studentName, row.role);
  const callName = row.prefers || row.firstName || name.split(' ')[0];
  const rank = splitRankText(row.rank);
  const local = row.studentId ? localPhotos.value.get(row.studentId) : null;
  const total = data?.totalClassesApprox ?? null;
  // v1.8.3 (Gabe): the 60-day class count (all classes) sits at the top with the percentages and the rank.
  const count60 = data?.presents60AnyClass ?? row.presents60AnyClass ?? null;
  return (
    <div class="sv2">
      {/* v1.7.5: the same small Present / Absent mark as the roster card. v1.8.3: the belt (color + rank) under the photo. */}
      {/* v1.14.70: the star at the photo's top left (StarMenu.tsx; MIMA_STAR_MENU). It sits outside .sv2__pic, which clips. */}
      <div class="sv2__pichost">
      <StarMenu row={row} name={name} where="details" slot="student" />
      <div class="sv2__pic">
        <div class={`sv2__photo ${photoMarkClass(markOf(row))}`}>
          <PhotoImg photos={row.photos} localUrl={local} name={name} mark={markOf(row)} />
          <PhotoMarks mark={markOf(row)} />
          {/* v1.12.0 (Gabe t266u): quick photo from the Students' View -> the same crop step -> Students.main_photo.
              Saving still needs the coach PIN once (re-used while a coach session is open). */}
          {camera && row.studentId && <PhotoMenu row={row} name={name} pinFirst={!coachModeOn.value} />}
        </div>
        <BeltBar rank={row.rank} class="sv2__belt" />
        <div class="sv2__beltname">{rank ? `${rank.headline}${rank.sub ? ` · ${rank.sub}` : ''}` : 'No rank yet'}</div>
      </div>
      </div>
      <div class="sv2__info">
        <h2 class="sv2__name">{nameWithAge(name, row.age)}</h2>
        <div class="sv2__key">
          <div class="sv2__rank">
            <div class="rank__headline">{rank?.headline ?? 'No rank yet'}</div>
            {rank?.sub && <div class="rank__sub">{rank.sub}</div>}
          </div>
          <RateDuo data={data} loading={loading} className={classLabel(row)} row={row} />
          <div class={`sv2__count ${count60 === null ? 'sv2__count--unknown' : ''}`} aria-label={count60 === null ? 'Classes in the last 60 days: not loaded' : `${count60} classes in the last 60 days, all classes`}>
            <b>{count60 === null ? '—' : count60}</b>
            <span>classes in the last 60 days (all classes)</span>
          </div>
        </div>
        <div class="sv2__tiles">
          <div class="fact">
            <div class="fact__label">Started attending</div>
            {/* v1.14.82 (CALAHR item 4): until the details arrive, the start date the roster already has */}
            <div class="fact__value">{tenureStartFor(row, data?.startedAttending) ? <AttendingFor start={tenureStartFor(row, data?.startedAttending)!} /> : <Placeholder />}</div>
          </div>
          <div class="fact">
            <div class="fact__label">All-time classes attended</div>
            <div class="fact__value">{total !== null ? formatApproxTotal(total) : <Placeholder />}</div>
          </div>
        </div>
        {/* v1.12.0 (Gabe t266u): the parents right away; numbers masked until the coach PIN (StudentParents.tsx). */}
        {parents && row.role === 'student' && <StudentParents row={row} guardians={data?.guardians} loading={loading} failed={failed} />}
        {/* v1.14.72 (CALAHR): Share My Contact Info up here, by the parents (it was at the very bottom, under the history). */}
        <ShareContactButton row={row} name={name} guardians={data?.guardians} disabled={!data || loading} />
        <div class="section-label">My classes <span class="section-label__hint">each enrolled class, last 60 days (or since it started)</span></div>
        <MyClasses data={data} loading={loading} />
        {/* v1.14.60 (Gabe 23 Nov): Purchase sits just ABOVE the attendance history, in Student AND Coach details. It only opens the
            existing store: checkout still needs a personal coach PIN and records / sends a consent text, it never charges here. */}
        {purchase && (
          <div class="sv2__purchase">
            <button type="button" class="sv-action sv-action--purchase" onClick={() => openStorePicker(name, { studentId: row.studentId, rowId: row.id, classLabel: classLabel(row), date: row.date })}>
              Purchase
            </button>
          </div>
        )}
        {/* v1.14.3 (Gabe t319u/t320u): the SAME component in student mode and coach mode (both render StudentsViewBody). */}
        {row.role === 'student' && <AttendanceHistoryPanel history={data ? data.attendanceHistory ?? null : loading ? undefined : null} loading={loading} classId={row.classId} who={name} loadOlder={() => api.getAttendanceHistory(row.id)} />}
        <div class="sv2__actions">
          {/* v1.12.x: browse, then checkout (needs a personal coach PIN; off on LIVE until Gabe turns it on).
              v1.14.40: hidden unless purchasing is on, and then only in Coach Mode (never in Student mode). */}
        </div>
        {row.role === 'student' && <div class="sv__cheer">Keep going, {callName}.</div>}
      </div>
    </div>
  );
}

// ---------------- "i": Students' View ----------------

/** "i": Students' View (no PIN, read-only). */
/**
 * v1.12.0 (Gabe t268u): the Student Details header carries the same mode pill as the main cards screen.
 * Student mode: "Student Mode · tap to exit" (coach PIN, then this student's Coach details).
 * Coach mode: "Coach Mode · Tap for student mode" (GDB-25; ends Coach mode, stays on this student in Student details).
 * (v1.13.0, Gabe t291u: both pills now read "tap to exit"; the tap logic and PIN rules are unchanged.)
 */
function DetailsModePill({ coach, row }: { coach: boolean; row: RosterRow }) {
  const onTap = () => {
    if (coach) {
      exitCoachMode();
      openInfoView(row);
    } else void openCoachView(row);
  };
  return (
    <button
      type="button"
      class={`coach-mode-btn cv__modepill ${coach ? '' : 'coach-mode-btn--student'}`}
      onClick={onTap}
      aria-label={coach ? `${coachModeLabel(signedInCoachFirst.value)} is on. Tap for student mode (ends Coach mode).` : 'Student Mode. Tap for Coach Mode (coach PIN).'}
    >
      <span class="coach-mode-btn__dot" aria-hidden="true" />
      <span class="coach-mode-btn__text">
        <b>{coach ? coachModeLabel(signedInCoachFirst.value) : 'Student Mode'}</b>
        {/* v1.14.66 (CALAHR 1.14.64): in Student Mode the tap OPENS Coach Mode (coach PIN), so it says so.
            GDB-25 (Gabe 7:40 PM): in Coach Mode it says where the tap goes, "Tap for student mode" (was "tap to exit"; same behaviour). */}
        <small>{coach ? 'Tap for student mode' : 'tap for Coach Mode'}</small>
      </span>
    </button>
  );
}

/** v1.12.0 (Gabe t268u): one tap marks / unmarks Move of the Day for this class (pending store; no Airtable write). */
function MotdButton({ row }: { row: RosterRow }) {
  const on = isMoveOfDay(row.id);
  return (
    <button type="button" class={`cv-motd ${on ? 'cv-motd--on' : ''}`} aria-pressed={on} onClick={() => void toggleMoveOfDay(row)}>
      <StarIcon size={18} filled={on} /> {on ? 'Move of the Day ✓' : 'Move of the Day'}
    </button>
  );
}

export function AttendanceInfoView({ rowId }: { rowId: string }) {
  const row = rowById(rowId);
  const key = detailKey(rowId, row?.studentId);
  // v1.14.82 (CALAHR item 4): the coach is waiting for this one: it goes ahead of background reads
  const { data, status, message } = useViewData<StudentFacing>('student', key, () => { prefer(`/api/attendance/${encodeURIComponent(rowId)}/`); return api.getStudentFacing(rowId); });
  const dialogRef = useRef<HTMLDivElement>(null);
  useEscapeCloses(dialogRef); // v1.14.103 (item 16)
  if (!row) return null;
  return (
    <div class="modal-wrap scrim--dim cv-wrap" onClick={close}>
      <div class="cv cv--students" role="dialog" aria-modal="true" aria-label="Student details" ref={dialogRef} onClick={(e) => e.stopPropagation()}>
        <ViewHeader
          title="Student details"
          row={row}
          onBack={close}
          backLabel="Close info"
          extra={<DetailsModePill coach={false} row={row} />}
        />
        <div class="cv__body">
          {(status === 'offline' || status === 'error') && <div class="offline-note">{message}</div>}
          <div class="cv-card">
            <StudentsViewBody row={row} data={data} loading={status === 'loading'} camera={!(rosterMode.value === 'locked' && selectedMode.value === 'past' && !coachModeOn.value) /* v1.14.137: no camera in Student Mode on a locked past date */} parents purchase={purchaseButtonOn.value} failed={status === 'error' || status === 'offline'} /* v1.14.68: never in Student Mode */ />
          </div>
        </div>
      </div>
    </div>
  );
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, ' ').trim();

/**
 * v1.6.1: the "Student name by Zapier" text (student_name_as_text_field), read-only, so a coach can
 * see when the booking zap's name and the linked student disagree (e.g. an old "Placeholder Student").
 */
export function ZapierName({ row }: { row: RosterRow }) {
  // v1.7.8: a small secondary "Booked as:" line, not a yellow box, and never a phone
  // number (the guardian card has no phone yet). Shown only when the booking name is not the linked student.
  const z = stripPhones(row.zapierName ?? '');
  const linked = row.studentName || '';
  const match = !!z && !!linked && norm(z).startsWith(norm(linked));
  if (!z || match) return null;
  return (
    <div class="av__booked">
      <span class="av__booked-label">Booked as:</span> {z}
      <span class="av__booked-note"> · linked student is “{linked || 'none'}”. If that is wrong, use Change student.</span>
    </div>
  );
}

/** Remove phone numbers (and the empty brackets / commas they leave) from free text. */
export function stripPhones(s: string): string {
  return s
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '')
    .replace(/\+?1?[\s.-]?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g, '')
    .replace(/(,\s*)+\)/g, ')')
    .replace(/\(\s*\)/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([,)])/g, '$1')
    .trim()
    .replace(/,$/, '');
}

/** v1.7.8: this student has more than one row for this class and date. */
function DuplicateFlag({ row }: { row: RosterRow }) {
  const dups = duplicateRowsOf(row, rows.value);
  if (!dups.length) return null;
  return (
    <div class="av__dup-flag">
      <b>Duplicate rows:</b> {row.studentName} has {dups.length + 1} attendance rows for this class on this date. The roster shows one card. Fix
      the extra rows in Airtable (nothing was deleted).
    </div>
  );
}

// ---------------- gear: Coach view ----------------

export type CoachPanel = 'membership' | 'notes' | 'details' | 'student' | 'purchase';
const PANEL_LABEL: Record<CoachPanel, string> = { membership: 'Membership', notes: 'Coach Notes', details: 'Details', student: "Students' View", purchase: 'Purchase' };

/**
 * t292 (Gabe t292u): the attendance-type pills are real buttons. Main row: Regular, Make-up, Trial, Drop-in, Assisting,
 * Coaching; More opens Junior assistant, Assistant, Coaching staff, New to class, Observing, See coach note, Parent
 * enrollment. A tap opens a confirm line; the change needs a fresh coach PIN + the personal coach PIN (state/detailEdit.ts).
 * With the server flag off (MIMA_DETAIL_EDIT, off by default), or on a future / locked class, they stay greyed.
 */
const MAIN_PILL_LABEL: Record<string, string> = { 'Make Up': 'Make-up', 'Drop In': 'Drop-in', Coach: 'Coaching' };
const MORE_PILL_LABEL: Record<string, string> = { 'New To Class': 'New to class', 'See Coach Note': 'See coach note' };
const pillLabel = (d: string) => MAIN_PILL_LABEL[d] ?? MORE_PILL_LABEL[d] ?? chipLabel(d);

export function TypePills({ row, name }: { row: RosterRow; name: string }) {
  const detail = row.attendanceDetail || 'Regular';
  const [more, setMore] = useState(COACH_VIEW_MORE_DETAILS.includes(detail));
  useEffect(() => {
    void probeDetailEdit();
  }, []);
  const enabled = detailEditEnabled.value === true;
  const lockWhy = detailLockReason(row);
  const busy = detailSaving.value === row.id;
  const live = enabled && !lockWhy && !busy;
  const badge = cardBadge(row);
  const known = DETAIL_EDIT_OPTIONS.includes(detail);
  const pill = (d: string) =>
    d === detail ? (
      <span key={d} class="chip chip--on" aria-current="true">
        {pillLabel(d)}
      </span>
    ) : live ? (
      <button key={d} type="button" class="chip chip--pick" onClick={() => askDetailChange(row, d, name)}>
        {pillLabel(d)}
      </button>
    ) : (
      <DisabledButton key={d} class="chip">
        {pillLabel(d)}
      </DisabledButton>
    );
  return (
    <div class="cv-types">
      <div class="cv-chips" role="group" aria-label="Attendance type">
        {!known && <span class="chip chip--on">{badge?.label ?? detail}</span>}
        {COACH_VIEW_MAIN_DETAILS.map(pill)}
        <button type="button" class={`chip chip--more ${more ? 'chip--more-open' : ''}`} aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Less' : 'More'}
        </button>
      </div>
      {more && (
        <div class="cv-chips cv-chips--more" role="group" aria-label="More attendance types">
          {COACH_VIEW_MORE_DETAILS.map(pill)}
        </div>
      )}
      {enabled && lockWhy && <div class="cv-types__why">{lockWhy} The type can't be changed here.</div>}
      {detailEditEnabled.value === false && <div class="cv-types__why">Changing the type from the iPad isn't turned on yet.</div>}
    </div>
  );
}

/** t292: "Change Becca to Junior assistant for today?" [Change] [Cancel]. */
export function DetailChangeConfirm() {
  const c = detailChange.value;
  if (!c) return null;
  const row = rowById(c.rowId);
  const when = row && modeOf(row.date) === 'today' ? 'for today' : row ? `for ${formatMonthDay(row.date)}` : '';
  return (
    <>
      <div class="scrim scrim--strong" style={{ zIndex: 80 }} onClick={cancelDetailChange} />
      <div class="unlock-choice detail-confirm" style={{ zIndex: 81 }} role="dialog" aria-modal="true" aria-labelledby="detail-confirm-title">
        <h2 id="detail-confirm-title">
          Change {row?.prefers || row?.firstName || c.name.split(' ')[0]} to {pillLabel(c.detail)} {when}?
        </h2>
        <p class="unlock-choice__lede">Only this class's attendance type changes. It needs the coach PIN and your personal PIN.</p>
        <div class="unlock-choice__buttons unlock-choice__buttons--confirm">
          <button type="button" class="unlock-choice__btn detail-confirm__go" onClick={() => void confirmDetailChange()}>
            Change
          </button>
        </div>
        <button type="button" class="unlock-choice__cancel" onClick={cancelDetailChange}>
          Cancel
        </button>
      </div>
    </>
  );
}

/** t292: "Suggest as regular class / recurring assistant / recurring coach" (files for Admin; never enrolls). */
export function SuggestAsButton({ row, name }: { row: RosterRow; name: string }) {
  const b = row.studentId ? suggestButtonFor(row) : null;
  if (!b) return <span class="ess-btn cv-suggest cv-suggest--none" aria-hidden="true" />;
  if (b.done) {
    return (
      <button type="button" class="ess-btn cv-suggest cv-suggest--done" disabled>
        Suggested ✓
      </button>
    );
  }
  const sending = suggestSending.value === b.key;
  return (
    <button type="button" class="ess-btn cv-suggest" disabled={sending} onClick={() => void fileCoachSuggestion(row, classLabel(row), name)}>
      {sending ? 'Sending…' : b.label}
    </button>
  );
}

/** The status-dependent button (f): follows the row's mark live; greyed in v1.7.4. Not marked: the space is kept. */
export function WhyButtonSlot({ row }: { row: RosterRow }) {
  const which = whyButtonFor(markOf(row));
  if (!which) return <span class="ess-btn cv-why cv-why--none" aria-hidden="true" />;
  // v1.8.0: live. Each tap files a proposed text (one per guardian) in Messages; nothing is sent from here.
  const kind = which;
  return (
    <button type="button" class={`ess-btn cv-why cv-why--${which}`} key={which} onClick={() => void proposeFor(kind, row, classLabel(row))}>
      {whyButtonLabel(which)}
    </button>
  );
}

/** v1.8.0 (Gabe, 17 Nov 2026): top of Coach view, trials only, ticked by default. Kept on this iPad. */
export function InviteToJoin({ row }: { row: RosterRow }) {
  if (!isTrial(row.attendanceDetail)) return null;
  const on = inviteTicked(row.id);
  return (
    <label class={`cv-invite ${on ? 'is-on' : ''}`}>
      <input type="checkbox" checked={on} onChange={(e) => setInviteTicked(row.id, (e.target as HTMLInputElement).checked)} />
      <span>
        <b>Invite to join class</b>
        <small>{on ? 'A follow-up text to the family is proposed when this class is marked complete (if Present).' : 'No follow-up text.'}</small>
      </span>
    </label>
  );
}


function Fact({ label, children }: { label: string; children: ComponentChildren }) {
  return (
    <div class="fact">
      <div class="fact__label">{label}</div>
      <div class="fact__value">{children}</div>
    </div>
  );
}

/** Gear: Coach view (the coach PIN was asked before this opened). */
export function AttendanceCoachView({ rowId }: { rowId: string }) {
  const row = rowById(rowId);
  const [panel, setPanel] = useState<CoachPanel>('details');
  const key = detailKey(rowId, row?.studentId);
  const { data, status, message, refresh } = useViewData<CoachDetail>('coach', key, () => { prefer(`/api/attendance/${encodeURIComponent(rowId)}/`); return loadCoachDetail(rowId); });
  const onPlaceholder = isPlaceholderRow(row);
  useEffect(() => {
    if (onPlaceholder) void probeConvert(rowId);
  }, [onPlaceholder, rowId]);
  const dialogRef = useRef<HTMLDivElement>(null);
  useEscapeCloses(dialogRef); // v1.14.103 (item 16)
  if (!row) return null;
  const name = displayName(row.studentName, row.role);
  const mark = markOf(row);
  // v1.14.24 (found by real taps): the roster's lock applies here too (past dates locked unless unlocked in the last 5 minutes);
  // a planned date can be changed by a coach after "Are you sure?" (Gabe 21 Nov 9:09 PM)
  const locked = classLocked(row.date, row.classId);
  const tappable = !locked;
  const dayMode = modeOf(row.date);
  const rank = splitRankText(row.rank);
  const detail = row.attendanceDetail || 'Regular';
  const local = row.studentId ? localPhotos.value.get(row.studentId) : null;
  const loading = status === 'loading';
  const photo = (
    <>
      <PhotoImg photos={row.photos} localUrl={local} name={name} mark={mark} />
      <PhotoMarks mark={mark} />
    </>
  );

  return (
    <div class="modal-wrap scrim--dim cv-wrap" onClick={close}>
      <div ref={dialogRef} class={`cv cv--coach ${panel === 'student' ? 'cv--tab-student' : ''}`} role="dialog" aria-modal="true" aria-label="Student details, Coach mode" onClick={(e) => e.stopPropagation()}>
        <ViewHeader title="Student details" row={row} onBack={close} backLabel="Back to roster" extra={<DetailsModePill coach row={row} />} />
        <div class="cv__body">
          {(status === 'offline' || status === 'error') && (
            <div class="offline-note">
              {message}{' '}
              <button type="button" class="btn btn--sm" onClick={() => void refresh()}>
                Try again
              </button>
            </div>
          )}

          <InviteToJoin row={row} />
          <section class="cv-card cv-top">
            <div class="cv-top__picwrap">
              {/* v1.14.70: the star at the photo's top left (StarMenu.tsx; MIMA_STAR_MENU), outside .cv-top__pic, which clips. */}
              <StarMenu row={row} name={name} where="details" slot="coach" />
              <div class={`cv-top__pic is-${mark}`}>
                {tappable ? (
                  <button
                    type="button"
                    class={`cv-top__photo ${photoMarkClass(mark)} is-${mark}`}
                    onClick={() => void togglePresent(row.id)}
                    aria-pressed={mark === 'present'}
                    aria-label={`${name}. ${MARK_LABEL[mark]}. Tap to mark ${MARK_LABEL[nextMark(mark)]}.`}
                  >
                    {photo}
                  </button>
                ) : (
                  <div class={`cv-top__photo ${photoMarkClass(mark)} is-${mark}`} aria-label={`${name}. ${MARK_LABEL[mark]}.`}>
                    {photo}
                  </div>
                )}
                <BeltBar rank={row.rank} class="card__belt" />
                {/* v1.8.2: Take photo -> iPad camera -> crop -> saved as this person's profile photo. */}
                {/* t269u: the same photo menu as Student mode (Crop this photo / Take a new photo). */}
                {row.studentId && <PhotoMenu row={row} name={name} pinFirst={!coachModeOn.value} />}
              </div>
              <div class={`cv-top__mark av__mark--${mark}`}>
                {tappable ? (
                  dayMode === 'today' ? `Today: ${MARK_LABEL[mark]} · tap the photo to change` : `${MARK_LABEL[mark]} · tap the photo to change (it asks first)`
                ) : (
                  <>
                    <LockIcon size={13} /> {MARK_LABEL[mark]} · locked{dayMode === 'past' ? ' · Coach unlock on the roster' : ''}
                  </>
                )}
              </div>
            </div>

            <div class="cv-top__who">
              <h2 class="cv-top__name">{nameWithAge(name, row.age)}</h2>
              <TypePills row={row} name={name} />
              {tenureStartFor(row, data?.startedAttending) && <div class="card__tenure"><AttendingFor start={tenureStartFor(row, data?.startedAttending)!} /></div>}
              <div class="cv-top__rank">
                {rank ? `${rank.headline}${rank.sub ? ` · ${rank.sub}` : ''}` : 'No rank yet'}
              </div>
              <div class="cv-top__rates">
                <RateDuo data={data} loading={loading} className={classLabel(row)} row={row} />
                <div class="cv-top__actions">
                  <WhyButtonSlot row={row} />
                  {row.role === 'student' && <MotdButton row={row} />}
                  <SuggestAsButton row={row} name={name} />
                  {/* v1.14.72 (CALAHR): in Coach Mode too, without opening the Students' View tab */}
                  <ShareContactButton row={row} name={name} guardians={data?.guardians} disabled={!data || loading} compact />
                </div>
              </div>
            </div>

            <div class="cv-top__guardians">
              <GuardianContactCards row={row} data={data} loading={loading} classLabel={classLabel(row)} />
            </div>
          </section>

          <section class="cv-card cv-split">
            <nav class="cv-nav" aria-label="Coach view sections">
              {(['membership', 'notes', 'details', 'student'] as CoachPanel[]).map((id) => (
                <button key={id} type="button" class={`cv-nav__item ${panel === id ? 'cv-nav__item--on' : ''}`} aria-current={panel === id ? 'page' : undefined} onClick={() => setPanel(id)}>
                  {PANEL_LABEL[id]}
                </button>
              ))}
              <span class="cv-nav__spacer" />
              {purchaseButtonOn.value && (
                <button type="button" class={`cv-nav__item ${panel === 'purchase' ? 'cv-nav__item--on' : ''}`} aria-current={panel === 'purchase' ? 'page' : undefined} onClick={() => setPanel('purchase')}>
                  {PANEL_LABEL.purchase}
                </button>
              )}
            </nav>

            <div class="cv-pane" role="region" aria-label={PANEL_LABEL[panel]}>
              <h3 class="cv-pane__title">{PANEL_LABEL[panel]}</h3>

              {panel === 'membership' && (
                <div class="cv-panel">
                  <Disabled class="cv-membership" label="Membership (coming soon)">
                    <div class="section-label">Membership</div>
                    <div class="cv-membership__plan">—</div>
                    <div>Starts —</div>
                    <div>— /mo · Next bill —</div>
                    <div>Covers —</div>
                  </Disabled>
                  <div class="section-label">{row.firstName || name.split(' ')[0]}'s enrollments</div>
                  <MyClasses data={data} loading={loading} />
                </div>
              )}

              {/* v1.12.x (Gabe t266u): Coach Notes save now (CoachNotesPanel.tsx). */}
              {panel === 'notes' && <CoachNotesPanel row={row} />}

              {panel === 'details' && (
                <div class="cv-panel">
                  <div class="cv-facts">
                    <Fact label="Class">{classLabel(row)}</Fact>
                    <Fact label="Date">{formatShortDayYear(row.date)}</Fact>
                    <Fact label="Attendance type">{detail}</Fact>
                    <Fact label="Membership">{tenureStartFor(row, data?.startedAttending) ? <AttendingFor start={tenureStartFor(row, data?.startedAttending)!} /> : loading ? <span class="skel skel--line" aria-busy="true" /> : <Placeholder text="—" />}</Fact>
                  </div>
                  <DuplicateFlag row={row} />
                  <ZapierName row={row} />
                  <div class="cv-detail-actions">
                    {/* v1.14.24: a locked class can't be changed from here either (Coach unlock on the roster first) */}
                    <button type="button" class="ess-btn ess-btn--change" disabled={locked} title={locked ? 'Locked: Coach unlock on the roster first' : undefined} onClick={() => openChangeStudent(row.id)}>
                      <PersonIcon size={16} /> Change student
                    </button>
                    <button type="button" class="ess-btn ess-btn--hide" disabled={locked} title={locked ? 'Locked: Coach unlock on the roster first' : undefined} onClick={() => (hideConfirm.value = { rowId: row.id, name })}>
                      <EyeOffIcon size={16} /> Hide from roster
                    </button>
                    {/* t282u: ranked existing students for the booked name (read only); linking needs the coach PIN. */}
                    {isPlaceholderRow(row) && (
                      <button type="button" class="ess-btn ess-btn--resolve" onClick={() => void openResolve(row.id)}>
                        <PersonIcon size={16} /> Find the booked student
                      </button>
                    )}
                    {isPlaceholderRow(row) &&
                      (convertEnabled.value === true ? (
                        <button type="button" class="ess-btn ess-btn--convert" onClick={() => void openConvert(row.id)}>
                          <PlusIcon size={16} /> New student from this booking
                        </button>
                      ) : (
                        <DisabledButton class="ess-btn ess-btn--convert" hint>
                          <PlusIcon size={16} /> New student from this booking
                        </DisabledButton>
                      ))}
                    <DisabledButton class="ess-btn">Created by Mistake</DisabledButton>
                  </div>
                </div>
              )}

              {panel === 'student' && (
                <div class="cv-panel">
                  <StudentsViewBody row={row} data={data} loading={loading} purchase={purchaseButtonOn.value} />
                </div>
              )}

              {panel === 'purchase' && purchaseButtonOn.value && (
                <div class="cv-panel cv-purchase">
                  <p class="cv-purchase__hint">{/* v1.14.72: only what can be sold now (T-shirts and belts are pending Gabe) */}{purchaseHint()} Pick an item, set a discount, then confirm with your PIN.</p>
                  <button type="button" class="btn btn--dark" onClick={() => openStorePicker(name, { studentId: row.studentId, rowId: row.id, classLabel: classLabel(row), date: row.date })}>
                    Open Purchase
                  </button>
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

/** Confirm before hiding (shared by both builds). */
export function HideConfirmSheet() {
  const h = hideConfirm.value;
  if (!h) return null;
  const cancel = () => (hideConfirm.value = null);
  const yes = async () => {
    hideConfirm.value = null;
    await hideRowFromRoster(h.rowId);
  };
  return (
    <>
      <div class="scrim scrim--strong" style={{ zIndex: 80 }} onClick={cancel} />
      <div class="unlock-choice" style={{ zIndex: 81 }} role="dialog" aria-modal="true" aria-labelledby="hide-confirm-title">
        <h2 id="hide-confirm-title">Hide {h.name} from this roster?</h2>
        <p class="unlock-choice__lede">
          The row stops showing on the iPad. Nothing is deleted: in Airtable its attendance type becomes “Hidden by Coach” (a hidden
          status), and it can be changed back there.
        </p>
        <div class="unlock-choice__buttons unlock-choice__buttons--confirm">
          <button class="unlock-choice__btn unlock-choice__btn--hide" onClick={() => void yes()}>
            <EyeOffIcon size={26} /> Hide row
          </button>
        </div>
        <button class="unlock-choice__cancel" onClick={cancel}>
          Cancel
        </button>
      </div>
    </>
  );
}
