import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { FamiliesDirectoryReport } from './familiesDirectoryTypes';
import { useAdminResource } from './useAdminResource';

export function useFamiliesDirectoryEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>('families/status', session, revision, onUnauthorized);
}

export function useFamiliesDirectory(session: AdminSession, onUnauthorized: () => void, includeTrials: boolean) {
  const [revision, setRevision] = useState(0);
  const status = useFamiliesDirectoryEnabled(session, onUnauthorized, revision);
  const report = useAdminResource<FamiliesDirectoryReport>(
    status.data?.enabled ? `families?includeTrials=${includeTrials ? '1' : '0'}` : null,
    session,
    revision,
    onUnauthorized,
  );
  return {
    ...report,
    enabled: status.data?.enabled,
    failed: status.failed || report.failed,
    errorStatus: status.errorStatus ?? report.errorStatus,
    refresh: () => setRevision((value) => value + 1),
  };
}
