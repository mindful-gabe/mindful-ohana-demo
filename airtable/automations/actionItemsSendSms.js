// GENERATED from airtable/automations/actionItemsSendSmsCore.mjs by scripts/build-airtable-send-sms.mjs. Do not edit here.
// Action Items: Send SMS per item -> Quo (NEW, OFF until Gabe approves). Paste this WHOLE file, unchanged, into the automation's one
// "Run a script" step, in the TEST base and (later, Gabe's words) the LIVE base: the site comes from the base id, not from an edit.
// Trigger (ONE automation, "When a record matches conditions", two condition groups joined by OR):
//   (a) Send SMS message? = Send Now AND Proposed SMS not empty AND Proposed recipient not empty AND Quo message ID empty AND Sent at empty
//       AND SMS send log does not contain "claimed " (an item any run has claimed is retried only through (b))
//   (b) Send SMS message? = Retry - I checked Quo, not sent AND Proposed SMS not empty AND Proposed recipient not empty AND Sent at empty
//   The script's first write moves Send to "...Sending (or stalled / failed)", so the record leaves both groups at once.
// Input variable: recordId (the trigger record's id). Secrets: QUO_KEY, QUO_FROM (the studio line's PN id), SMS_ALLOWLIST
// (comma-separated numbers; the word OPEN only on LIVE, and only after Gabe says go; TEST refuses OPEN).
// Send options that must exist (else it stops, unchanged): "...Sending (or stalled / failed)", "Sent", "Error - No Number",
// "Error - Bad Number", "Blocked - not on test list", "Error - Not sent (see log)", "Partly sent (see log)",
// "Retry - I checked Quo, not sent". Long-text field: "SMS send log".
// Retry: ONLY by setting Send = "Retry - I checked Quo, not sent" (never by clearing the Quo message ID). Guardians the log shows as
// sent are skipped, and right before each text the script asks Quo whether this text already went to that number (never twice).
// Limits (Airtable "Run a script"): 30 selectRecords queries and 50 fetches per run; the script stops before either.

// Action Items: per-item SMS send. The PURE core of the Airtable "Run a script" step.
// scripts/build-airtable-send-sms.mjs pastes this whole file (with `export ` removed) into airtable/automations/actionItemsSendSms.js,
// the paste-ready Airtable script. The app (server/actionItems.mjs) imports resolveRecipients from here, so the app's
// Send check and this script pick recipients with ONE function. No imports allowed here (the paste-ready file can't have any).
// Nothing in this file logs a phone number, the Quo key or the message text.

/** The send-option NAMES on Action Items "Send SMS message?" (section 3). Old names are still accepted until the rename (step A1). */
const SEND_NOW = 'Send Now';
const SEND_NOW_OLD = 'Yes, send now';
const SEND_NOW_NAMES = Object.freeze([SEND_NOW, SEND_NOW_OLD]);
const SENDING = '...Sending (or stalled / failed)';
const SENDING_OLD = '(Sending or failed)';
const SENT = 'Sent';
const ERROR_NO_NUMBER = 'Error - No Number';
const ERROR_BAD_NUMBER = 'Error - Bad Number';
const BLOCKED = 'Blocked - not on test list';
const SCHEDULED_AFTER_AUDIT = 'Send As Scheduled After Audit';
const HELD = 'Held - conversation moved on (review)';
/** DSB review L2 (NEW option, added in step A1): definitely NOTHING was texted in this run and none before (guardians couldn't be
 *  resolved, or Quo refused the first text). Distinct from "...Sending (or stalled / failed)", which now means "maybe sent - check Quo". */
const NOT_SENT = 'Error - Not sent (see log)';
/** DSB review H1 (NEW option, added in step A1): some guardians were texted (their Quo ids are saved), the rest definitely were NOT
 *  (Quo refused, run deadline, or a check failed on retry). The log names each guardian. Retry texts only the ones not yet sent. */
const PARTIAL = 'Partly sent (see log)';
/**
 * DSB review round 2 (NEW option, added in step A1; a person picks it in Airtable, the app never writes it): "I checked Quo and the
 * maybe-sent text(s) did NOT go". A run started from it writes "checked: guardian <id> not sent" for every guardian the log shows as
 * maybe sent, ignores the Quo id field (who already has the text comes from the log), and then retries like Send Now: guardians
 * already sent are skipped. Its trigger needs only Sent at empty (plus SMS + recipient), not an empty Quo id.
 */
const RETRY_CHECKED = 'Retry - I checked Quo, not sent';
/** Options the script WRITES; it stops before changing anything if the base lacks any of them. */
const SCRIPT_WRITES_OPTIONS = Object.freeze([SENDING, SENT, ERROR_NO_NUMBER, ERROR_BAD_NUMBER, BLOCKED, NOT_SENT, PARTIAL]);
/** Every option the base must have before the script changes anything: the ones it writes plus the Retry trigger option. */
const REQUIRED_OPTIONS = Object.freeze([...SCRIPT_WRITES_OPTIONS, RETRY_CHECKED]);
const RECIPIENT_NAMES = Object.freeze(['Guardian 1', 'Guardian 2', 'Both']);
const MAX_STUDENTS = 5;
/** DSB review L4: the same cap as the app's guardianSlotsForSend (more than 10 links in one slot -> unresolved). */
const MAX_GUARDIANS_PER_SLOT = 10;
const QUO_HOST = 'https://api.openphone.com';
/**
 * DSB review H1: Airtable automation scripts have NO setTimeout, so a Quo call can't be cut short (Airtable ends each fetch after 30 s).
 * Instead the run keeps a deadline with Date.now(): no NEW text starts once this much of the run has gone (the run-a-script limit is
 * 30 s). Everything already sent is saved one guardian at a time, so a run killed mid-way still leaves a record of who got the text.
 */
const RUN_DEADLINE_MS = 20000;
/** Airtable's "Run a script" limit is 30 selectRecords queries (and 50 fetches) per run; the script stops before passing it. */
const MAX_READS_PER_RUN = 30;
/**
 * R3-M1: each text costs 2 Action Items reads: the read right before its "sending" write (that write also carries the previous
 * guardian's "sent" line and Quo id, so those are saved before anything else happens) and the check read after it.
 */
const READS_PER_TEXT = 2;
/** Airtable's "Run a script" limit: 50 fetch requests per run (each text = one Quo GET duplicate check + one POST). */
const MAX_FETCHES_PER_RUN = 50;
/** The new long-text log field (step A1). Its id does not exist yet, so the script finds it by NAME. TODO: switch to the id after A1. */
const SMS_LOG_FIELD_NAME = 'SMS send log';

