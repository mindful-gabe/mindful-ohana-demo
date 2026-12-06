// v1.14.80 (CALAHR 3:15 PM, item 1: bell 66 -> 86 -> 90, coach menu 86 / 87 / 122, Admin Messages 87 + Check-ins 35):
// ONE definition of "open items", computed here only, used by the bell badge, the bell panel (heading + rows), the Coach tools
// menu, the Admin tile and the Admin sheet rows. Open items =
//   texts     the drafted texts waiting for a coach (proposed or approved, not sent / skipped)
//   actions   Action items + Admin Inbox threads in Messages' Today section (only with Action items on for this site)
//   checkins  open Check-ins (students in the We-miss-you list not yet queued or skipped; only with Check-ins on)
//   + the coach notifications: clock fixes / passcode reminders, Lost & Found, class evaluation, older Inbox items.
// Promotions are a list of who is due a belt, not an open item: they keep their own number on their own row, outside the total.
// `ready` is false until every source that is on for this site has loaded (or failed), so a first load never shows a number that
// a moment later jumps: surfaces show no number until then.
import { computed, effect, signal } from '@preact/signals';
import { pendingCount } from './messages';
import { actionItems, actionItemsError, actionItemsOn, todayActionItems } from './actionItems';
import { openConcernCount, retentionError, retentionStudents } from './retention';
import { officeStatus } from './office';
import { coachModeOn } from './rosterMode';
import { coachNotificationItems, type NotificationItem } from './notifications';

export type OpenPartKey = 'texts' | 'actions' | 'checkins' | 'notifications';
export interface OpenPart { key: OpenPartKey; label: string; count: number }
export interface OpenItems { total: number; ready: boolean; parts: OpenPart[]; notificationRows: NotificationItem[]; /** v1.14.124: the last known counts, shown until fresh ones load */ stale?: boolean }

// v1.14.124 (review: "counts are blank for a few seconds after reload"): the last fully loaded counts are kept in this tab's
// sessionStorage (counts only, no names) for 30 minutes and shown until the fresh ones are ready. A first-ever load still
// shows no number until every source has loaded (the v1.14.80 "no jumping numbers" rule).
export const OPEN_ITEMS_LAST_KEY = 'mima:open-items-last';
export const OPEN_ITEMS_LAST_MAX_MS = 30 * 60_000;
type LastOpen = { at: number; total: number; parts: OpenPart[] };
function session(): Storage | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}
export function readLastOpenItems(now = Date.now()): LastOpen | null {
  try {
    const v = JSON.parse(session()?.getItem(OPEN_ITEMS_LAST_KEY) || 'null');
    if (!v || typeof v.at !== 'number' || typeof v.total !== 'number' || !Array.isArray(v.parts) || now - v.at > OPEN_ITEMS_LAST_MAX_MS || now < v.at) return null;
    return { at: v.at, total: v.total, parts: v.parts.filter((p: OpenPart) => p && typeof p.key === 'string' && typeof p.count === 'number') };
  } catch {
    return null;
  }
}
export const lastOpenItems = signal<LastOpen | null>(readLastOpenItems());

const freshOpenItems = computed<OpenItems>(() => {
  const st = officeStatus.value;
  const actionsOn = actionItemsOn();
  const checkinsOn = !!st?.retention && coachModeOn.value;
  const rows = coachNotificationItems.value;
  const parts: OpenPart[] = [
    { key: 'texts', label: 'Texts to review', count: pendingCount.value },
    { key: 'actions', label: 'Action items today', count: actionsOn ? todayActionItems.value : 0 },
    { key: 'checkins', label: 'Check-ins', count: checkinsOn && retentionStudents.value ? openConcernCount.value : 0 },
    { key: 'notifications', label: 'Clock & reminders', count: rows.reduce((n, r) => n + r.count, 0) },
  ];
  const ready = !!st
    && (!actionsOn || actionItems.value !== null || !!actionItemsError.value)
    && (!checkinsOn || retentionStudents.value !== null || !!retentionError.value);
  return { total: parts.reduce((n, p) => n + p.count, 0), ready, parts, notificationRows: rows };
});

export const openItems = computed<OpenItems>(() => {
  const fresh = freshOpenItems.value;
  if (fresh.ready) return fresh;
  const last = lastOpenItems.value;
  return last ? { total: last.total, ready: true, stale: true, parts: last.parts, notificationRows: fresh.notificationRows } : fresh;
});

effect(() => {
  const fresh = freshOpenItems.value;
  if (!fresh.ready) return;
  const last: LastOpen = { at: Date.now(), total: fresh.total, parts: fresh.parts.map(({ key, label, count }) => ({ key, label, count })) };
  try {
    session()?.setItem(OPEN_ITEMS_LAST_KEY, JSON.stringify(last));
  } catch {
    /* private mode: no carry-over */
  }
});

/** The number a badge shows: nothing until every source has loaded, then the one total. */
export const openItemsBadge = computed(() => (openItems.value.ready ? openItems.value.total : 0));
export const openCount = (key: OpenPartKey) => openItems.value.parts.find((p) => p.key === key)?.count ?? 0;

/**
 * v1.14.89 (CALAHR item 11: Admin "Notifications 4" next to a bell of 40, and 1 + 35 != 40). ONE set of names for the parts, the
 * same on the bell panel and the Admin sheet: Messages (texts to review + Action items today), Check-ins, Clock & reminders
 * (clock fixes, passcode, Lost & Found, class evaluation). The parts always add up to the "Open items" total.
 */
export const OPEN_GROUPS = [
  { key: 'messages', label: 'Messages' },
  { key: 'checkins', label: 'Check-ins' },
  { key: 'notifications', label: 'Clock & reminders' },
] as const;
export function openGroupCount(key: (typeof OPEN_GROUPS)[number]['key']): number {
  return key === 'messages' ? openCount('texts') + openCount('actions') : openCount(key);
}
/** "Messages 1 · Check-ins 35 · Clock & reminders 4" (only the parts that have something). */
export function openItemsBreakdown(): string {
  return OPEN_GROUPS.map((g) => [g.label, openGroupCount(g.key)] as const).filter(([, n]) => n > 0).map(([l, n]) => `${l} ${n}`).join(' · ');
}

/**
 * v1.14.128 (CALAHR on TEST 1.14.124, item e: "the bell shows 29, the Messages tile 1"): the sum written out, so it is plain that
 * the bell counts more than Messages: "Messages 1 + Check-ins 24 + Clock & reminders 4 = 29".
 */
export function openItemsEquation(): string {
  const parts = OPEN_GROUPS.map((g) => [g.label, openGroupCount(g.key)] as const).filter(([, n]) => n > 0);
  if (!parts.length) return '';
  return `${parts.map(([l, n]) => `${l} ${n}`).join(' + ')} = ${openItems.value.total}`;
}
