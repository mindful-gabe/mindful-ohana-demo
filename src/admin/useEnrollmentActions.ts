import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';

export interface EnrollmentActionsStatus {
  enabled: boolean;
}

export function useEnrollmentActionsEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<EnrollmentActionsStatus>('enrollment-actions/status', session, revision, onUnauthorized);
}
