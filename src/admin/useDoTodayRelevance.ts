import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';

export interface DoTodayRelevanceStatus {
  enabled: boolean;
}

export function useDoTodayRelevanceEnabled(
  session: AdminSession,
  onUnauthorized: () => void,
  active = true,
  revision = 0,
) {
  return useAdminResource<DoTodayRelevanceStatus>(
    active ? 'do-today/relevance-status' : null,
    session,
    revision,
    onUnauthorized,
  );
}
