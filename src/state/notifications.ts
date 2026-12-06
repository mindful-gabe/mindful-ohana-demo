import { computed, effect, signal } from '@preact/signals';
import { api, type CoachNotification } from '../api';
import { todayInStudioTz } from '../domain/dates';
import { classesToEvaluate, loadEvaluationStatus, taughtClassIds } from './evaluationStatus';
import { inboxItems, openReview } from './inbox';
import { lostDone } from './lostFound';
import { clockV2On, openPayroll } from './payrollClock';
import { identifyForClock } from './personal';
import { changePinOpen, loadLoginCoaches } from './coachLogin';
import { elevation } from './store';
import { enterCoachMode, coachModeOn } from './rosterMode';
import { officeStatus } from './office';

export const notificationsOpen = signal(false);
export const personalNotifications = signal<CoachNotification[]>([]);
export const notificationDetail = signal<CoachNotification | null>(null);
export const notificationError = signal<string | null>(null);
export type NotificationItem = { id: string; title: string; createdAt: string; count: number; personal?: CoachNotification; legacyId?: string; action?: 'messages' };
// v1.14.80 (CALAHR item 1): these are the COACH NOTIFICATION rows only (clock fixes, passcode, Lost & Found, class evaluation,
// older Inbox items). Texts to review, Action items and Check-ins are counted with them ONCE, in src/state/openItems.ts.
export const coachNotificationItems = computed<NotificationItem[]>(() => {
  // Studio details never render until Coach mode has been unlocked.
  const date = todayInStudioTz();
  const midnight = `${date}T00:00:00-10:00`;
  const items: NotificationItem[] = personalNotifications.value.map((p) => ({ id: `${p.coachKey}:${p.id}`, title: `${p.coachName}: ${p.type === 'passcode' ? 'Passcode reminder' : 'Auto clock-out / fix needed'}`, count: 1, createdAt: p.createdAt, personal: p }));
  if (officeStatus.value?.lostFound && taughtClassIds(date).length && lostDone.value?.item.foundOn !== date) items.push({ id: 'lost', title: 'Lost & Found', count: 1, createdAt: midnight, action: 'messages' });
  const evaluations = classesToEvaluate(date) ?? 0;
  if (evaluations) items.push({ id: 'evaluation', title: `Class evaluation due (${evaluations})`, count: evaluations, createdAt: midnight, action: 'messages' });
  for (const i of inboxItems.value) if (i.status === 'ready') items.push({ id: `legacy:${i.id}`, legacyId: i.id, title: i.title, createdAt: new Date(i.startedAt).toISOString(), count: 1 });
  // v1.14.72 (CALAHR D3): one entry per id (a refresh never doubles an item)
  const seen = new Set<string>();
  return items.filter((i) => (seen.has(i.id) ? false : (seen.add(i.id), true))).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
});
/** Kept name: the coach notification rows (see coachNotificationItems). */
export const notificationItems = coachNotificationItems;
/** The coach notification rows' own count. The BELL shows openItemsBadge (src/state/openItems.ts), which includes these. */
export const notificationsBadge = computed(() => coachNotificationItems.value.reduce((n, i) => n + i.count, 0));
/** v1.14.72 (CALAHR D3): what the bell shows: the count, or "99+". */
export const badgeText = (n: number) => (n > 99 ? '99+' : String(n));
export async function refreshNotifications() {
  if (!clockV2On() || !coachModeOn.value || !elevation.value) return;
  const token = elevation.value.token;
  try {
    const result = await api.getNotifications(false, token);
    if (elevation.value?.token === token && coachModeOn.value) personalNotifications.value = result.items;
    await loadEvaluationStatus(todayInStudioTz(), token);
  } catch { notificationError.value = 'Could not refresh notifications. Try again.'; }
}
export async function openNotifications() {
  if (!await enterCoachMode()) return;
  notificationDetail.value = null;
  notificationError.value = null;
  notificationsOpen.value = true;
  await refreshNotifications();
}
export async function activateNotification(item: NotificationItem) {
  if (item.action === 'messages') { notificationsOpen.value = false; await (await import('../ui/Messages')).openMessages(); return; }
  if (item.legacyId) { notificationsOpen.value = false; openReview(item.legacyId); return; }
  if (!item.personal?.coachKey) return;
  notificationDetail.value = null;
  const who = await identifyForClock('identify', item.personal.coachKey);
  if (!who || who.coach.key !== item.personal.coachKey || !elevation.value) return;
  try {
    const result = await api.getNotifications(true, elevation.value.token, who.token);
    const found = result.items.find((i) => i.id === item.personal!.id);
    notificationDetail.value = found ? { ...found, coachKey: item.personal.coachKey, coachName: item.personal.coachName } : null;
    if (!notificationDetail.value) await refreshNotifications();
  } catch { notificationError.value = 'Could not open this notification. Try again.'; }
}
export async function notificationAction() {
  const item = notificationDetail.value;
  if (!item) return;
  notificationsOpen.value = false;
  notificationDetail.value = null;
  if (item.type === 'passcode') { await loadLoginCoaches(); changePinOpen.value = { coach: item.coachKey ?? '' }; }
  else await openPayroll('hours');
}
let started = false;
export function startNotifications() {
  if (started) return;
  started = true;
  effect(() => {
    if (!coachModeOn.value || !elevation.value) {
      notificationsOpen.value = false;
      notificationDetail.value = null;
      personalNotifications.value = [];
    } else if (clockV2On()) void refreshNotifications();
  });
  const resume = () => { if (document.visibilityState === 'visible') void refreshNotifications(); };
  document.addEventListener('visibilitychange', resume);
  window.addEventListener('mima:notifications-changed', () => void refreshNotifications());
  window.addEventListener('focus', () => void refreshNotifications());
  setInterval(() => void refreshNotifications(), 60_000);
}
