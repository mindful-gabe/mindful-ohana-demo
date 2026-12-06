// v1.14.71 (Gabe via Claude Bot, 27 Nov 2026): the real dependencies for contact share (server/contactShare.mjs), so it can run on
// the TEST site AND on LIVE behind MIMA_CONTACT_SHARE (unset = off on LIVE). Nothing here ever sends a text:
//   - store / withLock: a strong-consistency Netlify Blobs store ("mima-contact-share") with conditional writes and a lease lock that
//     serializes every worker. No memory fallback in production: if Blobs can't do conditional writes, every call fails closed.
//   - listStudents / guardiansForStudent: Airtable READS of existing fields (Students, Guardians). No schema change, no writes.
//   - enqueueDrafts: write-once drafts in the Blobs store. Coaches pull them into the iPad's review queue (the bell / Messages),
//     where a coach reads each one and sends it BY HAND (Approve + Send, or Copy / Open in Quo). Two kinds of draft:
//       * the consent ask to each guardian the family picked ("reply SHARE 1234"), made when the request is created;
//       * the release to the chosen friends' guardians, made only after that guardian's own reply SHARE.
//   - readGuardianDecision: READ-ONLY Quo history of the offering guardian's own number. It counts a reply only after the studio's
//     outgoing ask that carries this request's code (so the ask really went out), from that guardian's own phone, and it refuses
//     anything ambiguous (both SHARE and NO, a phone shared by two picked guardians, an unclear reply). Unclear = still pending;
//     the request simply expires after 72 hours.
import { createHash, randomBytes } from 'node:crypto';
import { normalizePhone } from '../src/shared/contactPrimitives.mjs';
import { isEnrolledValue } from './mapping.mjs';

export const CONTACT_SHARE_STORE_OPTIONS = Object.freeze({ name: 'mima-contact-share', consistency: 'strong' });
export const CONTACT_SHARE_LOCK_MS = 20_000;
const LOCK_WAIT_MS = 10_000;
const LOCK_STEP_MS = 150;
const DRAFT_PREFIX = 'draft:';
const CLAIM_PREFIX = 'claim:';
const FLD = /^fld[A-Za-z0-9]{14}$/;
const REC = /^rec[A-Za-z0-9]{14}$/;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class ContactShareStoreError extends Error {}

/**
 * Wrap a raw Blobs store (getWithMetadata + setJSON with onlyIfNew / onlyIfMatch + delete + list). Fails closed: a store
 * without conditional writes is refused on every call (never a silent single-instance fallback).
 */
export function createContactShareBlobs(raw, { now = Date.now, sleepFn = sleep } = {}) {
  const usable = () => {
    if (!raw || typeof raw.getWithMetadata !== 'function' || typeof raw.setJSON !== 'function' || typeof raw.delete !== 'function')
      throw new ContactShareStoreError('durable_store_unavailable');
  };
  const read = async (key) => {
    usable();
    const meta = await raw.getWithMetadata(key, { type: 'json' });
    return meta ? { data: meta.data ?? null, etag: meta.etag ?? null } : { data: null, etag: null };
  };
  const conditional = async (key, value, options) => {
    try {
      const r = await raw.setJSON(key, value, options);
      return r?.modified !== false;
    } catch (e) {
      if (e?.status === 412 || e?.statusCode === 412) return false;
      throw e;
    }
  };
  return {
    async get(key) { return (await read(key)).data; },
    async set(key, value) { usable(); await raw.setJSON(key, value); },
    /** Write once: true when this call created it, false when it already existed (never overwrites). */
    async insertIfAbsent(key, value) { usable(); return conditional(key, value, { onlyIfNew: true }); },
    async list(prefix) {
      usable();
      const out = [];
      let cursor;
      do {
        const page = await raw.list({ prefix, ...(cursor ? { cursor } : {}) });
        for (const b of page?.blobs || []) out.push(b.key);
        cursor = page?.cursor;
      } while (cursor);
      return out;
    },
    /** Lease lock across every worker: write-once lock blob (or take over an expired one by etag). No lock = no work. */
    async withLock(key, run) {
      usable();
      const lockKey = `lock:${key}`;
      const token = randomBytes(12).toString('hex');
      const until = () => now() + CONTACT_SHARE_LOCK_MS;
      const deadline = now() + LOCK_WAIT_MS;
      let held = false;
      while (!held) {
        const cur = await read(lockKey);
        if (!cur.data) held = await conditional(lockKey, { token, until: until() }, { onlyIfNew: true });
        else if (!(Number(cur.data.until) > now()) && cur.etag) held = await conditional(lockKey, { token, until: until() }, { onlyIfMatch: cur.etag });
        if (held) break;
        if (now() >= deadline) throw new ContactShareStoreError('lock_timeout');
        await sleepFn(LOCK_STEP_MS);
      }
      try {
        return await run();
      } finally {
        try {
          const cur = await read(lockKey);
          if (cur.data?.token === token) await raw.delete(lockKey);
        } catch { /* the lease expires by itself */ }
      }
    },
  };
}

