// Add student uses one search box with active students first, then
// inactive (greyed, "Inactive"). Selecting someone opens the real
// attendance_detail picker with "Add and mark Present" and "Suggest as enrollment".
// "Create new student "…"" is always pinned under the full-width results; the New
// student form appears only after tapping it, in the same space.
import { CREATE_NEW_MIN_LETTERS, rankByNamePrefix } from '../domain/searchRank';
import { isVisible } from '../domain/roster';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api, ApiError, NetworkError, type StudentSearchResult } from '../api';
import {
  ADD_COMPACT_TYPES,
  ADD_PICKER_MORE,
  ADD_PICKER_PRIMARY,
  DETAIL,
  chipLabel,
  defaultAddDetail,
  isMakeupDetail,
} from '../domain/attendanceDetail';
import { formatFull, formatShortDay } from '../domain/dates';
import { displayQuery, initials, prefillFromSearch, resolveNewStudentName, toE164 } from '../domain/names';
import { randomId } from '../lib/sha256';
import { activeClass, addedRow, addStudentOpen, rows, selectedDate, selectedMode, showToast, suggestEnrollment } from '../state/store';
import { startMakeupInvestigation } from '../state/inbox';
import { isPastClassWriteBlocked } from '../state/pastEdit';
import { BackIcon, CloseIcon } from './icons';
import { PhotoImg } from './Photo';

function errorText(err: unknown): string {
  if (err instanceof NetworkError) return 'No connection. Adding a student needs wifi; try again in a moment.';
  if (err instanceof Error) return err.message;
  return 'Something went wrong.';
}

function Chips({ options, value, onPick, disabled }: { options: string[]; value: string; onPick: (v: string) => void; disabled?: boolean }) {
  return (
    <>
      {options.map((o) => (
        <button
          key={o}
          role="radio"
          aria-checked={value === o}
          class={`chip ${value === o ? 'chip--on' : ''}`}
          disabled={disabled}
          onClick={(e) => {
            e.stopPropagation();
            onPick(o);
          }}
        >
          {chipLabel(o)}
        </button>
      ))}
    </>
  );
}

/** The full attendance_detail picker: primary chips, then More for the other live options. */
function DetailPicker({ value, onPick, disabled }: { value: string; onPick: (v: string) => void; disabled?: boolean }) {
  const [more, setMore] = useState(ADD_PICKER_MORE.includes(value));
  return (
    <div class="detail-picker">
      <div class="chips chips--big" role="radiogroup" aria-label="Attendance detail">
        <Chips options={ADD_PICKER_PRIMARY} value={value} onPick={onPick} disabled={disabled} />
        <button
          class={`chip ${more ? 'chip--more-open' : ''}`}
          onClick={(e) => {
            e.stopPropagation();
            setMore(!more);
          }}
        >
          {more ? 'Less' : 'More'}
        </button>
      </div>
      {more && (
        <div class="chips chips--big" style={{ marginTop: '5px' }} role="radiogroup" aria-label="More attendance details">
          <Chips options={ADD_PICKER_MORE} value={value} onPick={onPick} disabled={disabled} />
        </div>
      )}
    </div>
  );
}

