import { createHash, timingSafeEqual } from 'node:crypto';
import { createOfficeInboxStore, InboxError } from './officeInboxStore.mjs';
import { adminPeopleList, canOpenAdmin } from './adminAccess.mjs';

const root = '/api/office-inbox';
const rec = /^rec[A-Za-z0-9]{14}$/;
const kinds = ['note', 'draft', 'log', 'text_in', 'text_out', 'email_in', 'email_out', 'call', 'payment', 'purchase', 'card_update', 'makeup', 'booking', 'rental', 'system'];
const actions = ['status', 'urgency', 'priority', 'actionNeeded', 'actionBy', 'actionDue'];
const entryFields = ['idempotencyKey', 'kind', 'channel', 'body', 'draftReply', 'onBehalfOf', 'amountCents', 'reference', 'externalUrl', 'occurredAt', 'links', 'supersedesId', 'supplementaryActions', 'textMessageId'];
export const officeInboxEnabled = (env = {}) => /^(1|true)$/i.test(String(env.MIMA_OFFICE_INBOX ?? '').trim());
export function maskInboxPhones(value) {
  return String(value).replace(/\+?\d[\d ().-]{6,}\d/g, (phone) => `***${phone.replace(/\D/g, '').slice(-4)}`);
}
const fail = (code, status = 400) => { throw new InboxError(code, status); };
function object(value) { if (!value || typeof value !== 'object' || Array.isArray(value)) fail('bad_body'); return value; }
function allow(value, keys) { object(value); if (Object.keys(value).some((key) => !keys.includes(key))) fail('unknown_field'); }
function text(value, max, required = false) {
  if (value == null && !required) return;
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) fail('bad_text');
}
function enumValue(value, list) { if (value != null && !list.includes(value)) fail('bad_value'); }
function date(value, day = false) {
  if (value == null) return;
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value)) || (day && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(value).toISOString().slice(0, 10) !== value))) fail('bad_date');
}
function httpUrl(value) { try { return ['http:', 'https:'].includes(new URL(value).protocol); } catch { return false; } }
function actionPatch(body) {
  allow(body, actions);
  enumValue(body.status, ['open', 'done']); enumValue(body.urgency, ['critical', 'today', 'week', 'later']);
  enumValue(body.priority, ['urgent', 'financial', 'normal', 'none']); enumValue(body.actionBy, ['gabe', 'renee', 'bot']);
  if ('status' in body && body.status == null) fail('bad_status');
  date(body.actionDue, true); text(body.actionNeeded, 2000);
  return body;
}
async function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers.get('content-type') || '')) fail('json_required', 415);
  if (Number(req.headers.get('content-length')) > 8192) fail('body_too_large', 413);
  const reader = req.body?.getReader();
  let size = 0, data = '';
  const decoder = new TextDecoder();
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read(); if (done) break;
        size += value.byteLength;
        if (size > 8192) { await reader.cancel(); fail('body_too_large', 413); }
        data += decoder.decode(value, { stream: true });
      }
      data += decoder.decode();
    } finally { reader.releaseLock(); }
  }
  try { return object(JSON.parse(data)); } catch (error) { if (error instanceof InboxError) throw error; fail('bad_json'); }
}
/** Fixed-window limiter, injectable through ctx.ipAllow(key, limit, windowMs).
 * Use a durable implementation when scaling across function instances. */
export function createInboxLimiter(now = Date.now) {
  const buckets = new Map();
  return (key, limit, windowMs = 60000) => {
    const at = now();
    for (const [k, b] of buckets) if (b.until <= at) buckets.delete(k);
    const bucket = buckets.get(key) || { count: 0, until: at + windowMs };
    buckets.set(key, bucket);
    return ++bucket.count <= limit;
  };
}
export function botIdentity(authorization, env) {
  const match = /^Bearer (mimabot_([a-z][a-z0-9-]{0,39})_[A-Za-z0-9_-]{43,})$/.exec(authorization || '');
  if (!match || match[1].length > 512) return null;
  const hash = createHash('sha256').update(match[1]).digest();
  let valid = false;
  for (const pair of String(env.MIMA_INBOX_BOT_KEYS || '').split(',')) {
    const parsed = /^([a-z][a-z0-9-]{0,39}):([a-fA-F0-9]{64})$/.exec(pair.trim());
    if (parsed) { const equal = timingSafeEqual(hash, Buffer.from(parsed[2], 'hex')); if (equal && parsed[1] === match[2]) valid = true; }
  }
  return valid ? `bot:${match[2]}` : null;
}

