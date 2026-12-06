import type { AdminSession } from './api';
import type { BillingJobsListResponse, BillingJobsStatus } from './billingJobsApi';
import { useAdminResource } from './useAdminResource';

export function useBillingJobsStatus(
  session: AdminSession | undefined,
  onUnauthorized: (() => void) | undefined,
  revision = 0,
) {
  return useAdminResource<BillingJobsStatus>(
    session ? 'billing-jobs/status' : null,
    session ?? { coachToken: '' },
    revision,
    onUnauthorized ?? (() => {}),
    true,
  );
}

export function useBillingJobsList(
  session: AdminSession,
  enabled: boolean,
  revision: number,
  onUnauthorized: () => void,
) {
  return useAdminResource<BillingJobsListResponse>(
    enabled ? 'billing-jobs' : null,
    session,
    revision,
    onUnauthorized,
    true,
  );
}
