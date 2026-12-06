// Job N, Phase A. Injected I/O only. There is deliberately no sender dependency.
import { guardianApprovalState, computeGuardianRelease } from './guardianShare.mjs';
import { PROFILES } from './config.mjs';
export const CONTACT_SHARE_KEY = 'contact-share-v1';
export const CONTACT_SHARE_TTL_MS = 72 * 60 * 60 * 1000;
// v1.14.72 (CALAHR 1.14.71, blocker 1): the usual spellings count (1/on/true/yes and 0/off/false/no, any case). Anything else
// fails closed. Unset = on for the TEST profile only; LIVE needs an explicit on.
export function contactShareEnabled(env = {}) {
  const value = String(env.MIMA_CONTACT_SHARE ?? '').trim().toLowerCase();
  if (/^(0|off|false|no)$/.test(value)) return false;
  if (/^(1|on|true|yes)$/.test(value)) return true;
  return value === '' && env.AIRTABLE_PROFILE === 'test';
}
const id = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(v);
const keys = (v, allowed) => v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).every((k) => allowed.includes(k));
const eligible = (s) => s.currentlyEnrolled === true && s.placeholder === false;
class Refusal extends Error { constructor(status, code) { super(code); this.status = status; } }
const refuse = (status, code) => { throw new Refusal(status, code); };
const coach = (session) => {
  if (!session || session.r !== 'reviewer' || !id(session.s)) refuse(403, 'personal_coach_required');
  return session.s;
};
// withLock MUST serialize all workers sharing this Blobs key (not just one JS instance).
// enqueueDrafts MUST durably upsert by draft.id and preserve existing reviewed drafts.
// Store reads must be strongly consistent and fail closed; never use memory fallback.
export function createContactShareService(deps) {
  const { env, baseId, store, withLock, listStudents, guardiansForStudent, enqueueDrafts, now = Date.now } = deps;
  // v1.14.71: TEST or LIVE, always on that profile's own pinned base (LIVE needs MIMA_CONTACT_SHARE=1; unset = off).
  const guard = () => {
    const profile = env.AIRTABLE_PROFILE;
    if (!contactShareEnabled(env) || !['test', 'production'].includes(profile) || !baseId || baseId !== PROFILES[profile]?.baseId) refuse(404, 'route');
  };
  const read = async () => {
    const entries = await store.get(CONTACT_SHARE_KEY);
    if (entries === null || entries === undefined) return [];
    if (!Array.isArray(entries)) throw new Error('invalid_audit');
    return entries;
  };
  const append = async (events, entry) => {
    const next = [...events, entry];
    await store.set(CONTACT_SHARE_KEY, next); // No slicing, overwrites of entries, or deletion.
    return next;
  };
  const lookup = (events, requestId) => {
    const created = events.find((e) => e.requestId === requestId && e.type === 'requested');
    if (!created) refuse(404, 'request');
    // Old requests without an explicit selection are read-only and cannot release contacts.
    const selectedGuardianIds = created.selectedGuardianIds ?? [];
    const guardianApprovals = guardianApprovalState(selectedGuardianIds, events
      .filter((e) => e.requestId === requestId && ['approved', 'declined'].includes(e.type))
      .map((e) => ({ guardianId: e.guardianId, status: e.type })));
    const status = events.some((e) => e.requestId === requestId && e.type === 'expired') ? 'expired'
      : guardianApprovals.some((a) => a.status === 'pending') || !guardianApprovals.length ? 'pending'
      : guardianApprovals.some((a) => a.status === 'approved') ? 'approved' : 'declined';
    return { requestId, requesterStudentId: created.requesterStudentId, friendStudentIds: created.friendStudentIds,
      selectedGuardianIds, guardianApprovals, createdAt: created.at, expiresAt: created.expiresAt, status };
  };
  async function students() {
    const result = await listStudents();
    if (result.complete !== true) refuse(503, 'incomplete_directory');
    return result.students.filter(eligible);
  }
  async function directory(requesterStudentId, session) {
    guard(); coach(session);
    if (!id(requesterStudentId)) refuse(400, 'requester');
    const all = await students();
    if (!all.some((s) => s.studentId === requesterStudentId)) refuse(400, 'requester');
    return all.filter((s) => s.studentId !== requesterStudentId).map((s) => ({ studentId: s.studentId,
      firstName: String(s.firstName || '').trim().split(/\s+/)[0], photoRef: s.photoRef ?? null }));
  }
  // v1.14.71: the consent asks (one per picked guardian) become drafts a coach reviews and sends by hand. Idempotent.
  async function queueAsks(request) {
    if (!deps.askDrafts || request.status === 'expired') return;
    const asks = await deps.askDrafts(request);
    if (asks.length) await enqueueDrafts(request.requestId, asks);
  }
  async function createRequest(rawInput, session) {
    guard(); const actor = coach(session);
    let input = rawInput;
    // v1.14.71: Student details names guardians by slot ("guardian-1"); the request keeps Guardian record ids.
    if (deps.resolveGuardianIds && keys(input, ['requestId', 'requesterStudentId', 'friendStudentIds', 'selectedGuardianIds'])
      && id(input.requesterStudentId) && Array.isArray(input.selectedGuardianIds) && input.selectedGuardianIds.every(id))
      input = { ...input, selectedGuardianIds: await deps.resolveGuardianIds(input.requesterStudentId, input.selectedGuardianIds) };
    if (!keys(input, ['requestId', 'requesterStudentId', 'friendStudentIds', 'selectedGuardianIds']) || !id(input.requestId) || !id(input.requesterStudentId)
      || !Array.isArray(input.selectedGuardianIds) || input.selectedGuardianIds.length < 1 || input.selectedGuardianIds.length > 64
      || input.selectedGuardianIds.some((g) => !id(g)) || new Set(input.selectedGuardianIds).size !== input.selectedGuardianIds.length
      || !Array.isArray(input.friendStudentIds) || input.friendStudentIds.length < 1 || input.friendStudentIds.length > 5
      || input.friendStudentIds.some((s) => !id(s) || s === input.requesterStudentId)
      || new Set(input.friendStudentIds).size !== input.friendStudentIds.length) refuse(400, 'invalid_request');
    return withLock(CONTACT_SHARE_KEY, async () => {
      const events = await read();
      if (events.some((e) => e.requestId === input.requestId)) {
        const prior = lookup(events, input.requestId);
        if (JSON.stringify([...prior.selectedGuardianIds].sort()) !== JSON.stringify([...input.selectedGuardianIds].sort()) || prior.requesterStudentId !== input.requesterStudentId || JSON.stringify([...prior.friendStudentIds].sort()) !== JSON.stringify([...input.friendStudentIds].sort())) refuse(409, 'request_id_conflict');
        const out = await expire(events, prior);
        await queueAsks(out);
        return out;
      }
      // v1.14.71: one open request per guardian at a time, so a reply SHARE can only mean one request.
      const open = [...new Set(events.filter((e) => e.type === 'requested').map((e) => e.requestId))].map((rid) => lookup(events, rid))
        .filter((r) => r.status === 'pending' && now() < Date.parse(r.expiresAt));
      if (open.some((r) => r.guardianApprovals.some((a) => a.status === 'pending' && input.selectedGuardianIds.includes(a.guardianId)))) refuse(409, 'guardian_has_open_request');
      const all = await students();
      if (![input.requesterStudentId, ...input.friendStudentIds].every((sid) => all.some((s) => s.studentId === sid))) refuse(400, 'ineligible_student');
      const offering = await guardiansForStudent(input.requesterStudentId);
      if (!input.selectedGuardianIds.every((gid) => offering.filter((g) => g.guardianId === gid).length === 1)) refuse(400, 'selected_offering_guardian_required');
      const at = now();
      const next = await append(events, { type: 'requested', requestId: input.requestId, requesterStudentId: input.requesterStudentId,
        friendStudentIds: [...input.friendStudentIds], selectedGuardianIds: [...input.selectedGuardianIds], actor, at: new Date(at).toISOString(), expiresAt: new Date(at + CONTACT_SHARE_TTL_MS).toISOString() });
      const created = lookup(next, input.requestId);
      await queueAsks(created);
      return created;
    });
  }
  async function expire(events, request) {
    if (request.status !== 'expired' && now() >= Date.parse(request.expiresAt)) {
      await append(events, { type: 'expired', requestId: request.requestId, at: new Date(now()).toISOString() });
      return { ...request, status: 'expired' };
    }
    return request;
  }
  async function getRequest(requestId, session) {
    guard(); coach(session);
    if (!id(requestId)) refuse(400, 'request_id');
    return withLock(CONTACT_SHARE_KEY, async () => {
      const events = await read();
      return expire(events, lookup(events, requestId));
    });
  }
  // Trusted reader output only: never pass browser-supplied guardian identity/decision here.
  async function decide(requestId, reply) {
    guard();
    if (!id(requestId) || !keys(reply, ['requestId', 'guardianId', 'decision']) || reply.requestId !== requestId
      || !id(reply.guardianId) || !['approved', 'declined'].includes(reply.decision)) refuse(400, 'invalid_reply');
    return withLock(CONTACT_SHARE_KEY, async () => {
      let events = await read();
      let request = lookup(events, requestId);
      const offering = await guardiansForStudent(request.requesterStudentId);
      if (!request.selectedGuardianIds.includes(reply.guardianId) || !offering.some((g) => g.guardianId === reply.guardianId)) refuse(403, 'offering_guardian_required');
      request = await expire(events, request);
      if (request.status === 'expired') return request;
      const state = request.guardianApprovals.find((a) => a.guardianId === reply.guardianId);
      if (state?.status === 'pending') {
        events = await append(events, { type: reply.decision, requestId, guardianId: reply.guardianId, at: new Date(now()).toISOString() });
        request = lookup(events, requestId);
      }
      if (request.guardianApprovals.find((a) => a.guardianId === reply.guardianId)?.status !== 'approved'
        || events.some((e) => e.requestId === requestId && e.type === 'drafts-prepared' && e.guardianId === reply.guardianId)) return request;
      // Each guardian's own approval produces its own stable draft batch. Never include another guardian.
      const draftKey = `contact-share-draft-batch:${requestId}:${reply.guardianId}`;
      const staged = await store.get(draftKey);
      if (staged != null) {
        if (!Array.isArray(staged)) throw new Error('invalid_drafts');
        // Recheck current eligibility/opt-outs even on a staged retry. Never queue stale contacts.
        // A changed snapshot requires human review; do not replace an already reviewed draft.
      }
      const all = await students();
      if (![request.requesterStudentId, ...request.friendStudentIds].every((sid) => all.some((s) => s.studentId === sid))) refuse(409, 'ineligible_student');
      const recipients = [];
      for (const studentId of [...request.friendStudentIds].sort()) {
        for (const guardian of await guardiansForStudent(studentId)) recipients.push({ ...guardian, studentId });
      }
      const release = computeGuardianRelease({ request: { ...request, selectedGuardianIds: [reply.guardianId] },
        offeringGuardians: offering, recipients, now: now() });
      const drafts = release.deliveries.map((delivery, index) => {
        const contact = delivery.contacts[0];
        return { id: `cs_${requestId}_${reply.guardianId}_${index}`, kind: 'parent-note', rowId: delivery.studentIds[0], studentId: delivery.studentIds[0],
          studentName: String(all.find((s) => s.studentId === delivery.studentIds[0])?.firstName || '').trim().split(/\s+/)[0], classLabel: '',
          date: new Date(Date.parse(request.createdAt) - 10 * 60 * 60 * 1000).toISOString().slice(0, 10), guardianName: null, guardianPhone: delivery.phone,
          text: `With their permission, this guardian is sharing their contact details: ${contact.name}; phone: ${contact.phone}; email: ${contact.email}.`,
          prevText: null, status: 'proposed', createdAt: Date.parse(request.createdAt),
          note: 'Contact share: the sharing guardian replied SHARE. Read it, then send it yourself. The app sends nothing.' };
      });
      if (staged != null && JSON.stringify(staged) !== JSON.stringify(drafts)) refuse(409, 'release_changed');
      if (!drafts.length) return request; // No preparation event: allow retry after contact corrections.
      // Private durable staging keeps retry content and recipient ids stable after partial failures.
      await store.set(draftKey, drafts);
      await enqueueDrafts(requestId, drafts);
      await append(events, { type: 'drafts-prepared', requestId, guardianId: reply.guardianId, count: drafts.length, at: new Date(now()).toISOString() });
      return request;
    });
  }
  // v1.14.71: a student's requests (newest first), for the share sheet. Read only (expiry shown, not written).
  async function listForStudent(requesterStudentId, session) {
    guard(); coach(session);
    if (!id(requesterStudentId)) refuse(400, 'requester');
    const events = await read();
    return [...new Set(events.filter((e) => e.type === 'requested' && e.requesterStudentId === requesterStudentId).map((e) => e.requestId))]
      .map((rid) => lookup(events, rid))
      .map((r) => (r.status !== 'expired' && now() >= Date.parse(r.expiresAt) ? { ...r, status: 'expired' } : r))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
  }
  // v1.14.71: read the Quo replies for every open request (newest 10). Approvals only make drafts; nothing is sent.
  async function checkOpen(session, readGuardianDecision) {
    guard(); coach(session);
    const events = await read();
    const ids = [...new Set(events.filter((e) => e.type === 'requested').map((e) => e.requestId))];
    const open = ids.map((rid) => lookup(events, rid)).filter((r) => r.status === 'pending' || r.status === 'approved')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 10);
    let changed = 0;
    for (const r of open) {
      const current = await getRequest(r.requestId, session);
      if (current.status !== 'pending' && current.status !== 'approved') continue;
      const reply = await readGuardianDecision(current);
      if (!reply) continue;
      const after = await decide(r.requestId, reply);
      if (JSON.stringify(after.guardianApprovals) !== JSON.stringify(current.guardianApprovals)) changed += 1;
    }
    return { checked: open.length, changed };
  }
  return { directory, createRequest, getRequest, decide, listForStudent, checkOpen };
}
function guardOnly(deps) {
  const env = deps.env || {}; const profile = env.AIRTABLE_PROFILE;
  if (!contactShareEnabled(env) || !['test', 'production'].includes(profile) || !deps.baseId || deps.baseId !== PROFILES[profile]?.baseId) refuse(404, 'route');
}
// Exact handler boundary: caller supplies verified sessions and a trusted, request-correlated reply reader.
export async function handleContactShare(req, deps) {
  try {
    const service = createContactShareService(deps);
    const match = /^\/api\/contact-share\/requests\/([A-Za-z0-9_-]{1,64})(\/reply)?$/.exec(req.path);
    if (req.path === '/api/contact-share/directory' && req.method === 'GET') {
      if (req.query && [...req.query.keys()].some((k) => k !== 'requesterStudentId')) refuse(400, 'query');
      return { status: 200, body: { people: await service.directory(req.query?.get('requesterStudentId'), req.coachSession) } };
    }
    if (req.path === '/api/contact-share/requests' && req.method === 'GET') {
      if (req.query && [...req.query.keys()].some((k) => k !== 'requesterStudentId')) refuse(400, 'query');
      return { status: 200, body: { requests: await service.listForStudent(req.query?.get('requesterStudentId'), req.coachSession) } };
    }
    if (req.path === '/api/contact-share/check' && req.method === 'POST') {
      if (!keys(req.body ?? {}, []) || req.query?.size) refuse(400, 'invalid_check');
      return { status: 200, body: await service.checkOpen(req.coachSession, deps.readGuardianDecision) };
    }
    // v1.14.71: drafts waiting to go into a coach's review queue (the bell). Taking one is write-once (one iPad holds it).
    if (req.path === '/api/contact-share/drafts' && req.method === 'GET') {
      coach(req.coachSession); guardOnly(deps);
      if (req.query?.size) refuse(400, 'query');
      return { status: 200, body: { drafts: deps.listDrafts ? await deps.listDrafts() : [] } };
    }
    const claim = /^\/api\/contact-share\/drafts\/([A-Za-z0-9_-]{1,160})\/claim$/.exec(req.path);
    if (claim && req.method === 'POST') {
      coach(req.coachSession); guardOnly(deps);
      if (!keys(req.body ?? {}, []) || req.query?.size || !deps.claimDraft) refuse(400, 'invalid_claim');
      const draft = await deps.claimDraft(claim[1], req.coachSession.s);
      return draft ? { status: 200, body: { draft } } : { status: 409, body: { error: 'draft_taken' } };
    }
    if (req.path === '/api/contact-share/requests' && req.method === 'POST')
      return { status: 200, body: { request: await service.createRequest(req.body, req.coachSession) } };
    if (match && !match[2] && req.method === 'GET')
      return { status: 200, body: { request: await service.getRequest(match[1], req.coachSession) } };
    if (match?.[2] && req.method === 'POST') {
      coach(req.coachSession);
      if (!keys(req.body, []) || req.query?.size) refuse(400, 'invalid_reply');
      const request = await service.getRequest(match[1], req.coachSession);
      if (request.status !== 'pending' && request.status !== 'approved') return { status: 200, body: { request } };
      const reply = await deps.readGuardianDecision(request);
      return { status: 200, body: { request: reply ? await service.decide(match[1], reply) : request } };
    }
    return { status: 404, body: { error: 'route' } };
  } catch (error) {
    // Never log injected errors: they may contain contacts, credentials or message bodies.
    return { status: error instanceof Refusal ? error.status : 503,
      body: { error: error instanceof Refusal ? error.message : 'contact_share_unavailable' } };
  }
}
