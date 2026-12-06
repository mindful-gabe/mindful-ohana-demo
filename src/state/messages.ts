// v1.8.0 (Gabe, 17 Nov 2026): proposed parent texts, reviewed in the Messages window (bell, top bar).
//
//   trial-followup  When a class is marked complete: every trial who is Present and still has "Invite to join
//                   class" ticked (Coach view, ticked by default) gets Gabe's follow-up text, one per guardian.
//   why-absent      Coach view "Check in on Student (why absent?)" (Absent rows): the check-in text.
//   why-present     Coach view "Check bookings (why present?)" (Present rows): the v1.5.3 make-up booking text.
//
// The coach edits a text inline, or asks AI to change it (server route, Claude), then Approves. Gabe chose
// "drafts only" until a Quo API key is added: Approve offers Copy text / Open in Quo / Mark as sent. Nothing is
// sent by the app. Everything here is kept on this iPad (localStorage); phones come from the coach-only
// guardians read and are shown only in Messages.
import { isHandRewritten } from '../domain/handEdit';
import { computed, signal } from '@preact/signals';
import { api, ApiError, NetworkError, type AbsenceCheckResult, type GuardianContact, type GuardiansInfo, type RecentMessage, type RosterRow, type SmsStatus } from '../api';
import { elevation, requestPin, rowById, showToast } from './store';
import { activeReviewer, endOfDayPrompt, reviewerToken, reviewSignInOpen } from './review';
import { loadEvaluationStatus } from './evaluationStatus';
import { onClassCompleted, type ClassCompleted } from './rosterMode';
import { randomId } from '../lib/sha256';
import './messageTemplate'; // GDB-25: the coach's saved missed-student text (if any) is in place before any draft
import { quoMessageUrl } from '../lib/quo';
import { todayInStudioTz } from '../domain/dates';
import { absenceText, isCheckInAbsence, type AbsenceKid } from '../domain/absenceTexts';
import { addDaysIso, longDay, mergeClosures, nextClassWhen, type Closure } from '../domain/closures';
import { DEFAULT_GI_LINK, mergeClassLinks, missingLinks, normalizeOutcome, OUTCOME_APPROVED, trialOutcomeText, trialReady, type ClassLink, type TrialChild, type TrialOutcome } from '../domain/trialTexts';
import { studio, teamSignOff, voice } from '../config/studio';

// v1.9.0: miss-you, prospect follow-ups and member-request replies join the same review queue (made by Admin mode).
export type MessageKind = 'trial-followup' | 'why-absent' | 'why-present' | 'absence-checkin' | 'absence-known' | 'absence-none' | 'family-update' | 'miss-you' | 'prospect-followup' | 'member-reply' | 'retention-checkin' | 'lost-found' | 'parent-note';
export type MessageStatus = 'proposed' | 'approved' | 'sent' | 'skipped';

export interface ProposedMessage {
  id: string;
  kind: MessageKind;
  rowId: string;
  studentName: string;
  classLabel: string;
  date: string;
  guardianName: string | null;
  /** v1.14.62: a card from this week's absences (the review opens with these). */
  weekAbsence?: boolean;
  studentId?: string;
  guardianPhone: string | null;
  text: string;
  /** The text before the last AI rewrite (Undo). */
  prevText: string | null;
  status: MessageStatus;
  createdAt: number;
  /** Why it was made / what to check before sending. */
  note: string;
  /**
   * v1.8.1 trial follow-ups: the trial children this text is about (siblings share one text per guardian),
   * each with the coach's outcome. Texts made by v1.8.0 have none and keep their old text.
   */
  kids?: TrialChild[];
  /** v1.8.1: the coach changed the text by hand or with AI (a re-draft then keeps it for Undo). */
  edited?: boolean;
  /** v1.8.3: how it was sent ('app' = from the studio Quo line by the app; 'manual' = Mark as sent). */
  sentVia?: 'app' | 'manual';
  sentAt?: string;
  /** The coach session role that sent it (the coach PIN is shared, so this is "coach" or "admin"). */
  sentBy?: string;
  quoId?: string | null;
  /** Quo's status when it accepted the text ("queued" = accepted, delivery not confirmed yet). */
  quoStatus?: string;
  /** Kept so a retry after a dropped connection can never send the same text twice (tied to number + text). */
  sendRequestId?: string;
  sendText?: string;
  /** v1.8.5: the absent children this check-in is about (siblings share one text per guardian). */
  absKids?: AbsenceKid[];
  /** v1.9.0 audit: the text as first proposed, kept once the reviewer edits it. */
  originalText?: string;
  /** v1.14.65: the coach's own words now (typed by hand after the draft): signed without the AI note. An AI rewrite clears it. */
  handEdited?: boolean;
  /** v1.14.66: handEdited before the last AI rewrite (Undo puts it back). */
  prevHandEdited?: boolean;
  /** v1.14.68 (MED-4): the last AI version of the text (the draft, or the last AI rewrite): hand edits are measured against it. */
  aiText?: string;
  prevAiText?: string;
  /** v1.9.0: who approved it with their personal PIN, and when. Only that reviewer can send it. */
  approvedBy?: string;
  approvedByLabel?: string;
  approvedAt?: string;
  /** v1.9.0: exactly what went out (with the reviewer's signature). */
  finalText?: string;
  /** v1.14 (A1): every guardian of the student (for the Primary / other / Both picker) and who this card goes to. */
  guardians?: GuardianContact[];
  recipient?: 'primary' | 'other' | 'both';
  /** v1.14 (A1): "Both": the id of the primary card this second card belongs to. */
  pairOf?: string;
  /** v1.14 (A3/A4): the missed date and the student's class days, so the wording is redone on a later day. */
  absWeekdays?: number[];
  /** v1.14 (A4): why "next week" changed ("Thursday Nov 26 closed: Thanksgiving"), or "Couldn't check the studio calendar". */
  reasonChip?: string | null;
  /** v1.14 (A6): the last 2-3 messages with the family (server-redacted). */
  recent?: RecentMessage[];
  /** v1.14 (A6): family update (break / stopping) and the enrollment status, for the "Suggest status" flag. */
  family?: { kind: 'break' | 'quit'; snippet: string; date: string } | null;
  enrollmentStatus?: string | null;
  statusSuggested?: boolean;
  /** v1.14 (A8): the AI's answer to the coach's question about this person (shown on the card, never in the text). */
  aiAnswer?: string | null;
  /** GDB-25: skipped by "Skip everything not from today" (batch id, when, and the status before, for Undo / the audit list). */
  bulkSkip?: { batch: string; at: string; prev: MessageStatus };
}

export const KIND_TITLE: Record<MessageKind, string> = {
  'trial-followup': 'Trial follow-up',
  'why-absent': 'Check in (why absent?)',
  'why-present': 'Book make-ups (why present?)',
  'absence-checkin': 'Absence check-in',
  'absence-known': 'Absence known',
  'absence-none': 'No text needed',
  'family-update': 'Family update',
  'miss-you': 'We miss you',
  'prospect-followup': 'Prospect follow-up',
  'member-reply': 'Member request reply',
  'retention-checkin': 'Check-in (we miss you)',
  'lost-found': 'Lost & Found',
  'parent-note': 'Message to parent',
};

const KEY = 'mima.v18.messages';
const STORE_KEY = 'mima.v18.storeLink';
const INVITE_KEY = 'mima.v18.invite';
const LINKS_KEY = 'mima.v181.classLinks';
const GI_KEY = 'mima.v181.giLink';
const KEEP_MS = 30 * 24 * 3600_000;

function load<T>(key: string, fallback: T): T {
  try {
    const v = globalThis.localStorage?.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, v: unknown) {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(v));
  } catch {
    // private mode / full: keep in memory
  }
}

