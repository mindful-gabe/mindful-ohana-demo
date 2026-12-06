import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';

export function useAdminPersonLineEnabled(session: AdminSession | null, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>(
    session ? 'admin-person-line/status' : null,
    session ?? { coachToken: '' },
    revision,
    onUnauthorized,
    true,
  );
}
