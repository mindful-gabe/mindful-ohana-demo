/** Contact-share directory labels and consent rules. */

export type ShareScope = 'class' | 'school';

export type ShareConsentStatus = 'requested' | 'coach_approved' | 'guardian_yes' | 'guardian_no';

export interface ShareDirectoryPerson {
  studentId: string;
  firstName: string;
  /** First name only, or "Maya O." when two people share a first name. */
  displayName: string;
  photoUrl: string | null;
}

export interface ContactShare {
  id: string;
  fromStudentId: string;
  fromFirstName: string;
  toStudentId: string;
  toFirstName: string;
  classId: string | null;
  requestedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  consentStatus: ShareConsentStatus;
  /**
   * The requesting student's guardian phone. Only set after the receiving
   * guardian replies YES. Directory and pre-consent payloads must omit this.
   */
  sharedPhone?: string | null;
}

/** First-name labels; last initial only when the first name is not unique. */
export function directoryDisplayNames(
  people: { studentId: string; firstName: string; lastName: string }[],
): Record<string, string> {
  const counts = new Map<string, number>();
  for (const p of people) {
    const key = p.firstName.trim().toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const out: Record<string, string> = {};
  for (const p of people) {
    const first = p.firstName.trim() || 'Student';
    const unique = (counts.get(first.toLowerCase()) ?? 0) <= 1;
    const initial = (p.lastName.trim()[0] ?? '').toUpperCase();
    out[p.studentId] = unique || !initial ? first : `${first} ${initial}.`;
  }
  return out;
}

/** A share payload is safe for Student view / the directory until guardian YES. */
export function sharePayloadIsPrivate(share: ContactShare): boolean {
  if (share.consentStatus !== 'guardian_yes') return !share.sharedPhone;
  return true;
}

export function shareExposesPhone(share: ContactShare): boolean {
  return share.consentStatus === 'guardian_yes' && Boolean(share.sharedPhone);
}
