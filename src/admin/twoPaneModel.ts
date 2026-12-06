// Two-pane Work Items and Office Inbox domain model (v2 A- design).
// Reads/writes ONLY existing Airtable fields; missing schema fields are explicitly listed and stubbed locally.
// Never sends messages, never calls external webhooks, never deletes records, never displays phones/emails.
import type { ActionItem, ActionItemDetail, ActionItemRecent } from '../api';
import type { InboxDetail, InboxThread } from '../api/officeInbox';
import { STUDIO_TZ } from '../domain/dates';

export type TwoPaneMode = 'work-items' | 'office-inbox';
export type StatusLight = 'red' | 'yellow' | 'green';
export type OpenClosed = 'Open' | 'Closed';
export type ListTabKey = 'need' | 'ai' | 'wait' | 'closed' | 'all';
export type PaneTabKey = 'ap' | 'convo' | 'comms';

export const STATUS_LABELS: Readonly<Record<StatusLight, string>> = {
  red: 'Needs Gabe soon',
  yellow: 'AI is working',
  green: 'Okay to wait',
};

export const LIST_TABS: readonly { key: ListTabKey; label: string; light: StatusLight | null }[] = [
  { key: 'need', label: 'Needs me', light: 'red' },
  { key: 'ai', label: 'AI working', light: 'yellow' },
  { key: 'wait', label: 'Waiting', light: 'green' },
  { key: 'closed', label: 'Closed', light: null },
  { key: 'all', label: 'All', light: null },
];

export const PANE_TABS: readonly { key: PaneTabKey; label: string }[] = [
  { key: 'ap', label: 'Action Plan' },
  { key: 'convo', label: 'Convo With AI' },
  { key: 'comms', label: 'Comms' },
];

export const COMM_OPTIONS: readonly string[] = [
  'Send this message immediately',
  'Send this message tomorrow at 9 AM',
  'Give feedback on this message',
  'Give feedback on this message and clean it up so it reads better',
];

export const NEXT_ACTION_HEADING = 'PROPOSED NEXT ACTION';
export const NEXT_ACTION_HINT = '(Delete this section if you do not want a new Action Plan drafted after Go.)';

export const CATEGORY_COLORS: Readonly<Record<string, string>> = {
  Onboarding: '#d1f0e0',
  Billing: '#fde2c8',
  Pause: '#e6dcfa',
  Attendance: '#d6ecff',
  Absence: '#d6ecff',
  Lead: '#ffe0ec',
  'App Dev': '#e3e8ef',
  Database: '#d8f3f3',
  Website: '#fff3c4',
  'Studio Ops': '#ede4d8',
  Injury: '#fde4e4',
  Concern: '#fff3c4',
  Purchase: '#d1f0e0',
  'To-do for Gabe': '#ede4d8',
  Other: '#e8ecf2',
};

export const PRIORITY_LABEL: Readonly<Record<string, string>> = {
  Critical: 'P1 Critical',
  High: 'P2 High',
  Normal: 'P3 Normal',
  Low: 'P4 Routine',
};

const PRIORITY_RANK: Readonly<Record<string, number>> = {
  Critical: 1,
  High: 2,
  Normal: 3,
  Low: 4,
};

export interface MissingFieldSpec {
  field: string;
  existingBridge: string;
  stubBehavior: string;
}

/** Explicit inventory of the 7 designed Airtable fields that do not exist in schema yet (never auto-created). */
export const TWO_PANE_MISSING_FIELDS: readonly MissingFieldSpec[] = [
  {
    field: 'Status',
    existingBridge: 'Derived initially from existing Status (Open / Waiting on parent / Closed) and Submit response / Should bots act? / Send SMS message?.',
    stubBehavior: 'Red / Yellow / Green traffic light and filter tabs work locally in this session; manual dropdown changes stay local.',
  },
  {
    field: 'Topic Category',
    existingBridge: 'Reads existing Airtable Category (Absence, Billing, Concern, Injury, Purchase, To-do for Gabe, Other).',
    stubBehavior: 'Displays and filters by existing Category until Topic Category is added in TEST and approved.',
  },
  {
    field: 'Action Plan',
    existingBridge: 'Synthesized from existing Proposed actions, Proposed SMS message, and AI chat log (read-only fields).',
    stubBehavior: 'Editable Action Plan card + Giant Go run a local simulation only (no webhook, no SMS/email, no Airtable write).',
  },
  {
    field: 'Convo With AI',
    existingBridge: 'Reads existing AI chat log and Action report.',
    stubBehavior: 'Simulated Go / Add entries append in this session only; existing AI chat log is never overwritten.',
  },
  {
    field: 'Comm to the AI',
    existingBridge: 'Pre-fills from existing Add response (writable on TEST only when MIMA_ACTION_ITEMS_WRITES=1).',
    stubBehavior: '"+ Add Comm to Convo With AI" runs locally and clears the box; optional TEST-only Save writes existing Add response.',
  },
  {
    field: 'Open/Closed',
    existingBridge: 'Bridges to existing Status (Closed vs Open / Waiting on parent) + Closed at on TEST when writes are on.',
    stubBehavior: 'Separate Gabe-only Open/Closed select works locally (or writes existing Close/Reopen on TEST); Go never closes an item.',
  },
  {
    field: 'Inbox Pinned',
    existingBridge: 'Uses existing Admin Inbox Blobs pinned flag when MIMA_OFFICE_INBOX=1, else pins Renee ↔ Gabe locally.',
    stubBehavior: 'Renee ↔ Gabe stays pinned first in Needs me and All; Airtable Inbox Pinned checkbox is not created.',
  },
];

