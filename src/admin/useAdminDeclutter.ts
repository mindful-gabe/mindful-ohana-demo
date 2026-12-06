import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';

export function useAdminDeclutterEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>('admin-declutter/status', session, revision, onUnauthorized);
}