/**
 * v1.14.80 (CALAHR item 1, bell 66 -> 86 -> 90): v1.14.71 queued a week-absence draft for every class a student was merely not
 * Present in (attendance never taken). v1.14.72 fixed the rule, but those drafts stayed on each iPad and inflated every count.
 * Once per iPad: drop week-absence drafts that are still untouched (proposed, never edited, never approved) and forget which
 * absences were queued, so the next Messages open re-queues only classes MARKED Absent. Edited / approved / sent cards stay.
 */
export const WEEK_ABSENCE_PURGE_STORAGE = 'mima.v11480.weekAbsencePurged';
export function purgeStaleWeekAbsences(list: ProposedMessage[]): ProposedMessage[] {
  try {
    if (globalThis.localStorage?.getItem(WEEK_ABSENCE_PURGE_STORAGE)) return list;
    const kept = list.filter((m) => !(m.weekAbsence && m.status === 'proposed' && !m.edited && !m.handEdited));
    globalThis.localStorage?.removeItem('mima.weekAbsenceQueued');
    globalThis.localStorage?.setItem(WEEK_ABSENCE_PURGE_STORAGE, '1');
    if (kept.length !== list.length) save(KEY, kept);
    return kept;
  } catch {
    return list;
  }
}
export const messages = signal<ProposedMessage[]>(purgeStaleWeekAbsences(load<ProposedMessage[]>(KEY, []).filter((m) => Date.now() - m.createdAt < KEEP_MS)));
export const messagesOpen = signal(false);
export const storeLink = signal<string>(load<string>(STORE_KEY, ''));
/** rowId -> ticked? (absent = ticked, the default for trials) */
export const inviteTicks = signal<Record<string, boolean>>(load<Record<string, boolean>>(INVITE_KEY, {}));

/** v1.8.1: one purchase link per class ID, and the child gi link. Kept on this iPad; editable in Messages. */
export const classLinks = signal<ClassLink[]>(mergeClassLinks(load<ClassLink[] | null>(LINKS_KEY, null)));
export const giLink = signal<string>(load<string>(GI_KEY, DEFAULT_GI_LINK));

export const pendingCount = computed(() => messages.value.filter((m) => m.status === 'proposed' || m.status === 'approved').length);

function setMessages(next: ProposedMessage[]) {
  messages.value = next;
  save(KEY, next);
}
function patchMessage(id: string, p: Partial<ProposedMessage>) {
  setMessages(messages.value.map((m) => (m.id === id ? { ...m, ...p } : m)));
}

export function setClassLinks(list: ClassLink[], gi: string) {
  classLinks.value = list
    .map((l) => ({ code: l.code.trim().toUpperCase(), when: l.when.trim(), link: l.link.trim() }))
    .filter((l) => l.code);
  giLink.value = gi.trim();
  save(LINKS_KEY, classLinks.value);
  save(GI_KEY, giLink.value);
  // Re-draft trial texts that are still waiting for approval, so new links show up.
  setMessages(messages.value.map((m) => (m.kids && m.status === 'proposed' ? redraftKeep(m, 'Purchase links changed.') : m)));
}

export function setStoreLink(v: string) {
  storeLink.value = v.trim();
  save(STORE_KEY, storeLink.value);
}

// ---------- trials and the invite tick ----------
export function isTrial(detail: string | null | undefined): boolean {
  const d = (detail || '').trim().toLowerCase();
  return d === 'trial' || d === 't - trial';
}
export function inviteTicked(rowId: string): boolean {
  return inviteTicks.value[rowId] !== false;
}
export function setInviteTicked(rowId: string, on: boolean) {
  const next = { ...inviteTicks.value, [rowId]: on };
  inviteTicks.value = next;
  save(INVITE_KEY, next);
}

// ---------- templates ----------
const first = (name: string | null | undefined) => (name || '').trim().split(/\s+/)[0] || '';
const studentFirst = (r: Pick<RosterRow, 'studentName' | 'firstName'>) => (r.firstName || first(r.studentName) || 'your student').trim();

/**
 * v1.14.71 contact share: a server-made draft (consent ask or release) joins this iPad's review queue as "proposed", once (by id).
 * A coach reads it and sends it by hand like any other text. Never sends. Returns false when it was already here.
 */
export function adoptDraft(d: ProposedMessage): boolean {
  if (!d?.id || messages.value.some((m) => m.id === d.id)) return false;
  const m: ProposedMessage = { ...d, status: 'proposed', prevText: null, createdAt: Number.isFinite(d.createdAt) ? d.createdAt : Date.now(), rowId: d.rowId ?? '', note: d.note ?? NOTE[d.kind] };
  setMessages([m, ...messages.value]);
  return true;
}

/** v1.9.0: let Admin mode (and tests) add a ready-made proposal to the ONE review queue. Never sends. */
export function queueProposal(p: Pick<ProposedMessage, 'kind' | 'studentName' | 'classLabel' | 'date' | 'guardianName' | 'guardianPhone' | 'text'> & { rowId?: string; note?: string; weekAbsence?: boolean; studentId?: string }): ProposedMessage {
  const m: ProposedMessage = { id: randomId(), prevText: null, status: 'proposed', createdAt: Date.now(), ...p, rowId: p.rowId ?? '', note: p.note ?? NOTE[p.kind] };
  setMessages([m, ...messages.value]);
  return m;
}

export function templateFor(kind: MessageKind, guardianName: string | null, row: Pick<RosterRow, 'studentName' | 'firstName'>, link = storeLink.value): string {
  const g = first(guardianName) || 'there';
  const s = studentFirst(row);
  if (kind === 'trial-followup') {
    // Gabe's wording, 17 Nov 2026. [STORE LINK] until the store link is set in Messages.
    return `Hi ${g}, how did ${s} like their class today? Do they want to continue? Here's the link to our store to purchase their spots (or spot. We recommend 2x/week but the choice is yours): ${link || '[STORE LINK]'}. Or respond here with any questions or hesitations so we can address them. Thanks!`;
  }
  // v1.12.x (Gabe t266u): the coach writes a message to a parent themselves (no template).
  if (kind === 'parent-note') return '';
  if (kind === 'why-absent') {
    // check-in draft.
    return `${voice().greeting} ${g}, we're missing ${s} at class right now. Is everything alright? Hope to see you soon! ${teamSignOff()}`;
  }
  // why-present: v1.5.3 make-up booking draft.
  return `${voice().greeting} ${g}! ${s} came to class today, which wasn't on their usual schedule. If it was a make-up, please book make-ups ahead at ${studio.operations.makeupBookingUrl} (code ${studio.operations.makeupCode}) so we can plan for them. ${voice().thanks}! ${teamSignOff()}`;
}

const NOTE: Record<MessageKind, string> = {
  'trial-followup': 'Trial was Present and "Invite to join class" was ticked when the class was marked complete.',
  'why-absent': 'Before sending, check Quo for recent messages from this family (sick, schedule change). The automatic check needs the Quo API key.',
  'why-present': 'Before sending, check Quo for a booking or message about today. The automatic check needs the Quo API key.',
  'absence-checkin': 'Absent after the class was marked complete.',
  'absence-known': 'Absence known.',
  'absence-none': 'No text needed.',
  'family-update': 'The family wrote about a break. No absence text was drafted.',
  'miss-you': 'No class for a while. Check Quo and the family notes before sending.',
  'prospect-followup': "Renee's prospect cadence (Admin mode).",
  'member-reply': 'Reply to a member request (Admin mode).',
  'retention-checkin': 'Check-in from the "We miss you" list (attendance dropping, no class in 14+ days, or back from a pause).',
  'lost-found': 'Left-behind items: one text per guardian of the students who came today. The link opens the public Lost & Found page (photos only, no names).',
  'parent-note': 'A coach chose "Need to send a message to parent". Write what you want to tell them; nothing is sent until you approve it and send it.',
};

async function coachTokenFor(lede: string, given?: string | null): Promise<string | null> {
  if (given) return given;
  const e = elevation.value;
  if (e && e.expiresAt > Date.now() && e.role !== 'device') return e.token;
  const s = await requestPin('coach', lede);
  return s ? s.token : null;
}

