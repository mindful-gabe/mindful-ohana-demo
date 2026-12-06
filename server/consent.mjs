// v1.12.4 (Gabe t274u, 18 Nov 2026 7:02 PM HST): read the parent's reply to a purchase consent text, and the Spark billing queue.
// READ ONLY toward Quo (GET /v1/messages, same reader as the absence check). Nothing here sends a text or charges anything.
//   YES (short and clear) -> sale consent 'yes' ("consented, awaiting Spark charge") + one entry in the Spark billing queue.
//   NO               -> 'no' (declined).
//   anything else    -> 'needs-review' + a flag for a coach / Renee. Never processed automatically.
//   no reply in 72 h -> 'expired'.
// Spark Bot charges ONLY after Gabe approves that charge (money actions need his per-action OK); the queue is just the to-do list.
import { classifyReply, CONSENT_TTL_MS } from './purchases.mjs';
import { queueOwnerApproval } from './ownerApproval.mjs';
// v1.14.16 (Gabe t372u): a clear YES now waits for GABE'S OK BY TEXT (server/ownerApproval.mjs) before it reaches the Spark
// queue; only with MIMA_AUTOCHARGE_ON_YES=1 and 10+ Gabe-approved charges does a YES go straight to the queue ('auto').

export const SALES_OPEN_KEY = 'sales-open-v1';
export const SPARK_QUEUE_KEY = 'spark-queue-v1';
export const CONSENT_FLAGS_BUCKET = 'consent-flags-v1';
export const saleKey = (id) => `salerec:${id}`;

const snip = (t) => String(t ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);

/** Put an approved sale in the Spark queue (once). */
export async function queueSpark(store, rec, at, by, status = 'gabe-approved') {
  return pushList(store, SPARK_QUEUE_KEY, sparkEntry(rec, at, by, status));
}
/** A flag for a coach / Renee (shown in Charge replies and the bot export). */
export async function flagSale(store, rec, reason, at) {
  return pushList(store, CONSENT_FLAGS_BUCKET, { id: rec.id, at, studentName: rec.studentName, payerName: rec.payerName, payerPhoneLast4: rec.payerPhone ? String(rec.payerPhone).slice(-4) : null, item: rec.item, totalCents: rec.totalCents, replyText: rec.ownerApproval?.replyText ?? rec.consent?.replyText ?? null, reason, resolved: false, test: !!rec.test }, 1000, true);
}

async function pushList(store, key, entry, max = 1000, replaceResolved = false) {
  const cur = (await store.get(key)) || [];
  const list = Array.isArray(cur) ? cur : [];
  if (entry.id && list.some((x) => x.id === entry.id && !(replaceResolved && x.resolved))) return list;
  const next = [...list, entry].slice(-max);
  await store.set(key, next);
  return next;
}
async function removeOpen(store, id) {
  const cur = (await store.get(SALES_OPEN_KEY)) || [];
  await store.set(SALES_OPEN_KEY, (Array.isArray(cur) ? cur : []).filter((x) => x !== id));
}

/**
 * The Spark queue entry for a consented sale (no full phone number, no card data: there is none).
 * status: 'gabe-approved' (Gabe replied YES <code>) or 'auto-approved' (autocharge on). Spark Bot invoices + charges it and
 * confirms with POST /api/store/queue/charged.
 */
export function sparkEntry(rec, at, by, status = 'gabe-approved') {
  return {
    id: rec.id,
    queuedAt: at,
    status,
    approvalCode: rec.ownerApproval?.code ?? null,
    approvedAt: rec.ownerApproval?.decidedAt ?? null,
    approvalReply: rec.ownerApproval?.replyText ?? null,
    urgency: '🔴 Critical',
    studentName: rec.studentName,
    studentId: rec.studentId,
    payerName: rec.payerName,
    payerPhoneLast4: rec.payerPhone ? String(rec.payerPhone).slice(-4) : null,
    item: rec.item,
    listCents: rec.listCents,
    discountCents: rec.discountCents,
    totalCents: rec.totalCents,
    soldOn: rec.soldOn,
    recordedBy: rec.byLabel,
    consentSentAt: rec.consent?.sentAt ?? null,
    consentText: rec.consent?.text ?? null,
    replyText: rec.consent?.replyText ?? null,
    replyAt: rec.consent?.replyAt ?? null,
    decidedBy: by,
    test: !!rec.test,
    notion: null,
  };
}

/**
 * Apply ONE reply (or a person's decision) to a pending sale. decision: 'yes' | 'no' | 'other'.
 * by = 'reply' (read from Quo) or the person who decided a flagged one.
 */
