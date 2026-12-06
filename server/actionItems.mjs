// Admin > Messages lists Airtable Action Items by section (Today / Upcoming / Waiting on parent / Closed today)
// and supports opening and updating individual items.
// LIVE (appDemohSDeqkOvhL) reads tblDemoBMbXPuyXAZ; TEST (appDemoQQnVtsJJwI) reads "Action Items v2 (LIVE schema)"
// tblDemotgRVEbhXac (field maps: server/studios/mima.actionItems.mjs). Select choices by name.
// Writes happen only with MIMA_ACTION_ITEMS_WRITES
// exactly "1", on the site's own base + table (TEST profile -> TEST base/table; LIVE profile -> LIVE base/table; never crossed).
// Redraft writes stay TEST only. Send also needs MIMA_ACTION_ITEMS_SEND_ALLOWLIST: every guardian the reply would go to must be on
// it (unset = Send blocked on every site). Allowlisted PATCH bodies only, typecast off, one record, re-read first. The app NEVER
// texts anyone and never calls a webhook: "Send" and "Action" only set field values; Airtable's own automations act on them. Never written: Title, When due, lookups, AI chat log, Proposed SMS message, Proposed actions, Quo message ID,
// Sent at, Action report, Drafted by, OLD fields. Never creates or deletes records.

import { ACTION_ITEMS_LIVE, ACTION_ITEMS_TEST, DETAIL_FIELD_KEYS, LIST_FIELD_KEYS } from './studios/mima.actionItems.mjs';
import { quoRecent as quoRecentDefault, redactContact } from './absence.mjs';
// The app and the Airtable send script share resolveRecipients.
import { MAX_STUDENTS, SEND_NOW, SEND_NOW_NAMES, SEND_NOW_OLD, resolveRecipients, smsE164 as sendE164 } from '../airtable/automations/actionItemsSendSmsCore.mjs';

export { ACTION_ITEMS_LIVE, ACTION_ITEMS_TEST };

export const actionItemsSchemaFor = (profile) => (profile === 'production' ? ACTION_ITEMS_LIVE : ACTION_ITEMS_TEST);
export const ACTION_ITEM_TABLES = Object.freeze([ACTION_ITEMS_LIVE.table, ACTION_ITEMS_TEST.table]);
export const listFieldIds = (schema) => LIST_FIELD_KEYS.map((k) => schema.fields[k]).filter(Boolean);
export const detailFieldIds = (schema) => DETAIL_FIELD_KEYS.map((k) => schema.fields[k]).filter(Boolean);

