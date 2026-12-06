// Nov 27, 2026: Item 3 (MIMA_CONTACT_SHARE_VIEW, also requires MIMA_CONTACT_SHARE on) —
// READ-ONLY view of contact shares approved for a recipient student.
// Reads the existing `contact-share-v1` audit log written by server/contactShare.mjs without ever
// writing, modifying, or sending anything. Never reveals pending, declined, expired (72 h), or
// withdrawn requests. Never returns phone or email without a verified coach PIN session.
import { CONTACT_SHARE_KEY, contactShareEnabled } from './contactShare.mjs';
import { guardianApprovalState } from './guardianShare.mjs';
import { contactShareViewEnabled } from './attendanceLeftovers.mjs';
import { PROFILES } from './config.mjs';
import { normalizePhone } from '../src/shared/contactPrimitives.mjs';

export const CONTACT_SHARE_VIEW_PATH = '/api/contact-share-view';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const TERMINAL_EXCLUDE_TYPES = new Set(['expired', 'withdrawn', 'revoked', 'cancelled']);
const eligible = (s) => s && s.currentlyEnrolled === true && s.placeholder === false;

class Refusal extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
  }
}
const refuse = (status, code) => { throw new Refusal(status, code); };

function assertEnabled(deps) {
  const env = deps?.env || {};
  const profile = env.AIRTABLE_PROFILE;
  const baseId = deps?.baseId;
  if (
    !contactShareEnabled(env)
    || !contactShareViewEnabled(env, profile)
    || !['test', 'production'].includes(profile)
    || !baseId
    || baseId !== PROFILES[profile]?.baseId
  ) {
    refuse(404, 'route');
  }
}

/**
 * Pure filter over the append-only `contact-share-v1` audit log.
 * Keeps ONLY requests where:
 *   - `recipientStudentId` is in `friendStudentIds` (and is not the requester),
 *   - `selectedGuardianIds` is non-empty,
 *   - no expired / withdrawn / revoked / cancelled event exists for the request,
 *   - `now < Date.parse(expiresAt)` (72 h TTL not passed),
 *   - EVERY selected offering guardian has uniquely approved (none pending, none declined).
 */
export function approvedSharesForRecipient(events, recipientStudentId, now) {
  if (!Array.isArray(events) || !ID_RE.test(String(recipientStudentId ?? '')) || !Number.isFinite(now)) return [];
  const byRequest = new Map();
  for (const ev of events) {
    if (!ev || typeof ev !== 'object' || !ID_RE.test(String(ev.requestId ?? ''))) continue;
    const list = byRequest.get(ev.requestId) || [];
    list.push(ev);
    byRequest.set(ev.requestId, list);
  }
  const out = [];
  for (const [requestId, list] of byRequest) {
    const created = list.find((e) => e.type === 'requested');
    if (!created) continue;
    if (!ID_RE.test(String(created.requesterStudentId ?? '')) || created.requesterStudentId === recipientStudentId) continue;
    if (!Array.isArray(created.friendStudentIds) || !created.friendStudentIds.includes(recipientStudentId)) continue;
    const selected = Array.isArray(created.selectedGuardianIds) ? created.selectedGuardianIds.filter((g) => ID_RE.test(String(g ?? ''))) : [];
    if (!selected.length) continue;
    if (list.some((e) => TERMINAL_EXCLUDE_TYPES.has(e.type))) continue;
    const expiresMs = Date.parse(created.expiresAt);
    if (!Number.isFinite(expiresMs) || now >= expiresMs) continue;
    const decisions = list
      .filter((e) => e.type === 'approved' || e.type === 'declined')
      .map((e) => ({ guardianId: e.guardianId, status: e.type }));
    const states = guardianApprovalState(selected, decisions);
    if (!states.length || !states.every((s) => s.status === 'approved')) continue;
    const approvedTimes = list
      .filter((e) => e.type === 'approved' && typeof e.at === 'string')
      .map((e) => e.at)
      .sort();
    out.push({
      requestId,
      requesterStudentId: created.requesterStudentId,
      approvedGuardianIds: states.map((s) => s.guardianId),
      createdAt: created.at,
      expiresAt: created.expiresAt,
      approvedAt: approvedTimes.at(-1) || created.at,
    });
  }
  return out.sort((a, b) => String(b.approvedAt || '').localeCompare(String(a.approvedAt || '')) || a.requestId.localeCompare(b.requestId));
}