export type SvcJudgment = 'custom' | 'stock' | 'verify' | 'bot';
export interface SvcRow {
  piece: string;
  judgment: SvcJudgment;
  note: string;
}

export const CUSTOM_JUDGMENT_LABEL = 'Custom, Netlify; reads/writes existing Airtable fields only.';

export const WORK_ITEMS_SVC: readonly SvcRow[] = [
  { piece: 'Always-open tabbed right pane beside the list', judgment: 'custom', note: 'Stock opens a record as a sidesheet or full page; it cannot keep the List and a tabbed pane side by side.' },
  { piece: 'Tiny status dot at the far left of each row', judgment: 'custom', note: 'Stock shows a colored single-select as a pill (toggle in this modal to compare).' },
  { piece: 'Giant Go next to the Action Plan', judgment: 'custom', note: 'Stock Interface buttons come in standard sizes only.' },
  { piece: 'Two-pane layout that stays side by side on iPad portrait', judgment: 'custom', note: 'Netlify layout; list about 300px wide, stacks only below about 700px.' },
  { piece: 'List at Medium row height', judgment: 'stock', note: 'Interface List layout, row height Medium.' },
  { piece: 'Status as a colored single-select pill (Red / Yellow / Green)', judgment: 'stock', note: 'Stock stand-in for the dot. Separate from Open / Closed.' },
  { piece: 'Open / Closed field, only Gabe closes', judgment: 'stock', note: 'Plain single-select. The bot never sets it.' },
  { piece: 'Search and Topic Category filter', judgment: 'stock', note: 'List search plus a user filter (currently uses existing Category).' },
  { piece: 'Action Plan, Convo With AI, Comm to the AI (long text)', judgment: 'stock', note: 'Long-text field elements, editable (stubbed locally until schema fields exist).' },
  { piece: 'Comms (rich text with clickable form links)', judgment: 'stock', note: 'Long text with rich text on; links click on the record detail.' },
  { piece: 'Action Plan clear vs refill vs draft-from-next-action', judgment: 'bot', note: 'Backend bot via API (simulated in this TEST UI; nothing sends).' },
];

export const OFFICE_INBOX_SVC: readonly SvcRow[] = [
  { piece: 'Always-open tabbed right pane beside the thread list', judgment: 'custom', note: 'Stock cannot keep the List and a tabbed record pane side by side.' },
  { piece: 'Tiny status dot at the far left of each thread', judgment: 'custom', note: 'Stock shows a colored single-select pill (toggle in this modal to compare).' },
  { piece: 'Giant Go next to the Action Plan', judgment: 'custom', note: 'Stock buttons are standard size.' },
  { piece: 'Two-pane layout that stays side by side on iPad portrait', judgment: 'custom', note: 'Netlify layout; list about 300px wide, stacks only below about 700px.' },
  { piece: "Pane shows and edits the LINKED Work Item's single Action Plan (one card, one Go)", judgment: 'custom', note: 'No separate thread Action Plan. Editing or pressing Go on any thread updates the linked Work Item everywhere.' },
  { piece: 'Thread list at Medium row height (dot, first names, one-line preview)', judgment: 'stock', note: 'Interface List; preview is a Last message text field.' },
  { piece: 'Renee ↔ Gabe pinned first', judgment: 'verify', note: 'Pinned first in Needs me and All (uses Blobs pinned flag or local stub until Inbox Pinned exists).' },
  { piece: 'Comms: message history as a dated log with clickable form links', judgment: 'stock', note: 'Shown as a chronological log, not chat bubbles.' },
];

export interface CommsEntry {
  id: string;
  when?: string;
  who?: string;
  text: string;
  links?: { label: string; href: string; placeholder?: boolean }[];
}