/**
 * Per base: the site, and the field ids the script reads/writes. Action Items ids match server/studios/mima.actionItems.mjs (a test
 * checks they stay in step). Students/Guardians ids are the same in both bases (server/mapping.mjs).
 */
const STUDENTS_GUARDIANS = Object.freeze({
  students: 'tblDemoYbCKcAQWGf', guardian1: 'fldDemonUmkYYivIQ', guardian2: 'fldDemobmGqXotVHR',
  guardians: 'tblDemoYzEzPfdHry', phone: 'fldDemoLGGfDkUdCu',
});
/**
 * GDB-29: Guardians.needs_verification (checkbox), per site. TEST has it (fldDemoitLbPNQfyd): a ticked guardian is never texted.
 * LIVE: null = no gate (the field doesn't exist there yet); set the LIVE field id here once Gabe adds it and gives his go.
 */
const NEEDS_VERIFICATION_FIELDS = Object.freeze({ live: null, test: 'fldDemoitLbPNQfyd' });
const SITES = Object.freeze({
  live: Object.freeze({ site: 'live', baseId: 'appDemohSDeqkOvhL', table: 'tblDemoBMbXPuyXAZ', ...STUDENTS_GUARDIANS, needsVerification: NEEDS_VERIFICATION_FIELDS.live,
    fields: Object.freeze({ student: 'fldDemoVFdQLgQgBI', proposedSms: 'fldDemoHzBBjJFEgF', proposedRecipient: 'fldDemoBUTUOmXMPz', sendSms: 'fldDemosLmimjQfvm', sentAt: 'fldDemobPqhGBpzBC', quoMessageId: 'fldDemoTBdRTZdfmV' }) }),
  test: Object.freeze({ site: 'test', baseId: 'appDemoQQnVtsJJwI', table: 'tblDemotgRVEbhXac', ...STUDENTS_GUARDIANS, needsVerification: NEEDS_VERIFICATION_FIELDS.test,
    fields: Object.freeze({ student: 'fldDemoYYslGhUmmP', proposedSms: 'fldDemowVtsMhcsdy', proposedRecipient: 'fldDemonNBTejSrrC', sendSms: 'fldDemoMqrJvBvkMH', sentAt: 'fldDemooNmVJijyFn', quoMessageId: 'fldDemosyOjrzFHmV' }) }),
});
/** The site is fixed by the base the script runs in: TEST base -> 'test' (OPEN refused), LIVE base -> 'live'. Any other base: stop. */
function siteForBase(baseId) {
  return Object.values(SITES).find((s) => s.baseId === baseId) || null;
}

/** Same rule as the app's smsE164 (server/secure.mjs): a valid US number -> "+1XXXXXXXXXX"; anything else -> null. */
function smsE164(v) {
  const d = String(v ?? '').replace(/\D/g, '');
  const ten = d.length === 11 && d[0] === '1' ? d.slice(1) : d;
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? `+1${ten}` : null;
}
const isRecId = (v) => typeof v === 'string' && /^rec[A-Za-z0-9]{14}$/.test(v);
/**
 * GDB-29: the app's needs_verification rule with the gate ON (server/needsVerification.mjs): the field missing from the base ->
 * unverified; unticked (Airtable gives null) or false -> verified; true or any other value -> unverified (fail closed).
 */
function guardianUnverified(value, fieldInBase) {
  if (fieldInBase !== true) return true;
  if (value === null || value === undefined || value === false) return false;
  return true;
}

/**
 * THE recipient rule, shared by the app's Send check and this script (DSB H1, design section 4 step 2).
 * data = { students: [{ id, ok, g1: [guardianId], g2: [guardianId] }], guardians: { [guardianId]: { ok, phone } } }, where
 * `ok: false` (or a missing entry) means that record couldn't be read. Only the PICKED slots' guardians need to be present.
 * Guardian 1 = every guardian_1 record of every student; Guardian 2 = every guardian_2 record; Both = both. Then dedupe by guardian
 * record id, then by normalized number (the same person in both slots, or two records with one number, get ONE text).
 * Fail closed: no student, more than 5, a student or picked guardian unreadable, or a single picked slot that is empty.
 * GDB-29: a guardian entry with `unverified: true` is never a recipient, and neither is any picked record sharing its number;
 * they come back in `skipped`. Nobody verified left -> { ok: false, reason: 'all_unverified', skipped }. (The app passes no
 * `unverified`, so its Send check is unchanged.)
 * -> { ok: true, recipients: [{ id, slots: ['Guardian 1'|'Guardian 2'], phone }], skipped } | { ok: false, reason, skipped? }.
 */
function resolveRecipients(data, recipient) {
  const slots = recipient === 'Guardian 1' ? ['g1'] : recipient === 'Guardian 2' ? ['g2'] : recipient === 'Both' ? ['g1', 'g2'] : null;
  if (!slots) return { ok: false, reason: 'bad_recipient' };
  const students = Array.isArray(data?.students) ? data.students : [];
  if (!students.length) return { ok: false, reason: 'no_student' };
  if (students.length > MAX_STUDENTS) return { ok: false, reason: 'too_many_students' };
  const guardians = data?.guardians && typeof data.guardians === 'object' ? data.guardians : {};
  const byId = new Map();
  for (const st of students) {
    if (!st || st.ok !== true) return { ok: false, reason: 'unresolved' };
    let picked = 0;
    for (const slot of slots) {
      const ids = Array.isArray(st[slot]) ? st[slot] : null;
      if (!ids || ids.length > MAX_GUARDIANS_PER_SLOT) return { ok: false, reason: 'unresolved' };
      for (const gid of ids) {
        const g = guardians[gid];
        if (!isRecId(gid) || !g || g.ok !== true) return { ok: false, reason: 'unresolved' };
        const word = slot === 'g1' ? 'Guardian 1' : 'Guardian 2';
        const have = byId.get(gid);
        if (have) { if (!have.slots.includes(word)) have.slots.push(word); } else byId.set(gid, { id: gid, slots: [word], phone: typeof g.phone === 'string' ? g.phone : null });
        picked++;
      }
    }
    // a single-slot Send to an empty slot texts nobody: refuse (Both needs at least one guardian in either slot)
    if (!picked) return { ok: false, reason: 'no_guardian' };
  }
  const out = [];
  const byNumber = new Map();
  const heldIds = new Set();
  const heldNumbers = new Set();
  for (const r of byId.values()) if (guardians[r.id]?.unverified === true) { heldIds.add(r.id); const n = smsE164(r.phone); if (n) heldNumbers.add(n); }
  const skipped = [];
  for (const r of byId.values()) {
    const n = smsE164(r.phone);
    if (heldIds.has(r.id) || (n && heldNumbers.has(n))) { skipped.push({ id: r.id, slots: r.slots }); continue; }
    const same = n ? byNumber.get(n) : null;
    if (same) { for (const s of r.slots) if (!same.slots.includes(s)) same.slots.push(s); continue; }
    if (n) byNumber.set(n, r);
    out.push(r);
  }
  if (out.length) return { ok: true, recipients: out, skipped };
  return skipped.length ? { ok: false, reason: 'all_unverified', skipped } : { ok: false, reason: 'no_guardian' };
}

