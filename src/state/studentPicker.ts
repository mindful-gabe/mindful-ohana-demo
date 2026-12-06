// v1.7.0 (Gabe, 16 Nov 2026): two coach-only actions, both behind Coach mode (the PIN session).
//   Change student: Coach view -> "Change student" -> picker -> confirm -> PATCH .../student
//                   (the server writes ONLY student_linked, after checking the ID is a Students record).
//   Add walk-in:    roster "Add student" (Coach mode only, today or a past date) -> picker -> confirm -> POST /api/attendance
//                   (Present; type picked from WALKIN_DETAILS, Make Up by default; the server refuses future dates and duplicates).
//   v1.7.8 New student: "Create new student" pinned under the results -> quick form (name prefilled from the
//                   search, guardian name, REQUIRED guardian phone, type) -> POST /api/students/new.
// Both need wifi (nothing is queued offline) and never send anything to guardians.
import { officeStatus } from './office';
import { effect, signal } from '@preact/signals';
import { ApiError, NetworkError, type CoachStudentPick, type RosterRow } from '../api';
import { splitTypedName } from '../domain/newStudent';
import { api } from '../api';
import { isVisible } from '../domain/roster';
import { addedRow, loadRoster, pinRosterOrder, requestPin, route, rowById, setMark, showToast, today } from './store';
import { coachModeOn, touchCoachSession } from './rosterMode';
import { isPastClassWriteBlocked } from './pastEdit';

export type PickerMode =
  | { kind: 'change'; rowId: string; currentName: string; currentPhoto: string | null }
  | { kind: 'add'; classId: string; classLabel: string; date: string };

export interface PickerState {
  mode: PickerMode;
  q: string;
  all: boolean;
  loading: boolean;
  results: CoachStudentPick[];
  /** v1.14.52 (CALAHR round 4, item 8): the search text `results` answer (so the sheet knows a newer search is on its way). */
  resultsQ?: string;
  error: string | null;
  /** The confirm step. */
  chosen: CoachStudentPick | null;
  saving: boolean;
  /** 409: that student already has a row (offer to mark it present instead). */
  duplicate: RosterRow | null;
  /** v1.7.8: attendance type for Add student (Make Up default; Drop In for an inactive student). */
  detail: string;
  /** v1.7.8: the New student quick form (null = not showing). */
  form: NewStudentForm | null;
  /** v1.7.8: 409 from the new-student create: students with the same name. */
  matches: CoachStudentPick[] | null;
  /** v1.7.8: the coach said it is a different person (inactive same-name match). */
  confirmNew: boolean;
  /** v1.7.8: the chosen student was just created here (its row failed): the retry flags Admin To Review. */
  newStudentRetry?: boolean;
}

export interface NewStudentForm {
  firstName: string;
  lastName: string;
  guardianName: string;
  guardianPhone: string;
}

export const picker = signal<PickerState | null>(null);

// When Coach mode ends (5 idle minutes, the Coach Mode button, or finishing a class) the picker closes.
effect(() => {
  if (!coachModeOn.value && picker.peek()) picker.value = null;
});

const offline = () => typeof navigator !== 'undefined' && navigator.onLine === false;
const WIFI = 'Needs wifi. Nothing was saved. Connect and try again.';

async function coachToken(lede: string): Promise<string | null> {
  const s = await requestPin('coach', lede);
  return s ? s.token : null;
}

function patch(p: Partial<PickerState>) {
  if (picker.value) picker.value = { ...picker.value, ...p };
}

export function openChangeStudent(rowId: string) {
  const row = rowById(rowId);
  if (!row || !coachModeOn.value) return false;
  touchCoachSession();
  const photo = row.photos?.length ? row.photos[row.photos.length - 1]?.url || null : null;
  picker.value = { mode: { kind: 'change', rowId, currentName: row.studentName, currentPhoto: photo }, q: '', all: false, loading: false, results: [], error: offline() ? WIFI : null, chosen: null, saving: false, duplicate: null, detail: 'Make Up', form: null, matches: null, confirmNew: false };
  return true;
}

export function openAddWalkIn(classId: string, classLabel: string, date: string) {
  if (!coachModeOn.value) return false;
  // v1.14.134 (MIMA_ADD_STUDENT_PLANNED): a planned date is allowed when the server says so (the row is added unmarked)
  if (date > today.value && officeStatus.value?.addStudentPlanned !== true) {
    showToast('Walk-ins can be added on today or a past date, not a future date.', 'warn');
    return false;
  }
  touchCoachSession();
  picker.value = { mode: { kind: 'add', classId, classLabel, date }, q: '', all: false, loading: false, results: [], error: offline() ? WIFI : null, chosen: null, saving: false, duplicate: null, detail: 'Make Up', form: null, matches: null, confirmNew: false };
  return true;
}

export function closePicker() {
  picker.value = null;
}

