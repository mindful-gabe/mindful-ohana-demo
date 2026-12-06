// Admin > Messages: the Airtable Action Items, merged with the Admin Inbox threads for Gabe and Renee.
// v1.14.64 read the open items; v1.14.67 (queue E) adds the sections, the
// badge (loaded without opening Messages), one item's detail and, on the TEST site only with MIMA_ACTION_ITEMS_WRITES=1, the writes
// (Save, Redraft, Send, Action, Close + Undo). Nothing here texts anyone: Send and Action only set Airtable fields for automations
// that are off (LIVE) or don't exist (TEST). Reading = any coach session; writing = the coach's own PIN (requirePersonalCoach).
import { computed, signal } from '@preact/signals';
import { api, ApiError, NetworkError, type ActionItem, type ActionItemDetail, type ActionItemRecent, type ActionItemWrite } from '../api';
import { createOfficeInboxClient, OfficeInboxError, type InboxThread, type OfficeInboxClient } from '../api/officeInbox';
import { buildMessagesList, todayListCount, urgentTodayCount } from '../domain/messagesList';
import { todayInStudioTz } from '../domain/dates';
import { elevation, showToast } from './store';
import { officeStatus } from './office';
import { adminAllowed, signedInCoachKey } from './adminAccess';
import { reviewerToken } from './review';
import { requirePersonalCoach } from './personal';

export const ACTION_ITEMS_TTL_MS = 2 * 60_000;
export const ACTION_ITEMS_POLL_MS = 5 * 60_000;
export const actionItems = signal<ActionItem[] | null>(null);
export const actionItemsWrites = signal(false);
export const actionItemsLoading = signal(false);
export const actionItemsError = signal<string | null>(null);
/** the Admin Inbox threads (Gabe and Renee only; [] for everyone else or when the Inbox is off / refuses). */
export const inboxThreads = signal<InboxThread[]>([]);
export const inboxReader = signal<string>('');
export const inboxBaseId = signal<string>('');
let inboxClient: OfficeInboxClient | null = null;
let loadedAt = 0;

const token = () => (elevation.value && elevation.value.expiresAt > Date.now() ? elevation.value.token : null);
export const actionItemsOn = () => officeStatus.value?.actionItems === true;

/** The merged list (sections + groups) for the Messages sheet. */
export const messagesList = computed(() => buildMessagesList(actionItems.value ?? [], inboxThreads.value, Date.now(), todayInStudioTz()));
/**
 * v1.14.113 (MIMA_INBOX_IN_MESSAGES): Messages opened from the Admin sidebar's Inbox shows only the
 * Admin Inbox group ("Show all" clears it). null = everything, as before.
 */
export const messagesFilter = signal<'admin-inbox' | null>(null);
export const shownMessagesList = computed(() => {
  const all = messagesList.value;
  if (messagesFilter.value !== 'admin-inbox') return all;
  return all.map((s) => {
    const groups = s.groups.filter((g) => g.category === 'Admin Inbox');
    return { ...s, groups, count: groups.reduce((n, g) => n + g.rows.length, 0) };
  });
});
/** Today items / threads that are Critical, High or overdue (the caller adds the texts waiting for review). */
export const urgentActionItems = computed(() => urgentTodayCount(actionItems.value ?? [], inboxThreads.value, Date.now(), todayInStudioTz()));
/** v1.14.72 (CALAHR bug 5): the badge number on the Admin tile / Coach tools dot: every Today row in the list (they agree). */
export const todayActionItems = computed(() => todayListCount(actionItems.value ?? [], inboxThreads.value, Date.now(), todayInStudioTz()));

/** Only Gabe and Renee (or MIMA_ADMIN_PEOPLE) with their own PIN session read the Inbox; the server checks again. */
function inboxSession(): { coachToken: string; personalToken: string } | null {
  const c = token();
  const p = reviewerToken();
  const key = signedInCoachKey();
  return c && p && adminAllowed(key) ? { coachToken: c, personalToken: p } : null;
}

export async function loadInboxThreads(): Promise<void> {
  const s = inboxSession();
  if (!s) {
    inboxThreads.value = [];
    inboxClient = null;
    return;
  }
  try {
    inboxClient = createOfficeInboxClient(s);
    const out = await inboxClient.list();
    inboxThreads.value = (out.threads ?? []).filter((t) => !t.hidden);
    inboxReader.value = out.reader ?? signedInCoachKey() ?? '';
    if (!inboxBaseId.value) inboxBaseId.value = (await inboxClient.status().catch(() => null))?.baseId ?? '';
  } catch (e) {
    // 401 / 403 / 404 (Inbox off, not Gabe or Renee): Action items only, no error. Other failures keep the last list.
    if (!(e instanceof OfficeInboxError) || [401, 403, 404].includes(e.status)) inboxThreads.value = e instanceof OfficeInboxError ? [] : inboxThreads.value;
  }
}
export const currentInboxClient = () => inboxClient;

