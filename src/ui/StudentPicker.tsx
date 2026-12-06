// v1.7.0: the coach student picker (Change student / Add walk-in). Coach mode only.
import { PersonLine } from './PersonLine';
import '../styles/attendance-leftovers.css';
import { CREATE_NEW_MIN_LETTERS, rankByNamePrefix } from '../domain/searchRank';
import { useEffect, useRef } from 'preact/hooks';
import { isVisible } from '../domain/roster';
import { walkInWhenLabel } from '../domain/dates';
import { displayPersonName } from '../domain/names';
import { choose, closeNewStudentForm, closePicker, confirmPick, editNewStudent, markDuplicatePresent, unhideDuplicateAsMakeup, openNewStudentForm, picker, saveNewStudent, pickerView, searchPicker, setDetail } from '../state/studentPicker';
import { WALKIN_DETAILS } from '../api';
import { formatPhoneInput, splitTypedName } from '../domain/newStudent';
import { initials } from '../domain/names';
import { rowById, rows, today } from '../state/store';
import { CloseIcon, PersonIcon, PlusIcon } from './icons';

let debounce: ReturnType<typeof setTimeout> | null = null;

/** v1.7.8: chip labels for the real attendance_detail options. */
const DETAIL_LABEL: Record<string, string> = { 'Make Up': 'Make-up', 'Drop In': 'Drop-in', 'New To Class': 'New', 'See Coach Note': 'See note', 'Parent Enrollment': 'Parent', 'Junior Assistant': 'Junior assistant' };

function DetailChips({ value, onPick }: { value: string; onPick: (d: string) => void }) {
  return (
    <div class="sp__types">
      <div class="sp__label">Attendance detail</div>
      <div class="sp__chips" role="radiogroup" aria-label="Attendance detail">
        {WALKIN_DETAILS.map((d) => (
          <button key={d} role="radio" aria-checked={value === d} class={`sp__type ${value === d ? 'is-on' : ''}`} onClick={() => onPick(d)}>
            {DETAIL_LABEL[d] ?? d}
          </button>
        ))}
      </div>
    </div>
  );
}

function NewStudentFormView() {
  const p = picker.value!;
  const f = p.form!;
  const typed = p.q.trim();
  return (
    <div class="sp__form">
      <button class="sp__back" onClick={() => closeNewStudentForm()}>
        ‹ Back to results
      </button>
      <h3 class="sp__form-title">New student</h3>
      {typed && <div class="sp__sub">Creating “{typed}” from the search. The name is already filled in.</div>}
      <div class="sp__grid">
        <label class="sp__field">
          <span class="sp__label">First name</span>
          <input class="sp__text" value={f.firstName} autocomplete="off" onInput={(e) => editNewStudent({ firstName: (e.target as HTMLInputElement).value })} />
        </label>
        <label class="sp__field">
          <span class="sp__label">
            Last name <i>optional</i>
          </span>
          <input class="sp__text" value={f.lastName} placeholder="Optional" autocomplete="off" onInput={(e) => editNewStudent({ lastName: (e.target as HTMLInputElement).value })} />
        </label>
        <label class="sp__field">
          <span class="sp__label">
            Guardian name <i>required</i>
          </span>
          <input class="sp__text" value={f.guardianName} autocomplete="off" onInput={(e) => editNewStudent({ guardianName: (e.target as HTMLInputElement).value })} />
        </label>
        <label class="sp__field">
          <span class="sp__label">
            Guardian phone <i>required</i>
          </span>
          <input class="sp__text" type="tel" inputMode="tel" value={f.guardianPhone} placeholder="(808) 555-0142" autocomplete="off" onInput={(e) => editNewStudent({ guardianPhone: formatPhoneInput((e.target as HTMLInputElement).value) })} />
        </label>
      </div>
      <DetailChips value={p.detail} onPick={setDetail} />
      {p.error && <div class="sp__error">{p.error}</div>}
      {p.matches && p.matches.length > 0 && (
        <div class="sp__dup">
          {p.matches.map((m) => (
            <div key={m.id} class="sp__match">
              <Avatar url={m.photo} name={m.name} size={40} />
              <b>{m.name}</b> {m.active ? <span class="sp__tag sp__tag--roster">active</span> : <span class="sp__tag">not active</span>}
              <button class="sp__btn sp__btn--ghost" onClick={() => choose(m)}>
                Use this student
              </button>
            </div>
          ))}
          {!p.matches.some((m) => m.active) && (
            <div class="sp__buttons">
              <button class="sp__btn btn-brand" disabled={p.saving} onClick={() => void saveNewStudent({ confirmNew: true })}>
                {p.saving ? 'Saving…' : "It's a different person: create new"}
              </button>
            </div>
          )}
        </div>
      )}
      {!p.matches && (
        <button class="sp__btn btn-brand sp__btn--wide" disabled={p.saving} onClick={() => void saveNewStudent()}>
          {p.saving ? 'Saving…' : 'Add and mark Present'}
        </button>
      )}
      <div class="sp__fine">
        Creates the student and a guardian (name + phone) in Airtable, adds them to this class as {p.detail}, marked Present, and flags the row for admin
        review. No Enrollment is created.
      </div>
    </div>
  );
}