let seq = 0;
export async function searchPicker(q: string, all?: boolean) {
  const p = picker.value;
  if (!p) return;
  const useAll = all ?? p.all;
  patch({ q, all: useAll, error: null });
  const text = q.trim();
  if (text.length < 2) return patch({ results: [], resultsQ: text, loading: false });
  if (offline()) return patch({ error: WIFI, loading: false });
  const token = await coachToken('Searching students needs the coach PIN.');
  if (!token) return;
  const mine = ++seq;
  patch({ loading: true });
  try {
    const results = await api.coachSearchStudents(text, useAll, token);
    if (mine === seq) patch({ results, resultsQ: text, loading: false });
  } catch (e) {
    if (mine !== seq) return;
    patch({ loading: false, resultsQ: text, error: e instanceof NetworkError ? WIFI : 'Search did not work. Try different letters.' });
  }
}

const norm = (x: string) => x.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/**
 * v1.14.52 (CALAHR round 4, item 8): what the sheet shows for the text typed NOW. Results from the last search are narrowed
 * at once to the names that still match every typed word (no one-keystroke lag while the next search is on its way);
 * `searching` is true until a search for exactly this text has answered; `exact` = a result has exactly the typed name.
 */
export function pickerView(p: Pick<PickerState, 'q' | 'results' | 'resultsQ' | 'loading'>): { shown: CoachStudentPick[]; searching: boolean; exact: boolean } {
  const typed = p.q.trim();
  const words = norm(typed).split(' ').filter(Boolean);
  const fresh = (p.resultsQ ?? '') === typed;
  const shown = typed.length < 2 ? [] : fresh ? p.results : p.results.filter((r) => {
    const n = ` ${norm(r.name)}`;
    return words.every((w) => n.includes(` ${w}`) || n.includes(w));
  });
  const searching = typed.length >= 2 && (p.loading || (p.resultsQ ?? '') !== typed);
  const exact = typed.length >= 2 && shown.some((r) => norm(r.name) === norm(typed));
  return { shown, searching, exact };
}

export function choose(s: CoachStudentPick | null) {
  touchCoachSession();
  // defaults: Make Up for an active student, Drop In for an inactive / former one.
  patch({ chosen: s, duplicate: null, error: null, form: null, matches: null, newStudentRetry: false, detail: s && !s.active ? 'Drop In' : 'Make Up' });
}

/** v1.7.8: pick the attendance type (Add student only). */
export function setDetail(detail: string) {
  touchCoachSession();
  patch({ detail });
}

/** v1.7.8: "Create new student" -> the quick form, name prefilled from the search text. */
export function openNewStudentForm() {
  const p = picker.value;
  if (!p || p.mode.kind !== 'add') return;
  touchCoachSession();
  const { first, last } = splitTypedName(p.q);
  patch({ form: { firstName: first, lastName: last, guardianName: '', guardianPhone: '' }, chosen: null, error: null, matches: null, confirmNew: false, detail: 'Make Up' });
}

export function editNewStudent(f: Partial<NewStudentForm>) {
  const p = picker.value;
  if (!p?.form) return;
  touchCoachSession();
  patch({ form: { ...p.form, ...f }, matches: null, confirmNew: false });
}

/** "Back to results" */
export function closeNewStudentForm() {
  patch({ form: null, error: null, matches: null, confirmNew: false });
}

/** v1.7.8: create the new student (+ guardian) and add them Present to this class. */
export async function saveNewStudent(opts: { confirmNew?: boolean } = {}): Promise<boolean> {
  const p = picker.value;
  if (!p || !p.form || p.mode.kind !== 'add' || p.saving) return false;
  if (isPastClassWriteBlocked(p.mode.date, p.mode.classId)) {
    patch({ error: 'This past class is locked. Unlock it again before adding a student.' });
    return false;
  }
  const f = p.form;
  const digits = f.guardianPhone.replace(/\D/g, '');
  if (!(digits.length === 10 || (digits.length === 11 && digits[0] === '1'))) {
    patch({ error: 'Enter the guardian\'s 10-digit phone number.' });
    return false;
  }
  if (!f.guardianName.trim()) {
    patch({ error: 'Enter the guardian\'s name.' });
    return false;
  }
  if (offline()) {
    patch({ error: WIFI });
    return false;
  }
  const token = await coachToken('Adding a student needs the coach PIN.');
  if (!token) return false;
  const confirmNew = opts.confirmNew ?? p.confirmNew;
  patch({ saving: true, error: null, confirmNew });
  try {
    const out = await api.addNewStudent(
      { firstName: f.firstName.trim(), lastName: f.lastName.trim(), guardianName: f.guardianName.trim(), guardianPhone: f.guardianPhone.trim(), classId: p.mode.classId, date: p.mode.date, detail: p.detail, ...(confirmNew ? { confirmNew: true } : {}) },
      token,
    );
    addedRow({ ...out.row, classId: p.mode.classId, date: p.mode.date, present: true });
    picker.value = null;
    const extra = out.warnings.includes('guardian_not_saved') ? ' The guardian did not save; add them in Airtable.' : '';
    showToast(`${out.row.studentName || 'New student'} added (${p.detail}) and marked Present. Flagged for admin review.${extra}`, extra ? 'warn' : 'info');
    void loadRoster({ quiet: true });
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409 && e.matches) {
      patch({ saving: false, matches: e.matches, error: e.message });
      return false;
    }
    // The student (and guardian) saved but the attendance row did not: switch to the normal add step for
    // that new student so "Add and mark Present" retries just the row (never a second student).
    if (e instanceof ApiError && e.code === 'row_not_saved' && e.studentId) {
      patch({ saving: false, form: null, matches: null, chosen: { id: e.studentId, name: e.studentName || 'New student', photo: null, active: false }, newStudentRetry: true, error: e.message });
      return false;
    }
    patch({
      saving: false,
      error: e instanceof NetworkError ? WIFI : e instanceof ApiError && e.status === 403 ? 'Coach mode ended. Enter the coach PIN and try again.' : e instanceof ApiError && e.message ? e.message : 'That did not save. Nothing changed.',
    });
    return false;
  }
}

