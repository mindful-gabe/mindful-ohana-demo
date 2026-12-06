// Phase 5: staff invite links + the guardian welcome walkthrough, behind FAMILY_FLAG_INVITES (off by default).
// An invite link alone never signs anyone in: the guardian still proves the phone or email on file with a one-time code.
// Store kinds (Blobs "family-board" store, separate key prefixes): invite, onb (welcome-walkthrough progress), audit.
import crypto from 'node:crypto';
import { maskEmail, maskPhone, toE164US } from './otp.mjs';
import { normEmail } from './emailAuth.mjs';
import { REQUEST_SCHEMA, newRequestId, validateRequest } from './requests.mjs';

export const INVITE_DAYS = 7;
const DAY = 86400_000;
const newId = () => 'fi_' + crypto.randomBytes(12).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 16);

export function inviteText({ firstName, url, studio = 'Mindful Martial Arts', appName = 'Mindful Ohana', days = INVITE_DAYS }) {
  return `Aloha ${firstName || 'there'}! ${appName}, the ${studio} family app, is ready. Open this link to sign in; it works once and for ${days} days: ${url}`;
}

export function createInviteRoutes({ cfg, directory, store, requests, otp, email, limiter, now, tag, json, err, body, familySession, staffAuth, signedIn, issue, siteUrl = '', log = () => {} }) {
  const iso = (ms) => new Date(ms).toISOString();
  const hmac = (v) => crypto.createHmac('sha256', cfg.secret).update(v).digest('base64url');
  const audit = (action, who, detail = {}) => store.put('audit', { id: 'au_' + crypto.randomBytes(9).toString('base64url'), at: iso(now()), action, who, ...detail });
  const statusOf = (i) => (i.revokedAt ? 'revoked' : i.usedAt ? 'used' : Date.parse(i.expiresAt) <= now() ? 'expired' : i.openedAt ? 'opened' : 'waiting');

  async function lookup(contact) {
    const raw = String(contact || '').trim();
    if (raw.includes('@')) {
      const e = normEmail(raw);
      if (!e) return { error: 'Enter a full email address.' };
      return { via: 'email', contact: e, masked: maskEmail(e), gids: await directory.findGuardiansByEmail(e) };
    }
    const p = toE164US(raw);
    if (!p) return { error: 'Enter a 10-digit mobile number or an email address.' };
    return { via: 'phone', contact: p, masked: maskPhone(p), gids: await directory.findGuardiansByPhone(p) };
  }
  async function parse(token) {
    const m = /^(fi_[A-Za-z0-9]{16})\.([A-Za-z0-9_-]{32})$/.exec(String(token || ''));
    if (!m) return null;
    const inv = await store.get('invite', m[1]);
    if (!inv) return null;
    const want = Buffer.from(inv.h);
    const got = Buffer.from(hmac(`invite:${m[1]}:${m[2]}`));
    if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
    return inv;
  }
  const staffView = (i) => ({ id: i.id, via: i.via, contactMasked: i.contactMasked, guardianName: i.guardianName, childNames: i.childNames, createdBy: i.createdBy, createdAt: i.createdAt, expiresAt: i.expiresAt, openedAt: i.openedAt || null, usedAt: i.usedAt || null, revokedAt: i.revokedAt || null, queued: !!i.requestId, status: statusOf(i) });

  return async function route(route, req, ip) {
    if (!cfg.flags.invites) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
    const ipKey = tag(`ip:${ip}`);

    // ================= staff =================
    if (route.startsWith('GET /family-api/staff/invites') || route.startsWith('POST /family-api/staff/invites')) {
      const staff = staffAuth(req);
      if (!staff) return err(401, 'staff_only', 'Staff only.');
      if (route === 'POST /family-api/staff/invites/lookup') {
        const b = await body(req);
        const l = await lookup(b.contact);
        if (l.error) return err(400, 'bad_contact', l.error);
        if (!l.gids.length) return json(200, { match: null, via: l.via, contactMasked: l.masked });
        const fam = await directory.loadFamily(l.gids);
        return json(200, { via: l.via, contactMasked: l.masked, match: { guardianNames: fam.guardians.map((g) => g.firstName), children: fam.children.map((c) => ({ firstName: c.firstName, lastName: c.lastName, rank: c.rank || null })) } });
      }
      if (route === 'POST /family-api/staff/invites') {
        const b = await body(req);
        const l = await lookup(b.contact);
        if (l.error) return err(400, 'bad_contact', l.error);
        if (!l.gids.length) return err(404, 'no_match', 'No guardian with that number or email in the student records.');
        if (!limiter.hit(`inv:${tag(staff.name)}`, 60, 3600_000)) return err(429, 'slow_down', 'That is a lot of invites for one hour.');
        const fam = await directory.loadFamily(l.gids);
        const id = newId();
        const secret = crypto.randomBytes(24).toString('base64url');
        const url = `${siteUrl}/family#invite=${id}.${secret}`;
        const at = iso(now());
        const first = fam.guardians[0]?.firstName || '';
        const inv = { id, h: hmac(`invite:${id}:${secret}`), gids: [...new Set(l.gids)].sort(), via: l.via, contact: l.contact, contactMasked: l.masked, guardianName: first, childNames: fam.children.map((c) => c.firstName), createdBy: staff.name, createdAt: at, expiresAt: iso(now() + INVITE_DAYS * DAY), requestId: null };
        const message = inviteText({ firstName: first, url, studio: cfg.studio.name, appName: cfg.studio.appName });
        if (b.queue === true) {
          // Goes to the coach end-of-day review queue like any reply (it adds the reviewed-by sign-off and sends via Quo).
          const r = { id: newRequestId(), schema: REQUEST_SCHEMA, gym: cfg.gym, type: 'invite', risk: 'info', status: 'done', familyId: null, guardianIds: inv.gids, studentId: null, studentName: '', submittedBy: { via: 'staff', display: staff.name }, payload: { inviteId: id, channel: l.via }, summary: `App invite for ${first} (${l.masked})`, familyNote: '', replyDraft: message, replyChannel: l.via === 'email' ? 'email' : 'sms', replyDraftedAt: at, replyDraftedBy: staff.name, createdAt: at, updatedAt: at, history: [{ at, by: `staff:${staff.name}`, status: 'done', note: 'invite queued for coach review' }] };
          await requests.put(r);
          inv.requestId = r.id;
        }
        await store.put('invite', inv);
        await audit('invite_created', `staff:${staff.name}`, { invite: tag(id), via: l.via, queued: !!inv.requestId });
        log(`${route} 201 via=${l.via} queued=${inv.requestId ? 1 : 0}`);
        // The link is shown to staff once (to copy, or to show on the iPad); only its hash is stored.
        return json(201, { invite: staffView(inv), url, message });
      }
      if (route === 'GET /family-api/staff/invites') {
        const all = (await store.list('invite')).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 300);
        return json(200, { invites: all.map(staffView) });
      }
      const rv = /^POST \/family-api\/staff\/invites\/(fi_[A-Za-z0-9]{16})\/revoke$/.exec(route);
      if (rv) {
        const inv = await store.get('invite', rv[1]);
        if (!inv) return err(404, 'not_found', 'Not found.');
        if (!inv.revokedAt && !inv.usedAt) {
          inv.revokedAt = iso(now());
          inv.contact = null;
          await store.put('invite', inv);
          await audit('invite_revoked', `staff:${staff.name}`, { invite: tag(inv.id) });
        }
        return json(200, { invite: staffView(inv) });
      }
      return err(404, 'not_found', 'Not found.');
    }

    // ================= guardian: open an invite, then prove the phone/email with a code =================
    if (route === 'POST /family-api/auth/invite' || route === 'POST /family-api/auth/invite/start' || route === 'POST /family-api/auth/invite/verify') {
      if (!limiter.hit(`ia:${ipKey}`, 30, 15 * 60_000)) return err(429, 'slow_down', 'Too many tries. Please wait 15 minutes.');
      const b = await body(req);
      const inv = await parse(b.invite);
      const st = inv ? statusOf(inv) : 'bad';
      if (!inv || !['waiting', 'opened'].includes(st)) return err(410, 'invite_gone', st === 'used' ? 'This invite was already used. Sign in with your phone or email below.' : 'This invite link has expired. Ask the studio for a new one, or sign in below.');
      if (route === 'POST /family-api/auth/invite') {
        if (!inv.openedAt) {
          inv.openedAt = iso(now());
          await store.put('invite', inv);
        }
        return json(200, { ok: true, firstName: inv.guardianName, via: inv.via, sentTo: inv.contactMasked, ready: inv.via === 'phone' ? !!otp : !!email });
      }
      if (route === 'POST /family-api/auth/invite/start') {
        if (!limiter.hit(`is:${tag(inv.id)}`, 3, 15 * 60_000)) return err(429, 'slow_down', 'Too many codes. Please wait 15 minutes.');
        const sent = inv.via === 'phone' ? (otp ? await otp.start(inv.contact) : null) : email ? await email.start('family', inv.contact, { gids: inv.gids }) : null;
        if (!sent) return err(503, inv.via === 'phone' ? 'phone_not_ready' : 'email_not_ready', 'Sign-in codes are not set up yet.');
        log(`${route} sent=${sent.ok ? 1 : 0} via=${inv.via}`);
        return json(200, { ok: true, sentTo: inv.contactMasked, link: inv.via === 'email' && !!email?.magicLink });
      }
      // verify
      const code = String(b.code ?? '').replace(/\D/g, '');
      if (code.length !== 6) return err(400, 'bad_code', 'Enter the 6-digit code.');
      const lk = `il:${tag(inv.id)}`;
      if (limiter.locked(lk)) return err(429, 'locked', 'Too many tries. Please wait 15 minutes and ask for a new code.');
      const r = inv.via === 'phone' ? await otp.check(inv.contact, code) : await email.check('family', inv.contact, code);
      if (!r.ok) {
        limiter.hit(`if:${lk}`, 100, 15 * 60_000);
        if (limiter.count(`if:${lk}`, 15 * 60_000) >= 5) limiter.lock(lk, 15 * 60_000);
        return err(401, 'bad_code', "That code didn't work. Check it and try again.");
      }
      // Re-check the record: the number or email must still belong to the same guardians.
      const now_gids = inv.via === 'phone' ? await directory.findGuardiansByPhone(inv.contact) : await directory.findGuardiansByEmail(inv.contact);
      const gids = inv.gids.filter((g) => now_gids.includes(g));
      if (!gids.length) return err(401, 'bad_code', "That code didn't work. Ask the studio for a new invite.");
      inv.usedAt = iso(now());
      inv.contact = null; // not kept after use
      await store.put('invite', inv);
      const sess = await issue(gids, inv.via);
      await audit('invite_used', `family:${tag(sess.fam)}`, { invite: tag(inv.id) });
      log(`${route} ok via=${inv.via}`);
      return signedIn(sess, inv.contactMasked);
    }

    // ================= guardian: welcome walkthrough progress =================
    if (route === 'GET /family-api/onboarding' || route === 'POST /family-api/onboarding') {
      const s = familySession(req);
      if (!s) return err(401, 'signed_out', 'Please sign in.');
      const key = tag(`onb:${s.fam}`);
      const rec = (await store.get('onb', key)) || { id: key, steps: {}, doneAt: null };
      if (route === 'GET /family-api/onboarding') return json(200, { done: !!rec.doneAt, steps: rec.steps });
      const b = await body(req, 2000);
      if (b.step === 'kids') {
        rec.steps.kids = iso(now());
        const missing = String(b.missing || '').replace(/\s+/g, ' ').trim().slice(0, 200);
        if (missing) {
          const fam = await directory.loadFamily(s.gids);
          const v = validateRequest('account_link', { name: fam.guardians[0]?.firstName || 'Family', childNames: missing }, { child: null, classes: [], today: '', flags: cfg.flags });
          const at = iso(now());
          await requests.put({ id: newRequestId(), schema: REQUEST_SCHEMA, gym: cfg.gym, type: 'account_link', risk: v.risk, status: 'new', familyId: s.fam, guardianIds: s.gids, studentId: null, studentName: '', submittedBy: { via: s.via, display: fam.guardians[0]?.firstName || 'Family' }, payload: v.payload, summary: `Welcome check: ${missing}`, familyNote: '', createdAt: at, updatedAt: at, history: [{ at, by: 'family', status: 'new' }] });
          rec.steps.kidsFlagged = true;
        }
      } else if (['privacy', 'contact', 'kidAccounts'].includes(b.step)) rec.steps[b.step] = iso(now());
      if (b.done === true) rec.doneAt = iso(now());
      await store.put('onb', rec);
      return json(200, { done: !!rec.doneAt, steps: rec.steps });
    }
    return null;
  };
}
