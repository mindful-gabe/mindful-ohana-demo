// Staff ("Families" area for Renee's Office mode).
// Staff auth, any of:
//   1. Authorization: Bearer <FAMILY_STAFF_TOKEN>  (server-to-server, scripts)
//   2. mima_staff cookie: s1.<b64url json>.<hmac>, aud "mima-staff", 8 h, opened by
//      a) POST /family-api/staff/session with { handoff } — a 2-minute single-use token minted by the iPad app's server on
//         `test` AFTER the Admin PIN, with the shared FAMILY_STAFF_HANDOFF_SECRET (see mintStaffHandoff below), or
//      b) POST /family-api/staff/session with Bearer FAMILY_STAFF_TOKEN + { name } (manual sign-in on the staff page).
import crypto from 'node:crypto';
import { NEEDS_NOTE, buildNotes, checkStoredChange, findDuplicate } from './changes.mjs';

export const STAFF_AUD = 'mima-staff';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('base64url');
function safeEq(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
export const cleanStaffName = (n) => String(n || '').replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 30);

/** For the iPad app server on `test` (import this file; it has no other dependencies). */
export function mintStaffHandoff({ staffName, secret, now = Date.now(), seconds = 120, personal = false }) {
  if (!secret || secret.length < 32) throw new Error('handoff secret missing');
  // Family photos P1: `per` = the iPad confirmed the coach's PERSONAL PIN (photo uploads need a named coach; shared PIN = no).
  const p = { aud: 'mima-staff-handoff', name: cleanStaffName(staffName) || 'Staff', exp: Math.floor(now / 1000) + Math.min(seconds, 300), n: crypto.randomBytes(9).toString('base64url'), ...(personal ? { per: 1 } : {}) };
  const body = b64(p);
  return `fsh.${body}.${hmac(secret, `fsh.${body}`)}`;
}
export function verifyStaffHandoff(token, secret, now = Date.now()) {
  if (!secret || typeof token !== 'string' || token.length > 600) return null;
  const [k, body, sig] = token.split('.');
  if (k !== 'fsh' || !body || !sig || !safeEq(sig, hmac(secret, `fsh.${body}`))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (p.aud !== 'mima-staff-handoff' || typeof p.exp !== 'number' || p.exp * 1000 <= now || p.exp * 1000 > now + 300_000) return null;
    return p;
  } catch {
    return null;
  }
}
export function signStaffSession({ name, gym, now = Date.now(), hours = 8, personal = false }, secret) {
  const body = b64({ aud: STAFF_AUD, gym, name, iat: Math.floor(now / 1000), exp: Math.floor(now / 1000) + hours * 3600, ...(personal ? { per: 1 } : {}) });
  return `s1.${body}.${hmac(secret, `s1.${body}`)}`;
}
export function verifyStaffSession(token, secret, { now = Date.now(), gym } = {}) {
  if (typeof token !== 'string' || token.length > 800) return null;
  const [k, body, sig] = token.split('.');
  if (k !== 's1' || !body || !sig || !safeEq(sig, hmac(secret, `s1.${body}`))) return null;
  try {
    const p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (p.aud !== STAFF_AUD || (gym && p.gym !== gym) || typeof p.exp !== 'number' || p.exp * 1000 <= now) return null;
    return p;
  } catch {
    return null;
  }
}
export const staffCookie = (t) => `mima_staff=${t}; Path=/family-api; HttpOnly; Secure; SameSite=Strict; Max-Age=${8 * 3600}`;
export const STAFF_CLEAR_COOKIE = 'mima_staff=; Path=/family-api; HttpOnly; Secure; SameSite=Strict; Max-Age=0';

