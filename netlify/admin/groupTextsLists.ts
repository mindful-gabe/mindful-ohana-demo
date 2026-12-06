// Admin Group texts step 2: saved lists, fresh-PIN + count approval with live rebuild, and DRY RUN log.
// NO transport in this module: never imports or calls any messaging transport or delivery function,
// never stores or returns full phone numbers, and never writes to Airtable.
import crypto from 'node:crypto';
import {
  approveContactPlan,
  createContactPlan,
  isContactPlanSendable,
  markContactPlanPreviewed,
  normalizePhone,
  type ContactPlan,
  type ContactSelection,
  type MessageWarning,
  type Recipient,
  type RecipientInput,
  type StaffContact,
} from '../../src/shared/contactList';
import { sha256Hex } from '../../src/lib/sha256';
import {
  EXCLUSION_LABELS,
  type GroupTextsApprovalView,
  type GroupTextsChangeItem,
  type GroupTextsCorrectionView,
  type GroupTextsCountsView,
  type GroupTextsDryRunEntry,
  type GroupTextsDryRunView,
  type GroupTextsExclusionView,
  type GroupTextsListChangedPayload,
  type GroupTextsListDetail,
  type GroupTextsListState,
  type GroupTextsListSummary,
  type GroupTextsReasonView,
  type GroupTextsRecipientView,
  type GroupTextsStaffMissingPhone,
} from '../../src/admin/groupTextsTypes';

export const GROUP_TEXTS_APPROVE_FLAG = 'MIMA_GROUP_TEXTS_APPROVE';
export const GROUP_TEXTS_STORE_NAME = 'mima-group-texts';
export const GROUP_TEXTS_INDEX_KEY = 'lists-index-v1';
export const GROUP_TEXTS_LIST_PREFIX = 'list:';
export const MAX_SAVED_LISTS = 100;
export const MAX_TEMPLATE_LENGTH = 1600;
export const MAX_TITLE_LENGTH = 120;
export const LIST_ID_RE = /^gt-[a-z0-9-]{8,64}$/;

const SAVE_BODY_KEYS = new Set(['selections', 'includeStaff', 'template', 'referencedDates', 'title', 'asDraft', 'listId']);
const APPROVE_BODY_KEYS = new Set(['listId', 'pin', 'confirmCount']);
const DRY_RUN_BODY_KEYS = new Set(['listId']);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Same precedence as MIMA_ADMIN_BIRTHDAYS / MIMA_CONTACT_LIST, gated on parent preview flag.
 *  Explicit 0/off/false disables, explicit 1/on/true enables (if preview is on),
 *  unset enables only for the TEST profile unless MIMA_FLAG_DEFAULTS=0; production defaults OFF. */
