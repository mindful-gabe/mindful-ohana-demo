// Nov 27, 2026: Item 3 (MIMA_CONTACT_SHARE_VIEW) — strictly read-only client for
// GET /api/contact-share-view?studentId=...[&details=1]. No writes, no send/call/text.

export interface SharedContactDetail {
  name: string;
  phone: string | null;
  email: string | null;
}

export interface SharedWithStudentItem {
  requestId: string;
  offeringStudentFirst: string;
  offeringGuardianNames: string[];
  approvedAt: string;
  contacts?: SharedContactDetail[];
}

export interface ContactShareViewBody {
  shares?: SharedWithStudentItem[];
  detailsUnlocked?: boolean;
  error?: string;
}

export interface ContactShareViewResponse {
  status: number;
  body: ContactShareViewBody;
}

export interface ContactShareViewClient {
  list(studentId: string, details?: boolean): Promise<ContactShareViewResponse>;
}

/** Read-only HTTP client; caller provides existing device + optional coach headers. */
export function createContactShareViewClient(
  headers: () => Record<string, string>,
  fetchImpl: typeof fetch = fetch,
): ContactShareViewClient {
  return {
    async list(studentId: string, details = false): Promise<ContactShareViewResponse> {
      const qs = new URLSearchParams({ studentId, ...(details ? { details: '1' } : {}) });
      const response = await fetchImpl(`/api/contact-share-view?${qs.toString()}`, {
        method: 'GET',
        cache: 'no-store',
        headers: headers(),
      });
      return {
        status: response.status,
        body: (await response.json().catch(() => ({ error: 'bad_response' }))) as ContactShareViewBody,
      };
    },
  };
}