/** Admin > Messages reads Action Items: TEST on (unless =0 or MIMA_FLAG_DEFAULTS=0), LIVE only with MIMA_ACTION_ITEMS=1. */
export function actionItemsEnabled(env = {}, profile = 'test') {
  const v = String(env.MIMA_ACTION_ITEMS ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}
/** The writes flag. OFF on every site unless exactly "1" (no aliases, no spaces). Then only the site's own base (writesAllowedFor). */
export const actionItemsWritesEnabled = (env = {}) => String(env.MIMA_ACTION_ITEMS_WRITES ?? '') === '1';

/**
 * MIMA_ACTION_ITEMS_SEND_ALLOWLIST: comma-separated numbers, normalized with the SAME strict rule the Airtable send script uses
 * (smsE164 from its core: a valid US number). Entries that fail it are dropped ("OPEN" = no numbers). DSB review L3: the app's
 * list mode used to be laxer (any area code, international), so a listed number could pass here and then fail in Airtable.
 */
export function actionItemsSendAllowlist(env = {}) {
  return new Set(String(env.MIMA_ACTION_ITEMS_SEND_ALLOWLIST ?? '').split(',').map(sendE164).filter(Boolean));
}
/**
 * Job A: MIMA_ACTION_ITEMS_SEND_ALLOWLIST = exactly "OPEN" means every guardian with a VALID number may be sent to, on the LIVE
 * (production) profile ONLY. On TEST (or any other profile) "OPEN" counts as unset: Send blocked. Unset stays blocked everywhere.
 */
export function actionItemsSendOpen(env = {}, profile) {
  return profile === 'production' && String(env.MIMA_ACTION_ITEMS_SEND_ALLOWLIST ?? '') === 'OPEN';
}
/** For flag views: mode 'open' | 'list' | 'unset', set = not unset, and how many valid numbers. Never the numbers themselves. */
export function sendAllowlistSummary(env = {}, profile) {
  if (actionItemsSendOpen(env, profile)) return { mode: 'open', set: true, count: 0 };
  const count = actionItemsSendAllowlist(env).size;
  return { mode: count > 0 ? 'list' : 'unset', set: count > 0, count };
}
/**
 * Who a Send would reach, with the SAME rule as the Airtable send script (resolveRecipients from its core): the reads come from
 * client.guardianSlotsForSend (by slot, no cap, fail-closed), then the shared rule dedupes by guardian id, then by number.
 * -> { ok: true, recipients: [{ id, slots, phone }] } | { ok: false, reason }. Exported for the app/script parity test.
 */
export async function resolveSendRecipients(client, studentIds, recipient) {
  const sids = Array.isArray(studentIds) ? studentIds : [];
  const slots = recipient === 'Guardian 1' ? [1] : recipient === 'Guardian 2' ? [2] : recipient === 'Both' ? [1, 2] : null;
  if (!slots) return { ok: false, reason: 'bad_recipient' };
  const data = { students: [], guardians: {} };
  if (sids.length && sids.length <= MAX_STUDENTS) {
    if (typeof client?.guardianSlotsForSend !== 'function') return { ok: false, reason: 'unresolved' };
    for (const sid of sids) {
      let rows;
      try {
        rows = await client.guardianSlotsForSend(sid, slots);
      } catch {
        rows = null;
      }
      if (!Array.isArray(rows)) { data.students.push({ id: sid, ok: false }); break; }
      data.students.push({ id: sid, ok: true, g1: rows.filter((x) => x.slot === 1).map((x) => x.id), g2: rows.filter((x) => x.slot === 2).map((x) => x.id) });
      for (const x of rows) data.guardians[x.id] = { ok: true, phone: typeof x.phone === 'string' ? x.phone : null };
    }
  } else data.students = sids.map((id) => ({ id, ok: true, g1: [], g2: [] }));
  return resolveRecipients(data, recipient);
}
export const SEND_NOT_SET_UP = "Sending isn't set up for any family on this site yet. Nothing was changed.";
export const SEND_NOT_ALLOWED = "Sending to this family isn't allowed yet. Nothing was changed.";

/**
 * v1.14.69: Quo text history in the item detail + Open in Quo filled in with the parent's number.
 * READ ONLY (Quo GET /v1/phone-numbers and GET /v1/messages; never a send). MIMA_ACTION_ITEMS_QUO: on only when exactly "1" AND on
 * the TEST profile; always off on LIVE (a separate, reviewed change). Needs the site's QUO_API_KEY + QUO_FROM_NUMBER.
 */
export function actionItemsQuoEnabled(env = {}, profile = 'test') {
  return profile === 'test' && String(env.MIMA_ACTION_ITEMS_QUO ?? '').trim() === '1';
}
export const QUO_HISTORY_DAYS = 30;
export const QUO_HISTORY_MAX = 10;
/** Which guardian(s) a reply goes to (Proposed recipient; none chosen = Guardian 1). */
export function recipientGuardians(guardians, recipient) {
  const g1 = guardians.find((g) => g.primary) ?? guardians[0] ?? null;
  const g2 = guardians.find((g) => g !== g1) ?? null;
  if (recipient === 'Guardian 2') return [g2].filter(Boolean);
  if (recipient === 'Both') return [g1, g2].filter(Boolean);
  return [g1].filter(Boolean);
}

/**
 * Writes require the flag "1" and the site’s own base, schema and table.
 * TEST profile -> TEST base + TEST table; LIVE (production) profile -> LIVE base + LIVE table. Any mix is refused.
 */
export function writesAllowedFor(cfg, schema) {
  if (cfg?.actionItemsWrites !== true || !schema || schema.writable !== true) return false;
  if (cfg.profile === 'test') return cfg.baseId === ACTION_ITEMS_TEST.baseId && schema === ACTION_ITEMS_TEST && schema.table === ACTION_ITEMS_TEST.table;
  if (cfg.profile === 'production') return cfg.baseId === ACTION_ITEMS_LIVE.baseId && schema === ACTION_ITEMS_LIVE && schema.table === ACTION_ITEMS_LIVE.table;
  return false;
}
/** Redraft writes (asking the bot for a redraft, and the redraft result) stay TEST only, as before. */
export function redraftWritesAllowed(cfg, schema) {
  return writesAllowedFor(cfg, schema) && cfg.profile === 'test';
}

export const RECIPIENTS = Object.freeze(['Guardian 1', 'Guardian 2', 'Both']);
/** The send value the app writes FIRST: "Send Now" (after step A1's rename); "Yes, send now" is the fallback while the base has only that. */
export const SEND_VALUE = SEND_NOW;
/** Both names are accepted as the Send request (old and new option names, design section 3 / Job A item 2). */
export const SEND_VALUES = SEND_NOW_NAMES;
const SEND_WRITE_ORDER = Object.freeze([SEND_NOW, SEND_NOW_OLD]);
/** Airtable's answer when a single-select value names a choice the field doesn't have (typecast off). */
const choiceMissing = (e) => e?.upstreamStatus === 422 && /INVALID_MULTIPLE_CHOICE/.test(String(e?.message || ''));
export const ACT_VALUE = 'Yes, complete the actions at left';
export const REOPEN_STATUSES = Object.freeze(['Open', 'Waiting on parent']);
export const RESPONSE_MAX = 2000;
/** v1.14.93: a redrafted reply (an SMS) and the AI chat log's Airtable long-text limit. */
export const REDRAFT_REPLY_MAX = 1600;
/** v1.14.101 (Gabe 28 Nov: "a redraft also replaces Proposed actions"): the redrafted actions' limit. */
export const REDRAFT_ACTIONS_MAX = 2000;
export const AI_LOG_MAX = 100_000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

/**
 * the ONLY PATCH bodies the app may send to an Action Items table. Returns the kind, or null (refused).
 *   save {Add response} · redraft {Add response?, Submit response: true} · send {Proposed recipient, Send SMS message?: "Yes, send now"}
 *   act {Should bots act?: "Yes, complete the actions at left"} · close {Status: Closed, Closed at: ISO} · reopen {Status: Open|Waiting, Closed at: null}
 */
export function actionItemWriteKind(body, schema) {
  if (!body || body.typecast !== false || !body.fields || typeof body.fields !== 'object') return null;
  if (Object.keys(body).some((k) => k !== 'fields' && k !== 'typecast')) return null;
  const F = schema.fields;
  const f = body.fields;
  const keys = Object.keys(f).sort();
  const same = (want) => want.length === keys.length && [...want].sort().every((k, i) => k === keys[i]);
  const okText = (v) => typeof v === 'string' && v.length <= RESPONSE_MAX;
  if (same([F.addResponse]) && okText(f[F.addResponse])) return 'save';
  if (f[F.submitResponse] === true && (same([F.submitResponse]) || (same([F.addResponse, F.submitResponse]) && okText(f[F.addResponse])))) return 'redraft';
  if (same([F.proposedRecipient, F.sendSms]) && RECIPIENTS.includes(f[F.proposedRecipient]) && SEND_VALUES.includes(f[F.sendSms])) return 'send';
  if (same([F.shouldAct]) && f[F.shouldAct] === ACT_VALUE) return 'act';
  if (same([F.status, F.closedAt]) && f[F.status] === schema.closedValue && typeof f[F.closedAt] === 'string' && ISO_RE.test(f[F.closedAt])) return 'close';
  if (same([F.status, F.closedAt]) && REOPEN_STATUSES.includes(f[F.status]) && f[F.closedAt] === null) return 'reopen';
  // v1.14.93 (MIMA_ACTION_ITEMS_REDRAFT): the redraft itself. The new reply replaces Proposed SMS message, the old one is appended to
  // the AI chat log, Submit response goes back to false. v1.14.101 (Gabe 28 Nov): the same for Proposed actions. Only these fields:
  // Submit response false + the new reply and/or the new actions (at least one) + the AI chat log (absent when nothing old was kept);
  // the Airtable client also requires the flag for it.
  const okReply = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= REDRAFT_REPLY_MAX;
  const okActions = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= REDRAFT_ACTIONS_MAX;
  const okLog = (v) => typeof v === 'string' && v.length <= AI_LOG_MAX;
  const allowed = new Set([F.submitResponse, F.proposedSms, F.proposedActions, F.aiLog]);
  if (f[F.submitResponse] === false && keys.every((k) => allowed.has(k)) && (F.proposedSms in f || F.proposedActions in f)
    && (!(F.proposedSms in f) || okReply(f[F.proposedSms])) && (!(F.proposedActions in f) || okActions(f[F.proposedActions]))
    && (!(F.aiLog in f) || okLog(f[F.aiLog]))) return 'redraft-result';
  return null;
}

/**
 * v1.14.93 (MIMA_ACTION_ITEMS_REDRAFT: TEST on, LIVE off). Gabe 26 Nov 3:57 PM: "Yes, replace the reply and keep the old one in the AI
 * log". An explicit value wins (1/on/true, 0/off/false); unset = on for the TEST profile only. Writes still need writesAllowedFor (TEST
 * base + table + MIMA_ACTION_ITEMS_WRITES=1): LIVE refuses every write whatever this says.
 */
export function actionItemsRedraftEnabled(env = {}, profile = env.AIRTABLE_PROFILE) {
  const v = String(env.MIMA_ACTION_ITEMS_REDRAFT ?? '').trim();
  if (/^(0|off|false)$/i.test(v)) return false;
  if (/^(1|on|true)$/i.test(v)) return true;
  return profile === 'test' && !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}

/** "[Nov 26, 2026 4:05 PM HST] Previous suggested reply (replaced by redraft): <old text>" */
export function redraftLogEntry(oldReply, nowMs, by = '', what = 'suggested reply') {
  const d = new Date(nowMs - 10 * 3600_000);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const h = d.getUTCHours();
  const when = `${months[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()} ${((h + 11) % 12) + 1}:${String(d.getUTCMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'} HST`;
  return `[${when}] Previous ${what} (replaced by redraft${by ? `, ${by}` : ''}): ${String(oldReply).trim()}`;
}

/**
 * The fields of one redraft: Proposed SMS message = the new reply; AI chat log = the old log + the old reply as a new entry at the
 * bottom (only when there was an old reply; the oldest lines drop off if the log would pass Airtable's limit); Submit response = false.
 */
export function redraftResultFields(F, current, next, nowMs, by = '') {
  // `next` is the new reply (string, v1.14.93) or { reply?, actions? } (v1.14.101: Proposed actions are redrafted the same way)
  const want = typeof next === 'string' || next == null ? { reply: next } : next;
  const fields = { [F.submitResponse]: false };
  const entries = [];
  for (const [key, field, what] of [['reply', F.proposedSms, 'suggested reply'], ['actions', F.proposedActions, 'proposed actions']]) {
    if (want[key] === undefined || want[key] === null) continue;
    const value = String(want[key]).trim();
    const old = String((key === 'reply' ? current?.proposedSms : current?.proposedActions) ?? '').trim();
    fields[field] = value;
    if (old && old !== value) entries.push(redraftLogEntry(old, nowMs, by, what));
  }
  if (entries.length) {
    let log = String(current?.aiLog ?? '').replace(/\s+$/, '');
    for (const entry of entries) log = log ? `${log}\n\n${entry}` : entry;
    if (log.length > AI_LOG_MAX) log = log.slice(log.length - AI_LOG_MAX);
    fields[F.aiLog] = log;
  }
  return fields;
}
/** v1.14.64 name, kept for callers: true for any allowlisted body. */
export const isActionItemWriteBody = (body, schema) => actionItemWriteKind(body, schema) !== null;

const text = (v) => {
  if (v == null) return '';
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return '';
  if (Array.isArray(v)) return v.map(text).filter(Boolean).join(', ');
  if (typeof v === 'object') return text(v.name ?? v.value ?? '');
  return '';
};
const isoDate = (v) => (/^\d{4}-\d{2}-\d{2}/.test(text(v)) ? text(v).slice(0, 10) : null);
const recIds = (v) => (Array.isArray(v) ? v.map((x) => (typeof x === 'object' && x ? x.id : x)).filter((x) => typeof x === 'string' && /^rec[A-Za-z0-9]{14}$/.test(x)) : []);
/** The last `max` characters (whole lines where possible), phones and emails removed. */
export function capTail(v, max) {
  const t = redactContact(text(v));
  if (t.length <= max) return t;
  const tail = t.slice(-max);
  const nl = tail.indexOf('\n');
  return `…${nl >= 0 && nl < 200 ? tail.slice(nl) : tail}`;
}

export const PRIORITY_ORDER = Object.freeze(['Critical', 'High', 'Normal', 'Low']);
/** the group order (Admin Inbox threads form their own group before Other). */
export const CATEGORY_ORDER = Object.freeze(['Absence', 'Injury', 'Concern', 'Purchase', 'Billing', 'To-do for Gabe', 'Admin Inbox', 'Other']);
export const DAY_MS = 86_400_000;

export const hstDate = (ms, tz = 'Pacific/Honolulu') => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));

