// Phase 6: the EMAIL channel for family invites and request replies, behind FAMILY_FLAG_EMAIL_REPLIES.
// Every message is a DRAFT until a coach approves THAT message here (or through the test-branch queue calling
// /staff/replies/:id/send-email). Approval appends the same "reviewed by Coach …" sign-off as the Quo queue and sends
// through the configured email provider (Postmark recommended; the mock outbox in dev). Nothing is ever sent on draft.
import crypto from 'node:crypto';
import { maskEmail } from './otp.mjs';
import { cleanStaffName } from './staff.mjs';

const ID = '(frq_[A-Za-z0-9_-]{20})';
const SIGN_LINE = /\n*^- [^\n]*\(message reviewed by Coach [^\n]* for accuracy\)\s*$/m;
const okEmail = (e) => typeof e === 'string' && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e.trim());

/** Which channel a reply goes by. Older records have no replyChannel: that means SMS via Quo, as before. */
export const replyChannelOf = (r) => (r.replyChannel === 'app' ? 'app' : r.replyChannel === 'email' ? 'email' : 'sms');

export function createEmailQueueRoutes({ cfg, requests, directory, invites, sender, limiter, now, tag, json, err, body, staffAuth, reviewedSignOff, log = () => {} }) {
  const iso = (ms) => new Date(ms).toISOString();
  const studio = cfg.studio?.name || 'Mindful Martial Arts';
  const appName = cfg.studio?.appName || 'Mindful Ohana'; // Mindful Ohana D1
  const audit = (action, who, detail = {}) => invites?.put('audit', { id: 'au_' + crypto.randomBytes(9).toString('base64url'), at: iso(now()), action, who, ...detail });
  const waiting = (r) => r.replyDraft && !r.replyReview?.sentAt && replyChannelOf(r) === 'email' && !(r.replyReturned && r.replyReturned.at >= (r.replyDraftedAt || '')) && r.status !== 'withdrawn';

  async function recipients(r) {
    if (r.type === 'invite') {
      const inv = r.payload?.inviteId ? await invites?.get('invite', r.payload.inviteId) : null;
      if (!inv || inv.revokedAt || inv.usedAt || Date.parse(inv.expiresAt) <= now()) return { error: 'invite_ended' };
      return { to: inv.via === 'email' && okEmail(inv.contact) ? [inv.contact.trim().toLowerCase()] : [] };
    }
    const people = directory.guardianContacts ? await directory.guardianContacts(r.guardianIds || []) : [];
    return { to: [...new Set(people.map((p) => p.email).filter(okEmail).map((e) => e.trim().toLowerCase()))] };
  }
  const subjectOf = (r) => (r.type === 'invite' ? `${appName} is ready` : r.studentName ? `A message from ${studio} about ${r.studentName.split(' ')[0]}` : `A message from ${studio}`);
  const finalText = (text, coach) => `${String(text).replace(SIGN_LINE, '').trim()}\n\n${reviewedSignOff(coach)}`;

  async function view(r, coach) {
    const rc = await recipients(r);
    return {
      requestId: r.id,
      type: r.type,
      studentName: r.studentName,
      summary: r.summary,
      draft: r.replyDraft,
      draftedAt: r.replyDraftedAt || r.updatedAt,
      draftedBy: r.replyDraftedBy || r.submittedBy?.display || null,
      subject: subjectOf(r),
      to: (rc.to || []).map(maskEmail),
      problem: rc.error === 'invite_ended' ? 'This invite was used, cancelled or has expired. Send it back.' : !rc.to?.length ? 'No email address on file for this family.' : null,
      signOff: reviewedSignOff(coach || 'Coach'),
    };
  }

  /** Approve ONE message and send it. Shared by the family-side coach screen and the test queue's send-email call. */
  async function approveAndSend(r, coach, text) {
    if (r.replyChannel === 'app') return err(409, 'app_message', 'This message is answered in the app. Use Post in app.');
    if (!sender) return err(503, 'email_off', "Email isn't set up yet, so this can't be sent. It stays in the queue.");
    if (!waiting(r)) return err(409, r.replyReview?.sentAt ? 'already_sent' : 'not_waiting', r.replyReview?.sentAt ? 'This message was already sent.' : 'This message is not waiting for email review.');
    const body0 = String(text ?? r.replyDraft).trim().slice(0, 1600);
    if (body0.length < 12) return err(400, 'bad_payload', 'The message is empty.');
    if (r.type === 'invite') {
      const link = (/(https?:\/\/\S+#invite=\S+)/.exec(r.replyDraft) || [])[1];
      if (link && !body0.includes(link)) return err(400, 'link_removed', 'Keep the invite link in the message.');
    }
    const rc = await recipients(r);
    if (rc.error === 'invite_ended') return err(410, 'invite_ended', 'This invite was used, cancelled or has expired.');
    if (!rc.to.length) return err(409, 'no_email', 'No email address on file for this family.');
    if (!limiter.hit(`eq:${tag(coach)}`, 60, 3600_000)) return err(429, 'slow_down', 'That is a lot of emails for one hour.');
    const out = finalText(body0, coach);
    const subject = subjectOf(r);
    let sent = 0;
    for (const to of rc.to) {
      try {
        await sender.send({ to, subject, text: out });
        sent++;
      } catch {
        if (!sent) {
          log(`email-queue send failed req=${tag(r.id)}`);
          return err(502, 'send_failed', "The email didn't go out. It is still in the queue; try again in a few minutes.");
        }
      }
    }
    const at = iso(now());
    r.reply = out;
    r.replyReview = { reviewedBy: coach, approvedAt: at, sentAt: at, channel: 'email', recipients: sent };
    r.updatedAt = at;
    r.history = [...(r.history || []), { at, by: `coach:${coach}`, status: r.status, note: `reply emailed (${sent})` }];
    await requests.put(r);
    await audit('email_reply_sent', `coach:${coach}`, { req: tag(r.id), recipients: sent });
    log(`email-queue sent req=${tag(r.id)} n=${sent}`);
    return json(200, { requestId: r.id, sentAt: at, recipients: sent });
  }

  return async function route(route, req) {
    const isQueue = route.includes('/family-api/staff/email-queue') || /\/send-email$/.test(route) || /^GET \/family-api\/staff\/requests\/frq_[^/]+\/contact$/.test(route);
    if (!isQueue) return null;
    if (!cfg.flags.emailReplies) return err(404, 'not_enabled', 'Email replies are not turned on yet.');
    const staff = staffAuth(req);
    if (!staff) return err(401, 'staff_only', 'Staff only.');
    const coachFrom = (b) => (staff.via === 'session' && staff.name !== 'Staff' ? cleanStaffName(staff.name) : cleanStaffName(b?.reviewedBy));

    if (route === 'GET /family-api/staff/email-queue') {
      const list = (await requests.listAll()).filter(waiting).sort((a, b) => (a.replyDraftedAt || a.updatedAt).localeCompare(b.replyDraftedAt || b.updatedAt));
      const coach = staff.via === 'session' ? cleanStaffName(staff.name) : '';
      return json(200, { emailReady: !!sender, coach, items: await Promise.all(list.slice(0, 100).map((r) => view(r, coach))) });
    }
    let m = new RegExp(`^GET /family-api/staff/requests/${ID}/contact$`).exec(route);
    if (m) {
      const r = await requests.get(m[1]);
      if (!r || r.gym !== cfg.gym) return err(404, 'not_found', 'Not found.');
      const people = directory.guardianContacts ? await directory.guardianContacts(r.guardianIds || []) : [];
      return json(200, { sms: people.some((p) => !!p.phone), email: people.some((p) => okEmail(p.email)), emailMasked: people.filter((p) => okEmail(p.email)).map((p) => maskEmail(p.email)), channel: replyChannelOf(r), emailReady: !!sender });
    }
    m = new RegExp(`^POST /family-api/staff/email-queue/${ID}/approve$`).exec(route) || new RegExp(`^POST /family-api/staff/replies/${ID}/send-email$`).exec(route);
    if (m) {
      const b = await body(req, 6000);
      const r = await requests.get(m[1]);
      if (!r || r.gym !== cfg.gym) return err(404, 'not_found', 'Not found.');
      const coach = coachFrom(b);
      if (!coach) return err(400, 'bad_payload', 'The approving coach’s name is required (it goes in the sign-off).');
      if (route.includes('/email-queue/') && b.confirm !== true) return err(400, 'confirm_needed', 'Tick “I checked this message for accuracy” first.');
      return approveAndSend(r, coach, b.text);
    }
    m = new RegExp(`^POST /family-api/staff/email-queue/${ID}/return$`).exec(route);
    if (m) {
      const b = await body(req, 3000);
      const r = await requests.get(m[1]);
      if (!r || r.gym !== cfg.gym || !waiting(r)) return err(404, 'not_found', 'Not found.');
      const by = coachFrom(b) || cleanStaffName(staff.name) || 'Staff';
      const at = iso(now());
      r.replyReturned = { at, by, note: String(b.note || '').trim().slice(0, 300) };
      r.updatedAt = at;
      r.history = [...(r.history || []), { at, by: `coach:${by}`, status: r.status, note: 'email draft sent back' }];
      await requests.put(r);
      return json(200, { ok: true });
    }
    return err(404, 'not_found', 'Not found.');
  };
}
