import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { RollingAttendanceReport } from './rollingAttendanceTypes';
import { useAdminResource } from './useAdminResource';

export function useRollingAttendanceEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>('rolling-attendance/status', session, revision, onUnauthorized);
}

export function useRollingAttendance(session: AdminSession, onUnauthorized: () => void) {
  const [revision, setRevision] = useState(0);
  const status = useRollingAttendanceEnabled(session, onUnauthorized, revision);
  const report = useAdminResource<RollingAttendanceReport>(
    status.data?.enabled ? 'rolling-attendance' : null,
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