/**
 * v1.14.111: identical reads in flight are shared (the request gate dedupes GETs). If a read started BEFORE a write (the 5-minute
 * background poll, or a refresh) is still in flight when the write's reload runs, the reload would join it and show the list from
 * before the write. A forced load (every write ends with one) now waits for any read already in flight and then makes its own
 * request, so the list always reflects the last write.
 */
let inflight: Promise<void> | null = null;

export async function loadActionItems(force = false, now = Date.now()): Promise<void> {
  if (!actionItemsOn()) return;
  if (!force && actionItems.value && now - loadedAt < ACTION_ITEMS_TTL_MS) return;
  if (inflight) {
    await inflight.catch(() => {});
    if (!force) return; // a plain refresh is satisfied by the read that just finished
  }
  const run = loadActionItemsNow(now);
  inflight = run;
  try {
    await run;
  } finally {
    if (inflight === run) inflight = null;
  }
}

async function loadActionItemsNow(now: number): Promise<void> {
  const t = token();
  if (!t) {
    actionItemsError.value = 'Coach mode timed out. Tap Coach Mode and enter your PIN again.';
    return;
  }
  actionItemsLoading.value = true;
  actionItemsError.value = null;
  try {
    const [r] = await Promise.all([api.getActionItems(t), loadInboxThreads()]);
    actionItems.value = r.items;
    actionItemsWrites.value = r.writes === true && officeStatus.value?.actionItemsWrites === true;
    loadedAt = now;
  } catch (e) {
    // the badge keeps the last number; the list shows why
    actionItemsError.value = e instanceof ApiError && e.code === 'action_items_off' ? 'Action items are off on this site.' : "Couldn't load action items. Check the connection and try again.";
  } finally {
    actionItemsLoading.value = false;
  }
}

/**
 * load when a coach session starts, then every 5 minutes while signed in (the server's 60-second cache absorbs repeats).
 * Returns a stop function. Used by the app shell (BadgeLoader in App.tsx), so the badge is right without opening Messages.
 */
export function startActionItemsPolling(): () => void {
  void loadActionItems(true);
  const t = setInterval(() => {
    if (token()) void loadActionItems(true);
  }, ACTION_ITEMS_POLL_MS);
  return () => clearInterval(t);
}

// ---------- detail ----------
export const openActionItemId = signal<string | null>(null);
export const actionItemDetail = signal<ActionItemDetail | null>(null);
export const actionItemDetailError = signal<string | null>(null);
export const openInboxThreadId = signal<string | null>(null);

/** v1.14.69 (queue E phase 3): the item's Quo text history (read only), when MIMA_ACTION_ITEMS_QUO is on for this site. */
export const actionItemsQuoOn = () => officeStatus.value?.actionItemsQuo === true;
export const actionItemRecent = signal<ActionItemRecent | null>(null);
export const actionItemRecentError = signal<string | null>(null);
export async function loadActionItemRecent(id: string): Promise<void> {
  actionItemRecent.value = null;
  actionItemRecentError.value = null;
  const t = token();
  if (!actionItemsQuoOn() || !t) return;
  try {
    const r = await api.getActionItemRecent(id, t);
    if (openActionItemId.value === id) actionItemRecent.value = r;
  } catch (e) {
    if (openActionItemId.value !== id) return;
    actionItemRecentError.value = e instanceof ApiError && e.code === 'quo_not_configured' ? e.message : e instanceof NetworkError ? 'No wifi: Quo history needs the internet.' : "Couldn't load the Quo texts. The Airtable log is below.";
  }
}

export async function openActionItem(id: string): Promise<void> {
  openActionItemId.value = id;
  actionItemDetail.value = null;
  actionItemDetailError.value = null;
  void loadActionItemRecent(id);
  const t = token();
  if (!t) {
    actionItemDetailError.value = 'Coach mode timed out. Tap Coach Mode and enter your PIN again.';
    return;
  }
  try {
    const r = await api.getActionItem(id, t);
    if (openActionItemId.value === id) actionItemDetail.value = r.item;
  } catch (e) {
    if (openActionItemId.value === id) actionItemDetailError.value = e instanceof NetworkError ? 'No wifi: this needs the internet.' : "Couldn't open this item. Try again.";
  }
}
export function closeActionItemDetail() {
  openActionItemId.value = null;
  lastRedraft.value = null;
  actionItemDetail.value = null;
  actionItemRecent.value = null;
  actionItemRecentError.value = null;
  actionItemDetailError.value = null;
}

