// v1.14.102 (CALAHR on TEST 1.14.95, item 14: the Admin console's "Actions needed" said 0 while the bell and the Admin menu said 29).
// The Admin console now shows the ONE open-items count (src/state/openItems.ts, the bell's number): an "Open items" row leads Actions
// needed (nested sidebar: the Messages group), Actions needed shows that total, and the row opens the bell's panel. No network.
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildAdminSidebarTree, type AdminSidebarNode } from '../src/admin/adminSidebarModel';
import { createPlaceholderBadgeProvider } from '../src/admin/adminSidebarBadges';

const find = (nodes: readonly AdminSidebarNode[], id: string): AdminSidebarNode | undefined => {
  for (const n of nodes) {
    if (n.id === id) return n;
    if (n.kind === 'group') { const hit = find(n.children, id); if (hit) return hit; }
  }
  return undefined;
};
const base = { canViewAdminDoToday: true, doTodayEnabled: true, officeInboxEnabled: true,
  badgeProvider: createPlaceholderBadgeProvider({ inbox: 0, 'prospects-do-today': 0, 'members-do-today': 0 }) };

describe('item 14: Actions needed = the bell', () => {
  it('with the open-items count: an "Open items" row first, and Actions needed shows the same number as the bell', () => {
    const tree = buildAdminSidebarTree({ ...base, openItems: { count: 29 } });
    const group = find(tree, 'actions-needed')!;
    expect(group.kind).toBe('group');
    expect(group.badgeCount).toBe(29);
    const first = group.kind === 'group' ? group.children[0] : null;
    expect(first).toMatchObject({ id: 'open-items', kind: 'destination', destination: 'open-items', label: 'Open items', badgeCount: 29 });
  });
  it('Do today follow-ups keep their own numbers and are not added on top (the two numbers never disagree)', () => {
    const tree = buildAdminSidebarTree({ ...base, openItems: { count: 29 }, badgeProvider: createPlaceholderBadgeProvider({ inbox: 3, 'prospects-do-today': 4, 'members-do-today': 5 }) });
    expect(find(tree, 'actions-needed')!.badgeCount).toBe(29);
    expect(find(tree, 'members-do-today')!.badgeCount).toBe(5);
  });
  it('before every source has loaded (no count yet): no row, and the old behaviour', () => {
    const tree = buildAdminSidebarTree({ ...base, openItems: null });
    expect(find(tree, 'open-items')).toBeUndefined();
  });
  it('the nested sidebar (Renee\'s order) shows the row first in the Messages group', () => {
    const tree = buildAdminSidebarTree({ ...base, nestedEnabled: true, openItems: { count: 29 } });
    const g = find(tree, 'messages-group')!;
    expect(g.kind === 'group' && g.children[0].id).toBe('open-items');
    expect(find(tree, 'open-items')!.badgeCount).toBe(29);
  });
  it('the row opens the bell\'s panel (Admin closes) and reads the same shared count as the bell', () => {
    const src = fs.readFileSync('src/admin/AdminApp.tsx', 'utf8');
    expect(src).toMatch(/destination === 'open-items'\) \{ onClose\(\); notificationsOpen\.value = true; return; \}/);
    expect(src).toMatch(/import \{ openItems \} from '\.\.\/state\/openItems'/);
    expect(src).toMatch(/openNow\.ready \? \{ count: openNow\.total \} : null/);
  });
});
