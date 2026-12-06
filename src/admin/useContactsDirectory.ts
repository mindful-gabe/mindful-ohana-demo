import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import type { ContactsDirectoryReport } from './contactsDirectoryTypes';
import { useAdminResource } from './useAdminResource';

export function useContactsDirectoryEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<{ enabled: boolean }>('contacts/status', session, revision, onUnauthorized);
}
export function useContactsDirectory(session: AdminSession, onUnauthorized: () => void, includeTrials: boolean) {
  const [revision, setRevision] = useState(0);
  const status = useContactsDirectoryEnabled(session, onUnauthorized, revision);
  const report = useAdminResource<ContactsDirectoryReport>(status.data?.enabled
    ? `contacts?includeTrials=${includeTrials ? '1' : '0'}` : null, session, revision, onUnauthorized);
  return { ...report, enabled: status.data?.enabled, failed: status.failed || report.failed,
    errorStatus: status.errorStatus ?? report.errorStatus, refresh: () => setRevision((value) => value + 1) };
}