// ---------- v1.8.1: post-trial outcome texts ----------
const TRIAL_NOTE_WAIT = 'Pick how the trial went to draft the text.';
const TRIAL_NOTE_PROPOSED = 'Wording for this outcome is PROPOSED: Gabe has not approved it yet. Read it closely before approving.';

/** Rebuild a trial text from its children's outcomes (keeps the previous text for Undo). */
function redraft(m: ProposedMessage): ProposedMessage {
  if (!m.kids) return m;
  const text = trialOutcomeText({ guardianFirst: first(m.guardianName), kids: m.kids, date: m.date, today: todayInStudioTz(), links: classLinks.value, giLink: giLink.value });
  const notes: string[] = [];
  if (!trialReady(m.kids)) notes.push(TRIAL_NOTE_WAIT);
  else {
    if (m.kids.some((k) => { const o = normalizeOutcome(k.outcome); return !!o && !OUTCOME_APPROVED[o]; })) notes.push(TRIAL_NOTE_PROPOSED);
    const miss = missingLinks(m.kids, classLinks.value);
    if (miss.length) notes.push(`No purchase link saved for ${miss.join(', ')}: add it under Purchase links below, or edit the text.`);
  }
  if (!m.guardianPhone) notes.push('No guardian phone found: add one in Airtable, or copy the text.');
  notes.push('Nothing is sent until you approve it and send it from Quo.');
  return { ...m, text, note: notes.join(' ') };
}

/** Re-draft, keeping a hand / AI edit for Undo (and saying so) instead of losing it silently. */
function redraftKeep(m: ProposedMessage, why: string): ProposedMessage {
  const next = redraft(m);
  if (m.edited && m.text && m.text !== next.text) {
    return { ...next, prevText: m.text, edited: false, note: `${why} The text was re-drafted; Undo brings back your edited version. ${next.note}` };
  }
  return { ...next, prevText: m.text && m.text !== next.text ? m.text : m.prevText };
}

/**
 * Apply a change to one trial child on EVERY proposed trial card for that child (a child with two guardians has
 * two cards; both parents must get the same outcome).
 */
function updateTrialChild(id: string, rowId: string, change: (k: TrialChild) => TrialChild) {
  const base = messages.value.find((x) => x.id === id);
  if (!base?.kids) return;
  setMessages(
    messages.value.map((m) => {
      if (m.kind !== 'trial-followup' || !m.kids || m.status !== 'proposed' || m.date !== base.date || !m.kids.some((k) => k.rowId === rowId)) return m;
      const kids = m.kids.map((k) => (k.rowId === rowId ? change(k) : k));
      return redraftKeep({ ...m, kids }, 'The outcome changed.');
    }),
  );
}

export function setTrialOutcome(id: string, rowId: string, outcome: TrialOutcome) {
  updateTrialChild(id, rowId, (k) => ({ ...k, outcome, otherClassCode: outcome === 'another-trial' ? k.otherClassCode ?? null : null }));
}

export function setTrialOtherClass(id: string, rowId: string, code: string) {
  updateTrialChild(id, rowId, (k) => ({ ...k, otherClassCode: code || null }));
}

/** A placeholder like "[ID_05 link]" or "[class link]" still in the text. */
export function hasLinkPlaceholder(text: string): boolean {
  return /\[[^\]]*link\]/i.test(text);
}

/** Approve needs a text, and for trial texts an outcome for every child. */
export function canApprove(m: ProposedMessage): boolean {
  return !!m.text.trim() && !hasLinkPlaceholder(m.text) && (!m.kids || trialReady(m.kids));
}

/** Same family: same guardian phone (or, with no phone, the same guardian name) on the same day. */
function sameFamily(m: ProposedMessage, g: GuardianContact | null, date: string): boolean {
  // Approved-but-not-sent cards count too: a sibling who trialed later the same day still joins the ONE text.
  if (m.kind !== 'trial-followup' || !m.kids || (m.status !== 'proposed' && m.status !== 'approved') || m.date !== date) return false;
  const a = e164(m.guardianPhone);
  const b = e164(g?.phone ?? null);
  if (a || b) return a === b;
  return !!g?.name && (m.guardianName ?? '').trim().toLowerCase() === g.name.trim().toLowerCase();
}

/** v1.8.1: one trial follow-up per guardian; a sibling who trialed the same day joins the same text. */
async function proposeTrial(row: RosterRow, classLabel: string, classCode: string | null, token: string | null): Promise<number> {
  if (messages.value.some((m) => m.kind === 'trial-followup' && m.status !== 'skipped' && (m.rowId === row.id || m.kids?.some((k) => k.rowId === row.id)))) return 0;
  let info: GuardiansInfo = { guardians: [], pronoun: null };
  if (token) {
    try {
      info = await api.getGuardians(row.id, token);
    } catch {
      info = { guardians: [], pronoun: null };
    }
  }
  const kid: TrialChild = { rowId: row.id, firstName: studentFirst(row), classLabel: row.className || classLabel, classCode, pronoun: info.pronoun, outcome: null, otherClassCode: null };
  const list: (GuardianContact | null)[] = info.guardians.length ? info.guardians : [null];
  let current = messages.value;
  let n = 0;
  for (const g of list) {
    const fam = current.find((m) => sameFamily(m, g, row.date));
    if (fam) {
      const wasApproved = fam.status === 'approved';
      let merged = redraftKeep(
        { ...fam, status: 'proposed', kids: [...(fam.kids ?? []), kid], studentName: `${fam.studentName} & ${row.studentName}`, classLabel: fam.classLabel === classLabel ? fam.classLabel : `${fam.classLabel} & ${classLabel}` },
        `${kid.firstName}'s trial was added to this family's text.`,
      );
      if (wasApproved) merged = { ...merged, note: `${kid.firstName} also trialed today, so this approved text went back for review: pick ${kid.firstName}'s outcome and approve again. ${merged.note}` };
      current = current.map((m) => (m.id === fam.id ? merged : m));
    } else {
      const m = redraft({
        id: randomId(),
        kind: 'trial-followup',
        rowId: row.id,
        studentName: row.studentName,
        classLabel,
        date: row.date,
        guardianName: g?.name ?? null,
        guardianPhone: g?.phone ?? null,
        text: '',
        prevText: null,
        status: 'proposed',
        createdAt: Date.now(),
        note: '',
        kids: [kid],
      });
      current = [m, ...current];
      n++;
    }
  }
  setMessages(current);
  return n || 1;
}

/** One proposed text per guardian (or one with no recipient when none is on file). */
export async function proposeFor(kind: MessageKind, row: RosterRow, classLabel: string, opts: { coachToken?: string | null; quiet?: boolean; classCode?: string | null } = {}): Promise<number> {
  if (kind === 'trial-followup') {
    const token = await coachTokenFor('Proposed texts need the coach PIN.', opts.coachToken);
    return proposeTrial(row, classLabel, opts.classCode ?? null, token);
  }
  if (messages.value.some((m) => m.kind === kind && m.rowId === row.id && m.status !== 'skipped')) {
    if (!opts.quiet) showToast('That text is already in Messages.');
    return 0;
  }
  let guardians: GuardianContact[] = [];
  const token = await coachTokenFor('Proposed texts need the coach PIN.', opts.coachToken);
  if (token) {
    try {
      guardians = (await api.getGuardians(row.id, token)).guardians;
    } catch {
      guardians = [];
    }
  }
  const list: (GuardianContact | null)[] = guardians.length ? guardians : [null];
  const made: ProposedMessage[] = list.map((g) => ({
    id: randomId(),
    kind,
    rowId: row.id,
    studentName: row.studentName,
    classLabel,
    date: row.date,
    guardianName: g?.name ?? null,
    guardianPhone: g?.phone ?? null,
    text: templateFor(kind, g?.name ?? null, row),
    prevText: null,
    status: 'proposed',
    createdAt: Date.now(),
    note: guardians.length ? NOTE[kind] : `${NOTE[kind]} No guardian phone found: add one in Airtable, or copy the text.`,
  }));
  setMessages([...made, ...messages.value]);
  if (!opts.quiet) showToast(`Proposed text added to Messages (${made.length}).`);
  return made.length;
}

