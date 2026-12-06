// v1.9.0: Office mode for Renee. Reads come from Airtable (read only, Admin PIN). Everything Renee marks
// stays on THIS iPad (localStorage) as a draft until Gabe approves Airtable writes (proposal P2). Texts she approves
// go to the Messages review queue: a coach still approves and sends each one. Nothing is sent from here.
import { computed, signal } from '@preact/signals';
import { api, ApiError, type OfficeItem, type OfficeNote, type OfficeStatus, type OfficeToday } from '../api';
import { bucketOf, cadenceOf, draftFor, type Cadence, type DueBucket, type LocalMarks, type Stage } from '../domain/pipeline';
import { CHECKLIST, hasPlaceholder, replyDraft, type RequestStatus, type RequestType } from '../domain/requests';
import { addDays, STUDIO_TZ, todayInStudioTz } from '../domain/dates';
import { randomId } from '../lib/sha256';
import { createIdBatcher } from '../lib/idBatcher';
import { displayLeadName, NO_NAME_LEAD } from '../domain/names';
import { giLink, queueProposal, storeLink } from './messages';
import { requestPin, showToast } from './store';

export type OfficeTab = 'home' | 'today' | 'followups' | 'pipeline' | 'requests' | 'checkins' | 'lostfound' | 'memberships' | 'walkins' | 'suggestions' | 'msgsetup' | 'pins' | 'pay' | 'upcoming';

export interface OfficeAction {
  id: string;
  studentId: string;
  studentName: string;
  at: string;
  /** One of Students.record_action's choices. */
  action: string;
  note: string;
  nextBy: string | null;
  nextNeeded: string | null;
  stage?: Stage;
  /** Renee copied it into Airtable by hand (or a later approved write did). */
  applied?: boolean;
  /** v1.9.1 (P2, only with MIMA_OFFICE_WRITES=1): the server wrote it to Airtable; logId undoes it. */
  written?: 'saving' | 'saved' | 'failed' | 'undone';
  logId?: string;
}

export interface MemberRequest {
  id: string;
  type: RequestType;
  studentId: string | null;
  studentName: string;
  guardianName: string | null;
  guardianPhone: string | null;
  details: string;
  status: RequestStatus;
  checks: Record<string, boolean>;
  reply: string;
  createdAt: string;
  updatedAt: string;
  log: { at: string; text: string }[];
}