export function groupTextsApproveEnabled(
  env: NodeJS.ProcessEnv,
  profile: string,
  previewEnabled: boolean,
): boolean {
  if (!previewEnabled) return false;
  const value = String(env.MIMA_GROUP_TEXTS_APPROVE ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

export interface GroupTextsListStore {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
}

/** Wraps a raw Netlify Blobs store (`getStore({ name: 'mima-group-texts', consistency: 'strong' })`). */
export function createNetlifyGroupTextsStore(raw: {
  get(key: string, options?: { type?: 'json' }): Promise<unknown>;
  setJSON(key: string, value: unknown): Promise<unknown>;
}): GroupTextsListStore {
  return {
    get: (key) => raw.get(key, { type: 'json' }),
    set: async (key, value) => { await raw.setJSON(key, value); },
  };
}

/** In-memory store for unit tests only. */
export function createMemoryGroupTextsStore(): GroupTextsListStore & { _map: Map<string, unknown> } {
  const map = new Map<string, unknown>();
  return {
    async get(key) {
      return map.has(key) ? structuredClone(map.get(key)) : null;
    },
    async set(key, value) {
      map.set(key, structuredClone(value));
    },
    _map: map,
  };
}

/** Mask normalized phone to last 4 digits only ("***-0101"). Never store or return a full phone number. */
function maskPhoneDigits(phone: string): string {
  const digits = String(phone ?? '').replace(/\D/g, '');
  return digits.length >= 4 ? `***-${digits.slice(-4)}` : '***';
}

function firstNameOf(fullName: string): string {
  const trimmed = fullName.trim();
  return trimmed ? trimmed.split(/\s+/)[0] : '';
}

function projectReason(
  reason: Recipient['reasons'][number],
  classLabelById: Map<string, string>,
): GroupTextsReasonView {
  const cls = reason.classId ? classLabelById.get(reason.classId) ?? reason.classId : null;
  const studentFirstName = reason.studentName ? firstNameOf(reason.studentName) : null;
  if (reason.source === 'staff') {
    return { source: 'staff', classId: null, classLabel: null, date: null, studentFirstName: null, label: 'Staff copy' };
  }
  if (reason.source === 'dated') {
    const label = ['Coming on', reason.date, cls ? `· ${cls}` : ''].filter(Boolean).join(' ');
    return { source: 'dated', classId: reason.classId, classLabel: cls, date: reason.date, studentFirstName, label };
  }
  const label = ['Enrolled', cls ? `· ${cls}` : ''].filter(Boolean).join(' ');
  return { source: 'enrollment', classId: reason.classId, classLabel: cls, date: null, studentFirstName, label };
}

/** Internal stored recipient entry: NEVER holds a raw phone number; uses a one-way SHA-256 key for change diffs. */
export interface StoredRecipientEntry extends GroupTextsRecipientView {
  recipientKey: string;
  renderedText: string;
  alsoFamily: boolean;
}

export interface StoredGroupTextsList {
  id: string;
  planId: string;
  state: GroupTextsListState;
  title: string;
  asOf: string;
  createdAt: string;
  updatedAt: string;
  createdBy: { key: string; first: string };
  selections: ContactSelection[];
  includeStaff: boolean;
  message: {
    template: string;
    referencedDates: string[];
  };
  warnings: MessageWarning[];
  counts: GroupTextsCountsView;
  /** All deduplicated recipients in canonical order (families + staff-only), masked only. */
  allRecipients: StoredRecipientEntry[];
  staffCopy: {
    available: boolean;
    included: boolean;
    note: string | null;
    missingPhone: GroupTextsStaffMissingPhone[];
  };
  exclusions: GroupTextsExclusionView[];
  corrections: GroupTextsCorrectionView[];
  approval: GroupTextsApprovalView | null;
  dryRun: GroupTextsDryRunView | null;
}

export interface PlanSnapshot {
  plan: ContactPlan;
  asOf: string;
  selections: ContactSelection[];
  warnings: MessageWarning[];
  counts: GroupTextsCountsView;
  allRecipients: StoredRecipientEntry[];
  staffCopy: {
    available: boolean;
    included: boolean;
    note: string | null;
    missingPhone: GroupTextsStaffMissingPhone[];
  };
  exclusions: GroupTextsExclusionView[];
  corrections: GroupTextsCorrectionView[];
}

export function collectStaffMissingPhone(staff: readonly StaffContact[] | null): GroupTextsStaffMissingPhone[] {
  if (!staff) return [];
  const seen = new Set<string>();
  const out: GroupTextsStaffMissingPhone[] = [];
  for (const s of staff) {
    if (!s.active || seen.has(s.id)) continue;
    seen.add(s.id);
    const normalized = normalizePhone(s.phone, s.email);
    if (normalized.status !== 'Valid') {
      out.push({
        id: s.id,
        name: s.name,
        role: s.role,
        note: normalized.status === 'No Number' ? 'No phone on file' : 'Invalid phone on file',
      });
    }
  }
  return out;
}

export function staffCopyAvailabilityNote(
  staff: readonly StaffContact[] | null,
  missingPhone: readonly GroupTextsStaffMissingPhone[],
): { available: boolean; note: string | null } {
  if (staff === null) return { available: false, note: 'Staff copy: not available yet' };
  const active = staff.filter((s) => s.active);
  if (!active.length) return { available: false, note: 'Staff copy: no active staff on file' };
  if (missingPhone.length === active.length) {
    return { available: true, note: 'No staff phone numbers on file yet (staff without phones are excluded).' };
  }
  if (missingPhone.length > 0) {
    return { available: true, note: `${missingPhone.length} active staff ${missingPhone.length === 1 ? 'has' : 'have'} no phone on file and ${missingPhone.length === 1 ? 'is' : 'are'} excluded.` };
  }
  return { available: true, note: null };
}

/** Builds a masked plan snapshot using `createContactPlan` from `src/shared/contactList.ts`. */
export function buildPlanSnapshot({
  recipientInput,
  template,
  referencedDates,
  includeStaff,
  rawStaff,
  classLabelById,
}: {
  recipientInput: RecipientInput;
  template: string;
  referencedDates: readonly string[];
  includeStaff: boolean;
  rawStaff: readonly StaffContact[] | null;
  classLabelById: Map<string, string>;
}): PlanSnapshot {
  const plan = createContactPlan(recipientInput, { template, referencedDates });
  const { resolution, preview } = plan.content;
  const missingPhone = collectStaffMissingPhone(rawStaff);
  const { available, note } = staffCopyAvailabilityNote(rawStaff, missingPhone);

  const allRecipients: StoredRecipientEntry[] = resolution.recipients.map((raw, index) => {
    const guardianName = raw.names.join(' / ') || 'Guardian';
    const studentFirstNames = [...new Set(raw.studentNames.map(firstNameOf).filter(Boolean))];
    const renderedText = preview.messages[index]?.text ?? '';
    return {
      id: `r-${index + 1}`,
      recipientKey: sha256Hex(`gt-phone-v1:${raw.phone}`).slice(0, 16),
      guardianName,
      guardianFirstName: firstNameOf(raw.names[0] ?? guardianName) || 'Friend',
      studentFirstNames,
      maskedPhone: maskPhoneDigits(raw.phone),
      staffCopy: raw.staffCopy,
      alsoFamily: raw.staffCopy && raw.studentIds.length > 0,
      reasons: raw.reasons.map((reason) => projectReason(reason, classLabelById)),
      renderedText,
    };
  });

  const families = resolution.counts.guardianPhones;
  const staffOnly = resolution.counts.staffOnlyPhones;
  const totalTexts = resolution.counts.recipients;
  const summary = `${families} ${families === 1 ? 'family' : 'families'} + ${staffOnly} staff = ${totalTexts} ${totalTexts === 1 ? 'text' : 'texts'}`;

  return {
    plan,
    asOf: recipientInput.today,
    selections: [...plan.content.selections.map((s) => ({
      mode: s.mode,
      weekdays: [...s.weekdays],
      classIds: [...s.classIds],
      dates: [...s.dates],
      ...(s.bookingKinds ? { bookingKinds: [...s.bookingKinds] } : {}),
    }))],
    warnings: preview.warnings.map((w) => ({ code: w.code, value: w.value })),
    counts: {
      families,
      staff: staffOnly,
      staffCopyTotal: resolution.counts.staffCopyPhones,
      totalTexts,
      excluded: resolution.counts.excluded,
      candidates: resolution.counts.candidates,
      byReason: { ...resolution.counts.byReason },
      summary,
    },
    allRecipients,
    staffCopy: {
      available,
      included: available && includeStaff,
      note,
      missingPhone,
    },
    exclusions: resolution.exclusions.map((e) => ({
      code: e.code,
      reasonLabel: EXCLUSION_LABELS[e.code],
      name: e.name,
      studentId: e.studentId,
      contactId: e.contactId,
    })),
    corrections: resolution.corrections.map((c) => ({
      contactId: c.contactId,
      name: c.name,
      suggestedEmail: c.email,
      emailMoved: c.emailMoved,
    })),
  };
}

function stripRecipientInternal(entry: StoredRecipientEntry): GroupTextsRecipientView {
  return {
    id: entry.id,
    guardianName: entry.guardianName,
    guardianFirstName: entry.guardianFirstName,
    studentFirstNames: [...entry.studentFirstNames],
    maskedPhone: entry.maskedPhone,
    staffCopy: entry.staffCopy,
    ...(entry.alsoFamily ? { alsoFamily: true } : {}),
    reasons: entry.reasons.map((r) => ({ ...r })),
  };
}

export function toListDetailView(stored: StoredGroupTextsList): GroupTextsListDetail {
  const familyRecipients = stored.allRecipients
    .filter((r) => !r.staffCopy || r.alsoFamily)
    .map(stripRecipientInternal);
  const staffRecipients = stored.allRecipients
    .filter((r) => r.staffCopy)
    .map((r) => ({ ...stripRecipientInternal(r), alsoFamily: r.alsoFamily }));

  return {
    id: stored.id,
    planId: stored.planId,
    state: stored.state,
    title: stored.title,
    asOf: stored.asOf,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    createdBy: { ...stored.createdBy },
    selections: stored.selections,
    includeStaff: stored.includeStaff,
    message: {
      template: stored.message.template,
      referencedDates: [...stored.message.referencedDates],
    },
    warnings: stored.warnings,
    counts: stored.counts,
    recipients: familyRecipients,
    staffCopy: {
      available: stored.staffCopy.available,
      included: stored.staffCopy.included,
      note: stored.staffCopy.note,
      recipients: staffRecipients,
      missingPhone: stored.staffCopy.missingPhone,
    },
    exclusions: stored.exclusions,
    corrections: stored.corrections,
    approval: stored.approval ? { ...stored.approval } : null,
    dryRun: stored.dryRun ? {
      ...stored.dryRun,
      entries: stored.dryRun.entries.map((entry) => ({
        ...entry,
        studentFirstNames: [...entry.studentFirstNames],
        steps: [...entry.steps] as ['queued', 'dry run: would send'],
        reasons: entry.reasons.map((r) => ({ ...r })),
      })),
    } : null,
  };
}

export function toListSummaryView(stored: StoredGroupTextsList): GroupTextsListSummary {
  const snippet = stored.message.template.replace(/\s+/g, ' ').trim();
  return {
    id: stored.id,
    planId: stored.planId,
    state: stored.state,
    title: stored.title,
    asOf: stored.asOf,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
    createdBy: { ...stored.createdBy },
    messagePreview: snippet.length > 90 ? `${snippet.slice(0, 87)}...` : snippet,
    counts: stored.counts,
    approval: stored.approval ? { ...stored.approval } : null,
    dryRunAt: stored.dryRun?.ranAt ?? null,
  };
}

function toChangeItem(entry: StoredRecipientEntry): GroupTextsChangeItem {
  return {
    guardianName: entry.guardianName,
    maskedPhone: entry.maskedPhone,
    studentFirstNames: [...entry.studentFirstNames],
    staffCopy: entry.staffCopy,
    reasons: entry.reasons.map((r) => ({ ...r })),
  };
}

export function diffSnapshots(
  previous: readonly StoredRecipientEntry[],
  rebuilt: readonly StoredRecipientEntry[],
): { added: GroupTextsChangeItem[]; removed: GroupTextsChangeItem[]; message: string } {
  const prevByKey = new Map(previous.map((r) => [r.recipientKey, r]));
  const nextByKey = new Map(rebuilt.map((r) => [r.recipientKey, r]));

  const added: GroupTextsChangeItem[] = [];
  for (const entry of rebuilt) {
    if (!prevByKey.has(entry.recipientKey)) added.push(toChangeItem(entry));
  }
  const removed: GroupTextsChangeItem[] = [];
  for (const entry of previous) {
    if (!nextByKey.has(entry.recipientKey)) removed.push(toChangeItem(entry));
  }

  let message: string;
  if (added.length > 0 && removed.length === 0) {
    message = `${added.length} new since preview`;
  } else if (added.length > 0 && removed.length > 0) {
    message = `${added.length} new since preview (${removed.length} removed)`;
  } else if (removed.length > 0) {
    message = `${removed.length} removed since preview`;
  } else {
    message = 'List changed since preview';
  }
  return { added, removed, message };
}

export function makeListId(nowMs: number): string {
  const ts = Math.max(0, Math.floor(nowMs)).toString(36);
  const rand = crypto.randomBytes(6).toString('hex');
  return `gt-${ts}-${rand}`;
}

export function defaultListTitle(template: string, asOf: string): string {
  const firstLine = template.split(/\r?\n/)[0]?.replace(/\s+/g, ' ').trim() ?? '';
  if (firstLine) {
    return firstLine.length > 60 ? `${firstLine.slice(0, 57)}...` : firstLine;
  }
  return `Group text (${asOf})`;
}

export interface ParsedSaveBody {
  selections: ContactSelection[];
  includeStaff: boolean;
  template: string;
  referencedDates: string[];
  title?: string;
  asDraft: boolean;
  listId?: string;
}

export function parseSaveBody(
  raw: unknown,
  parseSelection: (item: unknown) => ContactSelection | null,
  maxSelections: number,
): ParsedSaveBody | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (!SAVE_BODY_KEYS.has(key)) return null;
  }
  if (!Array.isArray(body.selections) || body.selections.length === 0 || body.selections.length > maxSelections) return null;
  const selections: ContactSelection[] = [];
  for (const item of body.selections) {
    const parsed = parseSelection(item);
    if (!parsed) return null;
    selections.push(parsed);
  }
  const includeStaff = body.includeStaff === undefined ? true : body.includeStaff;
  if (typeof includeStaff !== 'boolean') return null;

  if (typeof body.template !== 'string' || body.template.length > MAX_TEMPLATE_LENGTH) return null;
  const template = body.template;

  let referencedDates: string[] = [];
  if (body.referencedDates !== undefined) {
    if (!Array.isArray(body.referencedDates) || body.referencedDates.length > 31) return null;
    for (const d of body.referencedDates) {
      if (typeof d !== 'string' || !ISO_DATE_RE.test(d.trim())) return null;
      referencedDates.push(d.trim());
    }
    referencedDates = [...new Set(referencedDates)].sort();
  }

  let title: string | undefined;
  if (body.title !== undefined) {
    if (typeof body.title !== 'string') return null;
    const trimmed = body.title.trim();
    if (trimmed.length > MAX_TITLE_LENGTH) return null;
    if (trimmed) title = trimmed;
  }

  const asDraft = body.asDraft === undefined ? false : body.asDraft;
  if (typeof asDraft !== 'boolean') return null;

  let listId: string | undefined;
  if (body.listId !== undefined) {
    if (typeof body.listId !== 'string' || !LIST_ID_RE.test(body.listId)) return null;
    listId = body.listId;
  }

  return { selections, includeStaff, template, referencedDates, title, asDraft, listId };
}

