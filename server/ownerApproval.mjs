// v1.14.16 (Gabe t372u/t373u, 21 Nov 2026; amends v1.12.4): purchase charges need GABE'S OK BY TEXT.
// Testing phase (the first ~10 charges): a parent's clear YES does NOT go to Spark. Instead the server texts Gabe's personal
// cell (server env MIMA_OWNER_APPROVAL_PHONE; never in the client, the repo or a log) from the studio Quo line with the exact
// consent text, the parent's exact reply and the proposed invoice (student, payer, item, list price, discount, total, short id).
//   - Gabe replies "YES <code>" -> the sale goes to the Spark queue as "gabe-approved" (Spark Bot invoices + charges it).
//   - Any other reply from Gabe -> the sale is HELD ("needs a person"), never charged.
//   - Spark Bot confirms the charge (POST /api/store/queue/charged, bot secret) -> the parent gets a receipt text.
//   - After AUTOCHARGE_AFTER Gabe-approved charges, a clear YES may skip Gabe's text, but ONLY with MIMA_AUTOCHARGE_ON_YES=1
//     (default off).
// Reading Gabe's reply is READ ONLY toward Quo (the same reader as the parent replies). The app itself never charges anyone.
import crypto from 'node:crypto';
import { usd2 } from './purchases.mjs';

export const OWNER_OPEN_KEY = 'owner-approvals-open-v1';
export const OWNER_COUNT_BUCKET = 'owner-approved-count-v1';
export const AUTOCHARGE_AFTER = 10;
const CODE_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L: easy to type back on a phone

/** A 4-character code, unique among the open approvals. */
export function newApprovalCode(taken = new Set(), rand = (n) => crypto.randomInt(n)) {
  for (let i = 0; i < 50; i++) {
    let c = '';
    for (let j = 0; j < 4; j++) c += CODE_CHARS[rand(CODE_CHARS.length)];
    if (!taken.has(c)) return c;
  }
  throw new Error('no_code');
}

/** MIMA_AUTOCHARGE_ON_YES: off unless exactly 1 / on / true. */
export function autochargeOnYesEnabled(env = {}) {
  return ['1', 'on', 'true'].includes(String(env.MIMA_AUTOCHARGE_ON_YES ?? '').trim().toLowerCase());
}
/** 'auto' only with the flag on AND at least AUTOCHARGE_AFTER Gabe-approved charges; otherwise 'owner'. */
export function approvalMode({ autochargeOnYes, approvedCount }) {
  return autochargeOnYes && approvedCount >= AUTOCHARGE_AFTER ? 'auto' : 'owner';
}

const q = (t) => `"${String(t ?? '').replace(/\s+/g, ' ').trim()}"`;
/** The text Gabe gets. Exact consent text + exact reply + the proposed invoice. No card data (there is none). */
export function ownerApprovalText(rec, code) {
  const lines = [
    `MiMA charge approval ${code}${rec.test ? ' (TEST)' : ''}`,
    `Student: ${rec.studentName || '?'} · Payer: ${rec.payerName || 'guardian'} (…${rec.payerPhone ? String(rec.payerPhone).slice(-4) : '????'})`,
    `Item: ${rec.item} · List ${usd2(rec.listCents)} · Discount ${usd2(rec.discountCents || 0)} · Total ${usd2(rec.totalCents)}`,
    `Sale ${code} (${rec.id}), sold ${rec.soldOn || '?'} by ${rec.byLabel || 'coach'}`,
    `Consent text sent: ${q(rec.consent?.text)}`,
    `Parent replied: ${q(rec.consent?.replyText)}`,
    `Reply YES ${code} to charge. Any other reply holds it.`,
  ];
  return lines.join('\n');
}

