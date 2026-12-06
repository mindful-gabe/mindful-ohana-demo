import { randomBytes, createHash } from 'node:crypto';

export const OFFICE_INBOX_STORE = 'mima-office-inbox';
export const OFFICE_INBOX_STORE_OPTIONS = Object.freeze({ name: OFFICE_INBOX_STORE, consistency: 'strong' });
const alphabet = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function inboxId(ms = Date.now()) {
  let time = BigInt(ms), suffix = BigInt(`0x${randomBytes(10).toString('hex')}`), out = '';
  for (let i = 0; i < 16; i++) { out = alphabet[Number(suffix & 31n)] + out; suffix >>= 5n; }
  for (let i = 0; i < 10; i++) { out = alphabet[Number(time & 31n)] + out; time >>= 5n; }
  return out;
}
export class InboxError extends Error {
  constructor(code, status = 400) { super(code); this.code = code; this.status = status; }
}
function linkIdFor(entryId, index) {
  let bits = BigInt(`0x${createHash('sha256').update(`${entryId}:${index}`).digest('hex').slice(0, 20)}`), suffix = '';
  for (let i = 0; i < 16; i++) { suffix = alphabet[Number(bits & 31n)] + suffix; bits >>= 5n; }
  return entryId.slice(0, 10) + suffix;
}
const copy = (v) => v == null ? null : JSON.parse(JSON.stringify(v));

/** Inject a raw strong-consistency Blobs store. Never use the auth store's JSON wrapper here.
 * getWithMetadata enables cross-instance CAS. Without it, the read/compare/write fallback
 * serializes this repository instance only; it cannot promise distributed transactions.
 */