export interface ParsedApproveBody {
  listId: string;
  pin: string;
  confirmCount: number;
}

export function parseApproveBody(raw: unknown): ParsedApproveBody | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (!APPROVE_BODY_KEYS.has(key)) return null;
  }
  if (typeof body.listId !== 'string' || !LIST_ID_RE.test(body.listId)) return null;
  if (typeof body.pin !== 'string' || body.pin.length < 4 || body.pin.length > 8) return null;
  if (typeof body.confirmCount !== 'number' || !Number.isSafeInteger(body.confirmCount) || body.confirmCount < 0) return null;
  return { listId: body.listId, pin: body.pin, confirmCount: body.confirmCount };
}

export function parseDryRunBody(raw: unknown): { listId: string } | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const body = raw as Record<string, unknown>;
  for (const key of Object.keys(body)) {
    if (!DRY_RUN_BODY_KEYS.has(key)) return null;
  }
  if (typeof body.listId !== 'string' || !LIST_ID_RE.test(body.listId)) return null;
  return { listId: body.listId };
}

/** Maps a verified Admin coach key to the domain approver role (`gabe` | `renee`). */
export function approverRoleFor(identityKey: string): 'gabe' | 'renee' | null {
  const k = identityKey.trim().toLowerCase();
  if (k === 'gabe') return 'gabe';
  if (/^ren/.test(k)) return 'renee';
  return null;
}