/**
 * which section an item is in. Waiting on parent wins; Closed shows only within 24 h of Closed at (else hidden);
 * otherwise When due ("Upcoming" -> upcoming, anything else -> today). With no When due (formula missing) the date decides:
 * a blank or past/today date = today, a future one = upcoming.
 */
export function sectionOf({ status, whenDue, neededBy, closedAt }, nowMs, todayHst) {
  if (status === 'Waiting on parent') return 'waiting';
  if (status === 'Closed') {
    const t = closedAt ? Date.parse(closedAt) : NaN;
    return Number.isFinite(t) && nowMs - t < DAY_MS && t <= nowMs + 60_000 ? 'closed' : null;
  }
  if (whenDue === 'Upcoming') return 'upcoming';
  if (whenDue === 'Due today/overdue') return 'today';
  return neededBy && neededBy > todayHst ? 'upcoming' : 'today';
}

/** One record -> the summary row (list). No long text, no phones. */
export function actionItemOf(rec, schema, nowMs = Date.now(), todayHst = hstDate(nowMs)) {
  const f = rec?.fields || {};
  const F = schema.fields;
  const status = text(f[F.status]) || 'Open';
  const shortTitle = text(f[F.shortTitle]);
  const neededBy = isoDate(f[F.neededBy]);
  const whenDue = F.whenDue ? text(f[F.whenDue]) || null : null;
  const closedAt = status === 'Closed' ? text(f[F.closedAt]) || null : null;
  const section = sectionOf({ status, whenDue, neededBy, closedAt }, nowMs, todayHst);
  const category = text(f[F.category]);
  return {
    id: String(rec.id),
    title: shortTitle || text(f[F.title]) || 'Action item',
    detail: text(f[F.title]) !== shortTitle ? text(f[F.title]) : '',
    studentIds: recIds(f[F.student]),
    category: category && CATEGORY_ORDER.includes(category) && category !== 'Admin Inbox' ? category : 'Other',
    priority: PRIORITY_ORDER.includes(text(f[F.priority])) ? text(f[F.priority]) : 'Normal',
    neededBy,
    whenDue,
    source: text(f[F.source]) || null,
    assignedTo: null,
    draftedBy: text(f[F.draftedBy]) || null,
    status,
    created: text(f[F.created]) || null,
    closedAt,
    section,
    overdue: section === 'today' && !!neededBy && neededBy < todayHst,
    redraftRequested: f[F.submitResponse] === true,
    sendRequested: !!text(f[F.sendSms]),
    actRequested: !!text(f[F.shouldAct]),
    recipient: RECIPIENTS.includes(text(f[F.proposedRecipient])) ? text(f[F.proposedRecipient]) : null,
  };
}