/**
 * Read-only query for approved shares directed to `recipientStudentId`.
 * - `includeDetails = false`: returns offering family names ONLY (never phone/email).
 * - `includeDetails = true`: requires `coachUnlocked = true`, returns only the approved
 *   offering guardians' explicit `{ name, phone, email }` fields (never student contact info,
 *   never unapproved or opted-out guardians).
 */
export async function listSharedWithStudent({ recipientStudentId, includeDetails = false, coachUnlocked = false }, deps) {
  assertEnabled(deps);
  if (!ID_RE.test(String(recipientStudentId ?? ''))) refuse(400, 'student_id');
  if (includeDetails && !coachUnlocked) refuse(403, 'no_coach_session');
  const now = typeof deps.now === 'function' ? deps.now() : Date.now();
  const rawEvents = await deps.store.get(CONTACT_SHARE_KEY);
  if (rawEvents !== null && rawEvents !== undefined && !Array.isArray(rawEvents)) throw new Error('invalid_audit');
  const approved = approvedSharesForRecipient(rawEvents ?? [], recipientStudentId, now);
  if (!approved.length) return { shares: [], detailsUnlocked: Boolean(includeDetails && coachUnlocked) };

  const studentList = await deps.listStudents();
  if (studentList?.complete !== true) refuse(503, 'incomplete_directory');
  const eligibleById = new Map((studentList.students || []).filter(eligible).map((s) => [s.studentId, s]));
  if (!eligibleById.has(recipientStudentId)) return { shares: [], detailsUnlocked: Boolean(includeDetails && coachUnlocked) };

  const shares = [];
  for (const item of approved) {
    const offeringStudent = eligibleById.get(item.requesterStudentId);
    if (!offeringStudent) continue;
    const offeringGuardians = (await deps.guardiansForStudent(item.requesterStudentId)) || [];
    const optedOutPhones = new Set(
      offeringGuardians
        .filter((g) => g?.optedOut)
        .map((g) => normalizePhone(g.phone).phone)
        .filter(Boolean),
    );
    const matched = [];
    for (const gid of item.approvedGuardianIds) {
      const hits = offeringGuardians.filter((g) => g?.guardianId === gid);
      if (hits.length !== 1) continue;
      const g = hits[0];
      if (!g || g.optedOut) continue;
      const name = String(g.name ?? '').trim();
      if (!name) continue;
      const parsed = normalizePhone(g.phone, g.email);
      if (parsed.phone && optedOutPhones.has(parsed.phone)) continue;
      const phone = parsed.status === 'Valid' ? parsed.phone : null;
      const email = parsed.email || null;
      if (!phone && !email) continue;
      matched.push({ name, phone, email });
    }
    if (!matched.length) continue;
    const offeringStudentFirst = String(offeringStudent.firstName || '').trim().split(/\s+/)[0] || 'Classmate';
    const base = {
      requestId: item.requestId,
      offeringStudentFirst,
      offeringGuardianNames: matched.map((m) => m.name),
      approvedAt: item.approvedAt,
    };
    shares.push(includeDetails ? { ...base, contacts: matched.map(({ name, phone, email }) => ({ name, phone, email })) } : base);
  }
  return { shares, detailsUnlocked: Boolean(includeDetails && coachUnlocked) };
}

/** HTTP boundary for GET /api/contact-share-view?studentId=...[&details=1]. Strictly read only. */
export async function handleContactShareView(req, deps) {
  try {
    assertEnabled(deps);
    if (req.path !== CONTACT_SHARE_VIEW_PATH) refuse(404, 'route');
    if (req.method !== 'GET') refuse(405, 'method');
    const keys = req.query ? [...req.query.keys()] : [];
    if (keys.some((k) => k !== 'studentId' && k !== 'details')) refuse(400, 'query');
    const studentId = req.query?.get('studentId') ?? '';
    const detailsRaw = req.query?.get('details');
    if (detailsRaw !== null && detailsRaw !== undefined && detailsRaw !== '0' && detailsRaw !== '1') refuse(400, 'query');
    const includeDetails = detailsRaw === '1';
    const coachUnlocked = Boolean(req.coachSession && req.coachSession.r !== 'device');
    const body = await listSharedWithStudent({ recipientStudentId: studentId, includeDetails, coachUnlocked }, deps);
    return { status: 200, body };
  } catch (error) {
    // Never log injected errors: they may carry contact data.
    return {
      status: error instanceof Refusal ? error.status : 503,
      body: { error: error instanceof Refusal ? error.message : 'contact_share_view_unavailable' },
    };
  }
}