async function readIndex(store: GroupTextsListStore): Promise<string[]> {
  const raw = await store.get(GROUP_TEXTS_INDEX_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter((v): v is string => typeof v === 'string' && LIST_ID_RE.test(v));
}

async function writeListAndIndex(store: GroupTextsListStore, list: StoredGroupTextsList): Promise<void> {
  await store.set(`${GROUP_TEXTS_LIST_PREFIX}${list.id}`, list);
  const existing = await readIndex(store);
  const next = [list.id, ...existing.filter((id) => id !== list.id)].slice(0, MAX_SAVED_LISTS);
  await store.set(GROUP_TEXTS_INDEX_KEY, next);
}

async function readStoredList(store: GroupTextsListStore, listId: string): Promise<StoredGroupTextsList | null> {
  const raw = await store.get(`${GROUP_TEXTS_LIST_PREFIX}${listId}`);
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Partial<StoredGroupTextsList>;
  if (candidate.id !== listId || typeof candidate.planId !== 'string') return null;
  return candidate as StoredGroupTextsList;
}

export type ListsActionResult =
  | { status: 200 | 201; body: unknown }
  | { status: 400 | 403 | 404 | 409 | 422 | 429; body: unknown };

export function createGroupTextsListsService({
  listsStore,
  rebuildPlan,
  now = Date.now,
}: {
  listsStore: GroupTextsListStore;
  rebuildPlan: (params: {
    today: string;
    selections: ContactSelection[];
    includeStaff: boolean;
    template: string;
    referencedDates: readonly string[];
    fresh: boolean;
  }) => Promise<PlanSnapshot>;
  now?: () => number;
}) {
  return {
    async listAll(): Promise<GroupTextsListSummary[]> {
      const ids = await readIndex(listsStore);
      const records = await Promise.all(ids.map((id) => readStoredList(listsStore, id)));
      return records
        .filter((item): item is StoredGroupTextsList => item !== null)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
        .map(toListSummaryView);
    },

    async getOne(listId: string): Promise<GroupTextsListDetail | null> {
      const stored = await readStoredList(listsStore, listId);
      return stored ? toListDetailView(stored) : null;
    },

    async saveList(
      today: string,
      actor: { key: string; first: string },
      input: ParsedSaveBody,
    ): Promise<ListsActionResult> {
      const snapshot = await rebuildPlan({
        today,
        selections: input.selections,
        includeStaff: input.includeStaff,
        template: input.template,
        referencedDates: input.referencedDates,
        fresh: false,
      });

      // Run domain state transitions from src/shared/contactList.ts
      const plan = input.asDraft ? snapshot.plan : markContactPlanPreviewed(snapshot.plan);
      const isoNow = new Date(now()).toISOString();

      let existing: StoredGroupTextsList | null = null;
      if (input.listId) {
        existing = await readStoredList(listsStore, input.listId);
        if (!existing) return { status: 404, body: { error: 'list_not_found' } };
        if (existing.state === 'approved' || existing.state === 'dry-run-done') {
          return { status: 409, body: { error: 'list_locked' } };
        }
      }

      const id = existing ? existing.id : makeListId(now());
      const stored: StoredGroupTextsList = {
        id,
        planId: plan.id,
        state: plan.state,
        title: input.title ?? existing?.title ?? defaultListTitle(input.template, today),
        asOf: snapshot.asOf,
        createdAt: existing?.createdAt ?? isoNow,
        updatedAt: isoNow,
        createdBy: existing?.createdBy ?? { key: actor.key, first: actor.first },
        selections: snapshot.selections,
        includeStaff: input.includeStaff,
        message: {
          template: input.template,
          referencedDates: [...input.referencedDates],
        },
        warnings: snapshot.warnings,
        counts: snapshot.counts,
        allRecipients: snapshot.allRecipients,
        staffCopy: snapshot.staffCopy,
        exclusions: snapshot.exclusions,
        corrections: snapshot.corrections,
        approval: null,
        dryRun: null,
      };

      await writeListAndIndex(listsStore, stored);
      return { status: existing ? 200 : 201, body: { list: toListDetailView(stored) } };
    },

    async approveList(
      today: string,
      actor: { key: string; first: string },
      input: { listId: string; confirmCount: number },
    ): Promise<ListsActionResult> {
      const role = approverRoleFor(actor.key);
      if (!role) return { status: 403, body: { error: 'approver_not_allowed' } };

      const stored = await readStoredList(listsStore, input.listId);
      if (!stored) return { status: 404, body: { error: 'list_not_found' } };
      if (stored.state === 'draft') return { status: 409, body: { error: 'preview_required' } };
      if (stored.state === 'approved' || stored.state === 'dry-run-done') {
        return { status: 409, body: { error: 'already_approved' } };
      }

      // Always REBUILD fresh from Airtable + staff right before approval!
      const rebuilt = await rebuildPlan({
        today,
        selections: stored.selections,
        includeStaff: stored.includeStaff,
        template: stored.message.template,
        referencedDates: stored.message.referencedDates,
        fresh: true,
      });

      const rebuiltPreviewed = markContactPlanPreviewed(rebuilt.plan);
      const isoNow = new Date(now()).toISOString();

      // If anything changed since preview (new bookings, opted out, date rollover, etc.),
      // update the stored preview and require approving again!
      if (rebuiltPreviewed.id !== stored.planId) {
        const diff = diffSnapshots(stored.allRecipients, rebuilt.allRecipients);
        const updated: StoredGroupTextsList = {
          ...stored,
          planId: rebuiltPreviewed.id,
          state: 'previewed',
          asOf: rebuilt.asOf,
          updatedAt: isoNow,
          warnings: rebuilt.warnings,
          counts: rebuilt.counts,
          allRecipients: rebuilt.allRecipients,
          staffCopy: rebuilt.staffCopy,
          exclusions: rebuilt.exclusions,
          corrections: rebuilt.corrections,
          approval: null,
          dryRun: null,
        };
        await writeListAndIndex(listsStore, updated);
        const payload: GroupTextsListChangedPayload = {
          error: 'list_changed',
          changed: true,
          addedCount: diff.added.length,
          removedCount: diff.removed.length,
          message: diff.message,
          added: diff.added,
          removed: diff.removed,
          list: toListDetailView(updated),
        };
        return { status: 409, body: payload };
      }

      // Verify typed exact text count matches the rebuilt recipient count.
      if (input.confirmCount !== rebuilt.counts.totalTexts) {
        return {
          status: 400,
          body: {
            error: 'count_mismatch',
            expectedCount: rebuilt.counts.totalTexts,
          },
        };
      }

      // Run domain approval policy check (zero warnings, >= 1 recipient, verified Gabe/Renee).
      let approvedPlan: ContactPlan;
      try {
        approvedPlan = approveContactPlan(rebuiltPreviewed, role, true);
      } catch {
        return {
          status: 400,
          body: {
            error: 'warnings_present',
            warnings: rebuilt.warnings,
          },
        };
      }
      if (!isContactPlanSendable(approvedPlan)) {
        return { status: 400, body: { error: 'warnings_present', warnings: rebuilt.warnings } };
      }

      const approved: StoredGroupTextsList = {
        ...stored,
        state: 'approved',
        updatedAt: isoNow,
        approval: {
          role,
          byKey: actor.key,
          byFirst: actor.first,
          approvedAt: isoNow,
          confirmedCount: input.confirmCount,
        },
      };
      await writeListAndIndex(listsStore, approved);
      return { status: 200, body: { list: toListDetailView(approved) } };
    },

    async runDryRun(
      actor: { key: string; first: string },
      listId: string,
    ): Promise<ListsActionResult> {
      const stored = await readStoredList(listsStore, listId);
      if (!stored) return { status: 404, body: { error: 'list_not_found' } };
      if (stored.state === 'dry-run-done') {
        return { status: 409, body: { error: 'already_ran', list: toListDetailView(stored) } };
      }
      if (stored.state !== 'approved' || !stored.approval) {
        return { status: 409, body: { error: 'not_approved' } };
      }

      const isoNow = new Date(now()).toISOString();
      const entries: GroupTextsDryRunEntry[] = stored.allRecipients.map((recipient) => ({
        id: recipient.id,
        guardianName: recipient.guardianName,
        guardianFirstName: recipient.guardianFirstName,
        studentFirstNames: [...recipient.studentFirstNames],
        maskedPhone: recipient.maskedPhone,
        staffCopy: recipient.staffCopy,
        alsoFamily: recipient.alsoFamily,
        status: 'dry-run',
        statusLabel: 'dry run: would send',
        steps: ['queued', 'dry run: would send'],
        renderedText: recipient.renderedText,
        reasons: recipient.reasons.map((r) => ({ ...r })),
      }));

      const updated: StoredGroupTextsList = {
        ...stored,
        state: 'dry-run-done',
        updatedAt: isoNow,
        dryRun: {
          ranAt: isoNow,
          byKey: actor.key,
          byFirst: actor.first,
          totalTexts: entries.length,
          entries,
        },
      };
      await writeListAndIndex(listsStore, updated);
      return { status: 200, body: { list: toListDetailView(updated) } };
    },
  };
}