/** one item's detail = the summary + the long-text fields, phones/emails removed, capped. Never a phone field. */
export function actionItemDetailOf(rec, schema, nowMs = Date.now(), todayHst = hstDate(nowMs)) {
  const f = rec?.fields || {};
  const F = schema.fields;
  return {
    ...actionItemOf(rec, schema, nowMs, todayHst),
    studentType: text(f[F.studentType]) || null,
    guardian1: text(f[F.guardian1]) || null,
    guardian2: text(f[F.guardian2]) || null,
    guardian1Log: capTail(f[F.guardian1Log], 2000),
    guardian2Log: capTail(f[F.guardian2Log], 2000),
    aiLog: capTail(f[F.aiLog], 4000),
    proposedSms: redactContact(text(f[F.proposedSms])),
    proposedActions: redactContact(text(f[F.proposedActions])),
    actionReport: capTail(f[F.actionReport], 2000),
    sentAt: text(f[F.sentAt]) || null,
    quoSent: !!text(f[F.quoMessageId]),
    // the coach's own words: shown back exactly (never redacted, so a Save never changes them)
    addResponse: typeof f[F.addResponse] === 'string' ? f[F.addResponse] : '',
    sendValue: text(f[F.sendSms]) || null,
    actValue: text(f[F.shouldAct]) || null,
  };
}