/** Returns { name, via } or null. */
export function createStaffAuth(cfg, now) {
  return function staffAuth(req) {
    const bearer = (/^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') || '') || [])[1] || '';
    if (bearer && cfg.staffToken && safeEq(bearer, cfg.staffToken)) return { name: 'Staff', via: 'token' };
    const c = /(?:^|;\s*)mima_staff=(s1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)/.exec(req.headers.get('cookie') || '');
    const p = c ? verifyStaffSession(c[1], cfg.secret, { now: now(), gym: cfg.gym }) : null;
    return p ? { name: p.name, via: 'session', personal: p.per === 1 } : null;
  };
}

const STAFF_STATUSES = ['new', 'in_review', 'approved', 'declined', 'done'];
const RISK_ORDER = { billing: 0, low: 1, info: 2 };

export function createStaffRoutes({ cfg, requests, community, kids, board, directory, limiter, now, tag, json, err, body, staffAuth, onSetCookie, reviewedSignOff, applier = null, audit = null, log = () => {} }) {
  const used = new Map(); // handoff nonce -> exp (single use per instance; 2-minute life keeps this tiny)
  const iso = (ms) => new Date(ms).toISOString();

  function staffRequest(r) {
    const { guardianIds, familyId, ...rest } = r;
    // Renee sees the real before/after values; the family's own summary is masked.
    if (r.type === 'profile_change' && r.payload?.change) {
      const c = r.payload.change;
      rest.summary = `Change ${String(c.label).toLowerCase()} for ${c.who || r.studentName || 'a parent'}: ${c.before || '(blank)'} -> ${c.after}`;
    }
    return { ...rest, guardianIds, familyTag: tag(familyId) };
  }

  return async function route(route, req, ip) {
    const ipTag = tag(`ip:${ip}`);
    if (route === 'POST /family-api/staff/session') {
      if (!limiter.hit(`ss:${ipTag}`, 10, 15 * 60_000)) return err(429, 'slow_down', 'Too many tries. Wait 15 minutes.');
      const b = await body(req, 2000);
      let name = null;
      let personal = false;
      if (b.handoff) {
        const p = verifyStaffHandoff(b.handoff, cfg.staffHandoffSecret, now());
        if (!p || used.has(p.n)) return err(401, 'bad_handoff', 'That link expired. Open Families again from Office mode.');
        used.set(p.n, p.exp);
        for (const [n, e] of used) if (e * 1000 < now()) used.delete(n);
        name = p.name;
        personal = p.per === 1;
      } else {
        const who = staffAuth(req);
        if (!who || who.via !== 'token') return err(401, 'staff_only', 'Staff only.');
        name = cleanStaffName(b.name);
        if (!name) return err(400, 'bad_payload', 'Add your first name (it goes on the audit trail).');
      }
      const c = staffCookie(signStaffSession({ name, gym: cfg.gym, now: now(), personal }, cfg.secret));
      if (onSetCookie) onSetCookie(c);
      return json(200, { ok: true, name }, { 'set-cookie': c });
    }
    if (route === 'POST /family-api/staff/session/signout') return json(200, { ok: true }, { 'set-cookie': STAFF_CLEAR_COOKIE });

    const staff = staffAuth(req);
    if (!staff) return err(401, 'staff_only', 'Staff only.');

    if (route === 'GET /family-api/staff/me') return json(200, { name: staff.name, flags: cfg.flags });

    if (route === 'GET /family-api/staff/summary') {
      const all = await requests.listAll();
      const out = { requests: all.filter((r) => r.status === 'new' || r.status === 'in_review').length, billing: all.filter((r) => r.risk === 'billing' && ['new', 'in_review'].includes(r.status)).length, replies: all.filter((r) => r.replyDraft && !r.replyReview?.sentAt).length };
      if (cfg.flags.kids && kids) {
        out.consents = (await kids.list('consent')).filter((c) => c.status === 'pending').length;
        const mod = (await kids.list('mod')).filter((x) => x.status === 'open');
        out.moderation = mod.length;
        out.urgent = mod.filter((x) => x.priority >= 3).length;
        out.events = (await kids.list('event')).filter((e) => e.status === 'pending').length;
      }
      if (cfg.flags.community && community) {
        out.introductions = (await community.allRecs()).filter((r) => r.status === 'accepted' && !r.introducedAt).length;
        out.grants = (await community.listGrants()).filter((g) => g.kind === 'grant' && !g.revoked && g.uses < g.maxUses && Date.parse(g.linkExpiresAt) > now()).length;
        out.links = (await community.listLinks()).filter((l) => !l.revoked && (!l.expiresAt || Date.parse(l.expiresAt) > now())).length;
      }
      if (cfg.flags.studioEvents && board) out.studioEvents = (await board.list('sevent')).filter((e) => e.status === 'draft').length;
      if (cfg.flags.invites && board) out.invites = (await board.list('invite')).filter((i) => !i.usedAt && !i.revokedAt && Date.parse(i.expiresAt) > now()).length;
      if (cfg.flags.emailReplies) out.emailQueue = all.filter((r) => r.replyDraft && !r.replyReview?.sentAt && r.replyChannel === 'email' && !(r.replyReturned && r.replyReturned.at >= (r.replyDraftedAt || '')) && r.status !== 'withdrawn').length;
      if (cfg.flags.opportunities && board) out.opportunities = (await board.list('opp')).filter((o) => o.status === 'pending').length;
      return json(200, out);
    }

    if (route === 'GET /family-api/staff/requests') {
      const all = (await requests.listAll()).filter((r) => r.type !== 'invite' && (r.status !== 'withdrawn' || Date.parse(r.updatedAt || r.createdAt) > now() - 7 * 86400_000));
      all.sort((a, b) => {
        const open = (r) => (['new', 'in_review'].includes(r.status) ? 0 : 1);
        return open(a) - open(b) || RISK_ORDER[a.risk] - RISK_ORDER[b.risk] || a.createdAt.localeCompare(b.createdAt);
      });
      return json(200, { requests: all.slice(0, 300).map(staffRequest) });
    }
    // t281u: one approval path for every parent change. Approve (and, only if the apply flag is on, write exactly that one field
    // to Airtable) or Decline. Decline notifies nobody. No risk tiers.
    if (route === 'GET /family-api/staff/audit') return json(200, { entries: audit ? (await audit.list()).slice(-200) : [] });
    const dc = /^POST \/family-api\/staff\/requests\/(frq_[A-Za-z0-9_-]{20})\/(decide|apply)$/.exec(route);
    if (dc) {
      if (!limiter.hit(`dc:${tag(staff.name)}`, 60, 60_000)) return err(429, 'slow_down', 'Slow down a little.');
      const b = dc[2] === 'decide' ? await body(req, 2000) : {};
      const r = await requests.get(dc[1]);
      if (!r || r.gym !== cfg.gym || r.type !== 'profile_change') return err(404, 'not_found', 'Not found.');
      const at = iso(now());
      const who = `staff:${cleanStaffName(staff.name) || 'Staff'}`;
      const note = String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 300);
      async function applyNow() {
        let chk;
        try {
          chk = checkStoredChange(r);
        } catch {
          return { ok: false, code: 'bad_change', message: 'This request is not on the approved field list.' };
        }
        if (!cfg.flags.applyChanges || !applier) return { ok: false, code: 'apply_off', message: 'Approved. Writing to Airtable is switched off, so nothing was changed there yet.' };
        const c = r.payload.change;
        // Re-read the live value: if someone else changed it since the parent asked, refuse instead of overwriting.
        let live = null;
        if (c.kind === 'guardian') {
          const g = (await directory.loadGuardianProfiles([c.recordId]))[0];
          live = g ? (chk.spec.type === 'yesno' ? (g[c.field] ? 'yes' : 'no') : g[c.field] || '') : null;
        } else {
          const st = (await directory.loadStudents([c.recordId]))[0];
          live = st ? st[c.field] || '' : null;
        }
        if (live === null) return { ok: false, code: 'not_found', message: 'That record was not found in Airtable.' };
        if (String(live).trim() !== String(c.before).trim()) return { ok: false, code: 'changed', message: 'That value changed in Airtable after the parent asked. Decline it and ask them to send it again.' };
        const dup = await findDuplicate(directory, c);
        if (dup) return { ok: false, code: 'duplicate', message: `Duplicate ${chk.spec.label.toLowerCase()} on ${dup.name}. Nothing was changed.` };
        // Admin notes are re-read INSIDE the applier, right before the PATCH, so a note added a moment ago is kept.
        let notesLine = null;
        const notesFn = NEEDS_NOTE.includes(c.key)
          ? async () => {
              const cur = (await directory.loadGuardianProfiles([c.recordId]))[0];
              const n = buildNotes(c, cur?.adminNotes || '', cleanStaffName(staff.name) || 'Staff', now());
              notesLine = n.line;
              return n.value;
            }
          : null;
        const out = await applier.apply(c, notesFn ? { notes: notesFn } : {});
        if (out.ok && audit) await audit.append({ at, requestId: r.id, recordId: c.recordId, table: chk.spec.tableName, field: chk.spec.fieldName, key: c.key, old: c.before, new: c.after, approver: cleanStaffName(staff.name) || 'Staff', ...(notesLine ? { adminNotesLine: notesLine } : {}) });
        if (!out.ok) return { ok: false, code: 'airtable_error', message: `Airtable did not accept the change (${out.status || 'error'}). Nothing was changed.` };
        return { ok: true };
      }
      if (dc[2] === 'decide') {
        if (!['approve', 'decline'].includes(b.decision)) return err(400, 'bad_payload', 'Choose approve or decline.');
        if (!['new', 'in_review'].includes(r.status)) return err(409, 'already_decided', 'This one was already decided.');
        if (b.decision === 'decline') {
          r.status = 'declined';
          r.updatedAt = at;
          r.history = [...(r.history || []), { at, by: who, status: 'declined', note }];
          await requests.put(r);
          log(`staff decide declined ${tag(r.id)} by=${tag(who)}`);
          return json(200, { request: staffRequest(r) });
        }
        {
          // Block approving a change that would give two guardians the same email or phone (also checked again at write time).
          let c0 = null;
          try { c0 = checkStoredChange(r) && r.payload.change; } catch { /* surfaced by applyNow */ }
          const dup = c0 ? await findDuplicate(directory, c0) : null;
          if (dup) {
            log(`staff decide blocked ${tag(r.id)} duplicate field=${c0.key}`);
            return err(409, 'duplicate', `Duplicate ${String(c0.label).toLowerCase()} on ${dup.name}. Decline it, or fix the other record first.`);
          }
        }
        r.status = 'approved';
        r.updatedAt = at;
        r.history = [...(r.history || []), { at, by: who, status: 'approved', note }];
        const a = await applyNow();
        if (a.ok) {
          r.applied = true;
          r.appliedAt = at;
          r.status = 'done';
          r.history.push({ at, by: 'server', status: 'done', note: `wrote ${r.payload.change.key} to Airtable` });
        } else {
          r.applied = false;
          r.applyNote = a.code;
          r.history.push({ at, by: 'server', status: 'approved', note: `not written: ${a.code}` });
        }
        await requests.put(r);
        log(`staff decide approved ${tag(r.id)} by=${tag(who)} field=${r.payload.change.key} applied=${a.ok ? 1 : 0}${a.ok ? '' : ` why=${a.code}`}`);
        return json(200, { request: staffRequest(r), applied: !!a.ok, message: a.ok ? 'Approved and updated in Airtable.' : a.message });
      }
      // POST .../apply: write an already-approved change once the apply flag has been turned on.
      if (r.status !== 'approved' || r.applied) return err(409, 'not_pending', 'Nothing waiting to be written for this one.');
      const a = await applyNow();
      r.updatedAt = at;
      if (a.ok) {
        r.applied = true;
        r.appliedAt = at;
        r.status = 'done';
      }
      r.history = [...(r.history || []), { at, by: who, status: r.status, note: a.ok ? `wrote ${r.payload.change.key} to Airtable` : `not written: ${a.code}` }];
      await requests.put(r);
      log(`staff apply ${tag(r.id)} by=${tag(who)} applied=${a.ok ? 1 : 0}${a.ok ? '' : ` why=${a.code}`}`);
      return a.ok ? json(200, { request: staffRequest(r), applied: true }) : err(409, a.code, a.message);
    }
    const rq = /^POST \/family-api\/staff\/requests\/(frq_[A-Za-z0-9_-]{20})$/.exec(route);
    if (rq) {
      const b = await body(req, 6000);
      const r = await requests.get(rq[1]);
      if (!r || r.gym !== cfg.gym) return err(404, 'not_found', 'Not found.');
      if (r.status === 'withdrawn') return err(409, 'withdrawn', 'The family withdrew this request.');
      if (r.type === 'profile_change' && b.status !== undefined && b.status !== r.status) return err(400, 'use_decide', 'Use Approve or Decline for profile changes.');
      const at = iso(now());
      if (b.status !== undefined) {
        if (!STAFF_STATUSES.includes(b.status)) return err(400, 'bad_payload', 'Unknown status.');
        r.status = b.status;
      }
      if (b.adminNote !== undefined) r.adminNote = String(b.adminNote).slice(0, 1000);
      if (b.replyChannel !== undefined) {
        // v1.14.117: an in-app message is answered in the app only; it can't be switched to a text or an email.
        if (r.replyChannel === 'app') return err(409, 'app_message', 'This message is answered in the app. Use Post in app.');
        // Phase 6: email replies only when FAMILY_FLAG_EMAIL_REPLIES is on; SMS (Quo) stays the default.
        if (!['sms', 'email'].includes(b.replyChannel) || (b.replyChannel === 'email' && !cfg.flags.emailReplies)) return err(400, 'bad_payload', 'Replies go by text unless email replies are turned on.');
        if (r.replyReview?.sentAt) return err(409, 'already_sent', 'A reply was already sent.');
        r.replyChannel = b.replyChannel;
      }
      if (b.replyDraft !== undefined) {
        if (r.replyReview?.sentAt) return err(409, 'already_sent', 'A reply was already sent.');
        r.replyDraft = String(b.replyDraft || '').trim().slice(0, 1200) || null;
        r.replyDraftedAt = at;
        r.replyDraftedBy = staff.name;
        delete r.replyReturned; // a new draft goes back into the coach queue
      }
      r.updatedAt = at;
      r.history = [...(r.history || []), { at, by: `staff:${staff.name}`, status: r.status, note: b.status !== undefined ? 'status' : b.replyDraft !== undefined ? 'reply drafted' : 'note' }];
      await requests.put(r);
      return json(200, { request: staffRequest(r) });
    }
    // Contract for the coach end-of-day review queue on `test` (it approves + sends via Quo, then calls /sent).
    if (route === 'GET /family-api/staff/replies') {
      // Phase 6: SMS items only by default, so a queue that doesn't know about email never texts an email item.
      // ?channel=email or ?channel=all lists email items too (approve those with POST /staff/replies/:id/send-email).
      const want = new URL(req.url).searchParams.get('channel') || 'sms';
      // v1.14.117: in-app messages (replyChannel 'app') are never in the text / email queue: they are posted in the app only.
      const list = (await requests.listAll()).filter((r) => r.replyChannel !== 'app' && r.replyDraft && !r.replyReview?.sentAt && (want === 'all' || (r.replyChannel === 'email' ? 'email' : 'sms') === want));
      return json(200, { replies: list.map((r) => ({ requestId: r.id, studentName: r.studentName, guardianIds: r.guardianIds, type: r.type, status: r.status, draft: r.replyDraft, draftedAt: r.updatedAt, channel: r.replyChannel === 'email' ? 'email' : 'sms' })) });
    }
    // v1.14.117 (FAMILY_FLAG_MESSAGES): post a reviewed reply to an in-app message IN THE APP. No text, no email, no Quo.
    const pm = /^POST \/family-api\/staff\/messages\/(frq_[A-Za-z0-9_-]{20})\/post$/.exec(route);
    if (pm) {
      if (!cfg.flags.messages) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
      const b = await body(req, 2000);
      const r = await requests.get(pm[1]);
      if (!r || r.gym !== cfg.gym || r.replyChannel !== 'app') return err(404, 'not_found', 'Not found.');
      if (!r.replyDraft) return err(409, 'no_draft', 'Write the reply first.');
      if (r.replyReview?.sentAt) return err(409, 'already_posted', 'Already posted.');
      const reviewedBy = cleanStaffName(b.reviewedBy || staff.name);
      if (!reviewedBy) return err(400, 'bad_payload', 'Who reviewed it?');
      const at = iso(now());
      r.reply = r.replyDraft.includes('message reviewed by') ? r.replyDraft : `${r.replyDraft}\n${reviewedSignOff(reviewedBy)}`;
      r.replyReview = { reviewedBy, approvedAt: at, sentAt: at, channel: 'app' };
      if (r.status === 'new' || r.status === 'in_review') r.status = 'done';
      r.updatedAt = at;
      r.history = [...(r.history || []), { at, by: `staff:${staff.name}`, status: r.status, note: 'reply posted in the app' }];
      await requests.put(r);
      log(`staff message posted ${tag(r.id)} by=${tag(staff.name)}`);
      return json(200, { request: staffRequest(r) });
    }
    const rs = /^POST \/family-api\/staff\/replies\/(frq_[A-Za-z0-9_-]{20})\/sent$/.exec(route);
    if (rs) {
      const b = await body(req, 4000);
      const r = await requests.get(rs[1]);
      if (!r || !r.replyDraft) return err(404, 'not_found', 'Not found.');
      if (r.replyChannel === 'app') return err(409, 'app_message', 'This message is answered in the app. Use Post in app.');
      if (r.replyReview?.sentAt) return err(409, 'already_sent', 'Already marked sent.');
      if (r.replyChannel === 'email') return err(409, 'email_channel', 'This reply goes by email: approve it with POST /family-api/staff/replies/:id/send-email (the family function sends it).');
      const reviewedBy = cleanStaffName(b.reviewedBy);
      const text = String(b.text || '').trim().slice(0, 1600);
      if (!reviewedBy || !text) return err(400, 'bad_payload', 'reviewedBy and the sent text are required.');
      const sign = reviewedSignOff(reviewedBy);
      r.reply = text.includes('message reviewed by') ? text : `${text}\n${sign}`;
      r.replyReview = { reviewedBy, approvedAt: b.approvedAt || iso(now()), sentAt: iso(now()), channel: 'quo' };
      r.updatedAt = iso(now());
      r.history = [...(r.history || []), { at: r.updatedAt, by: `coach:${reviewedBy}`, status: r.status, note: 'reply sent' }];
      await requests.put(r);
      return json(200, { requestId: r.id, sentAt: r.replyReview.sentAt });
    }

    // Community lists for the staff area (the actions live in communityRoutes).
    if (route === 'GET /family-api/staff/grants' || route === 'GET /family-api/staff/verify-links' || /^POST \/family-api\/staff\/verify-links\//.test(route)) {
      if (!cfg.flags.community) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
      if (route === 'GET /family-api/staff/grants') {
        const all = await community.listGrants();
        const sessions = all.filter((g) => g.kind === 'session');
        const grants = all.filter((g) => g.kind === 'grant').sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200);
        const t = now();
        return json(200, {
          grants: grants.map((g) => ({ id: g.id, by: g.by, label: g.label, minutes: g.minutes, createdAt: g.createdAt, linkExpiresAt: g.linkExpiresAt, uses: g.uses, maxUses: g.maxUses, revoked: g.revoked, state: g.revoked ? 'revoked' : g.uses >= g.maxUses ? (sessions.some((s) => s.fromGrant === g.id && Date.parse(s.expiresAt) > t) ? 'in_use' : 'used') : Date.parse(g.linkExpiresAt) <= t ? 'expired' : 'unused' })),
          phoneSessionsToday: sessions.filter((s) => s.via === 'otp' && Date.parse(s.createdAt) > t - 86400_000).length,
        });
      }
      if (route === 'GET /family-api/staff/verify-links') {
        const links = (await community.listLinks()).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 200);
        const students = new Map((await directory.loadStudents([...new Set(links.map((l) => l.studentId))])).map((s) => [s.id, s]));
        const t = now();
        return json(200, {
          links: links.map((l) => {
            const s = students.get(l.studentId);
            return { id: l.id, studentName: s ? `${s.firstName} ${s.lastName}` : null, recipient: l.recipient, ttlLabel: l.ttlLabel, createdAt: l.createdAt, firstUsedAt: l.firstUsedAt, expiresAt: l.expiresAt, revoked: l.revoked, views: l.views.filter((v) => v.ok).length, refused: l.views.filter((v) => !v.ok).length, state: l.revoked ? 'revoked' : !l.firstUsedAt ? 'not_opened' : Date.parse(l.expiresAt) <= t ? 'expired' : 'open' };
          }),
        });
      }
      const rv = /^POST \/family-api\/staff\/verify-links\/(vl_[A-Za-z0-9_-]{16})\/revoke$/.exec(route);
      if (rv) {
        const l = await community.getLink(rv[1]);
        if (!l) return err(404, 'not_found', 'Not found.');
        l.revoked = true;
        await community.putLink(l);
        await community.log({ at: iso(now()), action: 'verify_link_revoked', who: `staff:${tag(staff.name)}`, link: tag(l.id) });
        return json(200, { id: l.id, revoked: true });
      }
    }
    return null; // not a staff-area route: the handler passes it on (community / kids staff routes)
  };
}