const K_ACTIONS = 'mima.v190.office.actions';
const K_MARKS = 'mima.v190.office.marks';
const K_REQ = 'mima.v190.office.requests';
const load = <T,>(k: string, d: T): T => {
  try {
    const v = globalThis.localStorage?.getItem(k);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
};
const save = (k: string, v: unknown) => {
  try {
    globalThis.localStorage?.setItem(k, JSON.stringify(v));
  } catch {
    /* private mode: memory only */
  }
};

export const officeOpen = signal(false);
/** v1.14.38: set while Office is shown inside Admin; Office actions that go to the roster call it to leave Admin. */
export const officeLeave = signal<(() => void) | null>(null);
export const officeTab = signal<OfficeTab>('today');
export const officeStatus = signal<OfficeStatus | null>(null);
export const officeData = signal<OfficeToday | null>(null);
export const officeLoading = signal(false);
export const officeError = signal<string | null>(null);
export const officeActions = signal<OfficeAction[]>(load(K_ACTIONS, []));
export const officeMarks = signal<Record<string, LocalMarks>>(load(K_MARKS, {}));
export const memberRequests = signal<MemberRequest[]>(load(K_REQ, []));
/** Guardian per student, read on demand (never stored). */
export const officeGuardians = signal<Record<string, { name: string; phone: string | null }[] | 'loading' | 'none' | 'error'>>({});
/** Edited draft text per student (session only). */
export const officeDrafts = signal<Record<string, string>>({});

const setActions = (v: OfficeAction[]) => ((officeActions.value = v), save(K_ACTIONS, v));
const setMarks = (v: Record<string, LocalMarks>) => ((officeMarks.value = v), save(K_MARKS, v));
const setRequests = (v: MemberRequest[]) => ((memberRequests.value = v), save(K_REQ, v));

const officeToday = () => officeData.value?.today ?? todayInStudioTz();
// v1.14.36 (item 8): the shared Admin-session helper (Admin elevation, or Office unlocked inside Admin)
import { adminToken } from './adminSession';

export async function loadOfficeStatus(): Promise<OfficeStatus | null> {
  try {
    officeStatus.value = await api.getOfficeStatus(adminToken() ?? undefined);
  } catch {
    officeStatus.value = null;
  }
  return officeStatus.value;
}

/** Office button: Admin PIN (the shared coach PIN is not enough), then load. */
export async function openOffice(): Promise<boolean> {
  const st = officeStatus.value ?? (await loadOfficeStatus());
  // v1.14.35 (Gabe item 9): Office is for Gabe and Renee only (the server refuses anyone else the Admin session it needs)
  const { adminLimitedNow } = await import('./adminAccess');
  if (adminLimitedNow()) return false;
  const pinsOnly = !!st?.pinsOnly && !st.enabled; // v1.11.0 (LIVE): Office is off, only Passwords & PINs opens
  if (st && !st.enabled && !pinsOnly) {
    showToast('Admin mode is off on this site.', 'warn');
    return false;
  }
  // v1.14.36 (Gabe item 8, MIMA_ADMIN_OFFICE): Office lives inside Admin ("Office & settings", with Back to Attendance)
  if (st?.adminOffice) {
    const { adminAppVisible, openAdminApp } = await import('../ui/AdminAppHook');
    if (adminAppVisible()) {
      await openAdminApp('office');
      return true;
    }
  }
  const s = await requestPin('admin', pinsOnly ? 'Passwords & PINs needs the Admin PIN.' : 'Admin needs Gabe\'s or Renee\'s PIN.');
  if (!s || s.role !== 'admin') return false;
  officeOpen.value = true;
  if (pinsOnly) {
    officeTab.value = 'pins'; // nothing else is loaded or shown: no Office reads at all
    return true;
  }
  // v1.9.5: the "Today" home is the first screen when MIMA_OFFICE_TODAY is on.
  if (st?.home && officeTab.value === 'today') officeTab.value = 'home';
  await refreshOffice();
  return true;
}

/** v1.14.36 (item 8): after Office is unlocked inside Admin, load it the way the Office button does. */
export async function startOfficeInAdmin(): Promise<void> {
  const st = officeStatus.value ?? (await loadOfficeStatus());
  const pinsOnly = !!st?.pinsOnly && !st.enabled;
  if (pinsOnly) {
    officeTab.value = 'pins';
    return;
  }
  if (st?.home && officeTab.value === 'today') officeTab.value = 'home';
  await refreshOffice();
}

export async function refreshOffice(): Promise<void> {
  const t = adminToken();
  if (!t) {
    officeError.value = 'Admin timed out. Close Admin and open it again.';
    return;
  }
  officeLoading.value = true;
  officeError.value = null;
  try {
    officeData.value = await api.getOfficeToday(t);
  } catch (e) {
    officeError.value = e instanceof ApiError ? e.message : "Couldn't load Admin. Check the connection and try again.";
  } finally {
    officeLoading.value = false;
  }
}

export interface OfficeRow {
  item: OfficeItem;
  marks: LocalMarks;
  stage: Stage;
  cadence: Cadence;
  bucket: DueBucket;
}

/**
 * v1.14.52 (CALAHR round 4, item 3): test, sample and duplicate leads ("Child of Zap TEST - delete me", "Child of Gabe Sample",
 * "Child of Gabe Livecheck", "This is a duplicate for …") are left out of Follow-ups and Pipeline. Display only: nothing is
 * deleted or changed in Airtable.
 */
export function isJunkLeadName(name: string | null | undefined): boolean {
  const n = String(name ?? '');
  if (/\b(test|sample|livecheck|delete me|dummy|duplicate|deprecated)\b/i.test(n) || /^\s*this is a duplicate/i.test(n)) return true;
  // v1.14.54 (CALAHR round 5, item 2): cleanup tags and placeholder leads.
  if (/\bmerged\s+into\b/i.test(n) || /\b(ready|suggested)\s+for\s+deletion\b/i.test(n)) return true;
  if (/unknown[_\s-]?last[_\s-]?name/i.test(n) || /^\s*fb[\s_-]*mi\s*$/i.test(n)) return true;
  if (/^\s*lead\s*\(no name\)/i.test(n) || displayLeadName(n).startsWith(NO_NAME_LEAD)) return true;
  return false;
}
/**
 * v1.14.59 (CALAHR 1615 #3): names that are lead/import placeholders, not people, kept out of the Inbox link picker:
 * the Do today junk rules plus machine-made names ("child_of_X ..._Meta_Lead", "salesPosInterest Delgado", "Co ?").
 */
export function isPlaceholderStudentName(name: string | null | undefined): boolean {
  const n = String(name ?? '').trim();
  if (!n || isJunkLeadName(n)) return true;
  if (n.includes('?') || /[A-Za-z]_[A-Za-z]/.test(n) || /\bchild[_\s]of\b/i.test(n) || /_?meta_?lead\b/i.test(n)) return true;
  if (/\b[a-z]+[A-Z][a-z]+[A-Z][a-z]*\b/.test(n)) return true; // camelCase field-ish tokens like salesPosInterest
  return !/[A-Za-zÀ-ÿ]{2}/.test(n);
}
/** v1.14.52 (CALAHR round 4, item 3): overdue by more than this many days = "Old & stale" (behind a filter, not in the default list). */
export const STALE_OVERDUE_DAYS = 60;
export const showStaleFollowups = signal(false);
/** v1.14.54 (CALAHR round 5, items 1 and 2): Pipeline's own stale toggle, and "N hidden (test/duplicate)" (so nothing is truly invisible). */
export const showStalePipeline = signal(false);
export const showHiddenLeads = signal(false);
export const hiddenLeadCount = computed(() => (officeData.value?.items ?? []).filter((item) => isJunkLeadName(item.name)).length);
/** Pipeline: due more than 60 days ago, or more than 60 days out. */
export function isStalePipelineRow(r: { cadence: { due: string | null } }, today: string): boolean {
  const due = r.cadence.due;
  return !!due && (due < addDays(today, -STALE_OVERDUE_DAYS) || due > addDays(today, STALE_OVERDUE_DAYS));
}

export const officeRows = computed<OfficeRow[]>(() => {
  const d = officeData.value;
  if (!d) return [];
  const today = d.today;
  return d.items.filter((item) => showHiddenLeads.value || !isJunkLeadName(item.name)).map((item) => {
    const marks = officeMarks.value[item.id] ?? {};
    const cadence = cadenceOf(item, today, marks);
    return { item, marks, stage: cadence.stage, cadence, bucket: bucketOf(cadence.due, today, marks) };
  });
});

const dueOrder = (a: OfficeRow, b: OfficeRow) => (a.cadence.due ?? '9999').localeCompare(b.cadence.due ?? '9999') || a.item.name.localeCompare(b.item.name);
const isStale = (r: OfficeRow) => r.bucket === 'overdue' && !!r.cadence.due && !!officeData.value && r.cadence.due < addDays(officeData.value.today, -STALE_OVERDUE_DAYS);
export const dueRows = computed(() => ({
  overdue: officeRows.value.filter((r) => r.bucket === 'overdue' && !isStale(r)).sort(dueOrder),
  stale: officeRows.value.filter(isStale).sort(dueOrder),
  today: officeRows.value.filter((r) => r.bucket === 'today').sort(dueOrder),
  upcoming: officeRows.value.filter((r) => r.bucket === 'upcoming').sort(dueOrder),
}));
export const dueCount = computed(() => dueRows.value.overdue.length + dueRows.value.today.length);
export const openRequests = computed(() => memberRequests.value.filter((r) => r.status !== 'done'));
export const unappliedActions = computed(() => officeActions.value.filter((a) => !a.applied));
export const openNotes = computed<OfficeNote[]>(() => officeData.value?.notes ?? []);

// v1.14.52 (CALAHR round 4, item 1): Follow-up cards ask within a short window and share ONE request per 25 students.
// v1.14.85 (CALAHR item 7): same as Check-ins: no session / failure / over 10 s -> 'error' (Try again), never an endless "looking up".
const officeGuardianBatch = createIdBatcher(async (ids) => {
  const t = adminToken();
  let got: Record<string, { guardians: { name: string; phone: string | null }[] }> | null = null;
  try {
    if (t) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      got = await Promise.race([api.getOfficeGuardiansBatch(ids, t), new Promise<null>((r) => { timer = setTimeout(() => r(null), 10_000); })]).finally(() => clearTimeout(timer));
    }
  } catch {
    got = null;
  }
  const next = { ...officeGuardians.value };
  for (const id of ids) {
    if (!got) { next[id] = 'error'; continue; }
    const g = got[id]?.guardians ?? [];
    next[id] = g.length ? g : 'none';
  }
  officeGuardians.value = next;
});
export function loadGuardians(studentId: string, force = false): Promise<void> {
  const t = adminToken();
  const cur = officeGuardians.value[studentId];
  if (!t) {
    officeGuardians.value = { ...officeGuardians.value, [studentId]: 'error' };
    return Promise.resolve();
  }
  if (!force && cur && cur !== 'none' && cur !== 'error') return Promise.resolve();
  officeGuardians.value = { ...officeGuardians.value, [studentId]: 'loading' };
  return officeGuardianBatch(studentId);
}
export function guardianOf(studentId: string): { name: string; phone: string | null } | null {
  const g = officeGuardians.value[studentId];
  return Array.isArray(g) ? g[0] : null;
}

