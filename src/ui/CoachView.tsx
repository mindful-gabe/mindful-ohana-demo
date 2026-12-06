import { WHY_PRESENT_LABEL } from '../domain/whyPresent';
import { startWhyPresentSearch } from '../state/inbox';
import { hideConfirm } from '../state/store';
import { EyeOffIcon } from './icons';
import { PausedChip } from './PausedChip';
import { SharedWithYou } from './SharedWithYou';
/** Coach view (v1.4.6): essentials card + Settings-style sidebar. */
import { useEffect, useRef, useState } from 'preact/hooks';
import { api, TEST_MODE, type CoachDetail, type Guardian } from '../api';
import { COACH_VIEW_MAIN_DETAILS, COACH_VIEW_MORE_DETAILS, isRegular } from '../domain/attendanceDetail';
import {
  ATTENDANCE_RATE_INFO,
  formatDualRate,
  formatEnrollmentRateLine,
  formatMakeupBadge,
  formatPercentOrDash,
  isCurrentlyPaused,
  isLowAttendance,
  thisClassRate,
  visiblePauseRanges,
} from '../domain/attendanceRate';
import { splitRankText } from '../domain/belt';
import { CHECK_IN_OPTION, FREQUENT_COACH_NOTES, MORE_COACH_NOTES, coachNoteLabel } from '../domain/coachNotes';
import { formatShortDay, formatShortDayYear, todayInStudioTz } from '../domain/dates';
import { formatPhone } from '../domain/names';
import { displayName } from '../domain/roles';
import { STORE_CATEGORIES, formatUsd, itemsInCategory } from '../domain/storeCatalog';
import { planGuardianContact, testModeContactMessage } from '../lib/guardianContact';
import { tryOpenScheme } from '../lib/quo';
import {
  beginPhotoCrop,
  ensureCanEdit,
  fieldOverlay,
  hasPermission,
  linkFallback,
  modeOf,
  localPhotos,
  openPurchaseSheet,
  rowById,
  sendCoachNote,
  setField,
  showToast,
  suggestEnrollment,
  classes as rosterClasses,
  togglePresent,
} from '../state/store';
import { MARK_LABEL, markOf, nextMark } from '../domain/attendanceMark';
import { formatClassDateLine } from '../domain/attendanceRate';
import { PhotoMarks, photoMarkClass } from './PhotoMarks';
import { queue } from '../sync/syncEngine';
import type { FieldName } from '../sync/queue';
import { CameraIcon, MessageIcon, PhoneIcon } from './icons';
import { BeltBar } from './BeltBar';
import { coachCache, DetailTop, MissingRow, useDetail } from './DetailViews';
import { PhotoImg } from './Photo';
import { subtitleFor } from './StudentCard';
import { StudentSection } from './StudentSection';
import { purchaseButtonOn } from '../state/purchaseGate';
import { MembershipPane, MembershipPopup, useMembership } from './MembershipViews';
import { v15 } from '../config/v15';
import { CHECK_IN_WHY_ABSENT_LABEL, checkInDraftText, isAbsentRecord, trialInviteDraftText } from '../domain/checkInAndInvite';
import { classKey, classStartMs } from '../domain/rosterModes';
import { clock } from '../lib/clock';
import { addDraft, confirmCard, openReview } from '../state/inbox';
import { canOpenCoachView, classLocked, enterCoachMode, lockedClassKeys, modeNow } from '../state/rosterMode';
import { route } from '../state/store';

export type CoachSectionId = 'membership' | 'attendance' | 'enrollments' | 'notes' | 'purchase' | 'pause' | 'details' | 'student';

const SECTION_LABEL: Record<CoachSectionId, string> = {
  membership: 'Membership',
  attendance: 'Attendance',
  enrollments: 'Enrollments',
  notes: 'Coach Notes',
  purchase: 'Purchase',
  pause: 'Pause',
  details: 'Details',
  student: "Students' View",
};