/** The allowlist secret / env value: exactly "OPEN" (LIVE only) or comma-separated numbers. -> { mode: 'open'|'list'|'unset', numbers: Set }. */
function parseAllowlist(raw, site) {
  const s = String(raw ?? '');
  if (s.trim() === 'OPEN') return site === 'live' && s === 'OPEN' ? { mode: 'open', numbers: new Set() } : { mode: 'unset', numbers: new Set() };
  const numbers = new Set(s.split(',').map(smsE164).filter(Boolean));
  return numbers.size ? { mode: 'list', numbers } : { mode: 'unset', numbers };
}

/**
 * Every recipient checked BEFORE any send (all-or-nothing). Order: a missing number -> Error - No Number; an invalid one -> Error -
 * Bad Number; then the allowlist (unset, or a number not listed, unless OPEN on LIVE) -> Blocked - not on test list.
 * -> { ok: true, to: [{ ...recipient, e164 }] } | { ok: false, state, reason }.
 */
function validateRecipients(recipients, allowlistRaw, site) {
  if (!Array.isArray(recipients) || !recipients.length) return { ok: false, state: NOT_SENT, reason: 'no_guardian' };
  if (recipients.some((r) => !String(r.phone ?? '').trim())) return { ok: false, state: ERROR_NO_NUMBER, reason: 'no_number' };
  if (recipients.some((r) => !smsE164(r.phone))) return { ok: false, state: ERROR_BAD_NUMBER, reason: 'bad_number' };
  const allow = parseAllowlist(allowlistRaw, site);
  if (allow.mode === 'unset') return { ok: false, state: BLOCKED, reason: 'allowlist_unset' };
  const to = recipients.map((r) => ({ ...r, e164: smsE164(r.phone) }));
  if (allow.mode === 'list' && to.some((r) => !allow.numbers.has(r.e164))) return { ok: false, state: BLOCKED, reason: 'not_listed' };
  return { ok: true, to };
}

/** One Quo send: fixed host, ONE number per message (never a group text), from = the studio line's PN id, body = the item's SMS. */
function quoRequest({ key, from, to, content }) {
  return {
    url: `${QUO_HOST}/v1/messages`,
    init: { method: 'POST', headers: { Authorization: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ content, from, to: [to] }) },
  };
}

/** The log's lines (blank lines dropped). */
function splitLog(text) {
  return String(text ?? '').split('\n').filter((l) => l.trim());
}
/**
 * R3-M1: merge two copies of the append-only log: every line of `fresh` in its order, then each line of `mine` that `fresh` lacks,
 * put back right after the line before it in `mine` (a line a racing write dropped goes back where it was).
 */
function mergeLog(fresh, mine) {
  const out = [...fresh];
  let pos = 0;
  for (const l of mine) {
    const i = out.indexOf(l);
    if (i >= 0) { pos = i + 1; continue; }
    out.splice(pos, 0, l);
    pos++;
  }
  return out;
}
/**
 * DSB review item 4: the item's EARLIEST claim time (the ISO stamp at the end of a claim line), minus a minute for clock skew; claim
 * lines without a stamp (older runs) fall back to this run's start.
 */
function earliestClaimIso(logText, fallbackMs) {
  const ts = [...String(logText ?? '').matchAll(/^claimed .* at (\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z)\s*$/gm)].map((m) => Date.parse(m[1])).filter(Number.isFinite);
  return new Date((ts.length ? Math.min(...ts) : fallbackMs) - 60_000).toISOString();
}
/**
 * DSB review item 4: right before a POST, read Quo (GET, the studio line, this number, since the earliest claim) for an OUTGOING
 * message with the same text. -> { kind: 'found', id } (already sent: don't POST) | { kind: 'none' } | { kind: 'error' } (the read
 * failed or can't be matched to this number: stop as maybe sent). Never sends anything.
 */