export function draftTextFor(r: OfficeRow): string {
  const edited = officeDrafts.value[r.item.id];
  if (edited !== undefined) return edited;
  return draftFor(r.item, r.cadence, guardianOf(r.item.id)?.name ?? null, { storeLink: storeLink.value || undefined, today: officeToday() });
}
export function editDraft(studentId: string, text: string) {
  officeDrafts.value = { ...officeDrafts.value, [studentId]: text };
}

function patchMarks(id: string, p: Partial<LocalMarks>) {
  setMarks({ ...officeMarks.value, [id]: { ...(officeMarks.value[id] ?? {}), ...p } });
}

/** Renee did something (call, text, in person...). Saved on this iPad; listed under "Copy into Airtable". */
export function markDone(item: OfficeItem, a: { action: string; note: string; nextBy: string | null; nextNeeded: string | null; stage?: Stage }): OfficeAction {
  const today = officeToday();
  const at = new Date().toISOString();
  const entry: OfficeAction = { id: randomId(), studentId: item.id, studentName: item.name, at, ...a };
  setActions([entry, ...officeActions.value]);
  patchMarks(item.id, { lastActionOn: today, nextBy: a.nextBy, skipUntil: undefined, ...(a.stage ? { stage: a.stage } : {}) });
  // v1.9.1 (P2): only when the server says Office writes are on (MIMA_OFFICE_WRITES=1). Otherwise it stays a draft.
  if (officeStatus.value?.writes) void writeAction(entry.id);
  return entry;
}