/**
 * v1.12.0 (Gabe t266u): the quick note "Need to send a message to parent" files ONE card per guardian in Messages
 * with an EMPTY text. In the review the card asks "What was the message you wanted to tell <parent>?"; the coach writes
 * it (or asks AI to tidy it), approves and sends as usual. Nothing is sent automatically. Stored on this iPad with the
 * other proposed texts, so it is waiting in the review even if the coach taps the note mid-class.
 */
export async function proposeParentMessage(row: RosterRow, classLabel: string, opts: { coachToken?: string | null; why?: string } = {}): Promise<number> {
  if (messages.value.some((m) => m.kind === 'parent-note' && m.rowId === row.id && m.status === 'proposed' && !m.text.trim())) {
    showToast('A message to the parent is already waiting in Messages.');
    return 0;
  }
  let guardians: GuardianContact[] = [];
  const token = await coachTokenFor('A message to the parent needs the coach PIN.', opts.coachToken);
  if (token) {
    try {
      guardians = (await api.getGuardians(row.id, token)).guardians;
    } catch {
      guardians = [];
    }
  }
  const list: (GuardianContact | null)[] = guardians.length ? guardians : [null];
  const why = opts.why ? ` Coach's note: ${opts.why}` : '';
  const made: ProposedMessage[] = list.map((g) => ({
    id: randomId(),
    kind: 'parent-note',
    rowId: row.id,
    studentName: row.studentName,
    classLabel,
    date: row.date,
    guardianName: g?.name ?? null,
    guardianPhone: g?.phone ?? null,
    text: '',
    prevText: null,
    status: 'proposed',
    createdAt: Date.now(),
    note: `${NOTE['parent-note']}${why}${guardians.length ? '' : ' No guardian phone found: add one in Airtable, or copy the text.'}`,
  }));
  setMessages([...made, ...messages.value]);
  showToast(`Added to Messages: you'll be asked what to tell ${made.length > 1 ? 'the parents' : first(made[0].guardianName) || 'the parent'} when you review texts.`);
  return made.length;
}

/** The question a "parent-note" card asks in the review. */
export function parentPromptFor(m: Pick<ProposedMessage, 'guardianName' | 'studentName'>): string {
  const g = first(m.guardianName);
  return `What was the message you wanted to tell ${g || `${first(m.studentName) || 'the student'}'s parent`}?`;
}

/** v1.8.0: after "Mark attendance completed": trials who were Present with the invite ticked. */
export function trialsToFollowUp(rows: RosterRow[]): RosterRow[] {
  return rows.filter((r) => r.role === 'student' && isTrial(r.attendanceDetail) && r.present && inviteTicked(r.id));
}

async function onCompleted(c: ClassCompleted) {
  const due = trialsToFollowUp(c.rows);
  let n = 0;
  for (const r of due) n += await proposeFor('trial-followup', r, c.classLabel, { coachToken: c.coachToken, quiet: true, classCode: c.classCode ?? null });
  if (n) showToast(`Trial follow-up ready in Messages: pick how each trial went.`);
  // v1.8.5: absence check-ins for this class (never sent by themselves). Today's classes only.
  if (c.date === todayInStudioTz()) {
    dropPresentFromAbsence(c.rows.filter((r) => r.present).map((r) => r.id));
    queueAbsences(c.rows.filter(isCheckInAbsence), c.classLabel);
    await runAbsenceChecks(c.coachToken);
  }
  if (c.lastOfDay) {
    const k = messages.value.filter((m) => (m.kind === 'absence-checkin' || m.kind === 'absence-known') && m.status === 'proposed').length;
    if (k) showToast(`All classes done today: ${k} absence check-in${k === 1 ? '' : 's'} to review in Messages.`, 'info', 6000);
  }
}

// ---------- v1.8.5: absence check-ins ----------
const ABS_KEY = 'mima.v185.absenceQueue';
const HANDLED_STORAGE = 'mima.v185.absenceHandled';
export type QueuedAbsence = { row: RosterRow; classLabel: string };
const todayOnly = (list: QueuedAbsence[]) => list.filter((q) => q?.row?.date === todayInStudioTz());
let absenceQueue: QueuedAbsence[] = todayOnly(load<QueuedAbsence[]>(ABS_KEY, []));
/** Rows already handled today (drafted, known, already texted, or dismissed): never drafted twice in a day. */
function handledToday(): Set<string> {
  const h = load<{ date: string; ids: string[] }>(HANDLED_STORAGE, { date: '', ids: [] });
  return new Set(h.date === todayInStudioTz() ? h.ids : []);
}
function markHandled(ids: string[]) {
  const set = handledToday();
  for (const id of ids) set.add(id);
  save(HANDLED_STORAGE, { date: todayInStudioTz(), ids: [...set] });
}

export function queueAbsences(rows: RosterRow[], classLabel: string) {
  const handled = handledToday();
  absenceQueue = todayOnly(absenceQueue);
  const have = new Set(absenceQueue.map((q) => q.row.id));
  absenceQueue = [...absenceQueue, ...rows.filter((r) => !have.has(r.id) && !handled.has(r.id)).map((row) => ({ row, classLabel }))];
  save(ABS_KEY, absenceQueue);
}

/** A child marked Present after a Coach unlock: drop them from queued checks and from proposed absence cards. */
export function dropPresentFromAbsence(presentIds: string[]) {
  if (!presentIds.length) return;
  const present = new Set(presentIds);
  absenceQueue = absenceQueue.filter((q) => !present.has(q.row.id));
  save(ABS_KEY, absenceQueue);
  const next: ProposedMessage[] = [];
  for (const m of messages.value) {
    const isAbs = (m.kind === 'absence-checkin' || m.kind === 'absence-known') && m.status === 'proposed';
    if (!isAbs) {
      next.push(m);
      continue;
    }
    if (m.kind === 'absence-known' && present.has(m.rowId)) continue;
    const kids = (m.absKids ?? []).filter((k) => !present.has(k.rowId));
    if (m.kind === 'absence-checkin' && !kids.length) continue;
    if (m.kind === 'absence-checkin' && kids.length !== (m.absKids ?? []).length)
      next.push({ ...m, absKids: kids, rowId: kids[0].rowId, text: m.edited ? m.text : absenceDraft(m, kids), note: m.edited ? `A child on this text was marked Present: edit the text. ${m.note}` : m.note });
    else next.push(m);
  }
  setMessages(next);
}

const ABS_NOTE_PROPOSED = 'Wording is PROPOSED (pending Gabe). Nothing is sent until you approve it and tap Send.';
const QUO_NOTE: Record<AbsenceCheckResult['quo'], string> = {
  checked: 'No message from this family in Quo in the last 7 days.',
  no_key: 'Correspondence not checked (no Quo key).',
  failed: 'Correspondence not checked (Quo could not be read).',
};

let absenceRunning = false;

// ---------- v1.14 ----------

/** v1.14 (A4): closures for this review (the studio calendar once per review open, plus the built-in holiday list). */
export const closureState = signal<{ status: 'ok' | 'not_configured' | 'failed' | 'idle'; closures: Closure[] }>({ status: 'idle', closures: [] });
let closuresLoad: Promise<void> | null = null;
export function resetClosures() {
  closuresLoad = null;
  closureState.value = { status: 'idle', closures: [] };
}
async function loadClosures(token: string | null): Promise<void> {
  if (closuresLoad) return closuresLoad;
  const today = todayInStudioTz();
  const from = today;
  const to = addDaysIso(today, 42);
  closuresLoad = (async () => {
    let status: 'ok' | 'not_configured' | 'failed' = 'failed';
    let cal: Closure[] = [];
    if (token) {
      try {
        const r = await api.getClosures(from, to, token);
        status = r.status;
        cal = r.closures;
      } catch {
        status = 'failed';
      }
    }
    closureState.value = { status, closures: mergeClosures(cal, from, to) };
  })();
  return closuresLoad;
}

