// Platform reliability: the "never double-write" rule for the offline write queue (pure functions; see syncEngine.ts).
//
// The queue already coalesces taps and only removes an entry when the exact version it sent was saved. Two gaps were
// left, and this ledger closes them:
//   1. A write that APPENDS (coach note, profile photo, enrollment suggestion) and was in flight when Safari closed or
//      the iPad lost wifi: the server may already have it. Re-sending blindly would add it twice. Those ops are marked
//      "in flight" in the ledger before sending; after a reload such an entry is NOT re-sent by itself. It is parked as
//      an error ("may already be saved") and goes again only when the coach taps Retry.
//   2. A second copy of the app (Safari tab + home-screen app, or a reload racing the old page) holding an older copy
//      of the queue. Every successful send records the key and the time the coach made that change; an entry whose
//      change is not newer than the last one sent for that key is dropped instead of sent (no duplicate, and no older
//      mark overwriting a newer one).
import type { QueueEntry, QueueOp } from './queue';

export interface SendLedger {
  /** queue key -> intent time (ms) of the newest change sent for that key. */
  sent: Record<string, number>;
  /** queue key -> intent time of an append-type write that started but was not confirmed. */
  inflight: Record<string, number>;
}

export const LEDGER_KEEP_MS = 72 * 3600_000;
export const LEDGER_MAX = 600;

export const emptyLedger = (): SendLedger => ({ sent: {}, inflight: {} });

/** Writes that add something each time they are sent (not safe to repeat). */
export function isAppendOp(op: QueueOp): boolean {
  return op.kind === 'coachNote' || op.kind === 'photo' || op.kind === 'suggestion';
}

/** When the coach made this change (newest replacement wins). Older entries without the field use createdAt. */
export function intentAt(e: QueueEntry): number {
  return e.updatedAt ?? e.createdAt;
}

/** True when this exact change (or a newer one for the same key) was already sent from this iPad. */
export function alreadySent(l: SendLedger, e: QueueEntry): boolean {
  const s = l.sent[e.key];
  return s !== undefined && s >= intentAt(e);
}

export function beginSend(l: SendLedger, e: QueueEntry): SendLedger {
  if (!isAppendOp(e.op)) return l;
  return { ...l, inflight: { ...l.inflight, [e.key]: intentAt(e) } };
}

export function finishSend(l: SendLedger, e: QueueEntry, now: number): SendLedger {
  const inflight = { ...l.inflight };
  delete inflight[e.key];
  const sent = { ...l.sent, [e.key]: Math.max(l.sent[e.key] ?? 0, intentAt(e)) };
  return prune({ sent, inflight }, now);
}

/** A send that definitely did not reach the server (no wifi before the request left, 4xx refusal): clear the marker. */
export function abortSend(l: SendLedger, e: QueueEntry): SendLedger {
  if (!(e.key in l.inflight)) return l;
  const inflight = { ...l.inflight };
  delete inflight[e.key];
  return { ...l, inflight };
}

export function prune(l: SendLedger, now: number): SendLedger {
  const keep = Object.entries(l.sent)
    .filter(([, t]) => now - t < LEDGER_KEEP_MS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, LEDGER_MAX);
  const inflight = Object.fromEntries(Object.entries(l.inflight).filter(([, t]) => now - t < LEDGER_KEEP_MS));
  return { sent: Object.fromEntries(keep), inflight };
}

export const UNCONFIRMED_MESSAGE = 'Not sure this was saved (the app closed or lost wifi while sending). Tap Retry to send it again.';

/**
 * On app start: drop entries that were already sent, and park append-type entries that were mid-send so they are never
 * re-sent without the coach. Returns the cleaned queue and what happened (for the error beacon).
 */
export function recoverQueue(entries: QueueEntry[], l: SendLedger): { entries: QueueEntry[]; dropped: number; parked: number } {
  let dropped = 0;
  let parked = 0;
  const out: QueueEntry[] = [];
  for (const e of entries) {
    if (alreadySent(l, e)) {
      dropped++;
      continue;
    }
    const mark = l.inflight[e.key];
    if (isAppendOp(e.op) && mark !== undefined && mark >= intentAt(e) && e.state !== 'error') {
      parked++;
      out.push({ ...e, state: 'error', error: UNCONFIRMED_MESSAGE });
      continue;
    }
    out.push(e);
  }
  return { entries: out, dropped, parked };
}
