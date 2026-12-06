// v1.14.111: while the merged Messages list is reviewed, the standalone Admin Inbox
// screen still opens from the Admin sidebar, in both the classic and the nested (Renee's order) sidebar; the Open items row
// (v1.14.102) sits next to it and does not replace it. Model only (the local harness has no /admin-api for a browser check).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildAdminSidebarTree, type AdminSidebarNode } from '../src/admin/adminSidebarModel';
import { createPlaceholderBadgeProvider } from '../src/admin/adminSidebarBadges';

const all = (nodes: readonly AdminSidebarNode[]): AdminSidebarNode[] => nodes.flatMap((n) => [n, ...(n.kind === 'group' ? all(n.children) : [])]);
const base = { canViewAdminDoToday: true, doTodayEnabled: true, officeInboxEnabled: true, openItems: { count: 4 }, badgeProvider: createPlaceholderBadgeProvider({ inbox: 2 }) };

describe('the standalone Admin Inbox still opens from the Admin sidebar', () => {
  for (const nested of [false, true]) {
    it(`${nested ? 'nested' : 'classic'} sidebar: an Inbox row opens the office-inbox screen, beside Open items`, () => {
      const nodes = all(buildAdminSidebarTree({ ...base, nestedEnabled: nested }));
      const inbox = nodes.find((n) => n.id === 'inbox');
      expect(inbox).toMatchObject({ kind: 'destination', destination: 'office-inbox', badgeCount: 2 });
      expect(nodes.find((n) => n.id === 'open-items')).toMatchObject({ destination: 'open-items', badgeCount: 4 });
    });
  }
  it('with the in-app Inbox off it still links to Quo (nothing lost)', () => {
    const inbox = all(buildAdminSidebarTree({ ...base, officeInboxEnabled: false })).find((n) => n.id === 'inbox');
    expect(inbox).toMatchObject({ kind: 'external-link' });
  });
  it('the Admin app renders the Office Inbox screen for that destination', () => {
    expect(readFileSync('src/admin/AdminApp.tsx', 'utf8')).toMatch(/screen === 'office-inbox' \? \(inboxEnabled && inbox\.status \? <OfficeInbox/);
  });
});