export interface WorkItemRecord {
  id: string;
  /** True when backed by a real Airtable Action Item record ID (`rec...`). */
  isAirtableRecord: boolean;
  rawTitle: string;
  workItemTitle: string;
  studentName: string | null;
  studentFirst: string | null;
  studentType: string | null;
  guardian1: string | null;
  guardian1First: string | null;
  guardian2: string | null;
  category: string;
  priority: 'Critical' | 'High' | 'Normal' | 'Low';
  neededBy: string | null;
  source: string | null;
  draftedBy: string | null;
  /** Existing Airtable status (`Open` | `Waiting on parent` | `Closed`). */
  airtableStatus: string;
  /** Stubbed Red / Yellow / Green status light. */
  light: StatusLight;
  /** Separate Open / Closed (only Gabe closes). */
  openClosed: OpenClosed;
  /** Editable Action Plan text (stubbed field synthesized from existing fields). */
  actionPlan: string;
  /** Editable Convo With AI text (initialized from existing aiLog + actionReport). */
  convo: string;
  /** Comm to the AI draft text (initialized from existing addResponse). */
  commToAi: string;
  /** Last saved value of existing Airtable Add response. */
  savedAddResponse: string;
  /** Existing read-only guardian communication logs + Quo history (redacted). */
  commsEntries: CommsEntry[];
  /** True once GET /api/action-items/:id has hydrated this record. */
  detailLoaded: boolean;
  detailLoading: boolean;
  /** True if the user edited the Action Plan or ran Go locally (prevents detail hydration from clobbering local edits). */
  localEdited: boolean;
  busy: boolean;
  addBusy: boolean;
  lastGoSummary: string | null;
  hasNewConvo: boolean;
  /** Optional follow-up suggestion used if the user deletes PROPOSED NEXT ACTION (Outcome 2 demo parity). */
  pendingAiProposal?: { ctx: string; action: string; message: string } | null;
}

export interface InboxThreadRow {
  id: string;
  workItemId: string;
  title: string;
  kind: string;
  pinned: boolean;
  lastMessage: string;
  studentName: string | null;
  /** Present when backed by a real /api/office-inbox thread. */
  officeThreadId: string | null;
  /** Chronological Comms entries specific to this thread (loaded from Office Inbox entries or derived). */
  threadComms: CommsEntry[];
}

/** Defensive contact redaction on top of server redaction: never display phone numbers or email addresses. */
export function redactContactText(raw: string | null | undefined): string {
  const s = String(raw ?? '');
  if (!s) return '';
  return s
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email hidden]')
    .replace(/(?:\+?1[\s.-]?)?(?:\(\d{3}\)|\d{3})[\s.-]?\d{3}[\s.-]?\d{4}\b/g, '[phone hidden]');
}

/** Never show a raw Airtable record ID as a person's name. */
export function cleanPersonName(raw: string | null | undefined): string | null {
  const t = redactContactText(raw).trim();
  if (!t || /\brec[A-Za-z0-9]{14}\b/.test(t)) return null;
  return t;
}

