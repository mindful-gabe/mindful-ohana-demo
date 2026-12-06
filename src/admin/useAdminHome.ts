import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';

export function useAdminHomeEnabled(session: AdminSession | null, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>(
    session ? 'admin-home/status' : null,
    session ?? { coachToken: '' },
    revision,
    onUnauthorized,
    true,
  );
}
