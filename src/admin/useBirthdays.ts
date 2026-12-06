import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { BirthdaysReport } from './birthdaysTypes';
import { useAdminResource } from './useAdminResource';

export function useBirthdaysEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>('birthdays/status', session, revision, onUnauthorized);
}
export function useBirthdays(session: AdminSession, onUnauthorized: () => void) {
  const [revision, setRevision] = useState(0);
  const status = useBirthdaysEnabled(session, onUnauthorized, revision);
  const report = useAdminResource<BirthdaysReport>(status.data?.enabled ? 'birthdays' : null, session, revision, onUnauthorized);
  return { ...report, enabled: status.data?.enabled, failed: status.failed || report.failed,
    errorStatus: status.errorStatus ?? report.errorStatus, refresh: () => setRevision((value) => value + 1) };
}