export function firstNameOf(fullName: string | null | undefined): string | null {
  const clean = cleanPersonName(fullName);
  if (!clean) return null;
  const first = clean.split(/[\s,(]/)[0]?.trim() || '';
  return first || null;
}

export function categoryColor(cat: string): string {
  return CATEGORY_COLORS[cat] || '#e8ecf2';
}

export function priorityRank(p: string): number {
  return PRIORITY_RANK[p] ?? 3;
}

export function hstTimestamp(nowMs = Date.now()): string {
  return `${new Date(nowMs).toLocaleString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: STUDIO_TZ,
  })} HST`;
}

export function deriveInitialLight(item: Pick<ActionItem, 'status' | 'redraftRequested' | 'actRequested' | 'sendRequested'>, detail?: Pick<ActionItemDetail, 'proposedActions' | 'proposedSms'> | null): StatusLight {
  if (item.status === 'Closed' || item.status === 'Waiting on parent') return 'green';
  if (item.redraftRequested || item.actRequested || item.sendRequested) return 'yellow';
  if (detail && !detail.proposedActions.trim() && !detail.proposedSms.trim()) return 'green';
  return 'red';
}

export function formatWorkItemTitle(opts: {
  rawTitle: string;
  studentFirst: string | null;
  guardian1First: string | null;
  category: string;
}): string {
  const cat = opts.category || 'Other';
  if (opts.studentFirst && opts.guardian1First) {
    return `${opts.studentFirst} / ${opts.guardian1First} - ${cat}`;
  }
  const cleanRaw = redactContactText(opts.rawTitle).trim() || 'Work Item';
  const suffix = ` / ${cat}`;
  return cleanRaw.endsWith(suffix) ? cleanRaw : `${cleanRaw}${suffix}`;
}

export function buildActionPlanCard(params: {
  workItemTitle: string;
  context: string;
  actions: readonly string[];
  message?: string;
  keepCommIndices?: readonly number[] | null;
  nextAction?: string | null;
}): string {
  const acts = params.actions.length ? params.actions.join('\n') : '(No actions proposed yet.)';
  const msg = (params.message || '').trim();
  const commLines = msg
    ? `${(params.keepCommIndices && params.keepCommIndices.length ? params.keepCommIndices.map((i) => COMM_OPTIONS[i]).filter(Boolean) : COMM_OPTIONS).join('\n')}\n\n${msg}`
    : '(No message proposed for this step.)';
  const nextPart = params.nextAction && params.nextAction.trim()
    ? `\n\n${NEXT_ACTION_HEADING}\n${NEXT_ACTION_HINT}\n${params.nextAction.trim()}`
    : '';
  return `WORK ITEM: ${params.workItemTitle}\n\nCONTEXT:\n${params.context.trim()}\n\nPerform the below actions:\n(Delete the ones you don't want. If you're being asked to pick one, keep only that one.)\n\n${acts}\n\nCOMMUNICATION (delete or edit all but one):\n${commLines}${nextPart}`;
}

/** Synthesize the v2 Action Plan card from existing read-only Action Item fields. */
export function synthesizeActionPlanFromDetail(workItemTitle: string, detail: ActionItemDetail): string {
  const acts = detail.proposedActions
    .split('\n')
    .map((line) => redactContactText(line).replace(/^[-•*]\s*/, '').trim())
    .filter(Boolean);
  const msg = redactContactText(detail.proposedSms).trim();
  if (!acts.length && !msg && (detail.status === 'Waiting on parent' || detail.status === 'Closed')) {
    return '';
  }
  const aiLines = redactContactText(detail.aiLog)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const ctxParts: string[] = [];
  if (detail.detail && detail.detail !== detail.title) ctxParts.push(redactContactText(detail.detail));
  if (aiLines.length) ctxParts.push(aiLines[aiLines.length - 1]);
  if (!ctxParts.length) {
    const who = detail.students?.length ? `About ${detail.students.join(', ')}. ` : '';
    ctxParts.push(`${who}${redactContactText(detail.title)}.`);
  }
  const nextAction = detail.neededBy
    ? `Follow up by ${detail.neededBy} - confirm the outcome in this convo`
    : null;
  return buildActionPlanCard({
    workItemTitle,
    context: ctxParts.join(' '),
    actions: acts.length ? acts : ['Review item details and decide next step'],
    message: msg,
    keepCommIndices: msg ? [0] : null,
    nextAction,
  });
}

const URL_RE = /(https?:\/\/[^\s<>()]+)/gi;

export function extractSafeLinks(text: string): { label: string; href: string; placeholder?: boolean }[] {
  const links: { label: string; href: string; placeholder?: boolean }[] = [];
  let match: RegExpExecArray | null;
  const re = new RegExp(URL_RE.source, 'gi');
  while ((match = re.exec(text)) !== null) {
    const href = match[1].replace(/[.,;:!?]+$/, '');
    try {
      const parsed = new URL(href);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        links.push({ label: parsed.hostname + (parsed.pathname !== '/' ? parsed.pathname.slice(0, 32) : ''), href });
      }
    } catch {
      /* ignore malformed */
    }
  }
  return links;
}

