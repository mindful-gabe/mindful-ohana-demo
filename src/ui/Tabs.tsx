import { activeClass, activeClassId, addStudentOpen, loadState, localPhotos, placeholderClassesFor, answerMarkChange, classes, ensureCanEdit, gearMenu, MARK_LABEL, markChangeAsk, selectedDate, selectedMode, tabCount } from '../state/store';
import { v15 } from '../config/v15';
import { ClipboardIcon, PersonIcon, PlusIcon } from './icons';
import { answerCompleteConfirm, askCompleteAttendance, COMPLETE_CONFIRM_WAIT_MS, chooseAfterUnlock, coachModeOn, coachToolsVisible, completeConfirm, enterCoachMode, rosterMode, unlockAttendance, unlockChoice } from '../state/rosterMode';
import { openAddWalkIn } from '../state/studentPicker';
import { displayClassLabel } from '../domain/className';
import { useEffect, useState } from 'preact/hooks';
import { clock } from '../lib/clock';
import { PhotoImg } from './Photo';
import { officeStatus } from '../state/office';

export function TabsRow() {
  const current = activeClass.value;
  const future = selectedMode.value === 'future';
  const mode = rosterMode.value;
  return (
    <div class="tabsrow">
      <div class="tabs" role="tablist" aria-label="Classes on this date">
        {/* v1.14.52 (CALAHR round 4, item 2): while a date loads, this weekday's usual class tabs show with a "…" count. */}
        {loadState.value === 'loading' && !classes.value.length &&
          placeholderClassesFor(selectedDate.value).map((c) => (
            <button key={`ph-${c.id}`} role="tab" aria-selected={false} aria-disabled="true" disabled class="tab tab--placeholder">
              {displayClassLabel(c.label)}
              <span class="tab__count">…</span>
            </button>
          ))}
        {classes.value.map((c) => (
          <button
            key={c.id}
            role="tab"
            aria-selected={current?.id === c.id}
            class={`tab ${current?.id === c.id ? 'tab--active' : ''}`}
            onClick={() => {
              activeClassId.value = c.id;
              gearMenu.value = null;
            }}
          >
            {displayClassLabel(c.label)}
            <span class="tab__count">{tabCount(c.id)}</span>
          </button>
        ))}
      </div>
      <div class="tabsrow__right">
        {mode === 'locked' ? (
          <span class="hint hint--locked">
            <i class="hint__dot" /> View only
          </span>
        ) : future ? (
          <span class="hint">
            <i class="hint__dot" /> Planned roster · view only
          </span>
        ) : null}
        {/* v1.7.3: in Coach mode Add student sits at the bottom of the header stack instead. */}
        {/* v1.12.0: in Student mode + Add student lives in the header stack (same as Coach mode). */}
        {!coachModeOn.value && rosterMode.value !== 'student' && !(rosterMode.value === 'locked' && selectedMode.value === 'past') && <AddStudentButton />}
        {/* v1.14.17 (design review): on phones + Add student moves out of the header into this row (2-row header). CSS shows
            this copy only on phones and hides the header one there; iPad unchanged. */}
        {(coachModeOn.value || rosterMode.value === 'student' || (rosterMode.value === 'locked' && selectedMode.value === 'past')) && (
          <span class="tabsrow__add-phone">
            <AddStudentButton />
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * Add student. v1.7.3: rendered at the bottom of the header stack while Coach mode is on
 * (Header.tsx), and here in the tabs row otherwise (only the mock/demo build shows it then).
 */
let addPinPending = false;

export function AddStudentButton() {
  const current = activeClass.value;
  const future = selectedMode.value === 'future';
  const mode = rosterMode.value;
  // v1.7.1: walk-ins on today's or a past date's roster (not future, not a locked roster).
  // v1.8.5: also VISIBLE in Student mode. The tap asks for the coach PIN (same
  // dialog as "Tap to enter coach mode"); a correct PIN starts Coach mode AND opens Add student. Cancel / wrong PIN:
  // nothing happens. In Coach mode there is no second PIN.
  if (v15.attendanceOnly) {
    // v1.14.47 (CALAHR round 2, item 7): a locked PAST date keeps + Add student too (the header is the same on every date).
    // The tap unlocks that class for 5 minutes with the coach PIN (the same unlock as the Locked panel), then opens it.
    const pastLocked = mode === 'locked' && selectedMode.value === 'past';
    // v1.14.134 (CALAHR 1.14.128 item 7): in Student Mode a past date shows no Add student (it unlocked the class from Student Mode)
    if (pastLocked && !coachModeOn.value) return null;
    // v1.14.134 (item 1, MIMA_ADD_STUDENT_PLANNED): planned (future) dates too, when the server allows it
    const futureOk = selectedMode.value === 'future' && officeStatus.value?.addStudentPlanned === true;
    if (!current || (selectedMode.value === 'future' && !futureOk) || (mode !== 'coach' && mode !== 'student' && !pastLocked)) return null;
    const open = () => openAddWalkIn(current.id, displayClassLabel(current.label), selectedDate.value);
    const inCoach = mode === 'coach' && coachModeOn.value;
    if (pastLocked) {
      return (
        <button
          class="btn-primary btn-add-student btn-brand"
          onClick={async () => {
            if (addPinPending) return;
            addPinPending = true;
            try {
              if (await unlockAttendance()) open();
            } finally {
              addPinPending = false;
            }
          }}
          aria-label="Add student (unlocks this past class with the coach PIN)"
        >
          <PlusIcon size={18} /> Add student
        </button>
      );
    }
    return (
      <button
        class="btn-primary btn-add-student btn-brand"
        onClick={async () => {
          if (addPinPending) return; // a double tap never stacks two PIN prompts
          addPinPending = true;
          try {
            if (inCoach || (await enterCoachMode())) open();
          } finally {
            addPinPending = false;
          }
        }}
        aria-label={inCoach ? 'Add student' : 'Add student (coach PIN)'}
      >
        <PlusIcon size={18} /> Add student
      </button>
    );
  }
  if (!coachToolsVisible.value) return null;
  return (
    <button
      class="btn-primary btn-add-student btn-brand"
      disabled={!current || future}
      onClick={async () => {
        if (await ensureCanEdit(selectedDate.value)) addStudentOpen.value = true;
      }}
    >
      <PlusIcon size={18} /> Add student
    </button>
  );
}

/**
 * v1.6.0 (Gabe, 16 Nov 2026): "Mark attendance completed" is always at the bottom of today's open
 * roster (no Coach mode needed), with no checkmark icon. It asks first, then locks the class.
 */
export function CompleteBar() {
  const mode = rosterMode.value;
  if (mode !== 'student' && mode !== 'coach') return null;
  if (selectedMode.value === 'future') return null;
  // v1.14.19 (Gabe item 3a): past dates are completed and locked already; no "Mark completed" there (even while unlocked).
  if (selectedMode.value === 'past') return null;
  const current = activeClass.value;
  return (
    <div class="complete-bar">
      {/* v1.14: on narrow phones the button reads "Mark completed" (fits, 44 px tall). */}
      <button class={`btn-complete btn-complete--big btn-brand ${coachModeOn.value ? '' : 'btn-complete--quiet'}`} disabled={!current} onClick={() => void askCompleteAttendance()} aria-label={v15.modeLabels.complete}>
        <span class="btn-complete__long">{v15.modeLabels.complete}</span>
        <span class="btn-complete__short" aria-hidden="true">
          Mark completed
        </span>
      </button>
    </div>
  );
}

/**
 * v1.14.2 (Gabe t308u): "Mark attendance completed" with students still unmarked takes over the whole screen:
 * a huge "LOOK UP!", "Are you sure the following students are not here?" and every unmarked name. The two buttons appear only
 * after a solid 2 seconds (COMPLETE_CONFIRM_WAIT_MS): "Yes, I'm sure. Mark them absent" and "Whoops, cancel".
 */
export function CompleteConfirmSheet() {
  const c = completeConfirm.value;
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    if (!c) return;
    const t = setTimeout(() => setReady(true), Math.max(0, COMPLETE_CONFIRM_WAIT_MS - (clock.now() - c.shownAt)));
    return () => clearTimeout(t);
  }, [c?.shownAt]);
  if (!c) return null;
  return (
    <div class="complete-takeover" role="alertdialog" aria-modal="true" aria-labelledby="complete-takeover-title" aria-describedby="complete-takeover-q">
      <h1 id="complete-takeover-title" class="complete-takeover__look">Look Up!</h1>
      <p id="complete-takeover-q" class="complete-takeover__q">Are you sure the following students are not here?</p>
      <div class="complete-takeover__class">{c.label}</div>
      {c.people ? (
        <ul class="complete-takeover__people" data-testid="takeover-people">
          {c.people.map((p) => (
            <li key={p.key}>
              <PhotoImg photos={p.photos} localUrl={p.studentId ? localPhotos.value.get(p.studentId) ?? null : null} name={p.name} class="complete-takeover__photo" />
              <span class="complete-takeover__name">{p.name}</span>
            </li>
          ))}
        </ul>
      ) : (
        <ul class="complete-takeover__names">
          {c.names.map((n, i) => (
            <li key={`${n}-${i}`}>{n}</li>
          ))}
        </ul>
      )}
      <div class={`complete-takeover__buttons ${ready ? 'is-ready' : ''}`} aria-hidden={!ready}>
        {ready && (
          <>
            <button type="button" class="complete-takeover__yes" onClick={() => answerCompleteConfirm('yes')}>
              Yes, I'm sure. Mark them absent
            </button>
            <button type="button" class="complete-takeover__cancel" onClick={() => answerCompleteConfirm('cancel')}>
              Whoops, cancel
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** v1.5.1-dev: after the unlock PIN, a clear two-button choice. */
export function UnlockChoiceSheet() {
  if (!unlockChoice.value) return null;
  return (
    <>
      <div class="scrim scrim--strong" onClick={() => chooseAfterUnlock('cancel')} />
      <div class="unlock-choice" role="dialog" aria-modal="true" aria-labelledby="unlock-choice-title">
        <h2 id="unlock-choice-title">Unlocked. Open this roster as…</h2>
        <div class="unlock-choice__buttons">
          <button class="unlock-choice__btn unlock-choice__btn--coach btn-brand" onClick={() => chooseAfterUnlock('coach')}>
            <ClipboardIcon size={34} /> Coach Check-in
          </button>
          <button class="unlock-choice__btn unlock-choice__btn--student btn-brand" onClick={() => chooseAfterUnlock('student')}>
            <PersonIcon size={34} /> Student Check-in
          </button>
        </div>
        <button class="unlock-choice__cancel" onClick={() => chooseAfterUnlock('cancel')}>
          Cancel · keep locked
        </button>
      </div>
    </>
  );
}

/**
 * v1.14.19 (Gabe 21 Nov item 4): changing a student's attendance status asks first (on any date, unlocked past dates too):
 * "You are changing this student's attendance status. Are you sure?" with "Yes, change to [option]" for each of the two
 * statuses it is not now, and "No, never mind. Cancel."
 */
export function MarkChangeSheet() {
  const a = markChangeAsk.value;
  if (!a) return null;
  return (
    <div class="modal-wrap mark-change-wrap" onClick={() => answerMarkChange(null)}>
      <div class="mark-change" role="alertdialog" aria-modal="true" aria-labelledby="mark-change-q" onClick={(e) => e.stopPropagation()}>
        <p class="mark-change__who">
          {a.name} · now <b>{MARK_LABEL[a.from]}</b>
        </p>
        <h2 id="mark-change-q" class="mark-change__q">
          You are changing this student's attendance status. Are you sure?
        </h2>
        <div class="mark-change__buttons">
          {a.options.map((m) => (
            <button key={m} type="button" class={`mark-change__yes mark-change__yes--${m}`} onClick={() => answerMarkChange(m)}>
              Yes, change to {MARK_LABEL[m]}
            </button>
          ))}
          <button type="button" class="mark-change__cancel" onClick={() => answerMarkChange(null)}>
            No, never mind. Cancel.
          </button>
        </div>
      </div>
    </div>
  );
}