/** Group order, then most urgent first: priority, the "needed by" date (blank last), then oldest first. */
export function sortActionItems(items) {
  return [...items].sort((a, b) =>
    CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category) ||
    PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority) ||
    (a.neededBy || '9999').localeCompare(b.neededBy || '9999') ||
    (a.created || '').localeCompare(b.created || ''));
}

/** may this item be sent / acted on now? (re-read record) */
export function sendRefusal(d) {
  if (!d.proposedSms) return 'There is no suggested reply to send.';
  if (d.quoSent || d.sentAt) return 'This reply was already sent.';
  if (d.status === 'Closed') return 'This item is closed.';
  if (d.sendValue) return 'A send was already requested.';
  return null;
}
export function actRefusal(d) {
  if (!d.proposedActions) return 'There is no suggested action.';
  if (d.actValue) return 'The action was already requested.';
  if (d.status === 'Closed') return 'This item is closed.';
  return null;
}

export const ACTION_ITEMS_PATH = '/api/action-items';
export const ACTION_ITEM_ROUTE = /^\/api\/action-items\/(rec[A-Za-z0-9]{14})(?:\/(response|send|act|close|reopen|recent))?$/;
/** v1.14.64 name (tests, secure.mjs routing). */
export const ACTION_ITEM_CLOSE_PATH = ACTION_ITEM_ROUTE;

/**
 * Routes. Reads: any coach session. Writes: a coach who confirmed their own PIN (X-Reviewer-Token) AND
 * writesAllowedFor(cfg, schema) (the site's own base, flag "1"); Redraft TEST only; Send also the allowlist. 30 writes a minute per coach. A write clears the 60-second list cache.
 */