// ---------- writes (MIMA_ACTION_ITEMS_WRITES exactly "1", TEST or LIVE; Redraft TEST only) ----------
export const actionItemBusy = signal(false);
/** v1.14.95 (MIMA_ACTION_ITEMS_REDRAFT): what the last Redraft did, so the item can say so. */
export const lastRedraft = signal<{ id: string; result: 'applied' | 'requested'; message?: string } | null>(null);
export const actionItemsRedraftOn = () => officeStatus.value?.actionItemsRedraft === true;
/** Asking the bot for a redraft (Submit response) stays TEST only; the LIVE server says false. Absent (older server) = as before. */
export const actionItemsRedraftRequestsOn = () => officeStatus.value?.actionItemsRedraftRequests !== false;
/** "Closed. Undo" for 10 seconds (an Action Item or an Inbox thread). */
export const undoClose = signal<{ kind: 'item' | 'inbox'; id: string; title: string; prevStatus: string; until: number } | null>(null);
let undoTimer: ReturnType<typeof setTimeout> | null = null;
export const UNDO_MS = 10_000;

function offerUndo(u: NonNullable<typeof undoClose.value>) {
  undoClose.value = u;
  if (undoTimer) clearTimeout(undoTimer);
  undoTimer = setTimeout(() => { if (undoClose.value?.id === u.id) undoClose.value = null; }, UNDO_MS);
}

const WHY: Record<ActionItemWrite['op'], string> = { response: 'to save your reply', send: 'to request the send', act: 'to request the action', close: 'to close this item', reopen: 'to undo the close' };

/** One write. Asks for the coach's own PIN if needed. Returns true when saved. Never texts anyone. */
export async function writeActionItem(id: string, write: ActionItemWrite): Promise<boolean> {
  if (!actionItemsWrites.value || actionItemBusy.value) return false;
  const t = token();
  if (!t) {
    showToast('Coach mode timed out. Tap Coach Mode and enter your PIN again.', 'warn');
    return false;
  }
  const me = await requirePersonalCoach(WHY[write.op]);
  if (!me) return false;
  actionItemBusy.value = true;
  try {
    const r = await api.writeActionItem(id, write, t, me.token);
    if (r.item && openActionItemId.value === id) actionItemDetail.value = r.item;
    if (write.op === 'response' && write.redraft) lastRedraft.value = { id, result: r.redraft ?? 'requested', ...(r.message ? { message: r.message } : {}) };
    // closing drops the item to Closed today: leave the detail at once (the Undo bar is then in view), then refresh the list
    if (write.op === 'close' && openActionItemId.value === id) closeActionItemDetail();
    if (write.op === 'close') offerUndo({ kind: 'item', id, title: r.item?.title ?? 'Item', prevStatus: r.previousStatus === 'Waiting on parent' ? 'Waiting on parent' : 'Open', until: Date.now() + UNDO_MS });
    if (write.op === 'reopen') undoClose.value = null;
    await loadActionItems(true);
    return true;
  } catch (e) {
    showToast(e instanceof ApiError && e.message ? e.message : e instanceof NetworkError ? 'No wifi: this needs the internet.' : "That didn't save. Try again.", 'warn');
    return false;
  } finally {
    actionItemBusy.value = false;
  }
}

/** close an Inbox thread from the list (Inbox store only: no Airtable, no text), with the same Undo. */
export async function closeInboxThread(t: InboxThread): Promise<boolean> {
  const c = inboxClient;
  if (!c || !actionItemsWrites.value || (t.kind === 'team' && t.pinned)) return false;
  try {
    await c.patch(t.id, { status: 'done' });
    offerUndo({ kind: 'inbox', id: t.id, title: t.title, prevStatus: 'open', until: Date.now() + UNDO_MS });
    await loadInboxThreads();
    return true;
  } catch {
    showToast("Couldn't close it. Try again.", 'warn');
    return false;
  }
}

export async function undoLastClose(): Promise<boolean> {
  const u = undoClose.value;
  if (!u || Date.now() > u.until) return false;
  if (u.kind === 'item') return writeActionItem(u.id, { op: 'reopen', status: u.prevStatus === 'Waiting on parent' ? 'Waiting on parent' : 'Open' });
  const c = inboxClient;
  if (!c) return false;
  try {
    await c.patch(u.id, { status: 'open' });
    undoClose.value = null;
    await loadInboxThreads();
    return true;
  } catch {
    showToast("Couldn't undo. Reopen it in the thread.", 'warn');
    return false;
  }
}

export function resetActionItems(): void {
  actionItems.value = null;
  actionItemsWrites.value = false;
  actionItemsError.value = null;
  inboxThreads.value = [];
  inboxClient = null;
  undoClose.value = null;
  closeActionItemDetail();
  openInboxThreadId.value = null;
  loadedAt = 0;
}