/** Local harness / tests only: an in-memory store with the same conditional-write behaviour as Blobs (never used by Netlify). */
export function createMemoryCasBlobs() {
  const data = new Map();
  let n = 0;
  const copy = (v) => (v == null ? null : JSON.parse(JSON.stringify(v)));
  return {
    async getWithMetadata(key) { const e = data.get(key); return e ? { data: copy(e.value), etag: e.etag } : null; },
    async get(key) { const e = data.get(key); return e ? copy(e.value) : null; },
    async setJSON(key, value, opts = {}) {
      const e = data.get(key);
      if (opts.onlyIfNew && e) return { modified: false };
      if (opts.onlyIfMatch && (!e || e.etag !== opts.onlyIfMatch)) return { modified: false };
      data.set(key, { value: copy(value), etag: `e${++n}` });
      return { modified: true, etag: `e${n}` };
    },
    async delete(key) { data.delete(key); },
    async list({ prefix = '' } = {}) { return { blobs: [...data.keys()].filter((k) => k.startsWith(prefix)).sort().map((key) => ({ key })) }; },
  };
}

/** The 4-digit code in the consent ask and the guardian's reply ("SHARE 1234"). Derived from the request id, never secret. */
export function shareCode(requestId) {
  const n = parseInt(createHash('sha256').update(`contact-share:${requestId}`).digest('hex').slice(0, 8), 16);
  return String(1000 + (n % 9000));
}

/**
 * The guardian's reply. Strict: "SHARE" / "SHARE 1234" / "YES SHARE" = approved; "NO" + code, "NO SHARE", "DON'T SHARE" = declined.
 * A code that is not this request's -> null. Anything else (a plain "yes", a question) -> null (stays pending, a person looks).
 */