function useSavedText(rowId: string, field: FieldName, serverValue: string | undefined, editable: boolean) {
  const pending = fieldOverlay.value.get(rowId)?.[field];
  const [value, setValue] = useState<string>(pending ?? serverValue ?? '');
  const valueRef = useRef(value);
  valueRef.current = value;
  const dirty = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!dirty.current && pending === undefined && serverValue !== undefined) setValue(serverValue);
  }, [serverValue]);

  const flush = (v: string) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || !editable) return;
    dirty.current = false;
    void setField(rowId, field, v);
  };
  const onInput = (v: string) => {
    setValue(v);
    dirty.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(v), 1500);
  };
  useEffect(() => () => flush(valueRef.current), []);

  const inQueue = queue.value.some((e) => e.key === `field:${rowId}:${field}`);
  const state = dirty.current ? 'Editing…' : inQueue ? 'Saving…' : pending === undefined && serverValue !== undefined ? 'Saved' : '';
  return { value, onInput, onBlur: () => flush(valueRef.current), state };
}

function GuardianCard({ g }: { g: Guardian }) {
  const phone = g.phone ?? '';
  const open = (kind: 'call' | 'text') => {
    const plan = planGuardianContact(kind, g, TEST_MODE);
    if (plan.ok === false && plan.reason === 'no-phone') return showToast('No usable phone number on file.', 'warn');
    if (plan.ok === false && plan.reason === 'test-mode') return showToast(testModeContactMessage(plan.kind, plan.name));
    if (plan.ok) tryOpenScheme(plan.url, () => (linkFallback.value = { kind: plan.kind, name: plan.name, phone: plan.phone, tried: plan.url }));
  };
  return (
    <div class="guardian guardian--compact">
      <div>
        <span class="guardian__name">{g.name}</span>
        {g.relationship && <span class="guardian__rel">{g.relationship}</span>}
      </div>
      <div class="guardian__phone">
        <PhoneIcon size={12} /> {phone ? formatPhone(phone) : 'No phone on file'}
      </div>
      <div class="guardian__btns">
        <button class="guardian__btn guardian__btn--call" disabled={!phone} onClick={() => open('call')}>
          <PhoneIcon size={12} /> Call
        </button>
        <button class="guardian__btn guardian__btn--text" disabled={!phone} onClick={() => open('text')}>
          <MessageIcon size={13} /> Text
        </button>
      </div>
    </div>
  );
}

function statusTone(status: string | undefined): 'alert' | 'calm' {
  return status && /cancelling soon|switching soon|paused/i.test(status) ? 'alert' : 'calm';
}

function Fact({ label, value, wide, low }: { label: string; value: string | null | undefined; wide?: boolean; low?: boolean }) {
  if (!value) return null;
  return (
    <div class={`fact ${low ? 'low' : ''}`} style={wide ? { gridColumn: 'span 2' } : undefined}>
      <div class="fact__label">{label}</div>
      <div class="fact__value">{value}</div>
    </div>
  );
}

function RatePair({
  thisRate,
  overall,
  infoOpen,
  onToggleInfo,
}: {
  thisRate: ReturnType<typeof thisClassRate>;
  overall: CoachDetail['overallAttendance'] | null;
  infoOpen: boolean;
  onToggleInfo: () => void;
}) {
  const thisLow = isLowAttendance(thisRate?.percent, thisRate?.possible);
  const allLow = isLowAttendance(overall?.percent, overall?.possible);
  return (
    <div class="rate-pair">
      <div class="rate-pair__nums" aria-label={`${formatDualRate(thisRate, overall)}. this class / all classes`}>
        <span class={thisLow ? 'rate--low' : undefined}>{formatPercentOrDash(thisRate)}</span>
        <span class="rate-pair__slash"> / </span>
        <span class={allLow ? 'rate--low' : undefined}>{formatPercentOrDash(overall)}</span>
      </div>
      <div class="rate-pair__labels">
        <span>this class / all classes</span>
        <button
          type="button"
          class={`info-btn ${infoOpen ? 'info-btn--on' : ''}`}
          aria-label="About these attendance percentages"
          aria-expanded={infoOpen}
          onClick={onToggleInfo}
        >
          i
        </button>
      </div>
      {infoOpen && <p class="rate-pair__info">{ATTENDANCE_RATE_INFO}</p>}
    </div>
  );
}

/** "Sun 4pm Samurai Squad · Nov 15" for the Coach view top right (#42). */
function classLineFor(row: { date: string; classId: string }): string | null {
  const c = rosterClasses.value.find((x) => x.id === row.classId);
  return c ? formatClassDateLine(row.date, c.label) : null;
}

