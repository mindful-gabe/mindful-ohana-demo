import { useState } from 'preact/hooks';
import type { AdminSession } from './api';
import { useAdminResource } from './useAdminResource';
import type {
  GroupTextsListDetail,
  GroupTextsListSummary,
  GroupTextsOptionsResponse,
  GroupTextsPreviewResponse,
  GroupTextsStatusResponse,
} from './groupTextsTypes';

export function useGroupTextsEnabled(session: AdminSession, onUnauthorized: () => void, revision = 0) {
  return useAdminResource<GroupTextsStatusResponse>('group-texts/status', session, revision, onUnauthorized);
}

export function useGroupTextsOptions(session: AdminSession, onUnauthorized: () => void) {
  const [revision, setRevision] = useState(0);
  const status = useGroupTextsEnabled(session, onUnauthorized, revision);
  const options = useAdminResource<GroupTextsOptionsResponse>(
    status.data?.enabled ? 'group-texts/options' : null,
    session,
    revision,
    onUnauthorized,
  );
  return {
    ...options,
    enabled: status.data?.enabled,
    approveEnabled: status.data?.approveEnabled === true,
    failed: status.failed || options.failed,
    errorStatus: status.errorStatus ?? options.errorStatus,
    refresh: () => setRevision((value) => value + 1),
  };
}

export function useGroupTextsPreview(
  query: string | null,
  session: AdminSession,
  revision: number,
  onUnauthorized: () => void,
) {
  return useAdminResource<GroupTextsPreviewResponse>(
    query ? `group-texts/preview?${query}` : null,
    session,
    revision,
    onUnauthorized,
    true,
  );
}

export function useGroupTextsLists(
  enabled: boolean,
  session: AdminSession,
  revision: number,
  onUnauthorized: () => void,
) {
  return useAdminResource<{ lists: GroupTextsListSummary[] }>(
    enabled ? 'group-texts/lists' : null,
    session,
    revision,
    onUnauthorized,
    true,
  );
}

export function useGroupTextsListDetail(
  listId: string | null,
  session: AdminSession,
  revision: number,
  onUnauthorized: () => void,
) {
  return useAdminResource<{ list: GroupTextsListDetail }>(
    listId ? `group-texts/list/${encodeURIComponent(listId)}` : null,
    session,
    revision,
    onUnauthorized,
    true,
  );
}
