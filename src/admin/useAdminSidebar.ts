import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';

export interface AdminSidebarStatus {
  enabled: boolean;
  nestedEnabled?: boolean;
  canViewAdminDoToday?: boolean;
}

export function useAdminSidebarEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<AdminSidebarStatus>('admin-sidebar/status', session, revision, onUnauthorized);
}
