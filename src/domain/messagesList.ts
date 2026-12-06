// v1.14.67: Admin > Messages is ONE list. The Airtable Action Items
// (already sectioned by the server) and, for Gabe and Renee, the Admin Inbox threads are put into Today / Upcoming / Waiting on
// parent / Closed today, grouped by Category in a fixed order, most urgent first. Pure functions: no fetching, no writes.
import type { ActionItem, ActionItemSection } from '../api/contract';
import type { InboxThread } from '../api/officeInbox';

export const CATEGORY_ORDER = ['Absence', 'Injury', 'Concern', 'Purchase', 'Billing', 'To-do for Gabe', 'Admin Inbox', 'Other'] as const;
export const PRIORITY_ORDER = ['Critical', 'High', 'Normal', 'Low'] as const;
export const SECTION_ORDER: ActionItemSection[] = ['today', 'upcoming', 'waiting', 'closed'];
export const SECTION_TITLE: Record<ActionItemSection, string> = { today: 'Today', upcoming: 'Upcoming', waiting: 'Waiting on parent', closed: 'Closed today' };
const DAY_MS = 86_400_000;

type Priority = (typeof PRIORITY_ORDER)[number];
/** One row of the merged list: an Airtable Action Item or an Admin Inbox thread. */
export type ListRow =
  | { kind: 'item'; id: string; category: string; priority: Priority; due: string | null; sortTime: string; section: ActionItemSection; overdue: boolean; item: ActionItem }
  | { kind: 'inbox'; id: string; category: 'Admin Inbox'; priority: Priority; due: string | null; sortTime: string; section: ActionItemSection; overdue: boolean; thread: InboxThread };
export interface ListGroup { category: string; rows: ListRow[] }
export interface ListSection { key: ActionItemSection; title: string; groups: ListGroup[]; count: number }

/** Inbox urgency / priority -> the Action Items priority used for the sort. */
export function inboxPriority(t: Pick<InboxThread, 'urgency' | 'priority'>): Priority {
  if (t.urgency === 'critical' || t.priority === 'urgent') return 'Critical';
  if (t.urgency === 'today') return 'High';
  if (t.urgency === 'later') return 'Low';
  return 'Normal';
}

/**
 * an Inbox thread's section. Done in the last 24 h -> Closed today; older done or hidden -> not shown (null). Open ->
 * Today when its due date is blank or today/past, or urgency critical/today; else Upcoming. The pinned team thread is in Today
 * only while it has unread entries (else Upcoming, one tap away). Never "Waiting on parent".
 */
export function inboxSection(t: InboxThread, nowMs: number, todayHst: string): ActionItemSection | null {
  if (t.hidden) return null;
  if (t.status === 'done') {
    const at = Date.parse(t.updatedAt || t.lastEntryAt || '');
    return Number.isFinite(at) && nowMs - at < DAY_MS ? 'closed' : null;
  }
  if (t.kind === 'team' && t.pinned) return t.unread ? 'today' : 'upcoming';
  const due = t.actionDue ? t.actionDue.slice(0, 10) : null;
  if (!due || due <= todayHst || t.urgency === 'critical' || t.urgency === 'today') return 'today';
  return 'upcoming';
}

export function itemRow(item: ActionItem): ListRow | null {
  if (!item.section) return null;
  return {
    kind: 'item', id: item.id, category: (CATEGORY_ORDER as readonly string[]).includes(item.category) && item.category !== 'Admin Inbox' ? item.category : 'Other',
    priority: (PRIORITY_ORDER as readonly string[]).includes(item.priority) ? item.priority : 'Normal', due: item.neededBy, sortTime: item.created || '',
    section: item.section, overdue: !!item.overdue, item,
  };
}

export function inboxRow(t: InboxThread, nowMs: number, todayHst: string): ListRow | null {
  const section = inboxSection(t, nowMs, todayHst);
  if (!section) return null;
  const due = t.actionDue ? t.actionDue.slice(0, 10) : null;
  return { kind: 'inbox', id: t.id, category: 'Admin Inbox', priority: inboxPriority(t), due, sortTime: t.lastEntryAt || '', section, overdue: section === 'today' && !!due && due < todayHst, thread: t };
}

/** Inside a group: priority, then due date (oldest first, blank last); then Action items oldest first, Inbox newest entry first; team thread first. */
export function compareRows(a: ListRow, b: ListRow): number {
  const pin = (r: ListRow) => (r.kind === 'inbox' && r.thread.kind === 'team' && r.thread.pinned ? 0 : 1);
  return pin(a) - pin(b)
    || PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority)
    || (a.due || '9999').localeCompare(b.due || '9999')
    || (a.kind === 'inbox' && b.kind === 'inbox' ? b.sortTime.localeCompare(a.sortTime) : a.sortTime.localeCompare(b.sortTime));
}

/** The merged list: four sections, each with its Category groups in order (empty groups left out). */
export function buildMessagesList(items: ActionItem[], threads: InboxThread[], nowMs: number, todayHst: string): ListSection[] {
  const rows = [...items.map(itemRow), ...threads.map((t) => inboxRow(t, nowMs, todayHst))].filter((r): r is ListRow => !!r);
  return SECTION_ORDER.map((key) => {
    const inSection = rows.filter((r) => r.section === key);
    const groups = CATEGORY_ORDER.map((category) => ({ category, rows: inSection.filter((r) => r.category === category).sort(compareRows) })).filter((g) => g.rows.length > 0);
    return { key, title: SECTION_TITLE[key], groups, count: inSection.length };
  });
}

/**
 * Action items and Inbox threads in TODAY that are Critical or High priority, or overdue. (The texts waiting
 * for review are added by the caller.) Unread alone does not count.
 */
/** v1.14.72 (CALAHR bug 5): the Messages badge = every row the list shows under Today (items + Admin Inbox threads), so they agree. */
export function todayListCount(items: ActionItem[], threads: InboxThread[], nowMs: number, todayHst: string): number {
  const rows = [...items.map(itemRow), ...threads.map((t) => inboxRow(t, nowMs, todayHst))].filter((r): r is ListRow => !!r);
  return rows.filter((r) => r.section === 'today').length;
}
export function urgentTodayCount(items: ActionItem[], threads: InboxThread[], nowMs: number, todayHst: string): number {
  const rows = [...items.map(itemRow), ...threads.map((t) => inboxRow(t, nowMs, todayHst))].filter((r): r is ListRow => !!r);
  return rows.filter((r) => r.section === 'today' && (r.priority === 'Critical' || r.priority === 'High' || r.overdue)).length;
}