/** v1.14 (A4): "next week" / "on Thursday, Dec 3" / "after the break", and the reason chip. */
export function whenFor(weekdays: number[] | undefined, today = todayInStudioTz()): { when: string; reason: string | null } {
  const c = closureState.value;
  const r = nextClassWhen({ today, weekdays: weekdays ?? [], closures: c.closures });
  if (c.status === 'failed') return { when: 'next week', reason: "Couldn't check the studio calendar" };
  return r;
}

/** The A2 text for an absence card, worked out for today (day word) and the studio calendar ("next week"). */
export function absenceDraft(m: Pick<ProposedMessage, 'guardianName' | 'date' | 'absWeekdays'>, kids: AbsenceKid[], today = todayInStudioTz()): string {
  return absenceText(first(m.guardianName), kids, { missedDate: m.date, today, when: whenFor(m.absWeekdays, today).when });
}

/** v1.14 (A3): re-word untouched absence drafts when the review is opened on a later day (never "today" for a past day). */
export function refreshAbsenceWording(today = todayInStudioTz()) {
  let changed = false;
  const next = messages.value.map((m) => {
    if (m.kind !== 'absence-checkin' || m.status !== 'proposed' || m.edited || !m.absKids?.length) return m;
    const text = absenceDraft(m, m.absKids, today);
    const reasonChip = whenFor(m.absWeekdays, today).reason;
    if (text === m.text && reasonChip === (m.reasonChip ?? null)) return m;
    changed = true;
    return { ...m, text, reasonChip };
  });
  if (changed) setMessages(next);
}

/** v1.14 (A1): the primary guardian (guardian_1); none marked -> the first with a phone ("no primary on file"). */
export function primaryGuardian(gs: GuardianContact[]): { g: GuardianContact | null; noPrimary: boolean } {
  const p = gs.find((x) => x.primary);
  if (p) return { g: p, noPrimary: false };
  return { g: gs.find((x) => !!x.phone) ?? gs[0] ?? null, noPrimary: gs.length > 0 };
}

const fmtShort = (d: string) => longDay(d).replace(/^(\w{3})\w*, /, '$1 ');

/**
 * Check the queued absent rows (needs a coach session; without one they wait until Messages is opened with the PIN).
 * Small batches (5 rows per call) so each call stays well inside the server's time limit; only the rows the server
 * answered leave the queue. Each row is handled once a day.
 */
export async function runAbsenceChecks(givenToken?: string | null): Promise<number> {
  absenceQueue = todayOnly(absenceQueue);
  const e = elevation.value;
  const token = givenToken || (e && e.expiresAt > Date.now() && e.role !== 'device' ? e.token : null);
  await loadClosures(token);
  refreshAbsenceWording();
  if (!absenceQueue.length || absenceRunning || !token) return 0;
  absenceRunning = true;
  let made = 0;
  try {
    for (let round = 0; round < 20 && absenceQueue.length; round++) {
      const batch = absenceQueue.slice(0, 5);
      let results: AbsenceCheckResult[];
      try {
        results = await api.checkAbsences(batch.map((q) => q.row.id), token);
      } catch {
        break; // stays queued; tried again next time Messages opens
      }
      const answered = new Set(results.map((r) => r.rowId));
      if (!answered.size) break;
      absenceQueue = absenceQueue.filter((q) => !answered.has(q.row.id));
      save(ABS_KEY, absenceQueue);
      made += applyAbsenceResults(results, batch);
    }
  } finally {
    absenceRunning = false;
  }
  return made;
}

/**
 * v1.14: per absent row:
 *  - the family said they're away (sick, travel) -> "Absence known" (no text);
 *  - a make-up is already booked after the miss -> "No text needed" with the reason, and "Text anyway";
 *  - the family wrote about a break / stopping -> a "Family update" card (no absence text) with a "Suggest status" flag
 *    when the enrollment status disagrees;
 *  - else ONE draft per student, to the primary guardian (siblings with the same primary guardian share one text).
 */
export function applyAbsenceResults(results: AbsenceCheckResult[], batch: QueuedAbsence[], today = todayInStudioTz()): number {
  let current = messages.value;
  let made = 0;
  const handled = handledToday();
  const done: string[] = [];
  for (const res of results) {
    const q = batch.find((x) => x.row.id === res.rowId);
    if (!q || res.missing || handled.has(res.rowId)) continue;
    const { row, classLabel } = q;
    done.push(row.id);
    const already = current.some((m) => m.status !== 'skipped' && m.date === row.date && (m.kind === 'why-absent' || m.kind === 'absence-checkin' || m.kind === 'absence-known' || m.kind === 'absence-none' || m.kind === 'family-update') && (m.rowId === row.id || m.absKids?.some((k) => k.rowId === row.id)));
    if (already || res.textedToday) continue;
    const guardians = res.guardians ?? [];
    const { g, noPrimary } = primaryGuardian(guardians);
    const kid: AbsenceKid = { rowId: row.id, firstName: studentFirst(row), classLabel: row.className || classLabel, pronoun: res.pronoun };
    const base = { rowId: row.id, studentName: row.studentName, classLabel: row.className || classLabel, date: row.date, prevText: null, status: 'proposed' as const, createdAt: Date.now(), guardians, recent: res.recent ?? [], absWeekdays: res.weekdays ?? [], enrollmentStatus: res.enrollmentStatus ?? null, absKids: [kid] };
    if (res.known) {
      current = [{ ...base, id: randomId(), kind: 'absence-known', guardianName: g?.name ?? null, guardianPhone: null, text: '', note: `Absence known (${res.known.source === 'quo' ? 'Quo message' : 'Airtable note'}): “${res.known.snippet}” No text drafted.` }, ...current];
      made++;
      continue;
    }
    if (res.family) {
      const said = res.family.kind === 'break' ? 'is on a break' : 'is stopping classes';
      const mismatch = !/break|pause/i.test(res.enrollmentStatus ?? '');
      current = [{ ...base, id: randomId(), kind: 'family-update', guardianName: g?.name ?? null, guardianPhone: g?.phone ?? null, text: '', family: res.family, note: `Family said ${kid.firstName} ${said} (${fmtShort(res.family.date)}): “${res.family.snippet}” No absence text drafted.${mismatch ? ` Enrollment status is “${res.enrollmentStatus ?? 'unknown'}”.` : ''}` }, ...current];
      made++;
      continue;
    }
    if (res.makeup) {
      current = [{ ...base, id: randomId(), kind: 'absence-none', guardianName: g?.name ?? null, guardianPhone: g?.phone ?? null, text: '', note: `Booked make-up ${fmtShort(res.makeup.date)} ${res.makeup.classLabel}`.trim() }, ...current];
      made++;
      continue;
    }
    const phone = e164(g?.phone ?? null);
    const sentToday = current.some((m) => m.status === 'sent' && m.date === row.date && !!phone && e164(m.guardianPhone) === phone);
    if (sentToday) continue;
    const note = `${QUO_NOTE[res.quo]} ${ABS_NOTE_PROPOSED}${noPrimary ? ' No primary guardian on file: sent to the first guardian with a phone.' : ''}${g?.phone ? '' : ' No guardian phone found: add one in Airtable, or copy the text.'}`;
    // Siblings: join a proposed or approved (not yet sent) check-in for the same primary guardian, same day.
    const fam = current.find((m) => m.kind === 'absence-checkin' && !m.pairOf && (m.status === 'proposed' || m.status === 'approved') && m.date === row.date && (phone ? e164(m.guardianPhone) === phone : !!g?.name && m.guardianName === g.name));
    if (fam) {
      const absKids = [...(fam.absKids ?? []), kid];
      const absWeekdays = [...new Set([...(fam.absWeekdays ?? []), ...(res.weekdays ?? [])])];
      const wasApproved = fam.status === 'approved';
      const merged: ProposedMessage = fam.edited
        ? { ...fam, absKids, absWeekdays, status: 'proposed', studentName: `${fam.studentName} & ${row.studentName}`, note: `${kid.firstName} was also absent: add ${kid.firstName} to your edited text, then approve again. ${note}` }
        : { ...fam, absKids, absWeekdays, status: 'proposed', studentName: `${fam.studentName} & ${row.studentName}`, text: absenceDraft({ ...fam, absWeekdays }, absKids, today), note: `${wasApproved ? `${kid.firstName} was also absent, so this approved text went back for review. ` : ''}${note}` };
      current = current.map((m) => (m.id === fam.id ? merged : m));
    } else {
      const card: ProposedMessage = { ...base, id: randomId(), kind: 'absence-checkin', guardianName: g?.name ?? null, guardianPhone: g?.phone ?? null, recipient: 'primary', text: '', note };
      card.text = absenceDraft(card, [kid], today);
      card.reasonChip = whenFor(card.absWeekdays, today).reason;
      current = [card, ...current];
      made++;
    }
  }
  setMessages(current);
  markHandled(done);
  return made;
}