export function AddStudentSheet() {
  const cls = activeClass.value;
  const date = selectedDate.value;
  const [q, setQ] = useState('');
  const [results, setResults] = useState<StudentSearchResult[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [types, setTypes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [rowError, setRowError] = useState<string | null>(null);
  const [mode, setMode] = useState<'results' | 'form'>('results');
  const inputRef = useRef<HTMLInputElement>(null);
  const reqIds = useRef<Record<string, string>>({});
  const latest = useRef(0);

  // New student form
  const [first, setFirst] = useState('');
  const [last, setLast] = useState('');
  const [unknownName, setUnknownName] = useState(false);
  const [gName, setGName] = useState('');
  const [gPhone, setGPhone] = useState('');
  const [newType, setNewType] = useState<string>(DETAIL.MAKE_UP);
  const [formError, setFormError] = useState<string | null>(null);
  const [invNote, setInvNote] = useState<string | null>(null);
  const createdStudent = useRef<{ key: string; id: string } | null>(null);
  const newReq = useRef<{ student: string; row: string } | null>(null);

  useEffect(() => {
    if (addStudentOpen.value) setTimeout(() => inputRef.current?.focus(), 60);
  }, [addStudentOpen.value]);

  useEffect(() => {
    if (!cls || !addStudentOpen.value) return;
    const term = q.trim();
    if (!term) {
      setResults(null);
      setSearchError(null);
      return;
    }
    const n = ++latest.current;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const res = await api.searchStudents(term, cls.id, date);
        if (n !== latest.current) return;
        setResults(res);
        setSearchError(null);
      } catch (err) {
        if (n !== latest.current) return;
        setResults([]);
        setSearchError(err instanceof NetworkError ? 'Search needs wifi. Check the connection and try again.' : errorText(err));
      } finally {
        if (n === latest.current) setSearching(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [q, cls?.id, date, addStudentOpen.value]);

  const onRosterIds = useMemo(
    // Hidden rows (Recently Withdrawn etc.) don't block: re-adding reuses that row (best judgment, v1.3.1).
    () => new Set(rows.value.filter((r) => r.classId === cls?.id && r.studentId && isVisible(r)).map((r) => r.studentId as string)),
    [rows.value, cls?.id],
  );

  if (!addStudentOpen.value || !cls) return null;

  const isToday = selectedMode.value === 'today';
  const close = () => {
    addStudentOpen.value = false;
    setQ('');
    setResults(null);
    setSelected(null);
    setTypes({});
    setMode('results');
    setRowError(null);
    setFormError(null);
    setInvNote(null);
    createdStudent.current = null;
    newReq.current = null;
  };

  // v1.14.43 (CALAHR 23 Nov H): first-name prefix matches first
  const ranked = rankByNamePrefix(results ?? [], q, (r) => r.fullName);
  const active = ranked.filter((r) => r.active);
  const inactive = ranked.filter((r) => !r.active);
  const typeOf = (r: StudentSearchResult) => types[r.studentId] ?? r.defaultDetail;
  const pick = (r: StudentSearchResult, v: string) => {
    setTypes({ ...types, [r.studentId]: v });
    setSelected(r.studentId);
  };

  const addExisting = async (r: StudentSearchResult) => {
    if (isPastClassWriteBlocked(date, cls.id)) {
      setRowError('This past class is locked. Unlock it again before adding a student.');
      return;
    }
    setBusy(true);
    setRowError(null);
    reqIds.current[r.studentId] ??= randomId('add');
    try {
      const row = await api.addToRoster({
        classId: cls.id,
        date,
        studentId: r.studentId,
        attendanceDetail: typeOf(r),
        flagForAdminReview: false,
        clientRequestId: reqIds.current[r.studentId],
      });
      addedRow(row);
      close();
      showToast(`${r.fullName} added to ${cls.label} as ${chipLabel(typeOf(r))} and marked Present.`);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'duplicate') delete reqIds.current[r.studentId];
      setRowError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const suggestExisting = (r: StudentSearchResult) => {
    suggestEnrollment({
      classId: cls.id,
      date,
      proposedDetail: typeOf(r),
      studentId: r.studentId,
      newStudent: null,
      source: 'add-student',
      notes: `Suggested from Add student on ${cls.label}, ${date}.`,
    });
  };

  const openForm = () => {
    const pre = prefillFromSearch(q);
    setFirst(pre.first);
    setLast(pre.last);
    setUnknownName(false);
    setGName('');
    setGPhone('');
    setNewType(defaultAddDetail({ isNew: true }));
    setFormError(null);
    setInvNote(null);
    createdStudent.current = null;
    newReq.current = null;
    setMode('form');
  };

  const resolved = resolveNewStudentName({ first, last, childNameUnknown: unknownName, guardianName: gName });

  const validateNew = (): boolean => {
    setFormError(null);
    if (!unknownName && !first.trim()) return setFormError('Add a first name, or tap “Name unknown”.'), false;
    if (!gName.trim()) return setFormError("Add the guardian's name."), false;
    if (!gPhone.trim()) return setFormError('Guardian phone is required.'), false;
    if (!toE164(gPhone)) return setFormError('That phone number doesn’t look complete.'), false;
    return true;
  };

  const submitNew = async () => {
    if (isPastClassWriteBlocked(date, cls.id)) {
      setFormError('This past class is locked. Unlock it again before adding a student.');
      return;
    }
    if (!validateNew()) return;
    setBusy(true);
    const key = JSON.stringify([resolved.full, gName.trim(), gPhone.trim()]);
    if (!newReq.current || createdStudent.current?.key !== key) {
      newReq.current = { student: randomId('stu'), row: randomId('add') };
      createdStudent.current = null;
    }
    try {
      if (!createdStudent.current) {
        const { studentId } = await api.createStudent({
          firstName: resolved.first,
          lastName: resolved.last,
          fullName: resolved.full,
          provisionalLastName: resolved.provisionalLastName,
          guardianName: gName.trim(),
          guardianPhone: toE164(gPhone)!,
          classId: cls.id,
          date,
          clientRequestId: newReq.current.student,
        });
        createdStudent.current = { key, id: studentId };
      }
      const row = await api.addToRoster({
        classId: cls.id,
        date,
        studentId: createdStudent.current.id,
        attendanceDetail: newType,
        flagForAdminReview: true,
        clientRequestId: newReq.current.row,
      });
      addedRow(row);
      close();
      showToast(`${row.studentName} added as a new student, marked Present, and flagged for admin review.`, 'info', 4200);
    } catch (err) {
      setFormError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const suggestNew = () => {
    if (!validateNew()) return;
    suggestEnrollment({
      classId: cls.id,
      date,
      proposedDetail: newType,
      studentId: createdStudent.current?.id ?? null,
      newStudent: { fullName: resolved.full, guardianName: gName.trim(), guardianPhone: toE164(gPhone)! },
      source: 'add-student',
      notes: `New student suggested from Add student on ${cls.label}, ${date}.`,
    });
  };

  const renderRow = (r: StudentSearchResult) => {
    const already = r.alreadyOnRoster || onRosterIds.has(r.studentId);
    const isSel = selected === r.studentId && !already;
    const type = typeOf(r);
    const compact = Array.from(new Set([...(r.enrolledInThisClass ? [DETAIL.REGULAR] : []), ...ADD_COMPACT_TYPES, ...(ADD_COMPACT_TYPES.includes(type) || type === DETAIL.REGULAR ? [] : [type])]));
    const tile = <div class="avatar-tile">{r.photo ? <PhotoImg photos={[r.photo]} name={r.fullName} /> : initials(r.fullName)}</div>;
    if (isSel) {
      return (
        <div key={r.studentId} class={`result result--expanded ${!r.active ? 'result--inactive' : ''}`} role="option" aria-selected="true">
          <div class="result__top">
            {tile}
            <div class="result__text">
              <div class="result__name">
                {r.fullName}
                {!r.active && <span class="tag-inactive">INACTIVE</span>}
              </div>
            </div>
            <div class="result__sub result__sub--right">{r.sub}</div>
          </div>
          <div class="section-label" style={{ marginTop: '10px' }}>Attendance detail</div>
          <DetailPicker value={type} onPick={(v) => pick(r, v)} disabled={busy} />
          <div class="fine">
            Uses the real Current_Attendances types (aliases and deprecated options stay off this row). More holds Paused,
            Last day, and the other live options.
          </div>
          <div class="result__actions">
            <button class="add-btn" disabled={busy} onClick={() => void addExisting(r)}>
              {busy ? 'Adding…' : 'Add and mark Present'}
            </button>
            <button class="outline-btn outline-btn--sm" disabled={busy} onClick={() => suggestExisting(r)}>
              Suggest as enrollment
            </button>
            {isMakeupDetail(type) && (
              <button
                class="outline-btn outline-btn--sm"
                disabled={busy}
                onClick={() => {
                  startMakeupInvestigation({
                    studentName: r.fullName,
                    classLabel: cls.label,
                    date,
                    isNewStudent: false,
                    studentId: r.studentId,
                  });
                  setInvNote('Investigation started. You can close this — a notification will appear when the draft is ready.');
                }}
              >
                Investigate make-up
              </button>
            )}
          </div>
          {invNote && <div class="fine">{invNote}</div>}
          <div class="fine">
            Add and mark Present creates {isToday ? "today's" : 'this date’s'} attendance row only, with {chipLabel(type)},
            and does not create an Enrollment. Suggest as enrollment queues a suggestion for admin to review and turn into a
            real Enrollments record. Phase 1 is a stub queue; a suggestions table is a Phase 2 proposal and needs 💯.
          </div>
          {rowError && <div class="form-error">{rowError}</div>}
        </div>
      );
    }
    return (
      <div
        key={r.studentId}
        class={`result ${!r.active ? 'result--inactive' : ''} ${already ? 'result--blocked' : ''}`}
        onClick={() => {
          if (already) return;
          setSelected(r.studentId);
          setRowError(null);
        }}
        role="option"
        aria-selected="false"
        aria-disabled={already}
      >
        {tile}
        <div class="result__text">
          <div class="result__name">
            {r.displayName}
            {!r.active && <span class="tag-inactive">INACTIVE</span>}
          </div>
        </div>
        <div class="result__sub result__sub--right">{r.sub}</div>
        {already ? (
          <span class="tag-onroster">Already on this roster</span>
        ) : (
          <div class="chips" role="radiogroup" aria-label="Attendance type">
            <Chips options={compact} value={type} onPick={(v) => pick(r, v)} disabled={busy} />
          </div>
        )}
      </div>
    );
  };

  const shownName = displayQuery(q);
  const pre = prefillFromSearch(q);
  const lede =
    mode === 'form'
      ? shownName
        ? `Creating “${shownName}” from the search. ${pre.last ? 'First and last name are' : 'First name is'} already filled in.`
        : 'Add the name and a guardian. Guardian phone is required.'
      : selected
        ? `${cls.label} · ${formatFull(date)}. Pick the attendance detail, then add them for ${isToday ? 'today' : formatShortDay(date)} or suggest a lasting enrollment.`
        : `${cls.label} · ${formatFull(date)}. ${shownName ? `If it is a different ${pre.first}, create a new student at the bottom.` : 'Search active and past students, or create a new one.'}`;

  return (
    <div class="modal-wrap scrim--dim" onClick={close}>
      <div class="sheet add-sheet" role="dialog" aria-label="Add student" onClick={(e) => e.stopPropagation()}>
        <div class="add-sheet__head">
          <div>
            {mode === 'form' ? (
              <button class="newform__back" onClick={() => setMode('results')}>
                <BackIcon size={16} /> Back to results
              </button>
            ) : (
              <div class="add-sheet__eyebrow">{isToday ? "Add to today's roster" : `Add to the roster for ${formatShortDay(date)}`}</div>
            )}
            <h2>{mode === 'form' ? 'New student' : 'Add student'}</h2>
            <p class="add-sheet__lede">{lede}</p>
          </div>
          <div class="add-sheet__headright">
            <button class="icon-btn" onClick={close} aria-label="Close">
              <CloseIcon size={14} />
            </button>
          </div>
        </div>

        {mode === 'results' ? (
          <>
            <input
              ref={inputRef}
              class="search-input"
              type="search"
              placeholder="Type a name"
              value={q}
              autoComplete="off"
              autoCorrect="off"
              spellcheck={false}
              onInput={(e) => {
                setQ((e.currentTarget as HTMLInputElement).value);
                setSelected(null);
                setRowError(null);
              }}
            />
            <div class="results">
              <div class="results__scroll" role="listbox" aria-label="Matching students">
                {!q.trim() && <div class="results__empty">Type a first or last name. Active students show first.</div>}
                {q.trim() && searching && !results && <div class="results__empty">Searching…</div>}
                {searchError && <div class="results__empty">{searchError}</div>}
                {q.trim() && results && results.length === 0 && !searchError && !searching && (
                  <div class="results__empty">No students match “{shownName}”. Create a new student below.</div>
                )}
                {active.length > 0 && <div class="results__label">Active students</div>}
                {active.map(renderRow)}
                {inactive.length > 0 && <div class="results__label">Inactive students</div>}
                {inactive.map(renderRow)}
              </div>
              {/* v1.14.43 (CALAHR 23 Nov H): offered only after 3 or more letters */}
              {q.trim().length >= CREATE_NEW_MIN_LETTERS && (
                <button class="create-btn" onClick={openForm}>
                  {shownName ? `Create new student “${shownName}”` : 'Create new student'}
                </button>
              )}
            </div>
          </>
        ) : (
          <div class="results results--form">
            <div class="newform">
              <div class="formgrid">
                <div class="field">
                  <label for="ns-first">
                    First name
                    <button class={`name-unknown ${unknownName ? 'name-unknown--on' : ''}`} onClick={() => setUnknownName(!unknownName)} type="button">
                      {unknownName ? '✓ Name unknown' : 'Name unknown?'}
                    </button>
                  </label>
                  <input id="ns-first" value={unknownName ? '' : first} disabled={unknownName} placeholder={unknownName ? `Saved as “Child of ${gName || '[guardian]'}”` : ''} onInput={(e) => setFirst((e.currentTarget as HTMLInputElement).value)} />
                </div>
                <div class="field">
                  <label for="ns-last">
                    Last name <span class="field__opt">optional</span>
                  </label>
                  <input id="ns-last" value={unknownName ? '' : last} placeholder="Optional" disabled={unknownName} onInput={(e) => setLast((e.currentTarget as HTMLInputElement).value)} />
                </div>
                <div class="field">
                  <label for="ns-gname">Guardian name</label>
                  <input id="ns-gname" value={gName} autoComplete="off" onInput={(e) => setGName((e.currentTarget as HTMLInputElement).value)} />
                </div>
                <div class="field">
                  <label for="ns-gphone">
                    Guardian phone <span class="field__opt">required</span>
                  </label>
                  <input id="ns-gphone" type="tel" inputMode="tel" value={gPhone} autoComplete="off" onInput={(e) => setGPhone((e.currentTarget as HTMLInputElement).value)} />
                </div>
                <div class="field" style={{ gridColumn: '1 / -1' }}>
                  <label>Attendance detail</label>
                  <DetailPicker value={newType} onPick={setNewType} disabled={busy} />
                </div>
              </div>
              {formError && <div class="form-error">{formError}</div>}
              {resolved.provisionalLastName && (
                <div class="fine">Saved as {resolved.full}. The last name is borrowed from the guardian until admin confirms it.</div>
              )}
            </div>
            <div class="newform__footer">
              <button class="create-btn create-btn--flush" disabled={busy} onClick={submitNew}>
                {busy ? 'Adding…' : 'Add and mark Present'}
              </button>
              <button class="outline-btn outline-btn--sm" disabled={busy} onClick={suggestNew}>
                Suggest as enrollment
              </button>
              {isMakeupDetail(newType) && (
                <button
                  class="outline-btn outline-btn--sm"
                  disabled={busy}
                  onClick={() => {
                    if (!unknownName && !first.trim() && !displayQuery(q)) {
                      setFormError('Add a first name, or tap “Name unknown”, so the investigation has someone to look up.');
                      return;
                    }
                    startMakeupInvestigation({
                      studentName: resolved.full || displayQuery(q) || 'this student',
                      guardianName: gName.trim() || null,
                      classLabel: cls.label,
                      date,
                      isNewStudent: true,
                    });
                    setInvNote('Investigation started. You can close this — a notification will appear when the draft is ready.');
                  }}
                >
                  Investigate make-up
                </button>
              )}
              {invNote && <div class="fine">{invNote}</div>}
              <div class="fine">
                Defaults to Make-up. Does not create an Enrollment or run the 4-week add-to-roster automation. Suggest as
                enrollment queues a suggestion for admin. Writes are TEST-only until Phase 2.
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