/**
 * v1.14.55: Do today "Snooze". Moves the next follow-up date out and keeps the action text. It is NOT a contact, so it does
 * not change the last-action date. Same saved action (and Undo) as Mark done; it reaches Airtable only when Office writes are on.
 */
export function snoozeItem(item: OfficeItem, until: string): OfficeAction {
  const at = new Date().toISOString();
  const entry: OfficeAction = { id: randomId(), studentId: item.id, studentName: item.name, at, action: 'Record Note', note: `Snoozed in Do today until ${until}.`, nextBy: until, nextNeeded: item.actionNeeded ?? null };
  setActions([entry, ...officeActions.value]);
  patchMarks(item.id, { nextBy: until, skipUntil: undefined });
  if (officeStatus.value?.writes) void writeAction(entry.id);
  return entry;
}

/** v1.14.55: Do today "Done": closes the follow-up (clears the action text and date). Logged, with Undo while writes are on. */
export function completeItem(item: OfficeItem): OfficeAction {
  return markDone(item, { action: 'Record Note', note: 'Marked done in Do today.', nextBy: null, nextNeeded: null });
}

const patchAction = (id: string, p: Partial<OfficeAction>) => setActions(officeActions.value.map((x) => (x.id === id ? { ...x, ...p } : x)));

/** v1.9.1 (P2): write one saved action to Airtable (5 Students fields; logged on the server for undo). */
export async function writeAction(id: string): Promise<boolean> {
  const a = officeActions.value.find((x) => x.id === id);
  const t = adminToken();
  if (!a || !t || !officeStatus.value?.writes) return false;
  patchAction(id, { written: 'saving' });
  try {
    const out = await api.officeAction(a.studentId, { requestId: `oa_${a.id}`.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64), recordAction: a.action, note: a.note || undefined, actionNeeded: a.nextNeeded ?? '', actionNeededBy: a.nextBy ?? '' }, t);
    patchAction(id, { written: 'saved', logId: out.entry.id, applied: true });
    showToast(`Saved to Airtable for ${a.studentName}. You can undo it under Today.`);
    return true;
  } catch (e) {
    patchAction(id, { written: 'failed' });
    showToast(e instanceof ApiError && e.status === 403 ? 'Not saved to Airtable (Admin PIN timed out or writes are off). It is kept on this iPad.' : 'Not saved to Airtable. It is kept on this iPad; try again from Today.', 'warn', 4500);
    return false;
  }
}