/** Gabe's reply -> { approve: [codes], hold: [codes], unclear: boolean }, given the open codes. */
export function classifyOwnerReply(text, openCodes) {
  const t = String(text ?? '').toUpperCase().replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const codes = [...new Set(openCodes)];
  const m = /^(?:YES|Y|OK|APPROVE|APPROVED)\s+([A-Z0-9]{4})$/.exec(t);
  if (m && codes.includes(m[1])) return { approve: [m[1]], hold: [], unclear: false };
  const mentioned = codes.filter((c) => new RegExp(`\\b${c}\\b`).test(t));
  if (mentioned.length) return { approve: [], hold: mentioned, unclear: false };
  // No code named: if only one approval is open, any reply is about that one (and is not "YES <code>") -> hold it.
  if (codes.length === 1) return { approve: [], hold: [codes[0]], unclear: false };
  return { approve: [], hold: [], unclear: true };
}

/** Receipt text for the parent after Spark Bot confirms the charge. */
export function receiptText(rec, code) {
  const first = String(rec.payerName || '').trim().split(/\s+/)[0] || 'there';
  return `Hi ${first}, thank you! We charged ${usd2(rec.totalCents)} to your card on file for ${rec.item} (${rec.studentName}). Receipt ${code}. Mahalo, Mindful Martial Arts`;
}

async function list(store, key) {
  const v = await store.get(key);
  return Array.isArray(v) ? v : [];
}
export async function approvedCount(store) {
  const n = await store.get(OWNER_COUNT_BUCKET);
  return Number.isInteger(n) ? n : Number.isInteger(n?.count) ? n.count : 0;
}

/** Mark a consented sale as waiting for Gabe (called by applyConsent's 'yes' in owner mode). Returns the updated record. */
export async function queueOwnerApproval(store, rec, { at, saleKey }) {
  const open = await list(store, OWNER_OPEN_KEY);
  const taken = new Set();
  for (const id of open) {
    const r = await store.get(saleKey(id));
    if (r?.ownerApproval?.code) taken.add(r.ownerApproval.code);
  }
  const code = newApprovalCode(taken);
  const next = { ...rec, billing: 'awaiting-owner-approval', ownerApproval: { status: 'to-send', code, queuedAt: at } };
  await store.set(saleKey(rec.id), next);
  if (!open.includes(rec.id)) await store.set(OWNER_OPEN_KEY, [...open, rec.id].slice(-500));
  return next;
}

/**
 * Send Gabe's approval text for every open sale still 'to-send'. send(to, text, requestId) -> { ok, dryRun?, error? } is the
 * studio Quo sender (it already enforces the TEST allowlist / dry run and never double-sends one requestId).
 */
export async function sendOwnerApprovals(store, { ownerPhone, send, now, saleKey, flag }) {
  const sent = [];
  for (const id of await list(store, OWNER_OPEN_KEY)) {
    const r = await store.get(saleKey(id));
    if (!r || r.ownerApproval?.status !== 'to-send') continue;
    const at = new Date(now()).toISOString();
    if (!ownerPhone) {
      const next = { ...r, billing: 'held-needs-person', ownerApproval: { ...r.ownerApproval, status: 'held', reason: 'no_owner_phone', heldAt: at } };
      await store.set(saleKey(id), next);
      await flag(next, 'owner_phone_not_set');
      await removeOwnerOpen(store, id);
      continue;
    }
    const text = ownerApprovalText(r, r.ownerApproval.code);
    const out = await send(ownerPhone, text, `owner_${id}`.slice(0, 64));
    if (out.ok) {
      await store.set(saleKey(id), { ...r, ownerApproval: { ...r.ownerApproval, status: 'waiting', textSentAt: at, text, dryRun: !!out.dryRun } });
      sent.push(id);
    } else if (out.error === 'maybe_sent') {
      const next = { ...r, billing: 'held-needs-person', ownerApproval: { ...r.ownerApproval, status: 'held', reason: 'owner_text_maybe_sent', heldAt: at } };
      await store.set(saleKey(id), next);
      await flag(next, 'owner_text_maybe_sent');
      await removeOwnerOpen(store, id);
    } else {
      // Not sent (Quo refused / texting off): stays 'to-send' and is tried again on the next check; the reason is kept.
      await store.set(saleKey(id), { ...r, ownerApproval: { ...r.ownerApproval, lastError: out.error || 'not_sent', lastTryAt: at } });
    }
  }
  return sent;
}

