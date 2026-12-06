// Shared Preact signals store for the two-pane Work Items and Office Inbox screens.
// Keeps ONE canonical WorkItemRecord per piece of work so edits, Go runs, Add Comm notes, and Status/Open-Closed updates
// are immediately shared across Work Items and every linked Office Inbox thread.
// Reads/writes ONLY existing Airtable endpoints; never sends, never deletes, never writes on LIVE.
import { computed, signal } from '@preact/signals';
import { api, ApiError, NetworkError } from '../api';
import type { InboxDetail, InboxThread, OfficeInboxClient } from '../api/officeInbox';
import { actionItemsQuoOn, writeActionItem } from '../state/actionItems';
import { adminAllowed, knownNonAdmin, signedInCoachKey } from '../state/adminAccess';
import { adminToken } from '../state/adminSession';
import { officeStatus } from '../state/office';
import { elevation } from '../state/store';
import { signedInCoachFirst } from '../state/coachName';
import {
  appendConvoNote,
  buildCommsFromInboxDetail,
  buildOfficeInboxThreads,
  hydrateWorkItemWithDetail,
  simulateGoOnWorkItem,
  workItemFromSummary,
  type CommsEntry,
  type OpenClosed,
  type StatusLight,
  type WorkItemRecord,
} from './twoPaneModel';

export const twoPaneWorkItems = signal<Record<string, WorkItemRecord>>({});
export const twoPaneWorkItemOrder = signal<string[]>([]);
export const twoPaneOfficeThreads = signal<InboxThread[]>([]);
export const twoPaneThreadComms = signal<Record<string, CommsEntry[]>>({});
export const twoPaneLoading = signal(false);
export const twoPaneError = signal<string | null>(null);
export const twoPaneLoadedOnce = signal(false);

export const twoPaneWorkItemList = computed<WorkItemRecord[]>(() =>
  twoPaneWorkItemOrder.value
    .map((id) => twoPaneWorkItems.value[id])
    .filter((w): w is WorkItemRecord => !!w),
);

export const twoPaneInboxRows = computed(() =>
  buildOfficeInboxThreads(twoPaneWorkItemList.value, twoPaneOfficeThreads.value),
);

/** True ONLY when the server reports TEST-only existing-field writes are enabled for two-pane (never LIVE). */
export const twoPaneWritesOn = (): boolean => officeStatus.value?.adminTwoPaneWrites === true;

/** Only Gabe / admin identity may Close a Work Item. Non-admin coaches cannot close. */
export function canCloseWorkItem(): boolean {
  if (knownNonAdmin()) return false;
  if (officeStatus.value?.admin === true) return true;
  if (adminToken() !== null) return true;
  const key = signedInCoachKey();
  return !!key && adminAllowed(key, officeStatus.value?.adminPeople);
}

const activeCoachToken = () =>
  elevation.value && elevation.value.expiresAt > Date.now() ? elevation.value.token : null;

export function resetTwoPaneStore(): void {
  twoPaneWorkItems.value = {};
  twoPaneWorkItemOrder.value = [];
  twoPaneOfficeThreads.value = [];
  twoPaneThreadComms.value = {};
  twoPaneLoading.value = false;
  twoPaneError.value = null;
  twoPaneLoadedOnce.value = false;
}

/** Seed store directly in tests or previews without touching network. */
export function seedTwoPaneStore(items: WorkItemRecord[], officeThreads: InboxThread[] = []): void {
  const map: Record<string, WorkItemRecord> = {};
  const order: string[] = [];
  for (const w of items) {
    map[w.id] = w;
    order.push(w.id);
  }
  twoPaneWorkItems.value = map;
  twoPaneWorkItemOrder.value = order;
  twoPaneOfficeThreads.value = officeThreads;
  twoPaneLoadedOnce.value = true;
  twoPaneError.value = null;
}

function updateItem(id: string, fn: (w: WorkItemRecord) => WorkItemRecord): void {
  const current = twoPaneWorkItems.value[id];
  if (!current) return;
  twoPaneWorkItems.value = {
    ...twoPaneWorkItems.value,
    [id]: fn(current),
  };
}