/** Confirm step: do the write. */
export async function confirmPick(): Promise<boolean> {
  const p = picker.value;
  if (!p || !p.chosen || p.saving) return false;
  if (p.mode.kind === 'add' && isPastClassWriteBlocked(p.mode.date, p.mode.classId)) {
    patch({ error: 'This past class is locked. Unlock it again before adding a student.' });
    return false;
  }
  if (offline()) {
    patch({ error: WIFI });
    return false;
  }
  const token = await coachToken(p.mode.kind === 'change' ? 'Changing the student needs the coach PIN.' : 'Adding a student needs the coach PIN.');
  if (!token) return false;
  patch({ saving: true, error: null });
  try {
    if (p.mode.kind === 'change') {
      const saved = await api.changeStudent(p.mode.rowId, p.chosen.id, token);
      const before = rowById(p.mode.rowId);
      pinRosterOrder();
      if (before) addedRow({ ...before, ...saved, date: saved.date || before.date, classId: before.classId, studentName: saved.studentName || p.chosen.name, studentId: saved.studentId || p.chosen.id });
      picker.value = null;
      route.value = { name: 'roster' };
      showToast(`Changed to ${p.chosen.name}`);
    } else {
      const row = await api.addWalkIn({ studentId: p.chosen.id, classId: p.mode.classId, date: p.mode.date, detail: p.detail, ...(p.newStudentRetry ? { newStudent: true } : {}) }, token);
      const planned = p.mode.date > today.value; // v1.14.134: added ahead for a planned date: unmarked until the day
      addedRow({ ...row, classId: p.mode.classId, date: p.mode.date, present: !planned });
      picker.value = null;
      showToast(planned ? `${p.chosen.name} added (${p.detail}) to the planned class. Mark them on the day.` : `${p.chosen.name} added (${p.detail}) and marked Present.`);
      void loadRoster({ quiet: true });
    }
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) {
      patch({ saving: false, duplicate: e.row ?? null, error: e.message || 'That student already has a row here.' });
      return false;
    }
    patch({ saving: false, error: e instanceof NetworkError ? WIFI : e instanceof ApiError && e.status === 403 ? 'Coach mode ended. Enter the coach PIN and try again.' : 'That did not save. Nothing changed.' });
    return false;
  }
}

/**
 * v1.14.60 (Gabe 23 Nov, Jasper): the student's row for this class is "Hidden by Coach" (e.g. a paused student who came anyway).
 * Instead of refusing, the coach can bring that ONE row back as a Make-up, marked Present (coach PIN, nothing else changes).
 */
export async function unhideDuplicateAsMakeup(): Promise<boolean> {
  const p = picker.value;
  const dup = p?.duplicate;
  if (!p || !dup || isVisible(dup) || p.saving) return false;
  if (offline()) {
    patch({ error: WIFI });
    return false;
  }
  const token = await coachToken('Adding a student back needs the coach PIN.');
  if (!token) return false;
  patch({ saving: true, error: null });
  try {
    const row = await api.unhideToMakeup(dup.id, token);
    addedRow({ ...dup, ...row, present: true });
    picker.value = null;
    showToast(`${dup.studentName} added back as a Make-up and marked Present.`);
    void loadRoster({ quiet: true });
    return true;
  } catch (e) {
    patch({ saving: false, error: e instanceof NetworkError ? WIFI : 'That did not save. Nothing changed.' });
    return false;
  }
}

/** Duplicate guard: mark the existing row Present instead (normal Present/Absent write). */
export function markDuplicatePresent(): boolean {
  const p = picker.value;
  const dup = p?.duplicate;
  if (!dup) return false;
  if (!isVisible(dup)) {
    patch({ error: `Their row for this class is hidden (${dup.attendanceDetail}). Fix it in Airtable.` });
    return false;
  }
  if (!rowById(dup.id)) addedRow(dup);
  const ok = setMark(dup.id, 'present');
  picker.value = null;
  showToast(ok ? `${dup.studentName} marked Present (existing row).` : 'Could not mark that row.', ok ? 'info' : 'error');
  return ok;
}