export function createOfficeInboxStore(store, { now = Date.now, baseId = null } = {}) {
  const queues = new Map();
  const iso = () => new Date(now()).toISOString();
  const get = (key) => store.get(key, { type: 'json' });
  const set = (key, value, options = {}) => store.setJSON
    ? store.setJSON(key, value, options) : store.set(key, JSON.stringify(value), options);
  async function serial(key, work) {
    const prior = queues.get(key) || Promise.resolve();
    const job = prior.catch(() => {}).then(work);
    queues.set(key, job);
    try { return await job; } finally { if (queues.get(key) === job) queues.delete(key); }
  }
  async function rows(prefix) {
    const result = [];
    let cursor;
    do {
      const page = await store.list({ prefix, ...(cursor ? { cursor } : {}) });
      for (const blob of page.blobs || []) { const value = await get(blob.key); if (value) result.push(value); }
      cursor = page.cursor;
    } while (cursor);
    return result;
  }
  // All conditional writes and optimistic retries live here, including write-once blobs.
  async function change(key, transform, once = false) {
    return serial(key, async () => {
      for (let attempt = 0; attempt < 8; attempt++) {
        const meta = store.getWithMetadata ? await store.getWithMetadata(key, { type: 'json' }) : null;
        const before = store.getWithMetadata ? meta?.data ?? null : await get(key);
        if (once && before) return before;
        const next = await transform(copy(before));
        if (next == null) return before;
        const options = before && meta?.etag ? { onlyIfMatch: meta.etag } : !before ? { onlyIfNew: true } : {};
        if (!store.getWithMetadata && JSON.stringify(await get(key)) !== JSON.stringify(before)) continue;
        try {
          const result = await set(key, next, options);
          if (result?.modified === false) continue;
          if (!store.getWithMetadata && JSON.stringify(await get(key)) !== JSON.stringify(next)) continue;
          return next;
        } catch (error) {
          if (error?.status === 412 || error?.statusCode === 412) continue;
          throw error;
        }
      }
      throw new InboxError('write_conflict', 409);
    });
  }
  async function indexRebuild() {
    // Advisory cache only. Canonical list reads always scan row blobs.
    await change('index:threads', async () => (await rows('thread:')).filter((t) => !t.hidden));
  }
  async function auditInsert(actor, action, target, before, after) {
    const at = iso(), id = inboxId(now());
    return change(`audit:${at.slice(0, 10)}:${id}`, () => ({ id, at, actor, action, target, before, after }), true);
  }
  async function threadsEnsureTeam() {
    const at = iso();
    const team = await change('thread:team', () => ({ id: 'team', kind: 'team', title: 'Renee ↔ Gabe', pinned: true,
      status: 'open', source: 'app', createdAt: at, createdBy: 'system', lastEntryAt: at, hidden: false }), true);
    const id = '00000000000000000000000000';
    await change(`entry:team:${id}`, () => ({ id, threadId: 'team', author: 'system', kind: 'system', channel: 'app',
      body: 'Team communication history', createdAt: team.createdAt, occurredAt: team.createdAt,
      idempotencyKey: 'team-welcome', hidden: false }), true);
    await change(`audit:${team.createdAt.slice(0, 10)}:${id}`, () => ({ id, at: team.createdAt, actor: 'system',
      action: 'team.initialize', target: 'team', before: null, after: { thread: team, entryId: id } }), true);
    return team;
  }
  async function entriesList(threadId) {
    const all = await rows(`entry:${threadId}:`);
    const replaced = new Set(all.map((e) => e.supersedesId).filter(Boolean));
    return all.filter((e) => !replaced.has(e.id) && !e.hidden)
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt) || a.id.localeCompare(b.id));
  }
  async function threadsGet(id) {
    if (id === 'team') await threadsEnsureTeam();
    const thread = await get(`thread:${id}`);
    if (!thread || thread.hidden) throw new InboxError('not_found', 404);
    return thread;
  }
  async function threadsList(reader) {
    await threadsEnsureTeam();
    const reads = reader ? await get(`reads:${reader}`) || {} : {};
    const list = [];
    for (const raw of await rows('thread:')) {
      if (raw.hidden) continue;
      const entries = await entriesList(raw.id);
      const last = entries.reduce((best, e) => e.createdAt > (best?.createdAt || '') || (e.createdAt === best?.createdAt && e.id > best.id) ? e : best, null);
      list.push({ ...raw, lastEntryAt: last?.createdAt || raw.lastEntryAt,
        preview: last?.body.slice(0, 140) || '', lastAuthor: last?.author, onBehalfOf: last?.onBehalfOf,
        unread: entries.some((e) => e.author !== reader && e.author !== 'system' && (e.createdAt > (typeof reads[raw.id] === 'string' ? reads[raw.id] : reads[raw.id]?.at || '') ||
          (e.createdAt === reads[raw.id]?.at && !reads[raw.id].seenIds.includes(e.id)))),
        draftCount: entries.filter((e) => (e.kind === 'draft' || e.draftReply) && !e.approvedAt).length });
    }
    const rank = { critical: 0, today: 1, week: 2, later: 3 };
    list.sort((a, b) => Number(b.pinned) - Number(a.pinned) ||
      (rank[a.urgency] ?? 3) - (rank[b.urgency] ?? 3) || (a.actionDue || '9999').localeCompare(b.actionDue || '9999') || b.lastEntryAt.localeCompare(a.lastEntryAt));
    return list;
  }
  async function threadsInsert(data, actor, id = inboxId(now())) {
    if (id === 'team') throw new InboxError('reserved_thread_id');
    if (data.contactId && !await get(`contact:${data.contactId}`)) throw new InboxError('contact_not_found', 404);
    const at = iso();
    const row = await change(`thread:${id}`, () => ({ ...data, id, kind: 'item', pinned: false, hidden: false,
      status: 'open', source: actor.startsWith('bot:') ? 'bot' : 'app', createdBy: actor, createdAt: at, lastEntryAt: at }), true);
    await indexRebuild();
    await auditInsert(actor, 'thread.create', id, null, row);
    return row;
  }
  async function threadsUpdate(id, patch, actor) {
    await threadsGet(id);
    let previous;
    const updateId = inboxId(now()), updatedAt = iso();
    const row = await change(`thread:${id}`, (before) => {
      previous = before;
      if (id === 'team' && (patch.hidden || patch.status === 'done')) throw new InboxError('team_is_pinned');
      return { ...before, ...patch, id, kind: before.kind, pinned: id === 'team', updateId, updatedAt };
    });
    await indexRebuild();
    await auditInsert(actor, 'thread.update', id, previous, row);
    return row;
  }
  async function entriesInsert(threadId, data, actor, id = inboxId(now())) {
    await threadsGet(threadId);
    if (data.supersedesId) {
      const previous = await get(`entry:${threadId}:${data.supersedesId}`);
      if (!previous) throw new InboxError('entry_not_found', 404);
      // One successor per revision prevents divergent approval/hide histories.
      await change(`revision:${data.supersedesId}`, (claim) => {
        if (claim && claim.id !== id) throw new InboxError('entry_changed', 409);
        return { id };
      });
    }
    const { links = [], ...fields } = data;
    const at = iso();
    const row = await change(`entry:${threadId}:${id}`, () => ({ ...fields, id, threadId, author: actor,
      occurredAt: fields.occurredAt || at, createdAt: at, hidden: !!fields.hidden }), true);
    for (let i = 0; i < links.length; i++) {
      const linkId = linkIdFor(id, i);
      await change(`link:${linkId}`, () => ({ ...links[i], id: linkId, entryId: id, threadId }), true);
    }
    await change(`thread:${threadId}`, (before) => ({ ...before, lastEntryAt: row.createdAt > before.lastEntryAt ? row.createdAt : before.lastEntryAt }));
    await indexRebuild();
    await auditInsert(actor, 'entry.append', id, null, row);
    return row;
  }
  async function entriesGet(threadId, entryId) {
    const entry = await get(`entry:${threadId}:${entryId}`);
    if (!entry) throw new InboxError('entry_not_found', 404);
    return entry;
  }
  async function entriesRevise(threadId, entryId, patch, actor, key, revisionId = inboxId(now())) {
    const existing = await get(`entry:${threadId}:${revisionId}`);
    const original = existing ? await entriesGet(threadId, entryId) : (await entriesList(threadId)).find((e) => e.id === entryId);
    if (!original) throw new InboxError('entry_not_found', 404);
    const links = (await rows('link:')).filter((l) => l.entryId === entryId);
    return entriesInsert(threadId, { ...original, ...patch, links, supersedesId: entryId, idempotencyKey: key }, actor, revisionId);
  }
  async function threadsDetail(id, since) {
    const thread = await threadsGet(id);
    const entries = (await entriesList(id)).filter((e) => !since || e.createdAt >= since);
    const ids = new Set(entries.map((e) => e.id));
    return { thread, entries, links: (await rows('link:')).filter((l) => l.threadId === id && (!l.entryId || ids.has(l.entryId))),
      contact: thread.contactId ? await get(`contact:${thread.contactId}`) : null };
  }
  async function contactsInsert(data, actor, id = inboxId(now())) {
    const row = await change(`contact:${id}`, () => ({ ...data, id, createdAt: iso() }), true);
    await auditInsert(actor, 'contact.create', id, null, row);
    return row;
  }
  async function contactsList(q = '') {
    const query = q.toLowerCase().trim();
    return (await rows('contact:')).filter((c) => [c.name, c.phone, c.email, c.students, ...(c.airtableStudentIds || [])].join(' ').toLowerCase().includes(query))
      .sort((a, b) => a.name.localeCompare(b.name));
  }
  async function readsUpsert(threadId, reader) {
    await threadsGet(threadId);
    const at = iso(), seenIds = (await entriesList(threadId)).map((e) => e.id);
    await change(`reads:${reader}`, (before) => {
      const prior = before?.[threadId];
      if (prior?.at > at || (typeof prior === 'string' && prior > at)) return before;
      return { ...before, [threadId]: { at, seenIds: prior?.at === at ? [...new Set([...prior.seenIds, ...seenIds])] : seenIds } };
    });
    await auditInsert(reader, 'read', threadId, null, { lastReadAt: at });
    return { threadId, reader, lastReadAt: at };
  }
  async function badgeCount(reader) {
    const threads = await threadsList(reader);
    const unread = threads.filter((t) => t.unread).length;
    const assigned = threads.filter((t) => t.status === 'open' && t.actionBy === reader).length;
    return { unread, assigned, total: unread + assigned };
  }
  async function idempotencyRun(actor, key, operation, work) {
    if (typeof key !== 'string' || !key.trim() || key.length > 200) throw new InboxError('idempotency_key_required');
    const blob = `idem:${createHash('sha256').update(`${actor}:${key}`).digest('hex')}`;
    return serial(`operation:${blob}`, async () => {
      const owner = inboxId(now());
      const claim = await change(blob, (before) => {
        if (before?.operation && before.operation !== operation) throw new InboxError('idempotency_conflict', 409);
        if (before?.result) return before;
        if (before?.until > now()) throw new InboxError('request_in_progress', 409);
        return { operation, owner, until: now() + 30000, id: before?.id || inboxId(now()) };
      });
      if (claim.result) return { ...claim.result, duplicate: true };
      const result = await work(claim.id);
      await change(blob, (before) => {
        if (before.owner !== owner) throw new InboxError('write_conflict', 409);
        return { ...before, result };
      });
      return { ...result, duplicate: false };
    });
  }
  return { threadsEnsureTeam, threadsList, threadsGet, threadsDetail, threadsInsert, threadsUpdate,
    entriesList, entriesGet, entriesInsert, entriesRevise, contactsList, contactsInsert, readsUpsert, badgeCount, auditInsert, idempotencyRun };
}