/** v1.14 (A5): "Text anyway" on a "No text needed" card: it becomes a normal absence draft to the primary guardian. */
export function textAnyway(id: string) {
  const m = messages.value.find((x) => x.id === id);
  if (!m || (m.kind !== 'absence-none' && m.kind !== 'family-update') || !m.absKids?.length) return;
  const { g } = primaryGuardian(m.guardians ?? []);
  const next: ProposedMessage = { ...m, kind: 'absence-checkin', guardianName: g?.name ?? m.guardianName, guardianPhone: g?.phone ?? m.guardianPhone, recipient: 'primary', note: `${m.note} Texting anyway. ${ABS_NOTE_PROPOSED}` };
  next.text = absenceDraft(next, m.absKids);
  next.reasonChip = whenFor(next.absWeekdays).reason;
  patchMessage(id, next);
}

/**
 * v1.14 (A1): who the absence text goes to. Primary (default) / the other guardian / Both. "Both" = a second, separate card for
 * the other guardian (its own greeting, approval, send and log line); going back removes that second card if it wasn't sent.
 */
export function setRecipient(id: string, choice: 'primary' | 'other' | 'both') {
  const m = messages.value.find((x) => x.id === id);
  if (!m || m.kind !== 'absence-checkin' || m.pairOf || (m.status !== 'proposed' && m.status !== 'approved')) return;
  const gs = m.guardians ?? [];
  const { g: primary } = primaryGuardian(gs);
  const other = gs.find((x) => x !== primary) ?? null;
  if (!primary || (choice !== 'primary' && !other)) return;
  const pick = choice === 'other' ? other! : primary;
  const greet = (to: GuardianContact, base: ProposedMessage) => {
    if (!base.edited && base.absKids?.length) return absenceDraft({ ...base, guardianName: to.name }, base.absKids);
    // Edited text: swap the greeting's first name only.
    return base.text.replace(new RegExp(`^(${voice().greeting} )${first(base.guardianName).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`), `$1${first(to.name)}`);
  };
  let list = messages.value.filter((x) => !(x.pairOf === id && x.status !== 'sent'));
  const self: ProposedMessage = { ...m, recipient: choice, guardianName: pick.name, guardianPhone: pick.phone, text: greet(pick, m), status: 'proposed', approvedBy: undefined, approvedByLabel: undefined, approvedAt: undefined };
  list = list.map((x) => (x.id === id ? self : x));
  if (choice === 'both' && other) {
    const twin: ProposedMessage = { ...self, id: randomId(), pairOf: id, recipient: 'both', guardianName: other.name, guardianPhone: other.phone, text: greet(other, self), createdAt: Date.now() };
    list = [twin, ...list];
  }
  setMessages(list);
}

/** v1.14 (A6): "Suggest status: On break" (files a suggestion for Admin; the app never changes the enrollment). */
export async function suggestStatusFromFamily(id: string): Promise<boolean> {
  const m = messages.value.find((x) => x.id === id);
  const row = m ? rowById(m.rowId) : null;
  if (!m || !m.family || m.statusSuggested) return false;
  const token = await coachTokenFor('Suggesting a status needs the coach PIN.');
  if (!token) return false;
  const proposed = m.family.kind === 'break' ? 'On break' : 'Cancelling Soon';
  try {
    await api.suggestEnrollment(
      {
        classId: row?.classId ?? '',
        date: m.date,
        proposedDetail: proposed,
        studentId: row?.studentId ?? null,
        newStudent: null,
        source: 'coach-view',
        notes: `From the end-of-day review: the family said ${m.absKids?.[0]?.firstName ?? 'the student'} ${m.family.kind === 'break' ? 'is on a break' : 'is stopping classes'} (${m.family.date}). Enrollment status is “${m.enrollmentStatus ?? 'unknown'}”. Suggest status: ${proposed}.`,
        clientRequestId: `fam_${m.rowId}_${m.date.replace(/-/g, '')}`,
        studentName: m.studentName,
        classLabel: m.classLabel,
        label: `Suggest status: ${proposed}`,
      },
      token,
    );
    patchMessage(id, { statusSuggested: true });
    showToast(`Suggested “${proposed}” for Admin review. Nothing was changed in Airtable.`);
    return true;
  } catch {
    showToast('Could not file the suggestion. Try again.', 'error');
    return false;
  }
}

/** v1.14 (A6): load the last messages with the family for any card (absence cards already carry them). */
export async function loadRecent(id: string): Promise<void> {
  const m = messages.value.find((x) => x.id === id);
  if (!m?.rowId) return;
  const token = await coachTokenFor('Recent messages need the coach PIN.');
  if (!token) return;
  try {
    const r = await api.getRecentMessages(m.rowId, token);
    patchMessage(id, { recent: r.messages });
    if (r.status !== 'ok') showToast(r.status === 'no_key' ? 'Quo is not connected, so recent messages can’t be read.' : 'Could not read recent messages from Quo.', 'warn');
  } catch {
    showToast('Could not read recent messages.', 'warn');
  }
}

/** v1.14 (A8): ask the AI about the person on a card. The answer shows on the card; the text box is not touched. */
export async function askAboutPerson(id: string, question: string): Promise<boolean> {
  const m = messages.value.find((x) => x.id === id);
  if (!m?.rowId || !question.trim()) return false;
  const token = await coachTokenFor('Ask AI needs the coach PIN.');
  if (!token) return false;
  try {
    const r = await api.aiAsk(m.rowId, question.trim(), token);
    patchMessage(id, { aiAnswer: r.answer });
    return true;
  } catch (e) {
    showToast(e instanceof ApiError && e.message ? e.message : e instanceof NetworkError ? 'No wifi: Ask AI needs the internet.' : 'The AI could not answer. Try again.', 'warn');
    return false;
  }
}

/** v1.14 (A7): trials first ("most important texts to get out"), then absences, then the rest; newest first inside each. */
export function reviewOrder(list: ProposedMessage[], today: string = todayInStudioTz()): ProposedMessage[] {
  // v1.14.60 (Gabe 23 Nov): THIS WEEK first (Monday to Sunday), and inside it the absence check-ins (guardians of everyone absent
  // this week) lead, then trials and family updates, then the rest. Last week's items come after, in the same order. Newest first
  // inside each group (by the class date, then when the card was made).
  const monday = (d: string) => {
    const t = new Date(`${d}T12:00:00Z`);
    t.setUTCDate(t.getUTCDate() - ((t.getUTCDay() + 6) % 7));
    return t.toISOString().slice(0, 10);
  };
  const thisWeek = monday(today);
  const old = (m: ProposedMessage) => (m.weekAbsence ? 0 : /^\d{4}-\d{2}-\d{2}$/.test(m.date) && monday(m.date) < thisWeek ? 1 : 0);
  const rank = (m: ProposedMessage) => (m.kind === 'absence-checkin' || m.weekAbsence ? 0 : m.kind === 'trial-followup' || m.kind === 'family-update' ? 1 : 2);
  return [...list].sort((a, b) => old(a) - old(b) || rank(a) - rank(b) || (b.date || '').localeCompare(a.date || '') || b.createdAt - a.createdAt);
}

