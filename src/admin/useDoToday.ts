import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';

export interface DoTodayStatus {
  enabled: boolean;
}

export function useDoTodayEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<DoTodayStatus>('do-today/status', session, revision, onUnauthorized);
}