export async function applyConsent(store, rec, decision, { replyText = null, replyAt = null, at, by = 'reply', mode = 'owner' }) {
  const consent = { ...(rec.consent || {}), replyText: replyText != null ? snip(replyText) : rec.consent?.replyText ?? null, replyAt: replyAt ?? rec.consent?.replyAt ?? null, decidedAt: at, decidedBy: by };
  if (decision === 'yes') {
    consent.status = 'yes';
    await removeOpen(store, rec.id);
    if (mode === 'auto') {
      const next = { ...rec, consent, billing: 'awaiting-spark-charge', ownerApproval: { status: 'auto', decidedAt: at } };
      await store.set(saleKey(rec.id), next);
      await queueSpark(store, next, at, by, 'auto-approved');
      return next;
    }
    // Testing phase: nothing goes to Spark until Gabe replies YES <code> to the approval text.
    return queueOwnerApproval(store, { ...rec, consent }, { at, saleKey });
  }
  if (decision === 'no') {
    consent.status = 'no';
    const next = { ...rec, consent, billing: 'declined' };
    await store.set(saleKey(rec.id), next);
    await removeOpen(store, rec.id);
    return next;
  }
  consent.status = 'needs-review';
  const next = { ...rec, consent };
  await store.set(saleKey(rec.id), next);
  await pushList(store, CONSENT_FLAGS_BUCKET, { id: rec.id, at, studentName: rec.studentName, payerName: rec.payerName, payerPhoneLast4: rec.payerPhone ? String(rec.payerPhone).slice(-4) : null, item: rec.item, totalCents: rec.totalCents, replyText: consent.replyText, reason: replyText == null ? 'unclear' : 'reply_not_clear_yes_or_no', resolved: false, test: !!rec.test });
  await removeOpen(store, rec.id);
  return next;
}

/**
 * Poll Quo (read only) for replies to every open consent text. quoRecent(sms, phone, sinceIso, fetchImpl, cache) is the
 * absence-check reader. Returns { checked, changed: [ids], quo: 'checked'|'no_key'|'failed' }.
 */
export async function checkConsents({ store, sms, fetchImpl, now, quoRecent, cache = {}, mode = 'owner' }) {
  const open = (await store.get(SALES_OPEN_KEY)) || [];
  const ids = Array.isArray(open) ? open : [];
  const at = new Date(now()).toISOString();
  const recs = [];
  for (const id of ids) {
    const r = await store.get(saleKey(id));
    if (r && r.consent?.status === 'pending') recs.push(r);
    else await removeOpen(store, id);
  }
  const changed = [];
  let quo = sms ? 'checked' : 'no_key';
  // Two open sales for one number: a "yes" can't be matched to one of them -> both go to a person.
  const byPhone = {};
  for (const r of recs) (byPhone[r.payerPhone] ||= []).push(r);
  for (const [phone, list] of Object.entries(byPhone)) {
    for (const r of list) {
      if (now() - Date.parse(r.consent.sentAt) > CONSENT_TTL_MS) {
        await store.set(saleKey(r.id), { ...r, consent: { ...r.consent, status: 'expired', decidedAt: at } });
        await removeOpen(store, r.id);
        changed.push(r.id);
      }
    }
    if (!sms) continue;
    const live = list.filter((r) => now() - Date.parse(r.consent.sentAt) <= CONSENT_TTL_MS);
    if (!live.length) continue;
    const since = live.map((r) => r.consent.sentAt).sort()[0];
    const got = await quoRecent(sms, phone, since, fetchImpl, cache);
    if (!got.ok) {
      quo = 'failed';
      continue;
    }
    const incoming = got.messages.filter((m) => m.direction === 'incoming' && m.createdAt && Date.parse(m.createdAt) > Date.parse(since)).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    if (!incoming.length) continue;
    if (live.length > 1) {
      for (const r of live) {
        await applyConsent(store, r, 'other', { replyText: incoming[0].text, replyAt: incoming[0].createdAt, at, mode });
        changed.push(r.id);
      }
      continue;
    }
    const r = live[0];
    const first = incoming.find((m) => Date.parse(m.createdAt) > Date.parse(r.consent.sentAt));
    if (!first) continue;
    // More than one reply already (e.g. "yes" then "wait, no"): a person reads them.
    const after = incoming.filter((m) => Date.parse(m.createdAt) > Date.parse(r.consent.sentAt));
    const kinds = new Set(after.map((m) => classifyReply(m.text)));
    const decision = after.length > 1 && kinds.size > 1 ? 'other' : classifyReply(first.text);
    await applyConsent(store, r, decision, { replyText: after.map((m) => m.text).join(' / '), replyAt: first.createdAt, at, mode });
    changed.push(r.id);
  }
  return { checked: recs.length, changed, quo };
}