/** Session verification is injected from secure.mjs, including revocation checks.
 * This module has no send dependency and never uses an Airtable write client. */
export function createOfficeInboxRoutes(ctx) {
  const { cfg, env = {}, verifySession, notifications, resolveLink, now = Date.now } = ctx;
  const repo = ctx.repo || createOfficeInboxStore(ctx.store, { now, baseId: cfg.baseId });
  const limit = ctx.ipAllow || createInboxLimiter(now);
  // Always enforce a real daily window even if the host's legacy ipAllow has minute-only semantics.
  const localLimit = createInboxLimiter(now);
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: {
    'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...(ctx.headers || {}),
  } });
  async function human(req) {
    const bearer = /^Bearer (.+)$/.exec(req.headers.get('authorization') || '');
    const verify = async (token) => {
      if (!token || token.startsWith('mimabot_') || !verifySession) return null;
      const session = await verifySession(token);
      return session && (!ctx.isRevoked || !await ctx.isRevoked(session)) ? session : null;
    };
    const device = await verify(bearer?.[1]), coach = await verify(req.headers.get('x-coach-token')),
      reviewer = await verify(req.headers.get('x-reviewer-token'));
    // Same session rule as the Office reads (netlify/functions/admin-app.ts): a device session, a Coach-mode or Admin session,
    // and the signed-in person's own reviewer identity. v1.14.57: Office opened from Coach Mode carries a 'coach' session.
    if (device?.r !== 'device' || !['coach', 'admin'].includes(coach?.r) || reviewer?.r !== 'reviewer') fail('no_admin_session', 401);
    if (coach.s && coach.s !== reviewer.s) fail('identity_mismatch', 403);
    // Same rule as Office/Admin (server/adminAccess.mjs): MIMA_ADMIN_PEOPLE when set, else Gabe and Renee.
    if (typeof reviewer.s !== 'string' || !canOpenAdmin({ key: reviewer.s }, env)) fail('admin_only', 403);
    return reviewer.s;
  }
  async function linksValidate(links = []) {
    if (!Array.isArray(links) || links.length > 30) fail('bad_links');
    const result = [];
    for (const raw of links) {
      allow(raw, ['type', 'ref', 'studentId', 'label', 'baseId']);
      enumValue(raw.type, ['student', 'enrollment', 'guardian', 'comm_record', 'inbox_entry', 'notion', 'url']);
      text(raw.type, 30, true); text(raw.ref, 2000, true); text(raw.label, 300); text(raw.baseId, 100);
      if (raw.baseId && raw.baseId !== cfg.baseId) fail('cross_base_link');
      if (['student', 'enrollment', 'guardian'].includes(raw.type) && !rec.test(raw.ref)) fail('bad_record_id');
      if (raw.type === 'comm_record' && raw.ref.startsWith('rec') && !rec.test(raw.ref)) fail('bad_record_id');
      if (raw.type === 'enrollment' && !rec.test(raw.studentId || '')) fail('enrollment_student_required');
      if (raw.studentId != null && !rec.test(raw.studentId)) fail('bad_student_id');
      if (['url', 'notion'].includes(raw.type) && !httpUrl(raw.ref)) fail('bad_url');
      let label = raw.label || raw.ref, notFound = false;
      if (!['url', 'notion'].includes(raw.type)) {
        try {
          const resolved = resolveLink ? await resolveLink({ ...raw, baseId: cfg.baseId }) : null;
          if (resolved?.baseId && resolved.baseId !== cfg.baseId) fail('cross_base_link');
          if (resolved?.label) label = String(resolved.label).slice(0, 300); else notFound = true;
        } catch (error) { if (error instanceof InboxError) throw error; notFound = true; }
      }
      result.push({ ...raw, baseId: cfg.baseId, label, notFound });
    }
    return result;
  }
  async function entryValidate(body, isBot) {
    allow(body, entryFields);
    enumValue(body.kind, kinds); text(body.kind, 30, true); text(body.body, 8000, true);
    for (const field of ['draftReply', 'supplementaryActions']) text(body[field], 8000);
    for (const field of ['channel', 'reference', 'textMessageId', 'supersedesId']) text(body[field], 200);
    enumValue(body.onBehalfOf, ['gabe', 'renee']); date(body.occurredAt);
    if (body.amountCents != null && !Number.isSafeInteger(body.amountCents)) fail('bad_amount');
    if (body.externalUrl != null && !httpUrl(body.externalUrl)) fail('bad_url');
    // Bots may edit their own note/draft through revisions, but never overwrite a human approval/sent marker.
    if (isBot && body.supersedesId) fail('bot_revision_forbidden', 403);
    return { ...body, links: await linksValidate(body.links) };
  }
  async function notify(actor, thread, entry) {
    if (!notifications) return;
    const team = adminPeopleList(env) || ['gabe', 'renee'];
    const recipients = new Set(thread.id === 'team' && entry ? team.filter((key) => key !== actor) : []);
    if (['gabe', 'renee'].includes(thread.actionBy)) recipients.add(thread.actionBy);
    for (const key of recipients) await notifications.put(key, {
      id: `office_inbox:${entry?.id || thread.updateId || thread.id}`,
      type: 'office_inbox', text: thread.id === 'team' ? 'New message in Renee ↔ Gabe' : 'An Inbox item needs you', threadId: thread.id,
    });
  }
  return async (req, path = new URL(req.url).pathname, method = req.method.toUpperCase()) => {
    const authorization = req.headers.get('authorization') || '';
    const isBotCredential = /^Bearer\s+mimabot_/i.test(authorization);
    const belongs = path === root || path.startsWith(`${root}/`);
    if (!belongs) return isBotCredential ? json(401, { error: 'inbox_token_scope' }) : null;
    if (!officeInboxEnabled(env)) return json(404, { error: 'not_found' });
    try {
      const isBot = path === `${root}/bot` || path.startsWith(`${root}/bot/`);
      let actor;
      if (isBot) {
        actor = botIdentity(authorization, env);
        if (!actor) fail('no_bot_session', 401);
        if (!limit(`office-inbox:minute:${actor}`, 60, 60000) || !limit(`office-inbox:day:${actor}`, 600, 86400000) ||
          !localLimit(`minute:${actor}`, 60, 60000) || !localLimit(`day:${actor}`, 600, 86400000)) fail('rate_limited', 429);
      } else {
        if (isBotCredential) fail('inbox_token_scope', 401);
        actor = await human(req);
      }
      if (method === 'DELETE') return json(405, { error: 'method_not_allowed' });
      const local = path.slice((isBot ? `${root}/bot` : root).length).replace(/\/$/, '');
      const url = new URL(req.url);
      const since = url.searchParams.get('since'); if (since) date(since);
      if (local === '/status' && !isBot && method === 'GET') return json(200, { enabled: true, baseId: cfg.baseId });
      if (local === '/badge' && !isBot && method === 'GET') return json(200, await repo.badgeCount(actor));
      if ((local === '/threads' || local === '') && method === 'GET') {
        let threads = await repo.threadsList(isBot ? undefined : actor);
        for (const [param, key] of [['status', 'status'], ['kind', 'kind'], ['actionBy', 'actionBy']]) {
          const value = url.searchParams.get(param); if (value) threads = threads.filter((t) => t[key] === value || (!isBot && t.id === 'team'));
        }
        if (since) threads = threads.filter((t) => t.lastEntryAt >= since || (!isBot && t.id === 'team'));
        if (isBot) threads = threads.map(({ preview, ...thread }) => thread);
        return json(200, { threads, reader: isBot ? undefined : actor });
      }
      const match = /^\/threads\/([A-Za-z0-9_-]+)(?:\/(entries|read|hide)|\/entries\/([A-Za-z0-9_-]+)\/(approve|mark-sent|hide))?$/.exec(local);
      if (match && method === 'GET' && !match[2] && !match[3]) return json(200, await repo.threadsDetail(match[1], since));
      if (local === '/contacts' && method === 'GET') return json(200, { contacts: await repo.contactsList(url.searchParams.get('q') || '') });
      if (!['POST', 'PATCH'].includes(method)) return json(405, { error: 'method_not_allowed' });
      // Refuse prohibited bot actions before parsing a body, including unknown endpoints.
      if (isBot && (!['/threads', '/contacts'].includes(local) && !(match && !match[3] && (match[2] === 'entries' || !match[2])))) fail('bot_action_forbidden', 403);
      const body = await readJson(req);
      if (local === '/threads' && method === 'POST') {
        allow(body, ['idempotencyKey', 'title', 'contactId', ...actions, 'entry']); text(body.title, 300, true); text(body.contactId, 100);
        const patch = Object.fromEntries(actions.filter((key) => key in body).map((key) => [key, body[key]])); actionPatch(patch);
        const first = body.entry ? await entryValidate(body.entry, isBot) : null;
        const result = await repo.idempotencyRun(actor, body.idempotencyKey, 'thread.create', async (id) => {
          let thread = await repo.threadsInsert({ title: body.title, contactId: body.contactId, ...patch }, actor, id);
          if (patch.status === 'done') thread = await repo.threadsUpdate(id, { status: 'done' }, actor);
          const entry = first ? await repo.entriesInsert(id, { ...first, idempotencyKey: body.idempotencyKey }, actor, id) : null;
          await notify(actor, thread, entry); return { thread, entry };
        });
        return json(result.duplicate ? 200 : 201, result);
      }
      if (local === '/contacts' && method === 'POST') {
        allow(body, ['idempotencyKey', 'name', 'phone', 'email', 'type', 'status', 'source', 'airtableGuardianId', 'airtableStudentIds', 'sparkContactId', 'notes', 'students', 'notionPageUrl']);
        text(body.name, 300, true);
        for (const [key, value] of Object.entries(body)) if (key !== 'airtableStudentIds') text(value, key === 'notes' ? 4000 : 500);
        if (body.airtableGuardianId && !rec.test(body.airtableGuardianId)) fail('bad_record_id');
        if (body.airtableStudentIds && (!Array.isArray(body.airtableStudentIds) || body.airtableStudentIds.some((id) => !rec.test(id)))) fail('bad_record_id');
        const { idempotencyKey, ...fields } = body;
        const result = await repo.idempotencyRun(actor, idempotencyKey, 'contact.create', async (id) => ({ contact: await repo.contactsInsert(fields, actor, id) }));
        return json(result.duplicate ? 200 : 201, result);
      }
      if (match) {
        const [, id, action, entryId, entryAction] = match;
        if (method === 'PATCH' && !action && !entryId) {
          actionPatch(body);
          const before = await repo.threadsGet(id), thread = await repo.threadsUpdate(id, body, actor);
          if (thread.actionBy !== before.actionBy) await notify(actor, thread);
          return json(200, { thread });
        }
        if (method === 'POST' && action === 'entries') {
          const data = await entryValidate(body, isBot);
          const result = await repo.idempotencyRun(actor, body.idempotencyKey, `entry.append:${id}`, async (entryId) => {
            // Validate revision state inside the idempotent operation so a replay can return its saved result.
            if (data.supersedesId) {
              let persisted = null;
              try { persisted = await repo.entriesGet(id, entryId); }
              catch (error) { if (!(error instanceof InboxError) || error.status !== 404) throw error; }
              if (!persisted) {
                const previous = (await repo.entriesList(id)).find((e) => e.id === data.supersedesId);
                if (!previous || previous.approvedAt || previous.sentMarkedAt) fail('entry_changed', 409);
              }
            }
            const entry = await repo.entriesInsert(id, data, actor, entryId);
            await notify(actor, await repo.threadsGet(id), entry); return { entry };
          });
          return json(result.duplicate ? 200 : 201, result);
        }
        if (method === 'POST' && !isBot && action === 'read') { allow(body, []); return json(200, await repo.readsUpsert(id, actor)); }
        if (method === 'POST' && !isBot && action === 'hide') { allow(body, []); return json(200, { thread: await repo.threadsUpdate(id, { hidden: true }, actor) }); }
        if (method === 'POST' && !isBot && entryAction) {
          allow(body, ['idempotencyKey']);
          const result = await repo.idempotencyRun(actor, body.idempotencyKey, `entry.${entryAction}:${id}:${entryId}`, async (revisionId) => {
            const entry = await repo.entriesGet(id, entryId);
            const at = new Date(now()).toISOString();
            let patch;
            if (entryAction === 'approve') {
              if (entry.kind !== 'draft' && !entry.draftReply) fail('not_a_draft');
              patch = { approvedBy: actor, approvedAt: at };
            } else if (entryAction === 'mark-sent') {
              if (!entry.approvedAt) fail('approval_required');
              patch = { sentMarkedBy: actor, sentMarkedAt: at };
            } else patch = { hidden: true };
            return { entry: await repo.entriesRevise(id, entryId, patch, actor, body.idempotencyKey, revisionId) };
          });
          return json(200, result);
        }
      }
      return json(404, { error: 'not_found' });
    } catch (error) {
      const status = error instanceof InboxError ? error.status : 503;
      const code = error instanceof InboxError ? error.code : 'inbox_unavailable';
      // Fixed codes only: no bodies, URLs, credentials, hashes or contact details are logged.
      ctx.log?.(maskInboxPhones(`office_inbox ${status} ${code}`));
      return json(status, { error: code });
    }
  };
}