export function buildCommsFromActionItem(detail: ActionItemDetail, recent?: ActionItemRecent | null): CommsEntry[] {
  const out: CommsEntry[] = [];
  if (recent?.messages?.length) {
    for (let i = 0; i < recent.messages.length; i++) {
      const m = recent.messages[i];
      const safe = redactContactText(m.text);
      out.push({
        id: `quo-${i}-${m.at}`,
        when: new Date(m.at).toLocaleString('en-US', { timeZone: STUDIO_TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
        who: m.direction === 'incoming' ? `${cleanPersonName(m.guardian) || 'Guardian'} (Quo in)` : 'Studio (Quo out)',
        text: safe,
        links: extractSafeLinks(safe),
      });
    }
  }
  const addLog = (prefix: string, label: string, raw: string) => {
    const clean = redactContactText(raw).trim();
    if (!clean) return;
    const chunks = clean.split(/\n{2,}/).map((c) => c.trim()).filter(Boolean);
    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      out.push({
        id: `${prefix}-${i}`,
        who: label,
        text: chunk,
        links: extractSafeLinks(chunk),
      });
    }
  };
  addLog('g1', `${cleanPersonName(detail.guardian1) || 'Guardian 1'} log`, detail.guardian1Log);
  addLog('g2', `${cleanPersonName(detail.guardian2) || 'Guardian 2'} log`, detail.guardian2Log);
  if (detail.sentAt) {
    out.push({
      id: 'sent-at',
      when: new Date(detail.sentAt).toLocaleString('en-US', { timeZone: STUDIO_TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
      who: 'Airtable send record',
      text: 'Reply marked sent in Airtable.',
    });
  }
  if (detail.source) {
    out.push({
      id: 'source-link',
      who: `Source · ${redactContactText(detail.source)}`,
      text: `Created from ${redactContactText(detail.source)}.`,
      links: [{ label: `${redactContactText(detail.source)} form / source reference`, href: '#form-response', placeholder: true }],
    });
  }
  return out;
}

export function buildCommsFromInboxDetail(detail: InboxDetail): CommsEntry[] {
  const entries = detail.entries.filter((e) => !e.hidden);
  return entries.map((e) => {
    const safeBody = redactContactText(e.body);
    const attached = detail.links
      .filter((l) => l.entryId === e.id && (l.type === 'url' || l.type === 'notion'))
      .map((l) => ({ label: l.label || l.ref, href: l.ref }));
    return {
      id: `inbox-${e.id}`,
      when: new Date(e.occurredAt || e.createdAt).toLocaleString('en-US', {
        timeZone: STUDIO_TZ,
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }),
      who: e.author.startsWith('bot:') ? `${e.author.slice(4)} Bot` : e.author.charAt(0).toUpperCase() + e.author.slice(1),
      text: safeBody,
      links: [...attached, ...extractSafeLinks(safeBody)],
    };
  });
}

export function workItemFromSummary(item: ActionItem): WorkItemRecord {
  const studentName = item.students?.length ? cleanPersonName(item.students.join(', ')) : null;
  const studentFirst = item.students?.length ? firstNameOf(item.students[0]) : null;
  const workItemTitle = formatWorkItemTitle({
    rawTitle: item.title,
    studentFirst,
    guardian1First: null,
    category: item.category,
  });
  const light = deriveInitialLight(item, null);
  const openClosed: OpenClosed = item.status === 'Closed' ? 'Closed' : 'Open';
  const placeholderPlan = openClosed === 'Closed' || item.status === 'Waiting on parent'
    ? ''
    : buildActionPlanCard({
        workItemTitle,
        context: redactContactText(item.detail || item.title),
        actions: ['Loading full details from Airtable…'],
      });
  return {
    id: item.id,
    isAirtableRecord: /^rec[A-Za-z0-9]{14}$/.test(item.id),
    rawTitle: redactContactText(item.title),
    workItemTitle,
    studentName,
    studentFirst,
    studentType: null,
    guardian1: null,
    guardian1First: null,
    guardian2: null,
    category: item.category || 'Other',
    priority: item.priority || 'Normal',
    neededBy: item.neededBy ?? null,
    source: item.source ?? null,
    draftedBy: item.draftedBy ?? null,
    airtableStatus: item.status || 'Open',
    light,
    openClosed,
    actionPlan: placeholderPlan,
    convo: '',
    commToAi: '',
    savedAddResponse: '',
    commsEntries: [],
    detailLoaded: false,
    detailLoading: false,
    localEdited: false,
    busy: false,
    addBusy: false,
    lastGoSummary: null,
    hasNewConvo: false,
    pendingAiProposal: null,
  };
}

export function hydrateWorkItemWithDetail(
  existing: WorkItemRecord,
  detail: ActionItemDetail,
  recent?: ActionItemRecent | null,
): WorkItemRecord {
  const studentName = detail.students?.length ? cleanPersonName(detail.students.join(', ')) : existing.studentName;
  const studentFirst = detail.students?.length ? firstNameOf(detail.students[0]) : existing.studentFirst;
  const guardian1 = cleanPersonName(detail.guardian1);
  const guardian1First = firstNameOf(guardian1);
  const guardian2 = cleanPersonName(detail.guardian2);
  const workItemTitle = formatWorkItemTitle({
    rawTitle: detail.title,
    studentFirst,
    guardian1First,
    category: detail.category || existing.category,
  });
  const convoParts = [redactContactText(detail.aiLog).trim()];
  if (detail.actionReport && detail.actionReport.trim()) {
    convoParts.push(`[Action report]\n${redactContactText(detail.actionReport).trim()}`);
  }
  const serverConvo = convoParts.filter(Boolean).join('\n\n');
  const commsEntries = buildCommsFromActionItem(detail, recent);
  if (existing.localEdited) {
    return {
      ...existing,
      studentName,
      studentFirst,
      studentType: detail.studentType ?? existing.studentType,
      guardian1,
      guardian1First,
      guardian2,
      workItemTitle,
      savedAddResponse: detail.addResponse ?? existing.savedAddResponse,
      commsEntries,
      detailLoaded: true,
      detailLoading: false,
    };
  }
  const actionPlan = synthesizeActionPlanFromDetail(workItemTitle, detail);
  const light = deriveInitialLight(detail, detail);
  return {
    ...existing,
    rawTitle: redactContactText(detail.title),
    workItemTitle,
    studentName,
    studentFirst,
    studentType: detail.studentType ?? null,
    guardian1,
    guardian1First,
    guardian2,
    category: detail.category || existing.category,
    priority: detail.priority || existing.priority,
    neededBy: detail.neededBy ?? existing.neededBy,
    source: detail.source ?? existing.source,
    draftedBy: detail.draftedBy ?? existing.draftedBy,
    airtableStatus: detail.status || existing.airtableStatus,
    openClosed: detail.status === 'Closed' ? 'Closed' : 'Open',
    light,
    actionPlan,
    convo: serverConvo,
    commToAi: detail.addResponse ?? '',
    savedAddResponse: detail.addResponse ?? '',
    commsEntries,
    detailLoaded: true,
    detailLoading: false,
  };
}

export function previewForWorkItem(w: WorkItemRecord): string {
  const ctxMatch = w.actionPlan.match(/CONTEXT:\n([^\n]*)/);
  if (ctxMatch && ctxMatch[1].trim()) return ctxMatch[1].trim();
  const blocks = w.convo.trim().split('\n\n');
  const lastBlock = blocks[blocks.length - 1] || '';
  if (lastBlock) return lastBlock.replace(/^\[[^\]]*\]\s*/, '').split('\n')[0] || 'No Action Plan';
  return 'No Action Plan';
}

export function botNameFor(w: Pick<WorkItemRecord, 'category'>): string {
  return `Grok Bot – ${w.category || 'General'}`;
}

export interface GoSimulationResult {
  outcome: 0 | 1 | 2 | 3 | 'question';
  nextActionPlan: string;
  nextLight: StatusLight;
  convoEntry: string;
  summary: string;
  toast: string;
}

/** Exact v2 Go state machine (simulated only — never calls webhook, never texts/emails, never closes). */
export function simulateGoOnWorkItem(w: WorkItemRecord, nowMs = Date.now()): GoSimulationResult {
  const stamp = hstTimestamp(nowMs);
  const botLabel = botNameFor(w);
  const who = w.guardian1First || 'Renee';

  if (!w.actionPlan.trim()) {
    return {
      outcome: 0,
      nextActionPlan: '',
      nextLight: w.light,
      convoEntry: `[${stamp} · Grok Bot · SIMULATED] Go pressed with an empty Action Plan. Nothing done.`,
      summary: 'Action Plan was empty. Nothing done.',
      toast: 'Action Plan is empty: nothing done.',
    };
  }

  const lines = w.actionPlan.split('\n');
  const findIdx = (re: RegExp) => lines.findIndex((line) => re.test(line.trim()));
  const i1 = findIdx(/^perform the below actions/i);
  const i2 = findIdx(/^communication/i);
  const i3 = findIdx(/^proposed next action/i);
  const nextSectionAfter = (idx: number) =>
    [i1, i2, i3, lines.length].filter((x) => x > idx).sort((a, b) => a - b)[0];
  const sectionLines = (idx: number) =>
    idx < 0
      ? []
      : lines
          .slice(idx + 1, nextSectionAfter(idx))
          .map((s) => s.trim())
          .filter((s) => s && !/^\((delete|keep|no )/i.test(s));

  const actions = sectionLines(i1);
  const nextActions = sectionLines(i3);
  const keptComm: number[] = [];
  const msgLines: string[] = [];
  for (const s of sectionLines(i2)) {
    const idx = COMM_OPTIONS.findIndex((c) => c.toLowerCase() === s.toLowerCase());
    if (idx > -1) keptComm.push(idx);
    else msgLines.push(s);
  }
  const msg = msgLines.join('\n');
  const how = /\(email\)/i.test(msg) ? 'email' : 'text';
  const out: string[] = [`[${stamp} · Grok Bot (later: ${botLabel}) · SIMULATED · no webhook called]`];

  const question = keptComm.length > 1
    ? `${keptComm.length} send lines were kept. Which one?`
    : keptComm.length === 1 && !msg
      ? 'a send line was kept but there is no message text.'
      : !keptComm.length && msg
        ? 'there is message text but no send line was kept.'
        : '';

  if (question) {
    out.push(
      `Stopped before doing anything. Question for Gabe: ${question}`,
      'Nothing done, nothing sent. Action Plan left as it is: delete lines and press Go again.',
      `Status (suggestion) → ${STATUS_LABELS.red}: a question is waiting on Gabe.`,
      'Work Item stays Open. Only Gabe closes it.',
    );
    return {
      outcome: 'question',
      nextActionPlan: w.actionPlan,
      nextLight: 'red',
      convoEntry: out.join('\n'),
      summary: 'the AI stopped and asked a question. Nothing done; card unchanged.',
      toast: 'Simulated Go: the AI asked a question. Nothing done.',
    };
  }

  let sent: '' | 'now' | 'sched' = '';
  let rewrite: string | null = null;
  out.push(`Did (simulated):\n${actions.length ? actions.map((a) => `• ${a}`).join('\n') : '• No actions kept, so none done.'}`);

  if (keptComm.length === 1) {
    const k = keptComm[0];
    if (k === 0) {
      sent = 'now';
      out.push(`SIMULATED SEND, not actually sent. Would ${how} ${who} now:\n"${msg}"`);
    } else if (k === 1) {
      sent = 'sched';
      out.push(`SIMULATED SCHEDULE, not actually scheduled. Would ${how} ${who} tomorrow at 9:00 AM HST:\n"${msg}"`);
    } else {
      const cleaned = msg.replace(/^SAMPLE[^:]*:\s*/i, '').replace(/\s+/g, ' ').trim();
      rewrite = `SAMPLE (AI rewrite): ${cleaned}`;
      out.push(`Feedback${k === 3 ? ' + clean-up' : ''}: the message went back to the AI for a rewrite. Nothing went out.\nRewrite: "${rewrite}"`);
    }
  } else {
    out.push('No message kept. Nothing sent.');
  }

  let outcome: 1 | 2 | 3 = 3;
  let refill = '';
  if (nextActions.length) {
    outcome = 1;
    refill = buildActionPlanCard({
      workItemTitle: w.workItemTitle,
      context: `(Drafted from the next action you kept: ${nextActions.join('; ')}.)${rewrite ? ' Includes the rewritten message.' : ''}`,
      actions: nextActions,
      message: rewrite || '',
      keepCommIndices: null,
      nextAction: null,
    });
  } else if (rewrite) {
    outcome = 2;
    refill = buildActionPlanCard({
      workItemTitle: w.workItemTitle,
      context: 'AI proposal: the next action was deleted, but you asked for a rewrite. The earlier actions are done; only the message is left. Keep one send line.',
      actions: ['Send the revised message - see below'],
      message: rewrite,
      keepCommIndices: null,
      nextAction: null,
    });
  } else if (w.pendingAiProposal) {
    outcome = 2;
    refill = buildActionPlanCard({
      workItemTitle: w.workItemTitle,
      context: `AI proposal: the next action was deleted, but the AI suggests this follow-up. ${w.pendingAiProposal.ctx}`,
      actions: [w.pendingAiProposal.action],
      message: w.pendingAiProposal.message,
      keepCommIndices: null,
      nextAction: null,
    });
  }

  const outcomeLine: Record<1 | 2 | 3, string> = {
    1: 'Outcome 1: the next action was kept, so the AI drafted a new Action Plan from it.',
    2: 'Outcome 2: the next action was deleted, but the AI still has a proposal, so the Action Plan was refilled.',
    3: 'Outcome 3: no next action and no AI proposal, so the Action Plan was cleared.',
  };
  const nextLight: StatusLight = refill ? 'red' : 'green';
  const why = refill
    ? 'a new Action Plan is waiting on Gabe'
    : sent === 'sched'
      ? `scheduled send, then waiting on ${who}`
      : sent
        ? `waiting on ${who}`
        : 'nothing pending';
  out.push(
    outcomeLine[outcome],
    `Status (suggestion) → ${STATUS_LABELS[nextLight]}: ${why}.`,
    'Work Item stays Open. Only Gabe closes it.',
  );

  return {
    outcome,
    nextActionPlan: refill,
    nextLight,
    convoEntry: out.join('\n'),
    summary: `${outcomeLine[outcome].replace(/^Outcome \d: /, `outcome ${outcome}, `)} Status → ${STATUS_LABELS[nextLight]}.`,
    toast: `Simulated Go → outcome ${outcome}. Status ${STATUS_LABELS[nextLight]}. Still Open.`,
  };
}

export function appendConvoNote(existingConvo: string, note: string, coachName: string, nowMs = Date.now()): string {
  const entry = `[${hstTimestamp(nowMs)} · ${coachName || 'Gabe'}] ${note.trim()}`;
  return existingConvo.trim() ? `${existingConvo.trim()}\n\n${entry}` : entry;
}

export function itemMatchesListTab(w: Pick<WorkItemRecord, 'openClosed' | 'light'>, tab: ListTabKey): boolean {
  if (tab === 'closed') return w.openClosed === 'Closed';
  const found = LIST_TABS.find((t) => t.key === tab);
  if (!found || !found.light) return true;
  return w.openClosed === 'Open' && w.light === found.light;
}

/**
 * Office Inbox search matches title, sender, and snippet only (never the linked Action Plan body).
 * Work Items search matches title, preview, people, category, Action Plan, Convo, and Comms.
 */
export function matchesTwoPaneSearch(params: {
  mode: TwoPaneMode;
  query: string;
  title: string;
  preview: string;
  workItem: Pick<
    WorkItemRecord,
    'workItemTitle' | 'studentName' | 'guardian1' | 'guardian2' | 'source' | 'category' | 'actionPlan' | 'convo' | 'commsEntries'
  >;
  threadSenders?: readonly string[];
}): boolean {
  const q = params.query.trim().toLowerCase();
  if (!q) return true;
  const w = params.workItem;
  if (params.mode === 'office-inbox') {
    const haystack = [
      params.title,
      params.preview,
      w.studentName || '',
      w.guardian1 || '',
      w.guardian2 || '',
      w.source || '',
      ...(params.threadSenders ?? []),
      ...w.commsEntries.map((c) => c.who || ''),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  }
  const haystack = [
    params.title,
    params.preview,
    w.workItemTitle,
    w.studentName || '',
    w.guardian1 || '',
    w.category,
    w.actionPlan,
    w.convo,
    w.commsEntries.map((c) => c.text).join(' '),
  ]
    .join(' ')
    .toLowerCase();
  return haystack.includes(q);
}

/**
 * Builds Office Inbox threads linked to canonical Work Items:
 * - Always pins `Renee ↔ Gabe` first (from real /api/office-inbox team thread if enabled, else linked to the top team/open Work Item).
 * - Preserves one single Action Plan per Work Item: when `Renee ↔ Gabe` and a topic/bot thread share a Work Item, both carry the
 *   exact same `workItemId` so editing or pressing Go on either updates both and updates Work Items.
 */
export function buildOfficeInboxThreads(
  workItems: readonly WorkItemRecord[],
  officeThreads: readonly InboxThread[],
): InboxThreadRow[] {
  if (!workItems.length) return [];
  const rows: InboxThreadRow[] = [];
  const byId = new Map(workItems.map((w) => [w.id, w]));

  // Pick the best Work Item to link to the pinned Renee ↔ Gabe team thread (prefer open non-student/team/billing item).
  const sortedItems = [...workItems].sort(
    (a, b) =>
      (a.openClosed === 'Open' ? 0 : 1) - (b.openClosed === 'Open' ? 0 : 1) ||
      (a.light === 'red' ? 0 : 1) - (b.light === 'red' ? 0 : 1) ||
      (!a.studentName ? 0 : 1) - (!b.studentName ? 0 : 1) ||
      priorityRank(a.priority) - priorityRank(b.priority) ||
      a.workItemTitle.localeCompare(b.workItemTitle),
  );
  const teamWorkItem = sortedItems[0];

  const realTeam = officeThreads.find((t) => t.id === 'team' || (t.kind === 'team' && t.pinned));
  rows.push({
    id: 'inbox-team',
    workItemId: teamWorkItem.id,
    title: realTeam?.title || 'Renee ↔ Gabe',
    kind: 'Team thread',
    pinned: true,
    lastMessage: redactContactText(realTeam?.preview) || previewForWorkItem(teamWorkItem),
    studentName: teamWorkItem.studentName,
    officeThreadId: realTeam ? realTeam.id : null,
    threadComms: [],
  });

  // Include non-team real Office Inbox threads linked to a matching Work Item (fallback to teamWorkItem if none match).
  const linkedFromOffice = new Set<string>();
  for (const t of officeThreads) {
    if (t.hidden || t.id === 'team' || (t.kind === 'team' && t.pinned)) continue;
    const titleLower = t.title.toLowerCase();
    const matched = workItems.find(
      (w) =>
        (w.studentFirst && titleLower.includes(w.studentFirst.toLowerCase())) ||
        (w.guardian1First && titleLower.includes(w.guardian1First.toLowerCase())) ||
        titleLower.includes(w.rawTitle.toLowerCase().slice(0, 18)),
    ) || teamWorkItem;
    linkedFromOffice.add(matched.id);
    rows.push({
      id: `office-${t.id}`,
      workItemId: matched.id,
      title: redactContactText(t.title),
      kind: 'Admin thread',
      pinned: !!t.pinned,
      lastMessage: redactContactText(t.preview || t.actionNeeded || previewForWorkItem(matched)),
      studentName: matched.studentName,
      officeThreadId: t.id,
      threadComms: [],
    });
  }

  // Create linked threads for every Work Item (including the teamWorkItem's own topic/bot thread so 2 threads share 1 Work Item!).
  for (const w of workItems) {
    if (linkedFromOffice.has(w.id) && w.id !== teamWorkItem.id) continue;
    const isTeamShared = w.id === teamWorkItem.id;
    const threadTitle = isTeamShared
      ? `${w.source ? redactContactText(w.source) : 'Work Item thread'} · ${w.rawTitle}`
      : w.guardian1First && w.studentFirst
        ? `${w.guardian1First} · ${w.studentFirst}`
        : w.studentFirst
          ? `${w.studentFirst} · ${w.category}`
          : w.rawTitle;
    const kind = isTeamShared
      ? 'Bot / topic thread'
      : w.source && /website|inquiry/i.test(w.source)
        ? 'Website inquiry'
        : w.source && /email/i.test(w.source)
          ? 'Email thread'
          : w.studentFirst
            ? 'Text thread'
            : 'Team thread';
    rows.push({
      id: `wi-thread-${w.id}`,
      workItemId: w.id,
      title: threadTitle,
      kind,
      pinned: false,
      lastMessage: previewForWorkItem(w),
      studentName: w.studentName,
      officeThreadId: null,
      threadComms: [],
    });
  }

  // Filter defensively so every thread always resolves to an existing Work Item.
  return rows.filter((r) => byId.has(r.workItemId));
}

export function countThreadsForWorkItem(threads: readonly InboxThreadRow[], workItemId: string): number {
  let count = 0;
  for (const t of threads) {
    if (t.workItemId === workItemId) count++;
  }
  return count;
}