/** v1.9.1 (P2): put Airtable back the way it was before one write (refused if someone changed those fields since). */
export async function undoAction(id: string): Promise<boolean> {
  const a = officeActions.value.find((x) => x.id === id);
  const t = adminToken();
  if (!a?.logId || !t) return false;
  try {
    await api.officeUndo(a.logId, t);
    patchAction(id, { written: 'undone', applied: false });
    showToast('Undone in Airtable.');
    return true;
  } catch (e) {
    showToast(e instanceof ApiError && e.status === 409 ? 'Someone changed those fields in Airtable since, so it was not undone. Fix it in Airtable.' : "Couldn't undo. Try again.", 'warn', 4500);
    return false;
  }
}

/** Approve (Renee): the text goes to the Messages review queue. A coach still approves + sends it. */
export function approveFollowup(r: OfficeRow): boolean {
  const g = guardianOf(r.item.id);
  const text = draftTextFor(r).trim();
  if (!text) return false;
  if (!g?.phone) {
    showToast('No guardian phone on file. Add it in Airtable, or use Mark done after you call.', 'warn', 4200);
    return false;
  }
  queueProposal({
    kind: 'prospect-followup',
    studentName: r.item.name,
    classLabel: r.cadence.why || 'Admin follow-up',
    date: officeToday(),
    guardianName: g.name,
    guardianPhone: g.phone,
    text,
    note: `Drafted in Admin (${r.cadence.why || r.stage}). A coach approves and sends it.`,
  });
  const today = officeToday();
  const every = r.cadence.step >= 4 ? null : addDays(today, 7);
  // v1.9.1: "Record Note", not "Sent SMS text message": the text has not gone out yet (a coach still sends it).
  markDone(r.item, { action: 'Record Note', note: `Text drafted in Admin, waiting for coach review: "${text.slice(0, 80)}${text.length > 80 ? '…' : ''}"`, nextBy: every, nextNeeded: every ? `Follow up (week ${Math.min(4, r.cadence.step + 1)} of 4)` : 'Move to Not now if no answer' });
  const { [r.item.id]: _done, ...rest } = officeDrafts.value;
  officeDrafts.value = rest;
  showToast('Sent to the coach review queue (Messages). Nothing was texted yet.');
  return true;
}