export function createActionItemsRoutes(cfg, { client, now = Date.now, log = () => {}, fetchImpl = globalThis.fetch, quoRecent = quoRecentDefault, toE164 = null, quoCache = {}, aiRedraft = null, aiRedraftActions = null }) {
  const schema = actionItemsSchemaFor(cfg.profile);
  const tz = cfg.timezone || 'Pacific/Honolulu';
  let cache = null;
  const recent = new Map(); // coach key -> write times (rate limit)
  const off = (json) => json(403, { error: 'action_items_writes_off', message: 'Changing action items from the app is off on this site.' });
  /**
   * v1.14.93: apply one redraft (from the bot route, or the app's own AI redraft in v1.14.94). TEST base only (writesAllowedFor) and
   * MIMA_ACTION_ITEMS_REDRAFT. Re-reads the record, then ONE PATCH: Proposed SMS message = the new reply, the old reply appended to
   * the AI chat log with the time, Submit response = false. Never texts anyone. -> { status, body }.
   */
  async function applyRedraft(id, next, by) {
    if (!cfg.actionItems) return { status: 404, body: { error: 'action_items_off', message: 'Action items are off on this site.' } };
    if (!writesAllowedFor(cfg, schema)) return { status: 403, body: { error: 'action_items_writes_off', message: 'Changing action items from the app is off on this site.' } };
    if (!redraftWritesAllowed(cfg, schema)) return { status: 403, body: { error: 'action_items_redraft_off', message: 'Redraft is off on this site.' } };
    if (!cfg.actionItemsRedraft) return { status: 403, body: { error: 'action_items_redraft_off', message: 'Redraft is off on this site.' } };
    // v1.14.101: a new reply and/or new actions (at least one); a string is the reply (v1.14.93 callers)
    const want = typeof next === 'string' ? { reply: next } : next && typeof next === 'object' ? next : {};
    const reply = want.reply === undefined ? undefined : typeof want.reply === 'string' ? want.reply.trim() : '';
    const actions = want.actions === undefined ? undefined : typeof want.actions === 'string' ? want.actions.trim() : '';
    if (reply === undefined && actions === undefined) return { status: 400, body: { error: 'bad_reply', message: 'Send a new reply and/or new actions.' } };
    if (reply !== undefined && (!reply || reply.length > REDRAFT_REPLY_MAX)) return { status: 400, body: { error: 'bad_reply', message: `The new reply must be 1-${REDRAFT_REPLY_MAX} characters.` } };
    if (actions !== undefined && (!actions || actions.length > REDRAFT_ACTIONS_MAX)) return { status: 400, body: { error: 'bad_actions', message: `The new actions must be 1-${REDRAFT_ACTIONS_MAX} characters.` } };
    const rec = await client.actionItemRecord(id, schema);
    if (!rec) return { status: 404, body: { error: 'not_found' } };
    const F = schema.fields;
    const f = rec.fields || {};
    if (text(f[F.status]) === schema.closedValue) return { status: 409, body: { error: 'not_allowed', message: 'This item is closed.' } };
    const fields = redraftResultFields(F, { proposedSms: text(f[F.proposedSms]), proposedActions: text(f[F.proposedActions]), aiLog: typeof f[F.aiLog] === 'string' ? f[F.aiLog] : '' },
      { ...(reply !== undefined ? { reply } : {}), ...(actions !== undefined ? { actions } : {}) }, now(), by.label);
    await client.patchActionItem(id, fields, schema);
    cache = null;
    log(`action_item redraft-result ${id} by=${by.key}`);
    const after = await client.actionItemRecord(id, schema);
    return { status: 200, body: { ok: true, id, item: after ? actionItemDetailOf(after, schema, now(), hstDate(now(), tz)) : null } };
  }
  /**
   * Who a Send would reach, BY SLOT like the LIVE Send automation (DSB H1): for every student on the item, Guardian 1 = every
   * Students.guardian_1 record, Guardian 2 = every guardian_2 record, Both = all of them (client.guardianSlotsForSend: no cap, no
   * merging across slots, fail-closed). Allowed only when the allowlist is set and EVERY picked guardian has a number on it. A read
   * failure, no student, more than 5 students, an empty slot or a missing number blocks. -> { ok } or { ok: false, reason }.
   */
  async function sendRecipientsAllowed(d, recipient) {
    const allow = cfg.actionItemsSendAllowlist instanceof Set ? cfg.actionItemsSendAllowlist : new Set();
    // OPEN: LIVE profile only (cfg.actionItemsSendOpen is computed with the profile); every recipient still needs a valid number
    const open = cfg.actionItemsSendOpen === true && cfg.profile === 'production';
    if (!open && !allow.size) return { ok: false, reason: 'allowlist_unset' };
    const res = await resolveSendRecipients(client, d.studentIds, recipient);
    if (!res.ok) return { ok: false, reason: res.reason };
    for (const x of res.recipients) {
      if (!String(x.phone ?? '').trim()) return { ok: false, reason: 'no_number' };
      // DSB review L3: the script's strict rule in BOTH modes (an invalid number is bad_number, as the script's Error - Bad Number)
      const n = sendE164(x.phone);
      if (!n) return { ok: false, reason: 'bad_number' };
      if (!open && !allow.has(n)) return { ok: false, reason: 'not_listed' };
    }
    return { ok: true };
  }
  let sendChoice = null; // the Send value this base accepted last ("Send Now" after A1, else "Yes, send now"); learned once per instance
  const route = async function route(req, url, { method, path, json, note, readBody, coachSession, reviewerSession }) {
    if (!cfg.actionItems) return json(404, { error: 'action_items_off', message: 'Action items are off on this site.' });
    const c = coachSession();
    if (!c) return note('no_coach_session', 403);
    const t = now();
    const today = hstDate(t, tz);
    if (path === ACTION_ITEMS_PATH) {
      if (method !== 'GET') return note('method', 405);
      if (url.search) return note('bad_query', 400);
      if (cache && t - cache.at < 60_000) return json(200, cache.body);
      const out = await client.actionItems(schema);
      const items = sortActionItems(out.records.map((r) => actionItemOf(r, schema, t, today)).filter((x) => x.section));
      let names = new Map();
      const ids = [...new Set(items.flatMap((x) => x.studentIds))];
      if (ids.length) {
        try {
          names = await client.actionItemStudentNames(ids);
        } catch {
          /* names are optional */
        }
      }
      for (const x of items) x.students = x.studentIds.map((id) => names.get(id)).filter(Boolean);
      const body = { items, complete: out.complete, writes: writesAllowedFor(cfg, schema), today };
      cache = { at: t, body };
      log(`200 GET ${ACTION_ITEMS_PATH} ${items.length} items`);
      return json(200, body);
    }
    const m = ACTION_ITEM_ROUTE.exec(path);
    if (!m) return note('route', 404);
    const [, id, op] = m;
    const read = async () => {
      const rec = await client.actionItemRecord(id, schema);
      if (!rec) return null;
      const d = actionItemDetailOf(rec, schema, t, today);
      const sid = d.studentIds;
      if (sid.length) {
        try {
          const names = await client.actionItemStudentNames(sid);
          d.students = sid.map((x) => names.get(x)).filter(Boolean);
        } catch {
          d.students = [];
        }
      } else d.students = [];
      // v1.14.72 (CALAHR 1.14.71, bug 4): on a base where Guardian 1/2 is a LINK (record ids), show the guardian's name, never
      // "rec…". If the names can't be read, show nothing (the screen then says "Guardian 1").
      const ids = (v) => String(v ?? '').split(/,\s*/).filter((x) => /^rec[A-Za-z0-9]{14}$/.test(x));
      const g1 = ids(d.guardian1), g2 = ids(d.guardian2);
      if (g1.length || g2.length) {
        let names = new Map();
        try {
          if (typeof client.guardianNames === 'function') {
            for (const g of await client.guardianNames([...new Set([...g1, ...g2])])) {
              const f = g?.fields || {};
              const n = [f.fldDemoGuUXsqqGPT, f.fldDemobGQEKwlEMh].filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim()).join(' ');
              if (n) names.set(g.id, n);
            }
          }
        } catch {
          names = new Map();
        }
        const named = (list, raw) => (list.length ? list.map((x) => names.get(x)).filter(Boolean).join(', ') || null : raw);
        d.guardian1 = named(g1, d.guardian1);
        d.guardian2 = named(g2, d.guardian2);
      }
      return d;
    };
    if (!op) {
      if (method !== 'GET') return note('method', 405);
      if (url.search) return note('bad_query', 400);
      const d = await read();
      if (!d) return note('not_found', 404);
      log(`200 GET /api/action-items/rec… detail`);
      return json(200, { item: d, writes: writesAllowedFor(cfg, schema) });
    }
    // ---- phase 3: Quo text history (READ ONLY) ----
    if (op === 'recent') {
      if (method !== 'GET') return note('method', 405);
      if (url.search) return note('bad_query', 400);
      if (!cfg.actionItemsQuo) return json(404, { error: 'quo_history_off', message: 'Quo history is off on this site.' });
      if (!cfg.sms || typeof toE164 !== 'function') return json(503, { error: 'quo_not_configured', message: 'Quo history needs QUO_API_KEY and QUO_FROM_NUMBER on this site.' });
      const d = await read();
      if (!d) return note('not_found', 404);
      const since = new Date(t - QUO_HISTORY_DAYS * 86_400_000).toISOString();
      const messages = [];
      const numbers = [];
      let ok = true;
      for (const sid of d.studentIds.slice(0, 2)) {
        const g = await client.guardiansOfStudent(sid).catch(() => ({ guardians: [] }));
        const guardians = (Array.isArray(g) ? g : g.guardians || []).map((x) => ({ ...x, phone: toE164(x.phone) || null }));
        for (const x of recipientGuardians(guardians, d.recipient)) if (x.phone && !numbers.some((n) => n.phone === x.phone)) numbers.push({ name: x.name, phone: x.phone });
        for (const x of guardians.slice(0, 2)) {
          if (!x.phone) continue;
          const r = await quoRecent(cfg.sms, x.phone, since, fetchImpl, quoCache);
          if (!r.ok) { ok = false; continue; }
          for (const m of r.messages) if (m.createdAt) messages.push({ guardian: x.name, direction: m.direction, text: redactContact(String(m.text || '')).slice(0, 500), at: m.createdAt });
        }
      }
      messages.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
      const out = messages.slice(0, QUO_HISTORY_MAX);
      // phones are never logged in full: count and the last 4 digits only
      log(`200 GET /api/action-items/rec…/recent n=${out.length}${ok ? '' : ' partial'} to=${numbers.map((n) => `***${n.phone.slice(-4)}`).join(',') || 'none'}`);
      return json(200, { messages: out, complete: ok, quoTo: numbers, days: QUO_HISTORY_DAYS });
    }
    // ---- writes (phase 2) ----
    if (op === 'response' ? method !== 'PATCH' : method !== 'POST') return note('method', 405);
    if (!writesAllowedFor(cfg, schema)) return off(json);
    const rev = reviewerSession ? await reviewerSession() : null;
    if (!rev?.who) return json(403, { error: 'no_reviewer_session', message: 'Confirm it is you with your own PIN first.' });
    const who = rev.who.key || rev.s;
    const times = (recent.get(who) || []).filter((x) => t - x < 60_000);
    if (times.length >= 30) return json(429, { error: 'too_many_writes', message: 'Too many changes in a minute. Wait a moment.' });
    const body = (await readBody(req, 8192)) || {};
    const F = schema.fields;
    const allowedKeys = { response: ['text', 'redraft', 'requestId'], send: ['recipient', 'requestId'], act: ['requestId'], close: ['requestId'], reopen: ['status', 'requestId'] }[op];
    if (typeof body !== 'object' || Object.keys(body).some((k) => !allowedKeys.includes(k))) return note('bad_request', 400);
    const d = await read(); // Re-read the item before writing.
    if (!d) return note('not_found', 404);
    let fields;
    if (op === 'response') {
      const textIn = typeof body.text === 'string' ? body.text : null;
      if (textIn === null || textIn.length > RESPONSE_MAX || (body.redraft !== undefined && typeof body.redraft !== 'boolean')) return note('bad_request', 400);
      if (body.redraft === true) {
        if (!redraftWritesAllowed(cfg, schema)) return json(403, { error: 'action_items_redraft_off', message: 'Redraft is off on this site.' });
        if (!textIn.trim()) return json(400, { error: 'empty_response', message: 'Add what you want changed first.' });
        if (d.status === 'Closed') return json(409, { error: 'not_allowed', message: 'This item is closed.' });
        fields = textIn === d.addResponse ? { [F.submitResponse]: true } : { [F.addResponse]: textIn, [F.submitResponse]: true };
      } else fields = { [F.addResponse]: textIn };
    } else if (op === 'send') {
      if (!RECIPIENTS.includes(body.recipient)) return note('bad_request', 400);
      const why = sendRefusal(d);
      if (why) return json(409, { error: 'not_allowed', message: why });
      // MIMA_ACTION_ITEMS_SEND_ALLOWLIST: every guardian this reply would go to must be listed, else nothing is written.
      const check = await sendRecipientsAllowed(d, body.recipient);
      if (!check.ok) {
        log(`action_item send blocked ${id} reason=${check.reason} by=${who}`); // never a number or a name
        return json(403, { error: check.reason === 'allowlist_unset' ? 'send_not_set_up' : 'send_not_allowed', message: check.reason === 'allowlist_unset' ? SEND_NOT_SET_UP : SEND_NOT_ALLOWED });
      }
      fields = { [F.proposedRecipient]: body.recipient, [F.sendSms]: sendChoice || SEND_VALUE };
    } else if (op === 'act') {
      const why = actRefusal(d);
      if (why) return json(409, { error: 'not_allowed', message: why });
      fields = { [F.shouldAct]: ACT_VALUE };
    } else if (op === 'close') {
      if (d.status === 'Closed') return json(409, { error: 'not_allowed', message: 'This item is already closed.' });
      fields = { [F.status]: schema.closedValue, [F.closedAt]: new Date(t).toISOString() };
    } else {
      if (!REOPEN_STATUSES.includes(body.status)) return note('bad_request', 400);
      if (d.status !== 'Closed') return json(409, { error: 'not_allowed', message: 'This item is not closed.' });
      fields = { [F.status]: body.status, [F.closedAt]: null };
    }
    if (op === 'send') {
      // Job A: write "Send Now" when the base has that choice, else the old "Yes, send now". Airtable refuses an unknown choice name
      // (typecast off) without changing anything, so trying the other name once is safe; the accepted name is remembered.
      const order = [fields[F.sendSms], ...SEND_WRITE_ORDER.filter((v) => v !== fields[F.sendSms])];
      for (let i = 0; i < order.length; i++) {
        try {
          await client.patchActionItem(id, { ...fields, [F.sendSms]: order[i] }, schema);
          sendChoice = order[i];
          break;
        } catch (e) {
          if (!choiceMissing(e) || i === order.length - 1) throw e;
        }
      }
    } else await client.patchActionItem(id, fields, schema);
    recent.set(who, [...times, t]);
    cache = null;
    log(`action_item ${op} ${id} by=${who}`);
    // v1.14.94 (MIMA_ACTION_ITEMS_REDRAFT): the request is saved above (Submit response = true, so the bot can still pick it up);
    // with the flag on and an AI key the app redrafts at once: the reply is rewritten following the coach's instructions and applied
    // with the same one-PATCH redraft (new reply in, old reply into the AI chat log, Submit response = false). Never texts anyone.
    if (op === 'response' && body.redraft === true && cfg.actionItemsRedraft && typeof aiRedraft === 'function') {
      const instruction = typeof body.text === 'string' && body.text.trim() ? body.text.trim() : d.addResponse;
      // v1.14.101: rewrite from the record itself, not the detail view (the view removes phones / emails, which must not be lost)
      const raw = (await client.actionItemRecord(id, schema).catch(() => null))?.fields || {};
      const base = text(raw[F.proposedSms]) || 'Write a short, warm reply to the family about this item.';
      const oldActions = text(raw[F.proposedActions]);
      // v1.14.101 (Gabe 28 Nov): Proposed actions are redrafted too, following the same instructions (only when there are some)
      const [out, outActions] = await Promise.all([
        aiRedraft(base, instruction).catch(() => null),
        oldActions && typeof aiRedraftActions === 'function' ? aiRedraftActions(oldActions, instruction).catch(() => null) : Promise.resolve(null),
      ]);
      if (out) {
        const actionsNext = outActions && outActions.length <= REDRAFT_ACTIONS_MAX ? { actions: outActions } : {};
        const r = await applyRedraft(id, { reply: out, ...actionsNext }, { key: who, label: rev.who.first || rev.who.label || who });
        if (r.status === 200) return json(200, { ok: true, id, item: r.body.item, previousStatus: d.status, redraft: 'applied',
          ...(oldActions && !actionsNext.actions ? { message: "The reply was redrafted; the suggested action wasn't changed this time." } : {}) });
      }
      const after = await read();
      return json(200, { ok: true, id, item: after, previousStatus: d.status, redraft: 'requested',
        message: out === null ? "The AI redraft didn't work this time. Your request is saved for the bot." : 'Your request is saved for the bot.' });
    }
    const after = await read();
    return json(200, { ok: true, id, item: after, previousStatus: d.status, ...(op === 'response' && body.redraft === true ? { redraft: 'requested' } : {}) });
  };
  route.applyRedraft = applyRedraft;
  return route;
}
