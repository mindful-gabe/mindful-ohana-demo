/** Jobs N/P: ID-only requests, per-guardian decisions, no contact details in HTTP responses. */
export interface ContactSharePerson { studentId: string; firstName: string; photoRef: string | null }
export interface ContactShareCommand { requestId: string; requesterStudentId: string; friendStudentIds: string[]; selectedGuardianIds: string[] }
export interface ContactShareRequest extends ContactShareCommand {
  guardianApprovals: { guardianId: string; status: 'pending' | 'approved' | 'declined' }[];
  status: 'pending' | 'approved' | 'declined' | 'expired'; createdAt: string; expiresAt: string;
}
import type { ProposedMessage } from '../state/messages';
export interface ContactShareBody {
  request?: ContactShareRequest; people?: ContactSharePerson[]; error?: string;
  /** v1.14.71 */ requests?: ContactShareRequest[]; drafts?: ProposedMessage[]; draft?: ProposedMessage; checked?: number; changed?: number;
}
export interface ContactShareResponse { status: number; body: ContactShareBody }
export interface ContactShareClient {
  directory(requesterStudentId: string): Promise<ContactShareResponse>;
  createRequest(input: ContactShareCommand): Promise<ContactShareResponse>;
  getRequest(requestId: string): Promise<ContactShareResponse>;
  checkReply(requestId: string): Promise<ContactShareResponse>;
  /** v1.14.71 */
  listForStudent(requesterStudentId: string): Promise<ContactShareResponse>;
  checkAll(): Promise<ContactShareResponse>;
  drafts(): Promise<ContactShareResponse>;
  claimDraft(id: string): Promise<ContactShareResponse>;
}
/** Caller supplies existing session headers; this adapter never signs in or stores credentials. */
export function createContactShareClient(headers: () => Record<string, string>, fetchImpl: typeof fetch = fetch): ContactShareClient {
  async function request(path: string, body?: object): Promise<ContactShareResponse> {
    const response = await fetchImpl(`/api/contact-share${path}`, { method: body ? 'POST' : 'GET', cache: 'no-store',
      headers: { ...headers(), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: response.status, body: await response.json().catch(() => ({ error: 'bad_response' })) as ContactShareBody };
  }
  return {
    directory: (studentId) => request(`/directory?requesterStudentId=${encodeURIComponent(studentId)}`),
    createRequest: (input) => request('/requests', { requestId: input.requestId, requesterStudentId: input.requesterStudentId,
      friendStudentIds: [...input.friendStudentIds], selectedGuardianIds: [...input.selectedGuardianIds] }),
    getRequest: (requestId) => request(`/requests/${encodeURIComponent(requestId)}`),
    checkReply: (requestId) => request(`/requests/${encodeURIComponent(requestId)}/reply`, {}),
    listForStudent: (studentId) => request(`/requests?requesterStudentId=${encodeURIComponent(studentId)}`),
    checkAll: () => request('/check', {}),
    drafts: () => request('/drafts'),
    claimDraft: (id) => request(`/drafts/${encodeURIComponent(id)}/claim`, {}),
  };
}
