import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { AttendanceTrendsReport } from './attendanceTrendsTypes';
import { useAdminResource } from './useAdminResource';

export function useAttendanceTrendsEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>('attendance-trends/status', session, revision, onUnauthorized);
}

export function useAttendanceTrends(session: AdminSession, onUnauthorized: () => void) {
  const [revision, setRevision] = useState(0);
  const status = useAttendanceTrendsEnabled(session, onUnauthorized, revision);
  const report = useAdminResource<AttendanceTrendsReport>(status.data?.enabled ? 'attendance-trends' : null,
    session, revision, onUnauthorized);
  return { ...report, enabled: status.data?.enabled, failed: status.failed || report.failed,
    errorStatus: status.errorStatus ?? report.errorStatus,
    refresh: () => setRevision((value) => value + 1) };
}