async function quoDuplicate({ fetchImpl, key, from, to, content, sinceIso }) {
  const qs = `phoneNumberId=${encodeURIComponent(from)}&participants=${encodeURIComponent(to)}&createdAfter=${encodeURIComponent(sinceIso)}&maxResults=50`;
  try {
    const res = await fetchImpl(`${QUO_HOST}/v1/messages?${qs}`, { method: 'GET', headers: { Authorization: key } });
    if (!res || !res.ok) return { kind: 'error' };
    const j = await res.json();
    if (!j || !Array.isArray(j.data)) return { kind: 'error' };
    const norm = (v) => String(v ?? '').replace(/[^\d+]/g, '');
    const withTo = j.data.filter((m) => [...(Array.isArray(m?.to) ? m.to : [m?.to]), ...(Array.isArray(m?.participants) ? m.participants : [])].map(norm).includes(to));
    if (j.data.length && !withTo.length) return { kind: 'error' }; // can't tell whose messages these are
    const text = (m) => (typeof m?.text === 'string' ? m.text : typeof m?.content === 'string' ? m.content : typeof m?.body === 'string' ? m.body : '');
    const hit = withTo.find((m) => m?.direction === 'outgoing' && text(m).trim() === String(content).trim());
    if (!hit) return { kind: 'none' };
    return typeof hit.id === 'string' && /^[A-Za-z0-9_-]+$/.test(hit.id) ? { kind: 'found', id: hit.id } : { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

/**
 * A Quo reply -> { kind: 'sent', id, status } | { kind: 'failed', httpStatus } | { kind: 'no_answer' }. A thrown fetch (Airtable's own
 * 30 s fetch limit, a dropped connection) is "no answer": the text MAY have gone, so it is never retried automatically.
 */
async function classifyQuo(promise) {
  let res;
  try {
    res = await promise;
  } catch {
    return { kind: 'no_answer' };
  }
  if (!res) return { kind: 'no_answer' };
  let j = null;
  try { j = await res.json(); } catch { j = null; }
  const d = j && typeof j === 'object' ? (j.data && typeof j.data === 'object' ? j.data : j) : {};
  const httpStatus = Number(res.status) || 0;
  // DSB review round 2 (R2-M1): Quo ACCEPTED it (2xx) but gave no usable id, or a 5xx / 408 (it may have been handled before the
  // error) -> MAYBE sent: never treated as "not sent", so a retry can't text that guardian twice without a person checking Quo.
  if (res.ok) return typeof d.id === 'string' && d.id ? { kind: 'sent', id: d.id, status: typeof d.status === 'string' ? d.status : 'queued' } : { kind: 'no_answer', httpStatus };
  if (httpStatus >= 500 || httpStatus === 408) return { kind: 'no_answer', httpStatus };
  return { kind: 'failed', httpStatus }; // 400/401/403/404/422/429...: Quo refused it, not sent
}

/**
 * Log text: never a phone number. DSB review L5: only PHONE-SHAPED text is masked (a 10-digit US number with or without +1 and the
 * usual separators, a "+" international number, or any free-standing run of 10+ digits), so Quo ids and record ids stay readable.
 */
function safeLog(line) {
  return String(line)
    .replace(/(^|[^A-Za-z0-9+])(\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}(?![A-Za-z0-9])/g, '$1[number]')
    .replace(/(^|[^A-Za-z0-9])\+\d[\d\s().-]{6,}\d(?![A-Za-z0-9])/g, '$1[number]')
    .replace(/(^|[^A-Za-z0-9])\d{10,}(?![A-Za-z0-9])/g, '$1[number]');
}
function hstStamp(ms) {
  return new Date(ms).toLocaleString('en-US', { timeZone: 'Pacific/Honolulu', month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' HST';
}
const slotWord = (r) => r.slots.join(' + ');
const GUARDIAN_IN_LINE = 'guardian (rec[A-Za-z0-9]{14})';

/**
 * DSB review M1: what earlier runs of THIS item already did, read back from its SMS send log (one line per guardian per run; see
 * runSendSms). -> { sent: Map(guardianId -> Quo id), unconfirmed: Set(guardianId) }.
 * - "sent run R: ... guardian X, Quo Q" (or "skipped run R: ... guardian X already sent, Quo Q") = X has the text: never text X again.
 * - "sending run R: ... guardian X" with no later sent / failed line for that run (the run was cut off), or "no answer run R: ...
 *   guardian X" = MAYBE sent: a retry refuses to text X until a person checks Quo and adds the line "checked: guardian X not sent".
 * - "failed run R: ... guardian X" = Quo refused, not sent: a retry may text X.
 */
function priorSends(logText) {
  const sent = new Map();
  const pending = new Map();
  const unconfirmed = new Set();
  const re = (head, tail = '\\b') => new RegExp(`^${head} run (\\S+): .*?${GUARDIAN_IN_LINE}${tail}`);
  for (const raw of String(logText ?? '').split('\n')) {
    const line = raw.trim();
    let m;
    if ((m = re('sending').exec(line))) pending.set(`${m[1]} ${m[2]}`, m[2]);
    else if ((m = re('sent', ', Quo ([A-Za-z0-9_-]+)').exec(line)) || (m = re('skipped', ' already sent, Quo ([A-Za-z0-9_-]+)').exec(line))) {
      pending.delete(`${m[1]} ${m[2]}`); sent.set(m[2], m[3]); unconfirmed.delete(m[2]);
    } else if ((m = re('failed').exec(line))) pending.delete(`${m[1]} ${m[2]}`);
    else if ((m = re('no answer').exec(line))) { pending.delete(`${m[1]} ${m[2]}`); unconfirmed.add(m[2]); }
    else if ((m = new RegExp(`^checked: ${GUARDIAN_IN_LINE} not sent\\b`, 'i').exec(line))) {
      unconfirmed.delete(m[1]);
      for (const [k, g] of [...pending]) if (g === m[1]) pending.delete(k);
    }
  }
  for (const g of pending.values()) if (!sent.has(g)) unconfirmed.add(g);
  return { sent, unconfirmed };
}

/**
 * The final update after the sends. outcomes[i] belongs to to[i] ({ kind: 'prior', id } = sent by an earlier run and skipped);
 * sending stops at the first non-success or at the run deadline, so outcomes may be shorter than to.
 * -> { fields: { state, sentAt?, quoIds }, lines, result }:
 * - everyone has the text (now or before): Sent, Sent at, every Quo id joined with ","        -> 'sent'
 * - Quo didn't answer for someone: "...Sending (or stalled / failed)" = MAYBE sent             -> 'maybe_sent'
 * - some have it, the rest definitely don't (Quo refused / deadline): "Partly sent (see log)"  -> 'partial'
 * - nobody has it: "Error - Not sent (see log)"                                               -> 'failed'
 */
function planResult(to, outcomes, nowMs, { runId = '-', stopReason = null } = {}) {
  const ids = [];
  const lines = [];
  let maybe = false;
  let fresh = 0;
  to.forEach((r, i) => {
    const o = outcomes[i];
    if (!o) { lines.push(`not tried run ${runId}: ${slotWord(r)} guardian ${r.id}${stopReason ? ` (${stopReason})` : ''}`); return; }
    if (o.kind === 'prior' || o.kind === 'sent') { ids.push(o.id); if (o.kind === 'sent') fresh++; return; }
    if (o.kind === 'no_answer') maybe = true;
  });
  const total = to.length;
  const had = ids.length;
  const summary = `result run ${runId}: ${had} of ${total} guardian(s) have the text (${fresh} sent now)`;
  if (had === total) {
    lines.push(`${summary}; Sent`);
    return { fields: { state: SENT, sentAt: new Date(nowMs).toISOString(), quoIds: ids.join(',') }, lines: lines.map(safeLog), result: 'sent' };
  }
  if (maybe) {
    lines.push(`${summary}; Quo did not answer for one: MAYBE sent. Check Quo before any retry; if it did not go, set Send = "${RETRY_CHECKED}"`);
    return { fields: { state: SENDING, quoIds: ids.join(',') }, lines: lines.map(safeLog), result: 'maybe_sent' };
  }
  if (had) {
    lines.push(`${summary}; ${PARTIAL}. Retry: set Send = "${RETRY_CHECKED}"; guardians who already have it are skipped`);
    return { fields: { state: PARTIAL, quoIds: ids.join(',') }, lines: lines.map(safeLog), result: 'partial' };
  }
  lines.push(`${summary}; nothing sent to anyone. Retry: set Send = "${RETRY_CHECKED}"`);
  return { fields: { state: NOT_SENT, quoIds: '' }, lines: lines.map(safeLog), result: 'failed' };
}

async function readSecret(input, name) {
  try {
    const v = typeof input?.secret === 'function' ? await input.secret(name) : input?.secret?.[name];
    return typeof v === 'string' ? v : '';
  } catch {
    return '';
  }
}
const choiceName = (v) => (v && typeof v === 'object' ? v.name : typeof v === 'string' ? v : null) || null;

/**
 * The whole Run-script step. io = { base, input, fetchImpl, now, log, deadlineMs } (now = () => ms; `nowMs` also accepted for a
 * fixed clock). Input variable: recordId. Secrets: QUO_KEY, QUO_FROM (PN id), SMS_ALLOWLIST (numbers, or OPEN on LIVE only).
 * Uses no timers at all (Airtable automation scripts have none). -> { result, reason? } (also logged; never a number or the key).
 * Order: set-up + secrets check (no change) -> re-read -> claim -> confirm the claim is this run's -> resolve -> validate ->
 * refuse if an earlier run MAYBE texted someone -> per guardian: re-read, log "sending", re-read, ask Quo whether this text already
 * went to that number (GET), POST only if this run still holds the item and Quo has no copy, save the Quo id in the very next write
 * -> final state ("done run") -> re-check the log until it holds every known line. DSB audit review M1: "who already has it" comes
 * from the post-claim re-read, and the claim is re-checked before every text. DSB round 2: every log write merges onto a fresh read
 * (R3-M1), a run that still holds the item always ends it (R3-M2), and the Quo duplicate check covers the window Airtable leaves
 * (no compare-and-set). Budget: 30 Airtable queries, 50 fetches per run.
 */
async function runSendSms({ base, input, fetchImpl, now, nowMs, log = () => {}, deadlineMs = RUN_DEADLINE_MS }) {
  const clock = typeof now === 'function' ? now : () => (Number.isFinite(nowMs) ? nowMs : Date.now());
  const started = clock();
  const say = (m) => log(safeLog(m));
  const S = siteForBase(base?.id);
  if (!S) { say('stopped: this base is not the MiMA LIVE or TEST base; nothing changed'); return { result: 'stopped', reason: 'unknown_base' }; }
  const recordId = input?.config?.()?.recordId;
  if (!isRecId(recordId)) { say('stopped: no recordId input; nothing changed'); return { result: 'stopped', reason: 'no_record' }; }
  const items = base.getTable(S.table);
  const F = S.fields;
  // 0. set-up check: the options and the log field must exist, else stop before touching the record
  let logField;
  try {
    const choices = (items.getField(F.sendSms).options?.choices || []).map((c) => c.name);
    const missing = REQUIRED_OPTIONS.filter((n) => !choices.includes(n));
    if (missing.length) { say(`stopped: "Send SMS message?" lacks option(s) ${missing.map((m) => `"${m}"`).join(', ')}; nothing changed`); return { result: 'stopped', reason: 'not_set_up' }; }
    logField = items.getField(SMS_LOG_FIELD_NAME).id;
  } catch {
    say(`stopped: the "${SMS_LOG_FIELD_NAME}" field or the Send field is missing; nothing changed`);
    return { result: 'stopped', reason: 'not_set_up' };
  }
  // DSB review L2: the Quo secrets are checked BEFORE the claim (no claim needed to read them), so a set-up gap changes nothing
  const key = await readSecret(input, 'QUO_KEY');
  const from = await readSecret(input, 'QUO_FROM');
  if (!key || !/^PN[A-Za-z0-9]+$/.test(from)) { say('stopped: QUO_KEY or QUO_FROM (PN id) secret missing; nothing changed'); return { result: 'stopped', reason: 'not_set_up' }; }
  const allowRaw = await readSecret(input, 'SMS_ALLOWLIST');
  let reads = 0;
  const readItem = async () => { reads++; return (await items.selectRecordsAsync({ recordIds: [recordId], fields: [...Object.values(F), logField] })).records.find((r) => r.id === recordId) || null; };
  const logOf = (it) => String(it?.getCellValue(logField) ?? '');
  const claimsIn = (lg) => [...lg.matchAll(/^claimed .* run (\S+) \(/gm)].map((m) => m[1]);
  // 1. re-read and claim
  const rec = await readItem();
  if (!rec) { say('stopped: record not found; nothing changed'); return { result: 'stopped', reason: 'not_found' }; }
  const state = choiceName(rec.getCellValue(F.sendSms));
  const retryChecked = state === RETRY_CHECKED;
  if (!SEND_NOW_NAMES.includes(state) && !retryChecked) { say(`stopped: Send is not "Send Now" or "${RETRY_CHECKED}"; nothing changed`); return { result: 'stopped', reason: 'not_send_now' }; }
  if (rec.getCellValue(F.sentAt)) { say('stopped: already sent (Sent at set); nothing changed'); return { result: 'stopped', reason: 'already_sent' }; }
  // Send Now needs an empty Quo id; the Retry option doesn't (the log, not that field, says who already has the text)
  if (!retryChecked && String(rec.getCellValue(F.quoMessageId) ?? '').trim()) { say(`stopped: already sent (Quo id set); nothing changed. To retry, set Send = "${RETRY_CHECKED}"`); return { result: 'stopped', reason: 'already_sent' }; }
  const content = String(rec.getCellValue(F.proposedSms) ?? '');
  const recipient = choiceName(rec.getCellValue(F.proposedRecipient));
  if (!content.trim() || !RECIPIENT_NAMES.includes(recipient)) { say('stopped: no Proposed SMS or no Proposed recipient; nothing changed'); return { result: 'stopped', reason: 'incomplete' }; }
  // M1: who earlier runs of this item already texted (or maybe texted). Read from the FIRST read only for the Retry option's
  // "checked" lines; the run's real view is recomputed from the re-read AFTER the claim (DSB audit review M1, below).
  let prior = priorSends(logOf(rec));
  const lines = [];
  let logText = logOf(rec);
  /**
   * DSB review R3-M1: the log is append-only, and every write is the log READ RIGHT BEFORE it (`cur`: the read this step just made, or
   * a fresh read) + this run's new lines. Airtable has no compare-and-set, so another run's write can still land between a read and
   * the write after it; so the run also remembers every line it has seen or written (`known`) and merges them back in their place
   * (mergeLog). Decisions use that merged view; a line this run has seen is never dropped, and its own lines are put back.
   * `fields` may be a function of the merged log (the Quo message ID = every Quo id the log shows as sent, from any run).
   */
  let known = splitLog(logText);
  const see = (it) => { const raw = logOf(it); known = mergeLog(splitLog(raw), known); return raw; };
  const view = () => known.join('\n');
  const update = async (fields, cur) => {
    const it = cur === undefined ? await readItem() : cur;
    if (it) see(it);
    known.push(...lines.splice(0).map(safeLog).filter((l) => l.trim() && !known.includes(l)));
    logText = known.join('\n');
    const f = typeof fields === 'function' ? fields(logText, it) : fields;
    await items.updateRecordsAsync([{ id: recordId, fields: { ...f, [logField]: logText } }]);
  };
  /**
   * R3-M1: after the run's LAST write, keep re-reading (within the read budget) and put back any line this run knows that a racing
   * write dropped, until a read shows every known line AND no other recent run still going (its claim has no "done run" line yet).
   * Log only; it never changes Send, Sent at or the Quo id.
   */
  const othersGoing = () => {
    const recent = [...view().matchAll(/^claimed .* run (\S+) \(.* at (\d{4}-\d{2}-\d{2}T[\d:.]+Z)$/gm)]
      .filter((m) => m[1] !== runId && Math.abs(clock() - Date.parse(m[2])) < 10 * 60_000).map((m) => m[1]);
    return recent.filter((id) => !known.some((l) => l.startsWith(`done run ${id} `)));
  };
  const settleLog = async () => {
    while (reads < MAX_READS_PER_RUN) {
      const it = await readItem();
      if (!it) return;
      const raw = splitLog(logOf(it));
      see(it);
      if (known.every((l) => raw.includes(l))) { if (!othersGoing().length) return; continue; }
      logText = known.join('\n');
      await items.updateRecordsAsync([{ id: recordId, fields: { [logField]: logText } }]);
    }
  };
  /** The Quo message ID never shrinks: what the field holds now + every id the merged log shows as sent + this run's. */
  const quoUnion = (lg, it, extra = []) => [...new Set([...String(it?.getCellValue(F.quoMessageId) ?? '').split(',').map((x) => x.trim()).filter(Boolean), ...extra, ...sentIdsIn(lg)])];
  const sentIdsIn = (lg) => [...new Set(priorSends(lg).sent.values())];
  const runId = String(input.config().runId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || Math.random().toString(36).slice(2, 10);
  // the claim line carries the ISO time too: the Quo duplicate check looks back to the item's EARLIEST claim
  lines.push(`claimed ${hstStamp(clock())} run ${runId} (${recipient})${retryChecked ? ` from "${RETRY_CHECKED}"` : ''} at ${new Date(clock()).toISOString()}`);
  if (retryChecked) {
    // the person confirmed in Quo that the maybe-sent text(s) did not go: record it per guardian, then retry normally
    for (const g of [...prior.unconfirmed]) {
      if (prior.sent.has(g)) continue;
      lines.push(`checked: guardian ${g} not sent (Retry option, run ${runId})`);
      prior.unconfirmed.delete(g);
    }
  }
  await update({ [F.sendSms]: { name: SENDING } }, rec); // rec was read just now
  /** A claim line NEWER than this run's (another run holds the item), or null. */
  const newerClaim = (lg) => {
    const c = claimsIn(lg);
    const mine = c.lastIndexOf(runId);
    const later = (mine < 0 ? c : c.slice(mine + 1)).filter((x) => x !== runId);
    return later.length ? later[later.length - 1] : null;
  };
  // every run that claimed ends with exactly one "done run <id>" line (other runs wait for it before they stop checking the log)
  const finish = async (fields, result, reason, cur) => { lines.push(`done run ${runId} (${reason ? `${result}: ${reason}` : result})`); await update(fields, cur); await settleLog(); for (const l of logText.split('\n').slice(-4)) say(l); return reason ? { result, reason } : { result }; };
  // DSB review L1: re-read; go on only if this run's claim is the latest and the item is still "Sending"
  const again = await readItem();
  if (!again) { say('stopped: record not found after claiming; nothing sent by this run'); return { result: 'stopped', reason: 'not_found' }; }
  see(again);
  const againLog = view();
  {
    const holder = newerClaim(againLog);
    if (holder) {
      lines.push(`stopped run ${runId}: left to run ${holder || '(unknown)'} (its claim is newer); nothing sent by this run`);
      return finish({}, 'stopped', 'claim_lost', again);
    }
  }
  // who already has (or MAY have) the text comes from the post-claim re-read
  prior = priorSends(againLog);
  const priorIds = [...prior.sent.values()];
  // nothing more is sent in this run: the item's state then depends on whether an EARLIER run already texted someone
  const stopNoSend = (result, reason, stateIfNone, cur) => finish((lg, it) => {
    const ids = quoUnion(lg, it);
    return ids.length ? { [F.sendSms]: { name: PARTIAL }, [F.quoMessageId]: ids.join(',') } : { [F.sendSms]: { name: stateIfNone } };
  }, result, reason, cur);
  // 2. resolve recipients by slot (THE shared rule), reading only the picked slots
  const want = recipient === 'Guardian 1' ? ['g1'] : recipient === 'Guardian 2' ? ['g2'] : ['g1', 'g2'];
  const studentIds = (Array.isArray(rec.getCellValue(F.student)) ? rec.getCellValue(F.student) : []).map((x) => x?.id).filter(Boolean);
  const data = { students: [], guardians: {} };
  if (studentIds.length && studentIds.length <= MAX_STUDENTS) {
    reads++;
    const sRecs = (await base.getTable(S.students).selectRecordsAsync({ recordIds: studentIds, fields: [S.guardian1, S.guardian2] })).records;
    const gIds = new Set();
    for (const sid of studentIds) {
      const st = sRecs.find((r) => r.id === sid);
      if (!st) { data.students.push({ id: sid, ok: false }); continue; }
      const ids = (f) => (Array.isArray(st.getCellValue(f)) ? st.getCellValue(f) : []).map((x) => x?.id);
      const row = { id: sid, ok: true, g1: want.includes('g1') ? ids(S.guardian1) : [], g2: want.includes('g2') ? ids(S.guardian2) : [] };
      if (row.g1.length <= MAX_GUARDIANS_PER_SLOT && row.g2.length <= MAX_GUARDIANS_PER_SLOT) [...row.g1, ...row.g2].forEach((g) => gIds.add(g));
      data.students.push(row);
    }
    const list = [...gIds].filter(isRecId);
    if (list.length) reads++;
    // GDB-29: where the site has a needs_verification field, read it with the phone; a base without it -> everyone unverified
    const gTable = base.getTable(S.guardians);
    let nvInBase = false;
    if (S.needsVerification) { try { gTable.getField(S.needsVerification); nvInBase = true; } catch { nvInBase = false; } }
    const gFields = S.needsVerification && nvInBase ? [S.phone, S.needsVerification] : [S.phone];
    const gRecs = list.length ? (await gTable.selectRecordsAsync({ recordIds: list, fields: gFields })).records : [];
    for (const g of gRecs) {
      data.guardians[g.id] = { ok: true, phone: g.getCellValue(S.phone) != null ? String(g.getCellValue(S.phone)) : null };
      if (S.needsVerification) data.guardians[g.id].unverified = guardianUnverified(nvInBase ? g.getCellValue(S.needsVerification) : null, nvInBase);
    }
  } else data.students = studentIds.map((id) => ({ id, ok: true, g1: [], g2: [] }));
  const res = resolveRecipients(data, recipient);
  let fetches = 0;
  /**
   * Sent at is set = another run finished this item. Its log lines may have been overwritten by a racing write (no compare-and-set),
   * so ask Quo which of these guardians already have this text and log them; then put Sent back and stop. Never POSTs.
   */
  const alreadySent = async (to, cur) => {
    for (const r of to) {
      if (priorSends(view()).sent.has(r.id) || fetches + 1 > MAX_FETCHES_PER_RUN) continue;
      fetches++;
      const d = await quoDuplicate({ fetchImpl, key, from, to: r.e164, content, sinceIso: earliestClaimIso(view(), started) });
      if (d.kind === 'found') lines.push(`sent run ${runId}: ${slotWord(r)} guardian ${r.id}, Quo ${d.id} (found in Quo; its log line was overwritten)`);
    }
    lines.push(`stopped run ${runId}: already sent by another run (Sent at set); nothing sent by this run`);
    return finish((lg, it) => ({ [F.sendSms]: { name: SENT }, [F.quoMessageId]: quoUnion(lg, it).join(',') }), 'stopped', 'already_sent', cur);
  };
  const vEarly = res.ok ? validateRecipients(res.recipients, allowRaw, S.site) : { ok: false };
  // DSB audit review M1: the first read may be stale. Sent at set after the claim = everyone already has it: put Sent back, stop.
  if (again.getCellValue(F.sentAt)) return alreadySent(vEarly.ok ? vEarly.to : [], undefined);
  if (choiceName(again.getCellValue(F.sendSms)) !== SENDING) {
    // this run still holds the item, but Send was changed by hand while claiming: end with a final state, never silently
    lines.push(`stopped run ${runId}: Send was changed while claiming; nothing sent by this run. Retry: set Send = "${RETRY_CHECKED}"`);
    return stopNoSend('stopped', 'claim_lost', NOT_SENT);
  }
  // GDB-29: unverified guardians are never texted; every picked guardian unverified -> nothing sent
  const heldLine = (r) => `not texted run ${runId}: ${slotWord(r)} guardian ${r.id} needs verification (unverified, not texted)`;
  if (!res.ok && res.reason === 'all_unverified') {
    for (const r of res.skipped) lines.push(heldLine(r));
    lines.push('not sent (all_unverified): every picked guardian needs verification; nothing sent to anyone in this run');
    return stopNoSend('not_sent', 'all_unverified', NOT_SENT);
  }
  if (!res.ok) { lines.push(`stopped: couldn't resolve guardians (${res.reason}); nothing sent to anyone in this run`); return stopNoSend('stopped', res.reason, NOT_SENT); }
  for (const r of res.skipped || []) lines.push(heldLine(r));
  // 3. validate EVERY recipient before sending any
  const v = vEarly;
  if (!v.ok) { lines.push(`not sent (${v.reason}): ${res.recipients.map(slotWord).join(', ')}; nothing sent to anyone in this run`); return stopNoSend('not_sent', v.reason, v.state); }
  // M1: an earlier run may have texted someone without a confirmed result -> a person checks Quo first; nobody is texted now
  const mayLine = (r, why) => `stopped run ${runId}: ${slotWord(r)} guardian ${r.id} MAY already have the text ${why}. Check Quo; if it did not go, set Send = "${RETRY_CHECKED}". Nothing more sent in this run`;
  const unsure = v.to.filter((r) => prior.unconfirmed.has(r.id) && !prior.sent.has(r.id));
  if (unsure.length) {
    for (const r of unsure) lines.push(mayLine(r, 'from an earlier run (no answer, or the run was cut off)'));
    return finish((lg, it) => ({ [F.sendSms]: { name: SENDING }, ...(quoUnion(lg, it).length ? { [F.quoMessageId]: quoUnion(lg, it).join(',') } : {}) }), 'stopped', 'unconfirmed_earlier_send');
  }
  // 4. send, one number per message, one after another. Each guardian: re-read, log "sending", re-read, check Quo for an earlier
  //    copy, POST, then save its Quo id at once (H1: a run killed mid-way still shows who got the text). Stop at the first
  //    non-success, at the run deadline, or before the per-run read limit.
  const outcomes = [];
  const newIds = [];
  let stopReason = null;
  /** The Quo message ID while sending: every Quo id the merged log shows as sent (any run) plus this run's. */
  const idsField = (lg, it) => {
    const ids = quoUnion(lg, it, [...priorIds, ...newIds]);
    return ids.length ? { [F.quoMessageId]: ids.join(',') } : {};
  };
  /** The final state through planResult (the remaining guardians "not tried"); the Quo id = every id the merged log shows as sent. */
  const final = (cur, reason) => {
    const plan = planResult(v.to, outcomes, clock(), { runId, stopReason });
    lines.push(...plan.lines);
    return finish((lg, it) => {
      const ids = quoUnion(lg, it, plan.fields.quoIds.split(',').filter(Boolean));
      // never downgrade an item another run already finished (Sent at set)
      if (it?.getCellValue(F.sentAt)) return { [F.sendSms]: { name: SENT }, [F.quoMessageId]: ids.join(',') };
      const fields = { [F.sendSms]: { name: plan.fields.state }, [F.quoMessageId]: ids.join(',') };
      if (plan.fields.state === SENT) fields[F.sentAt] = plan.fields.sentAt;
      return fields;
    }, plan.result, reason, cur);
  };
  /**
   * DSB audit review M1 + R3-M2: does this run still hold the item for guardian r? -> 'ok' | 'other_sent' (another run's log shows
   * r as sent: skip r) | 'other_maybe' (another run MAY have texted r) | 'lost' (Sending changed, Sent at set, a newer claim, or
   * this run's own "sending" line missing on the second read).
   */
  const holds = (it, r, needMine) => {
    if (!it) return 'lost';
    const raw = see(it);
    const lg = view();
    if (choiceName(it.getCellValue(F.sendSms)) !== SENDING || it.getCellValue(F.sentAt) || newerClaim(lg)) return 'lost';
    const others = priorSends(lg.split('\n').filter((l) => !l.includes(` run ${runId}:`)).join('\n'));
    if (others.sent.has(r.id)) return 'other_sent';
    if (others.unconfirmed.has(r.id)) return 'other_maybe';
    // this run's "sending" line must be in the RAW read: if a racing write dropped it, another run may not see it -> don't POST
    if (needMine && !splitLog(raw).includes(safeLog(`sending run ${runId}: ${slotWord(r)} guardian ${r.id}`))) return 'lost';
    return 'ok';
  };
  /**
   * Lost the item before texting r. If ANOTHER run's claim is newer, leave everything to it ("left to run X"). Else (a person
   * changed Send, or nobody else holds it) end with a final state through planResult: r and the rest "not tried (claim lost)".
   */
  const lostAt = async (it, r, wroteSending) => {
    if (it?.getCellValue(F.sentAt)) {
      if (wroteSending) lines.push(`failed run ${runId}: ${slotWord(r)} guardian ${r.id}, another run finished the item (not sent by this run)`);
      return alreadySent(v.to, it);
    }
    if (wroteSending) lines.push(`failed run ${runId}: ${slotWord(r)} guardian ${r.id}, claim lost before sending (not sent)`);
    const holder = newerClaim(view());
    if (holder) {
      lines.push(`stopped run ${runId}: left to run ${holder} (its claim is newer); nothing more sent by this run`);
      say(`stopped: claim lost before sending ${slotWord(r)}; left to run ${holder}`);
      return finish(idsField, 'stopped', 'claim_lost', it);
    }
    if (wroteSending) outcomes.push({ kind: 'failed' });
    stopReason = 'claim lost';
    return final(it, 'claim_lost');
  };
  for (const r of v.to) {
    if (prior.sent.has(r.id)) {
      const id = prior.sent.get(r.id);
      outcomes.push({ kind: 'prior', id });
      lines.push(`skipped run ${runId}: ${slotWord(r)} guardian ${r.id} already sent, Quo ${id}`);
      continue;
    }
    if (clock() - started >= deadlineMs) { stopReason = 'run deadline'; break; }
    // reads per text: before + after the "sending" line; plus one for the final write and one to check it (settleLog)
    if (reads + READS_PER_TEXT + 2 > MAX_READS_PER_RUN) { stopReason = 'read limit'; break; }
    if (fetches + 2 > MAX_FETCHES_PER_RUN) { stopReason = 'fetch limit'; break; }
    const skipOther = (it) => {
      const id = priorSends(view().split('\n').filter((l) => !l.includes(` run ${runId}:`)).join('\n')).sent.get(r.id);
      outcomes.push({ kind: 'prior', id });
      lines.push(`skipped run ${runId}: ${slotWord(r)} guardian ${r.id} already sent by another run, Quo ${id}`);
    };
    const before = await readItem();
    let h = holds(before, r, false);
    if (h === 'lost') return lostAt(before, r, false);
    if (h === 'other_sent') { skipOther(before); continue; }
    if (h === 'other_maybe') { lines.push(mayLine(r, 'from another run that is still sending')); outcomes.push({ kind: 'no_answer' }); stopReason = `stopped: another run may be texting ${slotWord(r)}`; return final(before, 'unconfirmed_other_run'); }
    lines.push(`sending run ${runId}: ${slotWord(r)} guardian ${r.id}`);
    await update(idsField, before); // before was read just now; also saves the previous guardian's "sent" line + Quo id
    const fresh = await readItem();
    h = holds(fresh, r, true);
    if (h === 'lost') return lostAt(fresh, r, true);
    if (h === 'other_sent') { lines.push(`failed run ${runId}: ${slotWord(r)} guardian ${r.id}, another run sent it first (not sent by this run)`); skipOther(fresh); continue; }
    if (h === 'other_maybe') { lines.push(`failed run ${runId}: ${slotWord(r)} guardian ${r.id}, another run is texting (not sent by this run)`); lines.push(mayLine(r, 'from another run that is still sending')); outcomes.push({ kind: 'no_answer' }); stopReason = `stopped: another run may be texting ${slotWord(r)}`; return final(fresh, 'unconfirmed_other_run'); }
    // DSB review item 4: Quo itself, right before the POST: an outgoing copy of THIS text to this guardian since the item's
    // earliest claim = already sent (don't POST). If Quo can't be read, stop as MAYBE sent (a person checks).
    fetches++;
    const dup = await quoDuplicate({ fetchImpl, key, from, to: r.e164, content, sinceIso: earliestClaimIso(view(), started) });
    if (dup.kind === 'found') {
      outcomes.push({ kind: 'sent', id: dup.id });
      newIds.push(dup.id);
      lines.push(`sent run ${runId}: ${slotWord(r)} guardian ${r.id}, Quo ${dup.id} (found in Quo, not sent again)`);
      continue; // saved by the next write (the next guardian's "sending" write, or the final write)
    }
    if (dup.kind === 'error') {
      outcomes.push({ kind: 'no_answer' });
      lines.push(`no answer run ${runId}: ${slotWord(r)} guardian ${r.id} - couldn't check Quo for an earlier copy, maybe sent - check Quo before any retry`);
      stopReason = `stopped: Quo check failed for ${slotWord(r)}`;
      break;
    }
    const { url, init } = quoRequest({ key, from, to: r.e164, content });
    fetches++;
    const o = await classifyQuo(Promise.resolve().then(() => fetchImpl(url, init)));
    outcomes.push(o);
    if (o.kind === 'sent') {
      newIds.push(o.id);
      lines.push(`sent run ${runId}: ${slotWord(r)} guardian ${r.id}, Quo ${o.id} (${o.status})`);
      continue; // H1: saved by the very next write (the next guardian's "sending" write, or the final write) - no POST comes first
    }
    if (o.kind === 'failed') { lines.push(`failed run ${runId}: ${slotWord(r)} guardian ${r.id}, Quo HTTP ${o.httpStatus} (not sent)`); stopReason = `stopped after Quo refused ${slotWord(r)}`; }
    else { lines.push(`no answer run ${runId}: ${slotWord(r)} guardian ${r.id} - ${o.httpStatus ? `Quo HTTP ${o.httpStatus}, ` : ''}maybe sent - check Quo before any retry`); stopReason = `stopped after no answer for ${slotWord(r)}`; }
    break;
  }
  // 5. the final state (a fresh read right before the write)
  return final(undefined, undefined);
}

const result = await runSendSms({ base, input, fetchImpl: fetch, now: () => Date.now(), log: (m) => console.log(m) });
output.set('result', result.result);