export function classifyShareReply(text, code) {
  const t = String(text ?? '').toLowerCase().replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ').replace(/[’`]/g, "'")
    .replace(/[.!,;:)(\s]+/g, ' ').trim();
  if (!t || t.length > 40) return null;
  const m = /^(?:(yes|ok|okay) )?(share|no share|no|don't share|dont share|do not share)(?: (\d{4}))?(?: (?:thank you|thanks|mahalo))?$/.exec(t);
  if (!m) return null;
  if (m[3] && m[3] !== code) return null;
  if (m[2] === 'share') return 'approved';
  if (m[1]) return null; // "yes no share" is not a clear answer
  if (m[2] === 'no' && !m[3]) return null; // a bare "no" may answer another text
  return 'declined';
}

const firstWord = (v) => String(v ?? '').trim().split(/\s+/)[0] || '';
const listNames = (names) => (names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const hstDate = (ms) => new Date(ms - 10 * 60 * 60 * 1000).toISOString().slice(0, 10);

/** The consent ask to one guardian of the offering family. The coach reviews and sends it by hand. */
export function consentAskText({ guardianName, studentFirst, friendFirsts, code }) {
  const hi = firstWord(guardianName) ? `Aloha ${firstWord(guardianName)}` : 'Aloha';
  return `${hi}, this is Mindful Martial Arts. ${studentFirst || 'Your child'} asked us to share your name, phone number and email with the `
    + `${friendFirsts.length === 1 ? 'family' : 'families'} of ${listNames(friendFirsts) || 'their friends'} from class. `
    + `To agree, reply SHARE ${code}. To say no, reply NO ${code} (or just ignore this). Nothing is shared without your reply, `
    + 'and this request ends in 72 hours.';
}

/**
 * Real deps for createContactShareService. `raw` = the raw Blobs store (or createMemoryCasBlobs() locally). Read only on Airtable
 * and Quo. `optOutField` (env MIMA_CONTACT_SHARE_OPTOUT_FIELD): an optional Guardians checkbox field id; ticked = never shared.
 */
export function createContactShareDeps({ cfg, env = {}, client, raw, fetchImpl, now = Date.now, quoRecent, toE164, quoCache = {}, enrolledField, firstField, nameField, guardianLinks, guardiansTable, guardianFields, studentsTable, placeholderId }) {
  const blobs = createContactShareBlobs(raw, { now });
  const optOutField = FLD.test(String(env.MIMA_CONTACT_SHARE_OPTOUT_FIELD ?? '').trim()) ? String(env.MIMA_CONTACT_SHARE_OPTOUT_FIELD).trim() : null;
  const studentCache = { at: 0, value: null };
  async function listStudents() {
    if (studentCache.value && now() - studentCache.at < 60_000) return studentCache.value;
    const { records, complete } = await client.contactShareStudents({ studentsTable, fields: [nameField, firstField, enrolledField] });
    const value = { complete: complete === true, students: records.map((r) => ({
      studentId: r.id,
      firstName: firstWord(r.fields?.[firstField] || r.fields?.[nameField]),
      photoRef: null,
      currentlyEnrolled: isEnrolledValue(r.fields?.[enrolledField]), // the shared enrolled? check (Gabe 30 Nov)
      placeholder: r.id === placeholderId,
    })) };
    Object.assign(studentCache, { at: now(), value });
    return value;
  }
  async function guardiansForStudent(studentId) {
    if (!REC.test(String(studentId))) return [];
    const rows = await client.contactShareGuardians(studentId, { guardianLinks, guardiansTable, studentsTable, fields: { ...guardianFields, optOut: optOutField } });
    return rows.map((g) => ({ guardianId: g.id, slot: g.slot, name: g.name || null, phone: g.phone || null, email: g.email || null, optedOut: g.optedOut === true }));
  }
  /** The family picks guardians by slot ("guardian-1".."guardian-3", as Student details shows them): map to Guardian record ids. */
  async function resolveGuardianIds(studentId, ids) {
    const offering = await guardiansForStudent(studentId);
    return ids.map((id) => offering.find((g) => g.slot === id || g.guardianId === id)?.guardianId ?? id);
  }
  async function enqueueDrafts(requestId, drafts) {
    for (const d of drafts) await blobs.insertIfAbsent(`${DRAFT_PREFIX}${d.id}`, { ...d, requestId, queuedAt: new Date(now()).toISOString() });
  }
  async function listDrafts() {
    const out = [];
    for (const key of await blobs.list(DRAFT_PREFIX)) {
      const id = key.slice(DRAFT_PREFIX.length);
      if (await blobs.get(`${CLAIM_PREFIX}${id}`)) continue;
      const d = await blobs.get(key);
      if (d) out.push(d);
    }
    return out.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0) || String(a.id).localeCompare(String(b.id)));
  }
  /** One iPad takes a draft into its review queue (write-once), so two iPads never both hold it. */
  async function claimDraft(id, actor) {
    if (!(await blobs.get(`${DRAFT_PREFIX}${id}`))) return null;
    const won = await blobs.insertIfAbsent(`${CLAIM_PREFIX}${id}`, { actor, at: new Date(now()).toISOString() });
    return won ? await blobs.get(`${DRAFT_PREFIX}${id}`) : null;
  }
  async function askDrafts(request) {
    const all = (await listStudents()).students;
    const first = (sid) => all.find((s) => s.studentId === sid)?.firstName || '';
    const offering = await guardiansForStudent(request.requesterStudentId);
    const code = shareCode(request.requestId);
    const drafts = [];
    for (const gid of request.selectedGuardianIds) {
      const g = offering.find((x) => x.guardianId === gid);
      const phone = normalizePhone(g?.phone ?? '');
      if (!g || phone.status !== 'Valid' || g.optedOut) continue;
      drafts.push({ id: `csask_${request.requestId}_${gid}`, kind: 'parent-note', rowId: request.requesterStudentId, studentId: request.requesterStudentId,
        studentName: first(request.requesterStudentId), classLabel: '', date: hstDate(Date.parse(request.createdAt)),
        guardianName: g.name, guardianPhone: phone.phone, text: consentAskText({ guardianName: g.name, studentFirst: first(request.requesterStudentId), friendFirsts: request.friendStudentIds.map(first).filter(Boolean), code }),
        prevText: null, status: 'proposed', createdAt: Date.parse(request.createdAt),
        note: `Contact share: consent request (code ${code}). Read it, then send it yourself. The app sends nothing. Their reply SHARE ${code} is read from Quo.` });
    }
    return drafts;
  }
  async function readGuardianDecision(request) {
    if (!cfg?.sms || typeof quoRecent !== 'function') return null;
    const offering = await guardiansForStudent(request.requesterStudentId);
    const code = shareCode(request.requestId);
    const pending = (request.guardianApprovals || []).filter((a) => a.status === 'pending').map((a) => a.guardianId);
    const phoneOf = (gid) => {
      const g = offering.find((x) => x.guardianId === gid);
      const p = normalizePhone(g?.phone ?? '');
      return p.status === 'Valid' ? (toE164 ? toE164(p.phone) : p.phone) : null;
    };
    const selectedPhones = request.selectedGuardianIds.map(phoneOf);
    for (const gid of pending) {
      const phone = phoneOf(gid);
      if (!phone || selectedPhones.filter((p) => p === phone).length !== 1) continue; // shared phone: can't tell who answered
      const got = await quoRecent(cfg.sms, phone, request.createdAt, fetchImpl, quoCache);
      if (!got?.ok) continue;
      const msgs = [...got.messages].filter((m) => m.createdAt).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
      const ask = msgs.find((m) => m.direction === 'outgoing' && m.text.includes(`SHARE ${code}`));
      if (!ask) continue; // the consent ask has not gone out yet: nothing to read
      const decisions = new Set(msgs.filter((m) => m.direction === 'incoming' && m.createdAt > ask.createdAt)
        .map((m) => classifyShareReply(m.text, code)).filter(Boolean));
      if (decisions.size !== 1) continue; // none, or both SHARE and NO: a person looks
      return { requestId: request.requestId, guardianId: gid, decision: [...decisions][0] };
    }
    return null;
  }
  return {
    env, baseId: cfg.baseId, now,
    store: { get: (k) => blobs.get(k), set: (k, v) => blobs.set(k, v) },
    withLock: (k, run) => blobs.withLock(k, run),
    listStudents, guardiansForStudent, resolveGuardianIds, enqueueDrafts, askDrafts, readGuardianDecision, listDrafts, claimDraft,
  };
}
