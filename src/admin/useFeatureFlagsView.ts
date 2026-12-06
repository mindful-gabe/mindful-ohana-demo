import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { FeatureFlagsReport } from './featureFlagsViewTypes';
import { useAdminResource } from './useAdminResource';

export function useFeatureFlagsViewEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>('feature-flags/status', session, revision, onUnauthorized);
}

export function useFeatureFlagsView(session: AdminSession, onUnauthorized: () => void) {
  const [revision, setRevision] = useState(0);
  // Refresh re-reads only the report; the status is re-read only after it failed (re-reading both loaded the report twice).
  const [statusRevision, setStatusRevision] = useState(0);
  const status = useFeatureFlagsViewEnabled(session, onUnauthorized, statusRevision);
  const report = useAdminResource<FeatureFlagsReport>(status.data?.enabled ? 'feature-flags' : null,
    session, revision, onUnauthorized);
  return { ...report, enabled: status.data?.enabled, failed: status.failed || report.failed,
    errorStatus: status.errorStatus ?? report.errorStatus,
    refresh: () => status.failed ? setStatusRevision((value) => value + 1) : setRevision((value) => value + 1) };
}