async function removeOwnerOpen(store, id) {
  await store.set(OWNER_OPEN_KEY, (await list(store, OWNER_OPEN_KEY)).filter((x) => x !== id));
}

/**
 * Apply Gabe's reply text to the open approvals (used by the Quo reader and the TEST simulator). Approve -> onApprove(rec);
 * hold -> onHold(rec). Returns { approved: [ids], held: [ids], unclear }.
 */
export async function applyOwnerReply(store, replyText, { replyAt, at, saleKey, onApprove, onHold }) {
  const open = [];
  for (const id of await list(store, OWNER_OPEN_KEY)) {
    const r = await store.get(saleKey(id));
    if (r?.ownerApproval?.status === 'waiting' && (!replyAt || !r.ownerApproval.textSentAt || Date.parse(replyAt) > Date.parse(r.ownerApproval.textSentAt))) open.push(r);
  }
  const res = classifyOwnerReply(replyText, open.map((r) => r.ownerApproval.code));
  const approved = [];
  const held = [];
  for (const r of open) {
    const code = r.ownerApproval.code;
    const reply = String(replyText ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
    if (res.approve.includes(code)) {
      const next = { ...r, billing: 'awaiting-spark-charge', ownerApproval: { ...r.ownerApproval, status: 'approved', replyText: reply, replyAt, decidedAt: at } };
      await store.set(saleKey(r.id), next);
      await store.set(OWNER_COUNT_BUCKET, (await approvedCount(store)) + 1);
      await removeOwnerOpen(store, r.id);
      await onApprove(next);
      approved.push(r.id);
    } else if (res.hold.includes(code)) {
      const next = { ...r, billing: 'held-needs-person', ownerApproval: { ...r.ownerApproval, status: 'held', reason: 'owner_reply_not_yes', replyText: reply, replyAt, decidedAt: at } };
      await store.set(saleKey(r.id), next);
      await removeOwnerOpen(store, r.id);
      await onHold(next);
      held.push(r.id);
    }
  }
  return { approved, held, unclear: res.unclear };
}

/**
 * Poll Quo (READ ONLY) for Gabe's replies since the oldest waiting approval text. quoRecent is the parent-reply reader.
 * Returns { checked, approved, held, quo }.
 */
export async function checkOwnerReplies(store, { sms, ownerPhone, fetchImpl, now, quoRecent, cache = {}, saleKey, onApprove, onHold }) {
  const waiting = [];
  for (const id of await list(store, OWNER_OPEN_KEY)) {
    const r = await store.get(saleKey(id));
    if (r?.ownerApproval?.status === 'waiting' && r.ownerApproval.textSentAt) waiting.push(r);
  }
  if (!waiting.length) return { checked: 0, approved: [], held: [], quo: 'idle' };
  if (!sms || !ownerPhone) return { checked: waiting.length, approved: [], held: [], quo: 'no_key' };
  const since = waiting.map((r) => r.ownerApproval.textSentAt).sort()[0];
  const got = await quoRecent(sms, ownerPhone, since, fetchImpl, cache);
  if (!got.ok) return { checked: waiting.length, approved: [], held: [], quo: 'failed' };
  const incoming = got.messages.filter((m) => m.direction === 'incoming' && m.createdAt && Date.parse(m.createdAt) > Date.parse(since)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const approved = [];
  const held = [];
  const at = new Date(now()).toISOString();
  for (const m of incoming) {
    const r = await applyOwnerReply(store, m.text, { replyAt: m.createdAt, at, saleKey, onApprove, onHold });
    approved.push(...r.approved);
    held.push(...r.held);
  }
  return { checked: waiting.length, approved, held, quo: 'checked' };
}