export function skipFollowup(r: OfficeRow) {
  patchMarks(r.item.id, { skipUntil: addDays(officeToday(), 1) });
}
export function moveStage(item: OfficeItem, stage: Stage) {
  patchMarks(item.id, { stage });
}
export function markApplied(id: string, applied = true) {
  setActions(officeActions.value.map((a) => (a.id === id ? { ...a, applied } : a)));
}

/** Exactly what to type into Airtable (Students) for one saved action; proposal P2 would do this automatically. */
export function airtableLinesFor(a: OfficeAction): string {
  const lines = [
    `Students › ${a.studentName}`,
    `  last_action_taken_on = ${new Date(a.at).toLocaleString('en-US', { timeZone: STUDIO_TZ, dateStyle: 'medium', timeStyle: 'short' })} HST`,
    `  record_action = ${a.action}`,
    `  note_to_record_regarding_communications: add "${a.note.replace(/"/g, "'")} - Renee"`,
    `  action_needed = ${a.nextNeeded ?? '(clear)'}`,
    `  action_needed_by = ${a.nextBy ?? '(clear)'}`,
  ];
  return lines.join('\n');
}

// ---------- member requests ----------
export function newRequest(p: { type: RequestType; studentName: string; studentId?: string | null; guardianName?: string | null; guardianPhone?: string | null; details: string }): MemberRequest {
  const now = new Date().toISOString();
  const r: MemberRequest = {
    id: randomId(),
    type: p.type,
    studentId: p.studentId ?? null,
    studentName: p.studentName.trim(),
    guardianName: p.guardianName?.trim() || null,
    guardianPhone: p.guardianPhone?.trim() || null,
    details: p.details.trim(),
    status: 'new',
    checks: {},
    reply: replyDraft(p.type, { guardian: p.guardianName ?? null, student: p.studentName, details: p.details, giLink: giLink.value }),
    createdAt: now,
    updatedAt: now,
    log: [{ at: now, text: 'Request added' }],
  };
  setRequests([r, ...memberRequests.value]);
  return r;
}
function patchRequest(id: string, p: Partial<MemberRequest>, logText?: string) {
  const now = new Date().toISOString();
  setRequests(memberRequests.value.map((r) => (r.id === id ? { ...r, ...p, updatedAt: now, log: logText ? [...r.log, { at: now, text: logText }] : r.log } : r)));
}
export function toggleCheck(id: string, stepId: string) {
  const r = memberRequests.value.find((x) => x.id === id);
  if (!r) return;
  const on = !r.checks[stepId];
  const step = CHECKLIST[r.type].find((s) => s.id === stepId);
  const checks = { ...r.checks, [stepId]: on };
  const allDone = CHECKLIST[r.type].every((s) => checks[s.id]);
  patchRequest(id, { checks, status: r.status === 'new' ? 'in-progress' : r.status }, `${on ? 'Done' : 'Undone'}: ${step?.text.slice(0, 60) ?? stepId}`);
  if (allDone) showToast('All steps checked. Mark it Done when the family has the answer.');
}
export function setRequestStatus(id: string, status: RequestStatus) {
  patchRequest(id, { status }, `Status: ${status}`);
}
export function setRequestReply(id: string, reply: string) {
  patchRequest(id, { reply });
}
export function queueRequestReply(id: string): boolean {
  const r = memberRequests.value.find((x) => x.id === id);
  if (!r || !r.guardianPhone) {
    showToast('Add the guardian phone first.', 'warn');
    return false;
  }
  if (hasPlaceholder(r.reply)) {
    showToast('Fill in the [BRACKETS] in the reply first.', 'warn');
    return false;
  }
  queueProposal({ kind: 'member-reply', studentName: r.studentName, classLabel: `Request: ${r.type}`, date: officeToday(), guardianName: r.guardianName, guardianPhone: r.guardianPhone, text: r.reply.trim(), note: `Reply to a ${r.type} request, drafted in Admin. A coach approves and sends it.` });
  patchRequest(id, { status: 'waiting-family', checks: { ...r.checks, reply: true } }, 'Reply sent to coach review');
  showToast('Reply sent to the coach review queue (Messages). Nothing was texted yet.');
  return true;
}