export async function loadTwoPaneData(opts: {
  coachToken?: string;
  inboxClient?: OfficeInboxClient | null;
  force?: boolean;
} = {}): Promise<void> {
  if (!opts.force && twoPaneLoadedOnce.value && twoPaneWorkItemOrder.value.length > 0) return;
  const token = opts.coachToken || activeCoachToken();
  if (!token) {
    twoPaneError.value = 'Coach mode timed out. Sign in with your PIN to load Work Items.';
    return;
  }
  twoPaneLoading.value = true;
  twoPaneError.value = null;
  try {
    const [aiResult, inboxResult] = await Promise.all([
      api.getActionItems(token),
      opts.inboxClient ? opts.inboxClient.list().catch(() => null) : Promise.resolve(null),
    ]);
    const prev = twoPaneWorkItems.value;
    const nextMap: Record<string, WorkItemRecord> = {};
    const nextOrder: string[] = [];
    for (const summary of aiResult.items) {
      const existing = prev[summary.id];
      if (existing && (existing.detailLoaded || existing.localEdited)) {
        nextMap[summary.id] = {
          ...existing,
          airtableStatus: summary.status || existing.airtableStatus,
          priority: summary.priority || existing.priority,
          neededBy: summary.neededBy ?? existing.neededBy,
        };
      } else {
        nextMap[summary.id] = workItemFromSummary(summary);
      }
      nextOrder.push(summary.id);
    }
    twoPaneWorkItems.value = nextMap;
    twoPaneWorkItemOrder.value = nextOrder;
    if (inboxResult && Array.isArray(inboxResult.threads)) {
      twoPaneOfficeThreads.value = inboxResult.threads.filter((t) => !t.hidden);
    }
    twoPaneLoadedOnce.value = true;
  } catch (e) {
    twoPaneError.value = e instanceof ApiError && e.code === 'action_items_off'
      ? 'Action Items reading (MIMA_ACTION_ITEMS) is off on this site.'
      : e instanceof NetworkError
        ? 'No connection: Work Items need the internet.'
        : "Couldn't load Work Items from Airtable. Try again.";
  } finally {
    twoPaneLoading.value = false;
  }
}

export async function ensureWorkItemDetail(id: string, coachToken?: string): Promise<void> {
  const w = twoPaneWorkItems.value[id];
  if (!w || w.detailLoaded || w.detailLoading || !w.isAirtableRecord) return;
  const token = coachToken || activeCoachToken();
  if (!token) return;
  updateItem(id, (cur) => ({ ...cur, detailLoading: true }));
  try {
    const [detailRes, recentRes] = await Promise.all([
      api.getActionItem(id, token),
      actionItemsQuoOn() ? api.getActionItemRecent(id, token).catch(() => null) : Promise.resolve(null),
    ]);
    updateItem(id, (cur) => hydrateWorkItemWithDetail(cur, detailRes.item, recentRes));
  } catch {
    updateItem(id, (cur) => ({ ...cur, detailLoading: false }));
  }
}

export async function ensureInboxThreadComms(
  officeThreadId: string,
  inboxClient: OfficeInboxClient | null | undefined,
): Promise<void> {
  if (!officeThreadId || !inboxClient || twoPaneThreadComms.value[officeThreadId]) return;
  try {
    const detail: InboxDetail = await inboxClient.detail(officeThreadId);
    const entries = buildCommsFromInboxDetail(detail);
    twoPaneThreadComms.value = {
      ...twoPaneThreadComms.value,
      [officeThreadId]: entries,
    };
  } catch {
    /* ignore optional Office Inbox detail errors */
  }
}

export function editWorkItemActionPlan(id: string, value: string): void {
  updateItem(id, (w) => ({ ...w, actionPlan: value, localEdited: true, lastGoSummary: null }));
}

export function editWorkItemConvo(id: string, value: string): void {
  updateItem(id, (w) => ({ ...w, convo: value, localEdited: true }));
}

export function editWorkItemCommToAi(id: string, value: string): void {
  updateItem(id, (w) => ({ ...w, commToAi: value }));
}

export function markWorkItemConvoSeen(id: string): void {
  updateItem(id, (w) => (w.hasNewConvo ? { ...w, hasNewConvo: false } : w));
}

export function setWorkItemLightStub(id: string, light: StatusLight): void {
  updateItem(id, (w) => ({ ...w, light, localEdited: true }));
}

/**
 * Sets Open / Closed (only Gabe closes).
 * When TEST existing-field writes are enabled (`adminTwoPaneWrites`) on a real Airtable record, calls existing Close/Reopen;
 * otherwise updates local stub state cleanly. Never writes on LIVE.
 */
