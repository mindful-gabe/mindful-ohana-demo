export const CONTACT_SHARE_VIEW_PATH: '/api/contact-share-view';

export interface ApprovedShareSummary {
  requestId: string;
  requesterStudentId: string;
  approvedGuardianIds: string[];
  createdAt: string;
  expiresAt: string;
  approvedAt: string;
}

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

export interface ContactShareViewDeps {
  env: Record<string, string | undefined>;
  baseId: string;
  now?: () => number;
  store: { get(key: string): Promise<unknown> };
  listStudents: () => Promise<{ complete: boolean; students: Array<{ studentId: string; firstName: string; currentlyEnrolled: boolean; placeholder: boolean }> }>;
  guardiansForStudent: (studentId: string) => Promise<Array<{ guardianId: string; name?: string | null; phone?: string | null; email?: string | null; optedOut?: boolean }>>;
}

export function approvedSharesForRecipient(events: unknown[], recipientStudentId: string, now: number): ApprovedShareSummary[];
export function listSharedWithStudent(
  opts: { recipientStudentId: string; includeDetails?: boolean; coachUnlocked?: boolean },
  deps: ContactShareViewDeps,
): Promise<{ shares: SharedWithStudentItem[]; detailsUnlocked: boolean }>;
export function handleContactShareView(
  req: { method: string; path: string; query?: URLSearchParams; coachSession?: { r?: string; s?: string } | null },
  deps: ContactShareViewDeps,
): Promise<{ status: number; body: { shares?: SharedWithStudentItem[]; detailsUnlocked?: boolean; error?: string } }>;