function Avatar({ url, name, size = 52 }: { url: string | null; name: string; size?: number }) {
  const ini = initials(name);
  return url ? (
    <img class="sp__avatar" src={url} alt="" width={size} height={size} style={{ width: size, height: size }} />
  ) : (
    <span class="sp__avatar sp__avatar--empty" style={{ width: size, height: size }}>{ini || '?'}</span>
  );
}

export function StudentPickerSheet() {
  const p = picker.value;
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (p && !p.chosen) input.current?.focus();
  }, [!!p, p?.chosen?.id]);
  if (!p) return null;
  const mode = p.mode;
  const isAdd = mode.kind === 'add';
  const planned = mode.kind === 'add' && mode.date > today.value; // v1.14.135: a planned date (MIMA_ADD_STUDENT_PLANNED) adds the student unmarked
  const title = isAdd ? 'Add student' : 'Change student';
  const cur = mode.kind === 'change' ? rowById(mode.rowId) : null;
  const dayLabel = mode.kind === 'add' ? walkInWhenLabel(mode.date, today.value) : '';
  const sub =
    mode.kind === 'add'
      ? `${mode.classLabel} · ${dayLabel} · pick the student (or create a new one at the bottom), then the attendance detail`
      : `Currently linked: ${mode.currentName}. Only the student link changes.`;
  const classId = mode.kind === 'add' ? mode.classId : cur?.classId;
  const date = mode.kind === 'add' ? mode.date : cur?.date;
  const onRoster = new Set(
    rows.value.filter((r) => r.classId === classId && r.date === date && r.studentId && isVisible(r)).map((r) => r.studentId as string),
  );
  const view = pickerView(p);
  const onInput = (v: string) => {
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = null;
      void searchPicker(v);
    }, 180);
    if (picker.value) picker.value = { ...picker.value, q: v };
  };
  return (
    <div class="modal-wrap scrim--dim sp-wrap" style={{ zIndex: 85 }} onClick={closePicker}>
      <div class="sheet sp" role="dialog" aria-modal="true" aria-labelledby="sp-title" onClick={(e) => e.stopPropagation()}>
        <div class="sp__head">
          <div>
            <h2 id="sp-title" class="sp__title">
              {isAdd ? <PlusIcon size={18} /> : <PersonIcon size={18} />} {title}
            </h2>
            <div class="sp__sub">{sub}</div>
          </div>
          <button class="icon-btn" onClick={closePicker} aria-label="Close">
            <CloseIcon size={14} />
          </button>
        </div>

        {p.form ? (
          <NewStudentFormView />
        ) : !p.chosen ? (
          <>
            <div class="sp__search">
              <input
                ref={input}
                class="sp__input"
                type="search"
                placeholder="Type a student's name…"
                value={p.q}
                autocomplete="off"
                onInput={(e) => onInput((e.target as HTMLInputElement).value)}
              />
              <div class="sp__scope" role="group" aria-label="Which students">
                <button class={`sp__chip ${!p.all ? 'is-on' : ''}`} onClick={() => void searchPicker(p.q, false)}>
                  Active students
                </button>
                <button class={`sp__chip ${p.all ? 'is-on' : ''}`} onClick={() => void searchPicker(p.q, true)}>
                  All students
                </button>
              </div>
            </div>
            {p.error && <div class="sp__error">{p.error}</div>}
            <div class="sp__results" aria-live="polite">
              {view.searching && <div class="sp__hint">Searching…</div>}
              {!view.searching && p.q.trim().length < 2 && <div class="sp__hint">Type at least 2 letters.</div>}
              {!view.searching && p.q.trim().length >= 2 && !view.shown.length && !p.error && (
                <div class="sp__hint">No {p.all ? '' : 'active '}students match. {p.all ? '' : 'Try "All students".'}</div>
              )}
              {rankByNamePrefix(view.shown, p.q, (r) => r.name).map((s) => {
                const already = onRoster.has(s.id);
                return (
                  <button key={s.id} class={`sp__row ${already ? 'sp__row--on-roster' : ''}`} disabled={already} onClick={() => !already && choose(s)}>
                    {/* v1.14.135 (CALAHR 1.14.128 item 3): the shared person row: photo, belt, Member since (was the belt as text) */}
                    <PersonLine size="sm" name={displayPersonName(s.name)} photos={s.photo ? [{ id: s.id, url: s.photo }] : []} rank={s.rank ?? null} startedOn={s.startedOn ?? null}>
                      <span class="sp__name">{displayPersonName(s.name)}</span>
                    </PersonLine>
                    {s.parentEnrollment && <span class="sp__tag sp__tag--parent" data-testid="parent-tag">Parent</span>}
                    {already ? <span class="sp__tag sp__tag--roster">Already on roster</span> : !s.active ? <span class="sp__tag">not active</span> : null}
                  </button>
                );
              })}
            </div>
            {/* v1.14.43 (CALAHR 23 Nov H): "Create new student" only after 3 or more letters.
                v1.14.52 (CALAHR round 4, item 8): never while it still says "Searching…", and not when a student has exactly that name. */}
            {isAdd && p.q.trim().length >= CREATE_NEW_MIN_LETTERS && !view.searching && !view.exact && (
              <button class="sp__btn btn-brand sp__btn--wide sp__create" onClick={() => openNewStudentForm()}>
                Create new student “{[splitTypedName(p.q).first, splitTypedName(p.q).last].filter(Boolean).join(' ')}”
              </button>
            )}
          </>
        ) : (
          <div class="sp__confirm">
            {mode.kind === 'add' ? (
              <Avatar url={p.chosen.photo} name={p.chosen.name} size={120} />
            ) : (
              <div class="sp__fromto" aria-hidden="true">
                <Avatar url={mode.currentPhoto} name={mode.currentName} size={88} />
                <span class="sp__arrow">→</span>
                <Avatar url={p.chosen.photo} name={p.chosen.name} size={88} />
              </div>
            )}
            <div class="sp__confirm-text">
              <h3>
                {mode.kind === 'add'
                  ? `Add ${p.chosen.name} to this class on ${dayLabel}?`
                  : `${mode.currentName} → ${p.chosen.name}`}
              </h3>
              {isAdd && <DetailChips value={p.detail} onPick={setDetail} />}
              <p>
                {isAdd
                  ? (planned ? `A new attendance row is created as ${p.detail} for the planned class, left unmarked until the day. No enrollment is linked.` : `A new attendance row is created as ${p.detail} and marked Present. No enrollment is linked.`)
                  : 'Only the linked student changes. The Zapier name, attendance type and Present/Absent stay as they are.'}
              </p>
              {p.error && <div class="sp__error">{p.error}</div>}
              {p.duplicate ? (
                <div class="sp__dup">
                  <b>{p.duplicate.studentName}</b> {isVisible(p.duplicate) ? 'already has a row for this class' : 'has a hidden row for this class (for example a paused student)'}
                  {p.duplicate.attendanceDetail ? ` (${p.duplicate.attendanceDetail})` : ''}
                  {isVisible(p.duplicate) ? (p.duplicate.present ? ', already marked Present.' : '.') : '. Add them back as a Make-up?'}
                  <div class="sp__buttons">
                    {isVisible(p.duplicate) && !p.duplicate.present && (
                      <button class="sp__btn btn-brand" onClick={() => markDuplicatePresent()}>
                        Mark present instead
                      </button>
                    )}
                    {!isVisible(p.duplicate) && isAdd && (
                      <button class="sp__btn btn-brand" disabled={p.saving} onClick={() => void unhideDuplicateAsMakeup()}>
                        Add back as Make-up
                      </button>
                    )}
                    <button class="sp__btn sp__btn--ghost" onClick={() => choose(null)}>
                      Back
                    </button>
                  </div>
                </div>
              ) : (
                <div class="sp__buttons">
                  <button class="sp__btn btn-brand" disabled={p.saving} onClick={() => void confirmPick()}>
                    {p.saving ? 'Saving…' : isAdd ? (planned ? 'Add to the planned class' : 'Add and mark Present') : 'Yes, change student'}
                  </button>
                  <button class="sp__btn sp__btn--ghost" disabled={p.saving} onClick={() => choose(null)}>
                    Back
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