export async function setWorkItemOpenClosed(
  id: string,
  next: OpenClosed,
): Promise<{ ok: boolean; persisted: boolean; message: string }> {
  const w = twoPaneWorkItems.value[id];
  if (!w) return { ok: false, persisted: false, message: 'Item not found.' };
  if (next === 'Closed' && !canCloseWorkItem()) {
    return { ok: false, persisted: false, message: 'Only Gabe closes Work Items.' };
  }
  if (twoPaneWritesOn() && w.isAirtableRecord) {
    const saved = next === 'Closed'
      ? await writeActionItem(id, { op: 'close' })
      : await writeActionItem(id, { op: 'reopen', status: 'Open' });
    if (!saved) {
      return { ok: false, persisted: false, message: 'Could not update existing Status in Airtable.' };
    }
    updateItem(id, (cur) => ({
      ...cur,
      openClosed: next,
      airtableStatus: next === 'Closed' ? 'Closed' : 'Open',
      localEdited: true,
    }));
    return {
      ok: true,
      persisted: true,
      message: next === 'Closed'
        ? 'Closed in TEST Airtable (existing Status field). Only Gabe closes items.'
        : 'Reopened in TEST Airtable (existing Status field).',
    };
  }
  updateItem(id, (cur) => ({ ...cur, openClosed: next, localEdited: true }));
  return {
    ok: true,
    persisted: false,
    message: next === 'Closed'
      ? 'Closed locally (stubbed — separate Open/Closed field not in Airtable yet). The AI never closes items.'
      : 'Reopened locally (stubbed).',
  };
}

/**
 * Runs the v2 simulated Go flow on a Work Item (delayMs configurable for instant unit tests).
 * NEVER calls a webhook, NEVER sends SMS/email, NEVER writes Airtable, NEVER closes the Work Item.
 */
export function triggerSimulatedGo(
  id: string,
  opts: { delayMs?: number; onDone?: (toast: string) => void } = {},
): void {
  const current = twoPaneWorkItems.value[id];
  if (!current || current.busy) return;
  if (!current.actionPlan.trim()) {
    const res = simulateGoOnWorkItem(current);
    updateItem(id, (w) => ({
      ...w,
      convo: w.convo.trim() ? `${w.convo.trim()}\n\n${res.convoEntry}` : res.convoEntry,
      hasNewConvo: true,
      lastGoSummary: res.summary,
      localEdited: true,
    }));
    opts.onDone?.(res.toast);
    return;
  }
  updateItem(id, (w) => ({ ...w, busy: true, light: 'yellow', lastGoSummary: null, localEdited: true }));
  const complete = () => {
    const latest = twoPaneWorkItems.value[id];
    if (!latest) return;
    const res = simulateGoOnWorkItem(latest);
    updateItem(id, (w) => ({
      ...w,
      busy: false,
      light: res.nextLight,
      actionPlan: res.nextActionPlan,
      convo: w.convo.trim() ? `${w.convo.trim()}\n\n${res.convoEntry}` : res.convoEntry,
      hasNewConvo: true,
      lastGoSummary: res.summary,
      pendingAiProposal: res.outcome === 2 ? null : w.pendingAiProposal,
      localEdited: true,
    }));
    opts.onDone?.(res.toast);
  };
  const delay = opts.delayMs ?? 900;
  if (delay <= 0) complete();
  else window.setTimeout(complete, delay);
}

/**
 * Simulated "+ Add Comm to Convo With AI": appends note to Convo With AI and clears Comm to the AI.
 */
export function triggerSimulatedAddComm(
  id: string,
  opts: { delayMs?: number; onDone?: (toast: string) => void } = {},
): void {
  const current = twoPaneWorkItems.value[id];
  if (!current || current.addBusy) return;
  const note = current.commToAi.trim();
  if (!note) {
    opts.onDone?.('Comm to the AI is empty. Nothing to add.');
    return;
  }
  updateItem(id, (w) => ({ ...w, addBusy: true }));
  const coach = signedInCoachFirst.value || 'Gabe';
  const complete = () => {
    updateItem(id, (w) => ({
      ...w,
      convo: appendConvoNote(w.convo, note, coach),
      commToAi: '',
      addBusy: false,
      localEdited: true,
    }));
    opts.onDone?.('Simulated: note added to Convo With AI, Comm to the AI cleared. (Needs Airtable fields: Comm to the AI, Convo With AI.)');
  };
  const delay = opts.delayMs ?? 450;
  if (delay <= 0) complete();
  else window.setTimeout(complete, delay);
}

/** Optional TEST-only write to the EXISTING Airtable `Add response` field (never LIVE, never sends). */
export async function saveCommToExistingAddResponse(id: string): Promise<{ ok: boolean; message: string }> {
  const w = twoPaneWorkItems.value[id];
  if (!w || !w.isAirtableRecord) return { ok: false, message: 'No Airtable record linked.' };
  if (!twoPaneWritesOn()) return { ok: false, message: 'TEST Airtable writes are off on this site.' };
  const text = w.commToAi;
  const saved = await writeActionItem(id, { op: 'response', text });
  if (!saved) return { ok: false, message: 'Could not save to existing Add response.' };
  updateItem(id, (cur) => ({ ...cur, savedAddResponse: text }));
  return { ok: true, message: 'Saved note to existing TEST Airtable field: Add response.' };
}