export function CoachView({ rowId }: { rowId: string }) {
  const row = rowById(rowId);
  const { data, offline, error, refresh } = useDetail(rowId, (id) => api.getCoachDetail(id), coachCache);
  const [moreDetail, setMoreDetail] = useState(false);
  const [moreNotes, setMoreNotes] = useState(false);
  const [lastNote, setLastNote] = useState<string | null>(null);
  const [infoOpen, setInfoOpen] = useState(false);
  const [section, setSection] = useState<CoachSectionId>(v15.features.membership ? 'membership' : 'attendance');
  const [membershipOpen, setMembershipOpen] = useState(false);
  const [suggestOpen, setSuggestOpen] = useState(false);
  const membership = useMembership(rowId);
  const [showPauseDates, setShowPauseDates] = useState(false);
  const [mobilePane, setMobilePane] = useState<'list' | 'detail'>('list');
  const fileRef = useRef<HTMLInputElement>(null);

  const rowNow = rowById(rowId);
  const mode = rowNow ? modeOf(rowNow.date) : 'today';
  // v1.14.24: a locked class (past dates unless unlocked in the last 5 minutes) is not editable here either
  const editable = (mode === 'today' || (mode === 'past' && hasPermission('editPastAttendance'))) && !(rowNow && classLocked(rowNow.date, rowNow.classId));
  const notes = useSavedText(rowId, 'inClassCoachNotes', data?.inClassCoachNotes, editable);
  const enrollNotes = useSavedText(rowId, 'notesAboutEnrollment', data?.notesAboutEnrollment, editable);

  if (!row) return <MissingRow />;
  // v1.5.0-dev: Coach view only in Coach mode on today's roster.
  if (!canOpenCoachView()) return <NeedsCoachMode />;
  const name = displayName(row.studentName, row.role);
  const sub = subtitleFor(row);
  const rank = splitRankText(row.rank);
  const detailValue = row.attendanceDetail ?? 'Regular';
  const detailChips = COACH_VIEW_MAIN_DETAILS.includes(detailValue as never)
    ? [...COACH_VIEW_MAIN_DETAILS]
    : [...COACH_VIEW_MAIN_DETAILS, detailValue];

  const pickNote = async (opt: string) => {
    if (await sendCoachNote(rowId, opt)) {
      setLastNote(opt);
      showToast(`“${opt}” sent. Coach Notes update in a few seconds.`);
      setTimeout(() => void refresh(), 3800);
    }
  };

  const status = data?.enrollment?.status;
  const tone = statusTone(status);
  const today = todayInStudioTz();
  const onPause = isCurrentlyPaused(today, {
    pauses: data?.pauses,
    pauseEndDate: data?.pauseEndDate,
    status,
  });
  const thisRate = data ? thisClassRate(data.enrollments, row.classId) : null;
  const sections: CoachSectionId[] = (
    onPause
      ? (['membership', 'attendance', 'enrollments', 'notes', 'purchase', 'pause', 'details', 'student'] as CoachSectionId[])
      : (['membership', 'attendance', 'enrollments', 'notes', 'purchase', 'details', 'student'] as CoachSectionId[])
  ).filter((s) => s !== 'membership' || v15.features.membership) // v1.5.1-dev: Membership behind a flag (default off)
    .filter((s) => s !== 'purchase' || purchaseButtonOn.value); // v1.14.40: Purchase only when purchasing is on

  // v1.5.0-dev: Check in on Student (why absent?) only when this class record is Absent.
  void modeNow.value; // re-render as the clock ticks (absent rule may depend on class start)
  const absent = isAbsentRecord({
    present: row.present,
    absent: row.absent,
    classStarted: clock.now() >= classStartMs(row.date, data?.className || row.classId),
    locked: lockedClassKeys.value.has(classKey(row.date, row.classId)),
    isPast: row.date < today,
  });
  const primaryGuardian = data?.guardians[0]?.name ?? null;
  const classLabel = data?.className ?? '';
  const startCheckIn = () => {
    if (!absent || !v15.checkInCreatesDraft) return;
    const id = addDraft({
      kind: 'check-in',
      studentName: name,
      classLabel,
      date: row.date,
      guardianName: primaryGuardian,
      rowId: row.id,
      studentId: row.studentId,
      draftText: checkInDraftText({ parentName: primaryGuardian, studentName: row.prefers || row.firstName || name }),
    });
    openReview(id); // §11.3: show the draft right away; Approve never sends in TEST
  };
  const suggestDisabled = isRegular(detailValue) || !row.studentId || mode === 'future';
  const pickSuggestion = (detail: string, label: string) => {
    setSuggestOpen(false);
    suggestEnrollment({
      classId: row.classId,
      date: row.date,
      proposedDetail: detail,
      studentId: row.studentId,
      newStudent: null,
      source: 'coach-view',
      notes: `Suggested from Coach view as ${label} on ${row.date}.`,
    });
    if (detail === 'Trial' && v15.trialCreatesInviteDraft) {
      addDraft({
        kind: 'trial-invite',
        title: 'Invite to Join Class: ready for approval',
        studentName: name,
        classLabel,
        date: row.date,
        guardianName: primaryGuardian,
        rowId: row.id,
        studentId: row.studentId,
        draftText: trialInviteDraftText({ parentName: primaryGuardian, studentName: row.prefers || row.firstName || name, classLabel }),
      });
      confirmCard.value = {
        title: 'Suggested for admin review.',
        body: 'No enrollment was created. An “Invite to Join Class” text draft is waiting in the approval queue (bell). Nothing was sent.',
      };
    }
  };

  const openSection = (id: CoachSectionId) => {
    setSection(id);
    setMobilePane('detail');
  };

  return (
    <div class="detail">
      <DetailTop title="Coach view" name={name} date={row.date} classLine={classLineFor(row)} />
      <div class={`detail__panel coach-shell ${mobilePane === 'detail' ? 'coach-shell--pane' : 'coach-shell--list'}`}>
        <div class="essentials">
          <div class="essentials__left">
            <div class={`essentials__pic is-${markOf(row)} ${markOf(row) === 'present' ? 'is-present' : ''}`}>
              {/* v1.5.2-dev (#34/#35): the photo taps through Present -> Absent -> blank, like the roster card. */}
              <button
                type="button"
                class={`essentials__photo ${photoMarkClass(markOf(row))} ${markOf(row) === 'present' ? 'is-present' : ''} ${markOf(row) === 'absent' ? 'is-absent' : ''}`}
                onClick={() => void togglePresent(row.id)}
                aria-pressed={markOf(row) === 'present'}
                aria-label={`${name}. ${MARK_LABEL[markOf(row)]}. Tap to mark ${MARK_LABEL[nextMark(markOf(row))]}.`}
              >
                <PhotoImg photos={row.photos} localUrl={row.studentId ? localPhotos.value.get(row.studentId) : null} name={name} mark={markOf(row)} />
                <PhotoMarks mark={markOf(row)} />
              </button>
              <BeltBar rank={row.rank} class="card__belt" />
              <button type="button" class="essentials__cam" onClick={() => fileRef.current?.click()} aria-label="Add photo">
                <CameraIcon size={14} />
              </button>
            </div>
            <div class="essentials__who">
              <h2 class="essentials__name">{name}</h2>
              <PausedChip row={row} data={data} />
              {sub && <div class="essentials__sub">{sub}</div>}
              <div class="essentials__rank">{rank?.headline ?? 'No rank yet'}{rank?.sub ? ` · ${rank.sub}` : ''}</div>
              <div class="essentials__rates">
                <RatePair thisRate={thisRate} overall={data?.overallAttendance ?? null} infoOpen={infoOpen} onToggleInfo={() => setInfoOpen((v) => !v)} />
                <div class="essentials__actions">
                  {v15.features.checkInWhyAbsent && (<button
                    type="button"
                    class="ess-btn"
                    disabled={!absent || mode === 'future'}
                    title={absent ? 'Draft a check-in text for the approval queue' : 'Only when this class record is Absent'}
                    onClick={startCheckIn}
                  >
                    {CHECK_IN_WHY_ABSENT_LABEL}
                  </button>)}
                  {/* v1.6.0 (Gabe, 16 Nov): Why Present? next to Why Absent. TEST search (mock) + draft; never sends. */}
                  <button
                    type="button"
                    class="ess-btn"
                    disabled={markOf(row) !== 'present' || mode === 'future'}
                    title={markOf(row) === 'present' ? 'Search texts and email, then draft a make-up booking reminder' : 'Only when this class record is Present'}
                    onClick={() =>
                      startWhyPresentSearch(
                        { studentName: row.prefers || row.firstName || name, guardianName: primaryGuardian, classLabel, date: row.date, studentId: row.studentId },
                        { connected: true, guardianName: primaryGuardian, rowId: row.id },
                      )
                    }
                  >
                    {WHY_PRESENT_LABEL}
                  </button>
                  <button type="button" class="ess-btn ess-btn--hide" onClick={() => (hideConfirm.value = { rowId: row.id, name })}>
                    <EyeOffIcon size={16} /> Hide from roster
                  </button>
                  {v15.features.suggestAsEnrollment && (<div class="suggest-wrap">
                    <button
                      type="button"
                      class="ess-btn"
                      disabled={suggestDisabled}
                      aria-haspopup="menu"
                      aria-expanded={suggestOpen}
                      onClick={() => setSuggestOpen((v) => !v)}
                    >
                      Suggest as Enrollment
                    </button>
                    {suggestOpen && (
                      <div class="suggest-menu" role="menu" aria-label="Suggest as Enrollment">
                        {v15.suggestOptions.map((o) => (
                          <button key={o.detail} type="button" role="menuitem" class="suggest-menu__item" onClick={() => pickSuggestion(o.detail, o.label)}>
                            {o.label}
                            {o.detail === 'Trial' && v15.trialCreatesInviteDraft && <small>+ Invite to Join Class draft</small>}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>)}
                </div>
              </div>
              {status && tone === 'alert' && (
                <div class="status-box">
                  <div class="status-box__value">
                    {status.replace(/^Enrolled! - /, '')}
                    {data?.enrollment?.lastDayOfClass ? ` · last day ${formatShortDayYear(data.enrollment.lastDayOfClass)}` : ''}
                  </div>
                </div>
              )}
            </div>
          </div>
          <div class="essentials__guardians">
            {data ? (
              data.guardians.length ? (
                data.guardians.map((g, i) => <GuardianCard key={g.id ?? i} g={g} />)
              ) : (
                <div class="no-guardians">No guardians linked.</div>
              )
            ) : (
              <div class="no-guardians">{offline ? 'Guardians load when online.' : 'Loading…'}</div>
            )}
          </div>
        </div>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          class="sr-only"
          onChange={(e) => {
            const f = (e.currentTarget as HTMLInputElement).files?.[0];
            if (f) beginPhotoCrop(row, f);
          }}
        />

        {(mode === 'future' || (mode === 'past' && !editable) || offline || error) && (
          <div class="coach-banners">
            {mode === 'future' && <div class="lock-banner">Planned roster for {formatShortDay(row.date)}. A coach can change a mark (it asks first).</div>}
            {mode === 'past' && !editable && (
              <div class="lock-banner">
                Past date ({formatShortDay(row.date)}). Viewing is fine; changes need the coach PIN.
                <button class="btn btn--dark btn--sm" onClick={() => void ensureCanEdit(row.date)}>
                  Enter coach PIN
                </button>
              </div>
            )}
            {offline && <div class="offline-note">No connection. Coach details load when wifi is back; type and quick-note taps still queue.</div>}
            {error && <div class="offline-note">{error}</div>}
          </div>
        )}

        <div class="coach-split">
          <nav class="coach-nav" aria-label="Coach view sections">
            {sections.map((id) => (
              <button
                key={id}
                type="button"
                class={`coach-nav__item ${section === id ? 'coach-nav__item--on' : ''}`}
                aria-current={section === id ? 'page' : undefined}
                onClick={() => openSection(id)}
              >
                {SECTION_LABEL[id]}
              </button>
            ))}
          </nav>

          <div class="coach-pane" role="region" aria-label={SECTION_LABEL[section]}>
            <button type="button" class="coach-pane__back" onClick={() => setMobilePane('list')}>
              Sections
            </button>
            <h3 class="coach-pane__title">{SECTION_LABEL[section]}</h3>

            {section === 'membership' && (
              <MembershipPane
                detail={membership.data}
                offline={membership.offline}
                onOpenPopup={v15.features.membershipPopup ? () => setMembershipOpen(true) : undefined}
              />
            )}

            {section === 'attendance' && (
              <div class="coach-tools">
                <div class="chips">
                  {detailChips.map((d) => (
                    <button key={d} disabled={!editable} class={`chip ${detailValue === d ? 'chip--on' : ''}`} onClick={() => void setField(rowId, 'attendanceDetail', d)}>
                      {d}
                    </button>
                  ))}
                  <button class="chip" onClick={() => setMoreDetail(!moreDetail)}>
                    {moreDetail ? 'Less' : 'More'}
                  </button>
                </div>
                {moreDetail && (
                  <div class="chips" style={{ marginTop: '5px' }}>
                    {COACH_VIEW_MORE_DETAILS.filter((d) => d !== detailValue).map((d) => (
                      <button key={d} disabled={!editable} class="chip" onClick={() => void setField(rowId, 'attendanceDetail', d)}>
                        {d}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {section === 'enrollments' && (
              <div class="coach-tools">
                {status && tone === 'calm' && (
                  <div class={`status-box status-box--calm`}>
                    <div class="status-box__label">Enrollment status</div>
                    <div class="status-box__value">{status.replace(/^Enrolled! - /, '')}</div>
                  </div>
                )}
                <div class="enroll-list">
                  {data && data.enrollments.length === 0 && <div class="enroll-empty">No current classes.</div>}
                  {(data?.enrollments ?? []).map((e) => {
                    const line = formatEnrollmentRateLine(e);
                    const badge = formatMakeupBadge(e.attendanceRate.makeups);
                    const low = isLowAttendance(e.attendanceRate.percent, e.attendanceRate.possible);
                    return (
                      <div class="enroll-row" key={`${e.classId}-${e.dayOfWeek}-${e.time}`}>
                        <div class={`enroll-row__line ${low ? 'rate--low' : ''}`}>{line}</div>
                        <div class="enroll-row__tags">
                          <span class="enroll-badge">{e.enrollmentType}</span>
                          {badge && <span class="makeup-badge">{badge}</span>}
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div class="two-col">
                  <div>
                    <div class="section-label">
                      Enrollment notes <span class="savestate">{data ? enrollNotes.state : ''}</span>
                    </div>
                    <textarea
                      class="textarea textarea--short"
                      rows={1}
                      value={enrollNotes.value}
                      disabled={!data || !editable}
                      onInput={(e) => enrollNotes.onInput((e.currentTarget as HTMLTextAreaElement).value)}
                      onBlur={enrollNotes.onBlur}
                    />
                  </div>
                  {data?.enrollment?.lastDayOfClass && (
                    <div>
                      <div class="section-label">Last day of class</div>
                      <div class="readonly-box">{formatShortDayYear(data.enrollment.lastDayOfClass)}</div>
                    </div>
                  )}
                </div>
              </div>
            )}

            {section === 'notes' && (
              <div class="coach-tools">
                <div>
                  <div class="section-label">Quick coach notes</div>
                  <div class="chips">
                    {FREQUENT_COACH_NOTES.map((n) => (
                      <button key={n} disabled={!editable} class={`chip ${lastNote === n ? 'chip--on' : ''}`} onClick={() => void pickNote(n)}>
                        {coachNoteLabel(n)}
                      </button>
                    ))}
                    <button
                      class="chip chip--dashed"
                      onClick={() =>
                        showToast('“Check in on student” is a proposed option. It needs Gabe’s approval before it exists, so nothing was written.', 'warn', 5000)
                      }
                    >
                      {CHECK_IN_OPTION.name}
                    </button>
                    <button class="chip" onClick={() => setMoreNotes(!moreNotes)}>
                      {moreNotes ? 'Less' : 'More'}
                    </button>
                  </div>
                  {moreNotes && (
                    <div class="chips" style={{ marginTop: '5px' }}>
                      {MORE_COACH_NOTES.map((n) => (
                        <button key={n} disabled={!editable} class={`chip ${lastNote === n ? 'chip--on' : ''}`} onClick={() => void pickNote(n)}>
                          {n}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                {data?.adminNotesToCoach && (
                  <div>
                    <div class="section-label">Admin notes to coach</div>
                    <div class="admin-note">{data.adminNotesToCoach}</div>
                  </div>
                )}
                <div>
                  <div class="section-label">
                    Coach notes <span class="savestate">{data ? notes.state : ''}</span>
                  </div>
                  <textarea
                    class="textarea"
                    rows={3}
                    value={notes.value}
                    disabled={!data || !editable}
                    placeholder={data ? 'Type a longer note…' : 'Loads when online'}
                    onInput={(e) => notes.onInput((e.currentTarget as HTMLTextAreaElement).value)}
                    onBlur={notes.onBlur}
                  />
                </div>
              </div>
            )}

            {section === 'purchase' && (
              <PurchasePane studentId={row.studentId} studentName={name} />
            )}

            {section === 'pause' && onPause && (
              <div class="coach-tools">
                <button type="button" class="outline-btn" onClick={() => setShowPauseDates((v) => !v)}>
                  {showPauseDates ? 'Hide pause dates' : 'See Pause Start and End Dates'}
                </button>
                {showPauseDates && (
                  <div class="pause-dates">
                    {visiblePauseRanges(today, data?.pauses, data?.pauseEndDate).map((p, i) => (
                      <div class="pause-dates__row" key={`${p.start}-${p.end}-${i}`}>
                        <div class="fact">
                          <div class="fact__label">Start</div>
                          <div class="fact__value">{p.start ? formatShortDayYear(p.start) : 'Not on file'}</div>
                        </div>
                        <div class="fact">
                          <div class="fact__label">End</div>
                          <div class="fact__value">{p.end ? formatShortDayYear(p.end) : '—'}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {section === 'details' && (
              <div class="details-grid">
                <Fact label="Age" value={data?.age} />
                <Fact label="Admin review" value={data?.adminReviewStatus} />
                <Fact label="Class" value={data ? `${data.className} · ${data.attendanceDateFriendly}` : null} wide />
                <Fact label="Enrollment" value={data?.enrollment?.className ?? (data ? 'None linked' : null)} />
                <Fact label="Student details" value={data?.studentDetails} wide />
                <Fact label="Record created by" value={data?.recordCreatedBy} low />
              </div>
            )}

            {section === 'student' && (
              <div class="student-embed">
                <StudentSection row={row} data={data} offline={offline} purchase={purchaseButtonOn.value} />
                <SharedWithYou studentId={row.studentId} />
              </div>
            )}
          </div>
        </div>
      </div>
      {v15.features.membershipPopup && membershipOpen && membership.data && <MembershipPopup detail={membership.data} onClose={() => setMembershipOpen(false)} />}
    </div>
  );
}

/** v1.5.0-dev: Coach view is reachable only in Coach mode. */
function NeedsCoachMode() {
  return (
    <div class="detail">
      <div class="loading">
        <div style={{ textAlign: 'center' }}>
          <p>Coach view needs Coach mode (coach PIN).</p>
          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
            <button class="btn btn--dark" onClick={async () => { if (!(await enterCoachMode())) route.value = { name: 'roster' }; }}>
              Coach mode
            </button>
            <button class="btn" onClick={() => (route.value = { name: 'roster' })}>
              Back to roster
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function PurchasePane({ studentId, studentName }: { studentId: string | null; studentName: string }) {
  const start = () => {
    if (!studentId) {
      showToast('This row is not linked to a student record, so a purchase is not available.', 'warn');
      return;
    }
    openPurchaseSheet({ studentId, studentName });
  };
  return (
    <div class="coach-tools">
      <button type="button" class="btn btn--dark" onClick={start}>
        Purchase
      </button>
      <div class="store-preview">
        {STORE_CATEGORIES.map((g) => {
          const items = itemsInCategory(g.id);
          if (!items.length) return null;
          return (
            <div key={g.id}>
              <div class="section-label">{g.label}</div>
              {items.map((i) => (
                <div class="store-preview__row" key={i.id}>
                  <span>{i.name}</span>
                  <span>{i.priceCents != null ? formatUsd(i.priceCents) : '—'}</span>
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}
