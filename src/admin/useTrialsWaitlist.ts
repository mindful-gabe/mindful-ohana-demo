import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { TrialsWaitlistReport } from './trialsWaitlistTypes';
import { useAdminResource } from './useAdminResource';

export function useTrialsWaitlistEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>('trials-waitlist/status', session, revision, onUnauthorized);
}
export function useTrialsWaitlist(session: AdminSession, onUnauthorized: () => void) {
  const [revision, setRevision] = useState(0);
  const status = useTrialsWaitlistEnabled(session, onUnauthorized, revision);
  const report = useAdminResource<TrialsWaitlistReport>(status.data?.enabled ? 'trials-waitlist' : null,
    session, revision, onUnauthorized, true);
  return { ...report, enabled: status.data?.enabled, failed: status.failed || report.failed,
    errorStatus: status.errorStatus ?? report.errorStatus, refresh: () => setRevision((value) => value + 1) };
}
