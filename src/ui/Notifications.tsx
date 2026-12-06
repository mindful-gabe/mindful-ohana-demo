import { clockV2On } from '../state/payrollClock';
import { activateNotification, badgeText, notificationAction, notificationDetail, notificationError, notificationsOpen, openNotifications, refreshNotifications } from '../state/notifications';
import { openGroupCount, openItems, openItemsBadge, openItemsEquation } from '../state/openItems';
import { loadRetention, retentionOpen } from '../state/retention';
import { MessagesBell } from './Messages';
import { BellIcon } from './icons';
export function NotificationsBell() {
  if (!clockV2On()) return <MessagesBell />;
  const n = openItemsBadge.value; // v1.14.80 (CALAHR item 1): the one open-items count
  return <button type="button" class={`msg-bell ${n ? 'msg-bell--badge' : ''}`} title={n ? `Open items: ${openItemsEquation()}` : 'Notifications'} aria-label={n ? `Notifications, ${n} open items: ${openItemsEquation()}` : 'Notifications'} onClick={() => void openNotifications()}>
    <BellIcon size={20} />{n > 0 && <span class="msg-bell__count" aria-hidden="true">{badgeText(n)}</span>}
  </button>;
}
export function NotificationsPanel() {
  if (!clockV2On() || !notificationsOpen.value) return null;
  const detail = notificationDetail.value;
  const close = () => { notificationsOpen.value = false; notificationDetail.value = null; };
  return <div class="modal-wrap scrim--dim" style={{ zIndex: 91 }} onClick={close}>
    <div class="ptext notifications" role="dialog" aria-modal="true" aria-label="Notifications" onClick={(e) => e.stopPropagation()}>
      {/* v1.14.89 (CALAHR item 11): the same words and numbers as the Admin sheet; the parts add up to the total */}
      <h2 data-testid="bell-heading">{openItems.value.ready ? `Open items (${openItems.value.total})` : 'Open items'}</h2>
      {openItems.value.ready && openItems.value.total > 0 && <p class="open-items__breakdown" data-testid="bell-breakdown">{openItemsEquation()}</p>}
      {notificationError.value && <p role="alert">{notificationError.value}</p>}
      {detail ? <>
        <p>{detail.text}</p>
        <button class="msg-btn msg-btn--primary" onClick={() => void notificationAction()}>{detail.type === 'passcode' ? 'Change passcode' : 'My hours'}</button>
        <button class="msg-btn msg-btn--ghost" onClick={() => { notificationDetail.value = null; }}>Back</button>
      </> : <>
        {/* v1.14.80 (CALAHR items 1 + 2): the heading is the one open-items total, and it equals the sum of the rows below: every
            source has its own row with its own number (texts, Action items, Check-ins, then each coach notification). */}
        <OpenItemsRows />
        <button class="msg-btn msg-btn--ghost" onClick={() => void refreshNotifications()}>Refresh</button>
      </>}
      <button class="msg-btn msg-btn--ghost" onClick={close}>Close</button>
    </div>
  </div>;
}

/** v1.14.80 (CALAHR items 1 + 2): one row per open-items source; the row numbers add up to the heading and the badge. */
export function OpenItemsRows() {
  const o = openItems.value;
  if (!o.ready) return <p data-testid="bell-counting">Counting…</p>;
  const go = (key: string) => async () => {
    notificationsOpen.value = false;
    if (key === 'checkins') { retentionOpen.value = true; void loadRetention(); return; }
    await (await import('./Messages')).openMessages();
  };
  const groupRows = ([['messages', 'Messages'], ['checkins', 'Check-ins']] as const).map(([key, label]) => ({ key, label, count: openGroupCount(key) }));
  const rows = [
    ...groupRows.filter((g) => g.count > 0).map((g) => ({ id: g.key, title: `${g.label} (${g.count})`, count: g.count, onClick: go(g.key) })),
    ...o.notificationRows.map((item) => ({ id: item.id, title: item.count > 1 && !/\(\d+\)$/.test(item.title) ? `${item.title} (${item.count})` : item.title, count: item.count, onClick: () => void activateNotification(item) })),
  ];
  if (!rows.length) return <p>No open notifications.</p>;
  return <ul class="inbox-list" data-testid="bell-rows">{rows.map((r) => <li key={r.id}><button class="inbox-item" data-count={r.count} onClick={r.onClick}>{r.title}</button></li>)}</ul>;
}