/**
 * v1.14.65: absence and check-in texts. In the end-of-class review they sit ABOVE the class evaluation
 * (the other texts follow it).
 */
export const isAbsenceOrCheckinCard = (m: ProposedMessage) =>
  !!m.weekAbsence || m.kind === 'absence-checkin' || m.kind === 'why-absent' || m.kind === 'miss-you' || m.kind === 'retention-checkin';

/** v1.14 (A5): the cards that need no text (make-up booked, absence known): shown in a collapsed group. */
export const isNoTextCard = (m: ProposedMessage) => m.kind === 'absence-none' || m.kind === 'absence-known';

/** Before approving an absence check-in: refuse if a child on it has since been marked Present. */
export function absenceStillValid(m: ProposedMessage, isPresent: (rowId: string) => boolean): boolean {
  return m.kind !== 'absence-checkin' || !(m.absKids ?? []).some((k) => isPresent(k.rowId));
}

let started = false;
export function startMessages() {
  if (started) return;
  started = true;
  onClassCompleted((c) => {
    void onCompleted(c).finally(() => {
      // v1.9.0: after the day's LAST class, invite the coach to the end-of-day review.
      if (c.lastOfDay) {
        endOfDayPrompt.value = { date: c.date, count: pendingCount.value };
        // v1.14.8: the banner also counts classes still to evaluate. Coach mode has already ended by now, so use the
        // token captured when the class was completed.
        void loadEvaluationStatus(c.date, c.coachToken ?? null);
      }
    });
  });
}

// ---------- editing, AI, approve ----------
export function editText(id: string, text: string) {
  const m = messages.value.find((x) => x.id === id);
  if (!m || m.status === 'sent' || m.status === 'skipped') return;
  // v1.8.3: changing an approved text takes it back to "proposed": only approved wording can be sent.
  // v1.9.0: keep the first proposed text for the audit log; an edit also clears the approval.
  // v1.14.68 (Gemini LIVE review MED-4): "typed by hand" (no AI note) only when half or more of the words are the coach's own
  const aiText = m.aiText ?? m.originalText ?? m.text;
  patchMessage(id, { text, edited: true, handEdited: isHandRewritten(aiText, text), aiText, status: 'proposed', originalText: m.originalText ?? m.text, approvedBy: undefined, approvedByLabel: undefined, approvedAt: undefined });
}

export async function aiRewriteMessage(id: string, instruction: string): Promise<boolean> {
  const m = messages.value.find((x) => x.id === id);
  if (!m || !instruction.trim()) return false;
  const token = await coachTokenFor('AI rewrite needs the coach PIN.');
  if (!token) return false;
  try {
    const text = await api.aiRewrite(m.text, instruction.trim(), token);
    patchMessage(id, { prevText: m.text, prevHandEdited: !!m.handEdited, prevAiText: m.aiText ?? m.originalText ?? m.text, aiText: text, text, edited: true, handEdited: false, originalText: m.originalText ?? m.text });
    return true;
  } catch (e) {
    showToast(e instanceof ApiError && e.message ? e.message : e instanceof NetworkError ? 'No wifi: AI rewrite needs the internet.' : 'The AI rewrite did not work. Edit the text by hand.', 'warn');
    return false;
  }
}

export function undoRewrite(id: string) {
  const m = messages.value.find((x) => x.id === id);
  // v1.14.66 (Gemini 1.14.65): undo also restores whether the text was the coach's own words (signed without the AI note)
  if (m?.prevText != null) patchMessage(id, { text: m.prevText, prevText: null, handEdited: m.prevHandEdited ?? false, prevHandEdited: undefined, aiText: m.prevAiText ?? m.aiText, prevAiText: undefined });
}

export function approve(id: string) {
  const m = messages.value.find((x) => x.id === id);
  if (!m || !canApprove(m)) return;
  if (!absenceStillValid(m, (rid) => rowById(rid)?.present === true)) {
    showToast('A child on this check-in was marked Present since. Skip it, or edit the text first.', 'warn', 5000);
    return;
  }
  // Re-draft an untouched trial text so "today" / "yesterday" is right on the day it is approved.
  const fresh = m.kids && !m.edited ? redraft(m) : m;
  if (!canApprove(fresh)) return;
  patchMessage(id, { status: 'approved', text: fresh.text, note: fresh.note });
}
export function markSent(id: string) {
  patchMessage(id, { status: 'sent', sentVia: 'manual', sentAt: new Date().toISOString() });
}

// ---------- v1.8.3: real sending from the studio Quo line ----------
/** null = not checked yet. Off (no key on the server) -> drafts-only, exactly as before. */
export const smsStatus = signal<SmsStatus | null>(null);
export const sendingId = signal<string | null>(null);

export async function refreshSmsStatus(): Promise<void> {
  try {
    smsStatus.value = await api.getSmsStatus();
  } catch {
    smsStatus.value = smsStatus.value ?? { enabled: false, testOnly: false };
  }
}

/** Send ONE approved text (coach taps Approve, then Send). Never automatic, never bulk. */
export async function sendViaApp(id: string, confirmDuplicate = false): Promise<boolean> {
  if (sendingId.value) return false;
  const token = await coachTokenFor('Sending a text needs the coach PIN.');
  // Re-read after the PIN prompt: the card may have changed, or another Send may have started.
  const m = messages.value.find((x) => x.id === id);
  if (!token || !m || m.status !== 'approved' || sendingId.value) return false;
  const to = e164(m.guardianPhone);
  if (!to) {
    showToast('No phone number for this guardian. Nothing was sent.', 'warn');
    return false;
  }
  // The request id belongs to this exact number + text: a changed text gets a new id (the server also checks).
  const sameText = m.sendRequestId && m.sendText === `${to}\n${m.text}`;
  const requestId = sameText ? m.sendRequestId! : randomId('sms');
  if (!sameText) patchMessage(id, { sendRequestId: requestId, sendText: `${to}\n${m.text}` });
  sendingId.value = id;
  try {
    const out = await api.sendSms({ to, text: m.text, requestId, ...(confirmDuplicate ? { confirmDuplicate: true } : {}) }, token);
    patchMessage(id, { status: 'sent', sentVia: 'app', sentAt: out.sentAt, sentBy: elevation.value?.role ?? 'coach', quoId: out.id, quoStatus: out.status });
    showToast(`Sent to ${m.guardianName || 'the guardian'} from the studio Quo line.`);
    return true;
  } catch (e) {
    if (e instanceof ApiError && e.code === 'duplicate') {
      sendingId.value = null;
      if (globalThis.confirm?.(e.message)) return sendViaApp(id, true);
      return false;
    }
    if (e instanceof ApiError && e.code === 'request_changed') patchMessage(id, { sendRequestId: undefined, sendText: undefined });
    showToast(
      e instanceof NetworkError
        ? 'No answer: this text may or may not have been sent. Check Quo before trying again.'
        : e instanceof ApiError && e.message
          ? e.message
          : 'The text may not have been sent. Check Quo, or use Open in Quo.',
      'error',
      7000,
    );
    return false;
  } finally {
    sendingId.value = null;
  }
}
/** v1.8.3: an approved card is read-only; "Change text" takes it back to proposed. */
export function unapprove(id: string) {
  patchMessage(id, { status: 'proposed', approvedBy: undefined, approvedByLabel: undefined, approvedAt: undefined });
}

// ---------- v1.9.0: end-of-day review with personal reviewer PINs ----------
/** Approve ONE message as the signed-in reviewer. No reviewer -> opens the sign-in sheet and approves nothing. */
export function reviewApprove(id: string): boolean {
  const who = activeReviewer.value;
  if (!who || !reviewerToken()) {
    reviewSignInOpen.value = true;
    return false;
  }
  approve(id);
  const m = messages.value.find((x) => x.id === id);
  if (m?.status !== 'approved') return false;
  patchMessage(id, { approvedBy: who.key, approvedByLabel: who.label, approvedAt: new Date().toISOString() });
  return true;
}

