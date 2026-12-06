// v1.14.64: Office is merged into Admin and it is called "Admin" everywhere.
// Behind MIMA_ADMIN_HUB (TEST on, LIVE off): Coach tools shows ONE "Admin" tile for every coach. It opens this sheet:
//   Check-ins, Promotions, Messages (proposed texts + the Airtable Action Items) for every coach (Milo and Thea keep them),
//   and "Admin console" (the full Admin app with the old Office screens, now "Admin settings") for Gabe and Renee only.
// The server still decides who may open the Admin console (server/adminAccess.mjs); this only hides what it would refuse.
import { adminHubOpen } from '../state/adminHub';
import { useEffect } from 'preact/hooks';
import { officeStatus } from '../state/office';
import { knownNonAdmin } from '../state/adminAccess';
import { loadRetention, retentionOpen } from '../state/retention';
import { loadPromotions, promotionBoard, promotionsOpen } from '../state/promotions';
import { actionItemsOn, loadActionItems } from '../state/actionItems';
import { openCount, openItems, openItemsBadge, openItemsEquation } from '../state/openItems';
import { openNotifications } from '../state/notifications';
import { adminAppVisible, openAdminApp } from './AdminAppHook';
import { openMessages } from './Messages';
import { openOffice } from '../state/office';

export { adminHubOpen };
export const adminHubOn = () => officeStatus.value?.adminHub === true;

const AdminGlyph = () => (
  <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={1.8} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <rect x="4" y="4" width="16" height="16" rx="2" />
    <path d="M8 9h8M8 13h8M8 17h5" />
  </svg>
);

/** What needs a look inside Admin (the tile's count). */
export function adminHubCount(): number {
  // v1.14.80 (CALAHR item 1): the ONE open-items count (src/state/openItems.ts), the same number as the bell and the Coach menu
  return openItemsBadge.value;
}

/** Gabe and Renee (or a coach the app can't name yet: the server decides) get the Admin console. */
export function adminConsoleVisible(): boolean {
  const st = officeStatus.value;
  if (!st || knownNonAdmin()) return false;
  return adminAppVisible() || !!st.enabled || !!st.pinsOnly;
}

/** The one Coach-tools tile (only with MIMA_ADMIN_HUB on). */
export function AdminHubTile() {
  if (!adminHubOn()) return null;
  const n = adminHubCount();
  return (
    <button
      type="button"
      class={`office-btn admin-hub-tile ${n ? 'office-btn--badge' : ''}`}
      data-testid="admin-hub-tile"
      onClick={() => {
        adminHubOpen.value = true;
        void loadActionItems();
      }}
      aria-label={n ? `Admin, ${n} to look at` : 'Admin'}
      title="Admin: Check-ins, Promotions, Messages"
    >
      <AdminGlyph />
      <span class="office-btn__label">Admin</span>
      {n > 0 && <span class="office-btn__count">{n}</span>}
    </button>
  );
}

type HubItem = { key: string; label: string; detail: string; count: number; off?: boolean; open: () => void };

export function hubItems(): HubItem[] {
  const st = officeStatus.value;
  const items: HubItem[] = [
    {
      key: 'checkins', label: 'Check-ins', detail: 'We miss you + Belt check', off: !st?.retention,
      count: openItems.value.ready ? openCount('checkins') : 0,
      open: () => { retentionOpen.value = true; void loadRetention(); },
    },
    {
      // v1.14.80: who is due a belt is a list, not an open item: its number is in the text, not a badge (not in the total)
      key: 'promotions', label: 'Promotions', detail: `Promotions + Student of the Month${st?.promotions && promotionBoard.value?.due.length ? ` · ${promotionBoard.value.due.length} due` : ''}`, off: !st?.promotions,
      count: 0,
      open: () => { promotionsOpen.value = true; void loadPromotions(); },
    },
    {
      // v1.14.128 (CALAHR item e): say that the bell's number is bigger because it also counts Check-ins and Clock & reminders
      key: 'messages', label: 'Messages', detail: `${actionItemsOn() ? 'Texts to review + Action items' : 'Texts to review'}${openItems.value.ready && openItems.value.total > openCount('texts') + openCount('actions') ? ` · part of the bell's ${openItems.value.total}` : ''}`,
      count: openItems.value.ready ? openCount('texts') + openCount('actions') : 0,
      open: () => void openMessages(),
    },
  ];
  // v1.14.80: the coach notifications (clock fixes, Lost & Found, class evaluation) are part of the same total: their own row
  if (openItems.value.ready && openCount('notifications') > 0) {
    items.push({ key: 'notifications', label: 'Clock & reminders', detail: 'Clock fixes, passcode, Lost & Found, class evaluation', count: openCount('notifications'),
      open: () => void openNotifications() });
  }
  if (adminConsoleVisible()) {
    items.push({
      key: 'console', label: 'Admin console', detail: 'Gabe and Renee: Admin settings, PINs, pay & hours, billing', count: 0,
      open: () => void (adminAppVisible() ? openAdminApp() : openOffice()),
    });
  }
  return items;
}

export function AdminHubSheet() {
  const open = adminHubOpen.value;
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') adminHubOpen.value = false;
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);
  if (!open || !adminHubOn()) return null;
  return (
    <>
      <div class="scrim" onClick={() => (adminHubOpen.value = false)} />
      <div class="admin-hub" role="dialog" aria-modal="true" aria-label="Admin" data-testid="admin-hub">
        <header class="admin-hub__head">
          <AdminGlyph />
          <h2>Admin</h2>
          {/* v1.14.89 (CALAHR item 11): the one open-items total and its parts, in the same words as the bell */}
          {openItems.value.ready && openItems.value.total > 0 && (
            <span class="open-items__total" data-testid="hub-open-items">Open items: {openItemsEquation()}</span>
          )}
          <button type="button" class="msg-btn msg-btn--ghost" onClick={() => (adminHubOpen.value = false)}>Close</button>
        </header>
        <div class="admin-hub__grid">
          {hubItems().map((it) => (
            <button
              type="button"
              key={it.key}
              class={`admin-hub__item admin-hub__item--${it.key}`}
              data-testid={`admin-hub-${it.key}`}
              disabled={it.off}
              aria-label={`${it.label}${it.off ? ', coming soon' : it.count ? `, ${it.count}` : ''}`}
              onClick={() => {
                adminHubOpen.value = false;
                it.open();
              }}
            >
              <b>{it.label}</b>
              <small>{it.off ? 'Coming soon' : it.detail}</small>
              {!it.off && it.count > 0 && <span class="office-btn__count">{it.count}</span>}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