/** Messages this reviewer approved and that are ready to send (the "Send all approved" list). */
export function approvedByMe(): ProposedMessage[] {
  const who = activeReviewer.value;
  if (!who) return [];
  return messages.value.filter((m) => m.status === 'approved' && m.approvedBy === who.key && !!e164(m.guardianPhone));
}

/**
 * Send ONE message that THIS reviewer approved. The server adds the signature, sends via Quo (TEST: allowlist only)
 * and logs reviewer, edits, time and the Quo result. Returns 'sent' | 'duplicate' | 'failed'.
 */
export async function reviewSend(id: string, confirmDuplicate = false, quiet = false): Promise<'sent' | 'duplicate' | 'failed'> {
  if (sendingId.value) return 'failed';
  const who = activeReviewer.value;
  const token = reviewerToken();
  if (!who || !token) {
    reviewSignInOpen.value = true;
    return 'failed';
  }
  const m = messages.value.find((x) => x.id === id);
  if (!m || m.status !== 'approved' || m.approvedBy !== who.key || !m.approvedAt) {
    if (!quiet) showToast('Approve this text yourself first (each text needs its own approval).', 'warn');
    return 'failed';
  }
  const to = e164(m.guardianPhone);
  if (!to) {
    if (!quiet) showToast('No phone number for this guardian. Nothing was sent.', 'warn');
    return 'failed';
  }
  const sameText = m.sendRequestId && m.sendText === `${to}
${m.text}
${who.key}`;
  const requestId = sameText ? m.sendRequestId! : randomId('rev');
  if (!sameText) patchMessage(id, { sendRequestId: requestId, sendText: `${to}
${m.text}
${who.key}` });
  sendingId.value = id;
  try {
    const out = await api.reviewSend(
      { to, text: m.text, requestId, kind: m.kind, approvedAt: m.approvedAt, student: m.studentName, ...(m.originalText != null ? { originalText: m.originalText } : {}), ...(m.handEdited ? { handEdited: true } : {}), ...(confirmDuplicate ? { confirmDuplicate: true } : {}) },
      token,
    );
    patchMessage(id, { status: 'sent', sentVia: 'app', sentAt: out.sentAt, sentBy: out.reviewer || who.label, quoId: out.id, quoStatus: out.status, finalText: out.finalText });
    if (!quiet) showToast(`Sent to ${m.guardianName || 'the guardian'}, signed by ${who.label}.`);
    return 'sent';
  } catch (e) {
    if (e instanceof ApiError && e.code === 'duplicate') {
      sendingId.value = null;
      if (!quiet && globalThis.confirm?.(e.message)) return reviewSend(id, true);
      return 'duplicate';
    }
    if (e instanceof ApiError && e.code === 'request_changed') patchMessage(id, { sendRequestId: undefined, sendText: undefined });
    if (e instanceof ApiError && e.status === 403 && e.code === 'no_reviewer_session') reviewSignInOpen.value = true;
    if (!quiet)
      showToast(
        e instanceof NetworkError ? 'No answer: this text may or may not have been sent. Check Quo before trying again.' : e instanceof ApiError && e.message ? e.message : 'The text may not have been sent. Check Quo.',
        'error',
        7000,
      );
    return 'failed';
  } finally {
    sendingId.value = null;
  }
}

/** "Send all approved": only texts this reviewer approved one by one; stops at the first failure. */
export async function sendAllApproved(): Promise<{ sent: number; skipped: number; failed: number }> {
  const list = approvedByMe();
  let sent = 0;
  let skipped = 0;
  let failed = 0;
  for (const m of list) {
    const r = await reviewSend(m.id, false, true);
    if (r === 'sent') sent++;
    else if (r === 'duplicate') skipped++;
    else {
      failed++;
      break; // a failure may mean Quo is down: stop instead of trying every text
    }
  }
  showToast(`${sent} sent${skipped ? `, ${skipped} held (already sent to that number today; send one by one)` : ''}${failed ? ', stopped at a failure: check Quo' : ''}.`, failed ? 'error' : 'info', 6000);
  return { sent, skipped, failed };
}
export function skip(id: string) {
  patchMessage(id, { status: 'skipped' });
}

// ---------- GDB-25 (Gabe 30 Nov 2026): "Skip everything not from today" ----------
/** One bulk skip, kept on this iPad (last 20) so it can be undone or looked at later. Never deletes a message. */
export interface SkipBatch { id: string; at: string; today: string; items: { id: string; kind: MessageKind; studentName: string; date: string; prev: MessageStatus }[] }
const SKIP_LOG_KEY = 'mima.gdb25.skipBatches';
export const skipBatches = signal<SkipBatch[]>(load<SkipBatch[]>(SKIP_LOG_KEY, []));

/** Waiting texts (proposed or approved, not sent) whose day is BEFORE today in studio time (HST). Today's are never touched. */
export function notFromToday(list: ProposedMessage[], today: string = todayInStudioTz()): ProposedMessage[] {
  return list.filter((m) => (m.status === 'proposed' || m.status === 'approved') && /^\d{4}-\d{2}-\d{2}$/.test(m.date ?? '') && m.date < today);
}

/** Marks them skipped (the same status change as each card's Skip; nothing is deleted or sent) and logs the batch. */
export function skipNotFromToday(today: string = todayInStudioTz(), at: string = new Date().toISOString()): SkipBatch | null {
  const stale = notFromToday(messages.value, today);
  if (!stale.length) return null;
  const batch: SkipBatch = { id: randomId('skip'), at, today, items: stale.map((m) => ({ id: m.id, kind: m.kind, studentName: m.studentName, date: m.date, prev: m.status })) };
  const ids = new Set(stale.map((m) => m.id));
  for (const m of stale) skip(m.id);
  setMessages(messages.value.map((m) => (ids.has(m.id) ? { ...m, bulkSkip: { batch: batch.id, at, prev: stale.find((x) => x.id === m.id)!.status } } : m)));
  skipBatches.value = [batch, ...skipBatches.value].slice(0, 20);
  save(SKIP_LOG_KEY, skipBatches.value);
  return batch;
}

/** Undo one bulk skip: every message of that batch that is still skipped goes back to what it was (proposed / approved). */
export function undoSkipBatch(batchId: string): number {
  let n = 0;
  setMessages(messages.value.map((m) => {
    if (m.bulkSkip?.batch !== batchId || m.status !== 'skipped') return m;
    n += 1;
    const { bulkSkip, ...rest } = m;
    return { ...rest, status: bulkSkip.prev };
  }));
  skipBatches.value = skipBatches.value.filter((b) => b.id !== batchId);
  save(SKIP_LOG_KEY, skipBatches.value);
  return n;
}
export function clearDone() {
  setMessages(messages.value.filter((m) => m.status === 'proposed' || m.status === 'approved'));
}

/** E.164 for US numbers ("(808) 555-0142" -> "+18085550142"); null if not a US number. */
export function e164(phone: string | null): string | null {
  const d = String(phone ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  return ten.length === 10 ? `+1${ten}` : null;
}
/** Quo app deep link (needs a test on the studio iPad) and the sms: fallback. */
/** v1.14.65: `text` = the signed reply (Copy reply / Open in Quo carry the sign-off); default the draft as it is. */
export function quoLink(m: ProposedMessage, text: string = m.text): string | null {
  // v1.8.3: same helper as the Coach-view Text button, so the studio line (from=) is included.
  return m.guardianPhone && e164(m.guardianPhone) ? quoMessageUrl(m.guardianPhone, text) : null;
}
export function smsLink(m: ProposedMessage, text: string = m.text): string | null {
  const n = e164(m.guardianPhone);
  return n ? `sms:${n}&body=${encodeURIComponent(text)}` : null;
}
