// HTTP routes for Phase 2 "Mindful Families" (/family-api/kids/*). Rules: see kids.mjs header.
import crypto from 'node:crypto';
import {
  KIDS_CONSENT_VERSION, KID_CLEAR_COOKIE, MAX_GROUP, MOVES, RETENTION_CHOICES, checkPin, hashPin, isGroupId, kidCookie, kidPublic,
  newDeviceCode, newFriendCode, newKidsId, pinProblem, readKidToken, signKidSession, usernameProblem, verifyKidSession,
} from './kids.mjs';
import { screenKidText } from './kidsFilter.mjs';
import { cleanMoves, curriculumFor } from './curriculum.mjs';
import { normEmail } from './emailAuth.mjs';
import { maskEmail } from './otp.mjs';
import { kidTraining } from './kidTraining.mjs';

const AVATARS = ['turtle', 'shark', 'gecko', 'dolphin', 'octopus', 'owl', 'tiger', 'monkey', 'whale', 'crab'];
const DAY = 86400_000;

export function createKidsRoutes({ cfg, directory, store, limiter, now, tag, json, err, body, familySession, onSetCookie, staffAuth, myEvents = null, email = null, withHistory = null, assistingCredits = null }) {
  const secret = cfg.secret;
  const kcfg = cfg.kids || { retentionDefaultDays: 90, moderationRetentionDays: 365, kidSessionDays: 14 };
  const iso = (ms) => new Date(ms).toISOString();
  const sha = (v) => crypto.createHmac('sha256', secret).update(v).digest('base64url');
  let lastPurge = 0;

  const audit = (action, who, detail = {}) => store.put('audit', { id: newKidsId('au'), at: iso(now()), action, who, ...detail });

  const isStaff = (req) => !!staffAuth(req);

  async function guardian(req) {
    const s = familySession(req);
    if (!s) return null;
    const fam = await directory.loadFamily(s.gids);
    return { s, ftag: tag(s.fam), fam, mine: new Map(fam.children.map((c) => [c.id, c])), gname: fam.guardians[0]?.firstName || 'Parent' };
  }
  async function kidSession(req) {
    const v = verifyKidSession(readKidToken(req), secret, { now: now(), gym: cfg.gym });
    if (!v) return null;
    const k = await store.get('kid', v.kid);
    if (!k || k.status !== 'active' || k.sv !== v.sv) return null;
    return k;
  }
  const guardianOf = (g, kid) => !!g && !!kid && g.mine.has(kid.studentId);

  function issueKid(kid) {
    const token = signKidSession({ kid: kid.id, sv: kid.sv, gym: cfg.gym, now: now(), days: kcfg.kidSessionDays }, secret);
    const c = kidCookie(token, kcfg.kidSessionDays);
    if (onSetCookie) onSetCookie(c);
    return json(200, { ok: true, name: kid.displayName }, { 'set-cookie': c });
  }

  // ---------- relationships ----------
  const links = () => store.list('link');
  const groups = () => store.list('group');
  async function linkBetween(a, b) {
    return (await links()).find((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a)) || null;
  }
  function participantsOf(conv) {
    if (conv.kind === 'link') return [conv.a, conv.b];
    return conv.members.filter((m) => m.status === 'active').map((m) => m.kidId);
  }
  async function conversation(id) {
    if (isGroupId(id)) {
      const g = await store.get('group', id);
      return g ? { ...g, kind: 'group' } : null;
    }
    const l = await store.get('link', id);
    return l ? { ...l, kind: 'link' } : null;
  }
  /** May this KID read this conversation? (DM: either side, any status except removed after delete; group: active or left member) */
  function kidCanRead(kid, conv) {
    if (conv.kind === 'link') return (conv.a === kid.id || conv.b === kid.id) && ['active', 'blocked', 'removed'].includes(conv.status);
    return conv.members.some((m) => m.kidId === kid.id && ['active', 'left'].includes(m.status));
  }
  /** May this KID send here? Only kids, only active friendships / active group members with 2+ active members. */
  function kidCanSend(kid, conv) {
    if (conv.kind === 'link') return conv.status === 'active' && (conv.a === kid.id || conv.b === kid.id);
    const act = conv.members.filter((m) => m.status === 'active');
    return conv.status === 'active' && act.length >= 2 && act.some((m) => m.kidId === kid.id);
  }
  /** Every kid who has ever been in the conversation (their guardians may read it). */
  function everMembers(conv) {
    return conv.kind === 'link' ? [conv.a, conv.b] : conv.members.filter((m) => m.status !== 'declined').map((m) => m.kidId);
  }

  async function maybeActivateLink(l) {
    if (l.status === 'pending' && l.ok.ga && l.ok.gb && l.ok.kb) {
      l.status = 'active';
      l.activeAt = iso(now());
      await audit('friend_active', 'system', { link: tag(l.id) });
    }
  }
  function refreshGroup(g) {
    for (const m of g.members) if (m.status === 'pending' && m.guardianOk && m.kidOk) m.status = 'active';
    if (g.status === 'pending' && g.members.filter((m) => m.status === 'active').length >= 2) g.status = 'active';
  }

  // ---------- retention ----------
  async function purge(force = false) {
    const t = now();
    if (!force && t - lastPurge < 5 * 60_000) return;
    lastPurge = t;
    const kids = new Map((await store.list('kid')).map((k) => [k.id, k]));
    const convCache = new Map();
    for (const m of await store.list('msg')) {
      if (!convCache.has(m.convId)) convCache.set(m.convId, await conversation(m.convId));
      const conv = convCache.get(m.convId);
      const days = conv ? Math.min(...everMembers(conv).map((id) => kids.get(id)?.retentionDays ?? kcfg.retentionDefaultDays)) : 0;
      if (Date.parse(m.createdAt) + days * DAY <= t) await store.del('msg', m.id);
    }
    for (const x of await store.list('mod')) if (Date.parse(x.createdAt) + kcfg.moderationRetentionDays * DAY <= t) await store.del('mod', x.id);
    for (const c of await store.list('code')) if (Date.parse(c.expiresAt) <= t) await store.del('code', c.id);
  }

  async function messagesOf(convId) {
    return (await store.list('msg')).filter((m) => m.convId === convId).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  const nameOf = async (id) => (await store.get('kid', id))?.displayName || 'Former member';

  async function kidOverview(kid) {
    const all = await links();
    const mineL = all.filter((l) => l.a === kid.id || l.b === kid.id);
    const friends = [];
    const pending = [];
    for (const l of mineL) {
      const otherId = l.a === kid.id ? l.b : l.a;
      const other = await store.get('kid', otherId);
      if (!other) continue;
      if (l.status === 'active') friends.push({ ...kidPublic(other), linkId: l.id });
      else if (l.status === 'pending') {
        const iAmB = l.b === kid.id;
        const waiting = [];
        if (!l.ok.ga || !l.ok.gb) waiting.push('grown-ups');
        if (!l.ok.kb && !iAmB) waiting.push(other.displayName);
        pending.push({ linkId: l.id, name: other.displayName, avatar: other.avatar, incoming: iAmB, needsMyYes: iAmB && !l.ok.kb, waitingFor: waiting });
      }
    }
    const gs = (await groups()).filter((g) => g.members.some((m) => m.kidId === kid.id && ['active', 'pending'].includes(m.status)));
    const outGroups = [];
    for (const g of gs) {
      const me = g.members.find((m) => m.kidId === kid.id);
      outGroups.push({ id: g.id, name: g.name, status: g.status, myStatus: me.status, needsMyYes: me.status === 'pending' && !me.kidOk, members: await Promise.all(g.members.filter((m) => m.status === 'active').map(async (m) => ({ id: m.kidId, name: await nameOf(m.kidId) }))) });
    }
    const chats = [];
    for (const f of friends) {
      const ms = (await messagesOf(f.linkId)).filter((m) => m.state === 'delivered' || m.from === kid.id);
      chats.push({ id: f.linkId, kind: 'dm', title: f.name, avatar: f.avatar, last: ms.at(-1) ? { text: ms.at(-1).state === 'removed' ? 'Message removed' : ms.at(-1).text, at: ms.at(-1).createdAt, mine: ms.at(-1).from === kid.id } : null });
    }
    for (const g of outGroups.filter((x) => x.myStatus === 'active' && x.status === 'active')) {
      const ms = (await messagesOf(g.id)).filter((m) => m.state === 'delivered' || m.from === kid.id);
      chats.push({ id: g.id, kind: 'group', title: g.name, avatar: null, members: g.members.length, last: ms.at(-1) ? { text: ms.at(-1).state === 'removed' ? 'Message removed' : ms.at(-1).text, at: ms.at(-1).createdAt, mine: ms.at(-1).from === kid.id } : null });
    }
    chats.sort((a, b) => (b.last?.at || '').localeCompare(a.last?.at || ''));
    return {
      me: { ...kidPublic(kid), friendCode: kid.friendCode, username: kid.username, retentionDays: kid.retentionDays },
      friends, pending, groups: outGroups, chats, moveCatalog: MOVES, curriculum: curriculumFor(kid.rank), avatars: AVATARS,
      notice: 'Your grown-ups can read your chats, and so can the grown-ups of the friends you chat with.',
    };
  }

  /** Guardian view of a conversation: everything, including held and removed messages, labelled. */
  async function guardianConversation(conv) {
    const ms = await messagesOf(conv.id);
    const names = new Map();
    for (const id of everMembers(conv)) names.set(id, await nameOf(id));
    return {
      id: conv.id,
      kind: conv.kind === 'link' ? 'dm' : 'group',
      title: conv.kind === 'link' ? [...names.values()].join(' & ') : conv.name,
      status: conv.status,
      members: [...names.entries()].map(([id, name]) => ({ id, name })),
      messages: ms.map((m) => ({ id: m.id, from: m.from, fromName: names.get(m.from) || 'Former member', text: m.text, state: m.state, flags: m.flags, at: m.createdAt, ...(m.moves ? { moves: m.moves } : {}) })),
    };
  }

  // ===================================================================================================================
  return async function route(route, req, ip) {
    await purge();
    const ipTag = tag(`ip:${ip}`);

    // ---------- kid sign-in ----------
    if (route === 'POST /family-api/kids/auth/device') {
      if (!limiter.hit(`kd:${ipTag}`, 10, 3600_000)) return err(429, 'slow_down', 'Too many tries. Ask your grown-up for help.');
      const b = await body(req);
      const id = sha(`dc:${String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')}`);
      const c = await store.get('code', id);
      if (!c || c.used || Date.parse(c.expiresAt) <= now()) return err(401, 'bad_code', 'That code did not work. Ask your grown-up for a new one.');
      c.used = true;
      await store.put('code', c);
      const kid = await store.get('kid', c.kidId);
      if (!kid || kid.status !== 'active') return err(401, 'bad_code', 'That code did not work. Ask your grown-up for a new one.');
      await audit('kid_signin', `kid:${tag(kid.id)}`, { via: 'device_code' });
      return issueKid(kid);
    }
    if (route === 'POST /family-api/kids/auth/pin') {
      const b = await body(req);
      const u = String(b.username || '').toLowerCase().slice(0, 20);
      const uk = `kp:${tag(u)}`;
      if (limiter.locked(uk) || !limiter.hit(`kpi:${ipTag}`, 20, 3600_000)) return err(429, 'slow_down', 'Too many tries. Wait a bit or ask your grown-up.');
      const idx = await store.get('uname', u);
      const kid = idx ? await store.get('kid', idx.kidId) : null;
      const ok = kid && kid.status === 'active' && checkPin(String(b.pin || ''), kid.pin);
      if (!ok) {
        limiter.hit(`kpf:${uk}`, 100, 15 * 60_000);
        if (limiter.count(`kpf:${uk}`, 15 * 60_000) >= 5) limiter.lock(uk, 15 * 60_000);
        return err(401, 'bad_login', 'That name or PIN is not right.');
      }
      limiter.reset(`kpf:${uk}`);
      await audit('kid_signin', `kid:${tag(kid.id)}`, { via: 'pin' });
      return issueKid(kid);
    }
    // ---------- kid email sign-in: only for an address a guardian added AND confirmed ----------
    const emailKid = async (e) => {
      const idx = e ? await store.get('kemail', sha(`ke:${e}`)) : null;
      const kid = idx ? await store.get('kid', idx.kidId) : null;
      return kid && kid.status === 'active' && kid.email === e && kid.emailSignIn ? kid : null;
    };
    if (route === 'POST /family-api/kids/auth/email/start') {
      if (!email) return err(503, 'email_not_ready', 'Email sign-in is not set up yet. Ask your grown-up for a code.');
      const b = await body(req);
      const e = normEmail(b.email);
      if (!e) return err(400, 'bad_email', 'Type your whole email, like name@example.com.');
      if (!limiter.hit(`kes:${ipTag}`, 10, 15 * 60_000) || !limiter.hit(`kee:${tag(e)}`, 3, 15 * 60_000)) return err(429, 'slow_down', 'Too many codes. Wait a bit or ask your grown-up.');
      const kid = await emailKid(e);
      if (kid) await email.start('kid', e, { kidId: kid.id });
      await audit('kid_email_code', 'kid:?', { sent: !!kid });
      return json(200, { ok: true, sentTo: maskEmail(e), link: !!email.magicLink });
    }
    if (route === 'POST /family-api/kids/auth/email/verify') {
      if (!email) return err(503, 'email_not_ready', 'Email sign-in is not set up yet.');
      const b = await body(req);
      const e = normEmail(b.email);
      const ek = `kel:${tag(String(e))}`;
      if (!e || limiter.locked(ek) || !limiter.hit(`kev:${ipTag}`, 20, 3600_000)) return err(429, 'slow_down', 'Too many tries. Wait a bit or ask your grown-up.');
      const kid = await emailKid(e);
      const ok = kid && (await email.check('kid', e, String(b.code || ''))).ok;
      if (!ok) {
        limiter.hit(`kef:${ek}`, 100, 15 * 60_000);
        if (limiter.count(`kef:${ek}`, 15 * 60_000) >= 5) limiter.lock(ek, 15 * 60_000);
        return err(401, 'bad_code', 'That code is not right. Check your email and try again.');
      }
      await audit('kid_signin', `kid:${tag(kid.id)}`, { via: 'email' });
      return issueKid(kid);
    }
    if (route === 'POST /family-api/kids/auth/email/link') {
      if (!email || !email.magicLink) return err(404, 'not_found', 'Not found.');
      if (!limiter.hit(`kelk:${ipTag}`, 20, 15 * 60_000)) return err(429, 'slow_down', 'Too many tries.');
      const b = await body(req);
      const r = await email.checkLink('kid', b.token);
      const kid = r.ok && typeof r.meta?.kidId === 'string' ? await store.get('kid', r.meta.kidId) : null;
      if (!kid || kid.status !== 'active' || !kid.email || !kid.emailSignIn) return err(401, 'bad_link', 'That link has expired or was already used. Ask for a new code.');
      await audit('kid_signin', `kid:${tag(kid.id)}`, { via: 'email_link' });
      return issueKid(kid);
    }
    if (route === 'POST /family-api/kids/auth/signout') return json(200, { ok: true }, { 'set-cookie': KID_CLEAR_COOKIE });

    // ---------- staff (consent verification, moderation, events) ----------
    if (route.startsWith('GET /family-api/kids/staff/') || route.startsWith('POST /family-api/kids/staff/')) {
      if (!isStaff(req)) return err(401, 'staff_only', 'Staff only.');
      if (route === 'GET /family-api/kids/staff/consents') {
        const list = (await store.list('consent')).filter((c) => c.status === 'pending');
        const out = [];
        for (const c of list) {
          const [st] = await directory.loadStudents([c.studentId]);
          out.push({ id: c.id, ref: c.ref, studentName: st ? `${st.firstName} ${st.lastName}` : null, guardianFirstName: c.guardianFirstName, requestedAt: c.requestedAt });
        }
        return json(200, { consents: out });
      }
      const cv = /^POST \/family-api\/kids\/staff\/consents\/(kc_[A-Za-z0-9]{16})\/verify$/.exec(route);
      if (cv) {
        const b = await body(req);
        const c = await store.get('consent', cv[1]);
        if (!c || c.status !== 'pending') return err(404, 'not_found', 'Not found.');
        if (b.minorConfirmed !== true) return err(400, 'minor_unconfirmed', 'Confirm the student is under 18 (kid accounts are for minors only).');
        if (b.guardianIdChecked !== true) return err(400, 'id_unchecked', 'Confirm you checked the guardian in person (photo ID or known to staff).');
        const staffName = String(b.staffName || (staffAuth(req)?.via === 'session' ? staffAuth(req).name : '') || '').trim().slice(0, 40);
        if (!staffName) return err(400, 'bad_payload', 'Add your name.');
        const [st] = await directory.loadStudents([c.studentId]);
        if (st?.birthday && Date.parse(st.birthday) + 18 * 365.25 * DAY <= now()) return err(409, 'adult', 'This student is 18 or older; kid accounts are for minors only.');
        c.status = 'verified';
        c.verifiedAt = iso(now());
        c.verifiedBy = staffName;
        await store.put('consent', c);
        await audit('consent_verified', 'staff', { consent: tag(c.id) });
        return json(200, { id: c.id, status: c.status });
      }
      if (route === 'GET /family-api/kids/staff/moderation') {
        const items = (await store.list('mod')).filter((x) => x.status === 'open').sort((a, b) => (b.priority - a.priority) || a.createdAt.localeCompare(b.createdAt));
        return json(200, { items: await Promise.all(items.map(async (x) => ({ ...x, fromName: await nameOf(x.fromKid), reporterName: x.reporterKid ? await nameOf(x.reporterKid) : null }))) });
      }
      const mv = /^POST \/family-api\/kids\/staff\/moderation\/(mod_[A-Za-z0-9]{16})$/.exec(route);
      if (mv) {
        const b = await body(req);
        const x = await store.get('mod', mv[1]);
        if (!x || x.status !== 'open') return err(404, 'not_found', 'Not found.');
        const action = String(b.action || '');
        if (!['dismiss', 'release', 'remove_message', 'suspend_sender'].includes(action)) return err(400, 'bad_payload', 'Pick an action.');
        const m = x.msgId ? await store.get('msg', x.msgId) : null;
        if (action === 'release' && m && m.state === 'held') m.state = 'delivered';
        if ((action === 'remove_message' || action === 'suspend_sender') && m) m.state = 'removed';
        if (m) await store.put('msg', m);
        if (action === 'suspend_sender') {
          const k = await store.get('kid', x.fromKid);
          if (k) {
            k.status = 'suspended';
            k.sv += 1;
            await store.put('kid', k);
          }
        }
        x.status = 'closed';
        x.action = action;
        x.closedAt = iso(now());
        await store.put('mod', x);
        await audit('moderation', 'staff', { item: tag(x.id), action });
        return json(200, { id: x.id, action });
      }
      if (route === 'GET /family-api/kids/staff/events') return json(200, { events: (await store.list('event')).filter((e) => e.status === 'pending') });
      const ev = /^POST \/family-api\/kids\/staff\/events\/(ev_[A-Za-z0-9]{16})$/.exec(route);
      if (ev) {
        const b = await body(req);
        const e = await store.get('event', ev[1]);
        if (!e || e.status !== 'pending') return err(404, 'not_found', 'Not found.');
        if (!['approve', 'reject'].includes(b.action)) return err(400, 'bad_payload', 'Approve or reject.');
        e.status = b.action === 'approve' ? 'approved' : 'rejected';
        await store.put('event', e);
        await audit(`event_${e.status}`, 'staff', { event: tag(e.id) });
        return json(200, { id: e.id, status: e.status });
      }
      return err(404, 'not_found', 'Not found.');
    }

    // ---------- guardian side ----------
    if (route.includes('/family-api/kids/guardian') || route.includes('/family-api/kids/events')) {
      const g = await guardian(req);
      if (!g) return err(401, 'signed_out', 'Please sign in as a grown-up.');

      if (route === 'GET /family-api/kids/guardian') {
        const consents = (await store.list('consent')).filter((c) => g.mine.has(c.studentId) && c.status !== 'withdrawn');
        const kids = (await store.list('kid')).filter((k) => g.mine.has(k.studentId));
        const kidIds = new Set(kids.map((k) => k.id));
        const allLinks = await links();
        const approvals = [];
        for (const l of allLinks.filter((l) => l.status === 'pending')) {
          for (const [side, kidId, okKey] of [['a', l.a, 'ga'], ['b', l.b, 'gb']]) {
            if (!kidIds.has(kidId) || l.ok[okKey]) continue;
            const other = await store.get('kid', side === 'a' ? l.b : l.a);
            approvals.push({ kind: 'friend', id: l.id, kidId, kidName: (await store.get('kid', kidId)).displayName, otherName: other?.displayName, otherRank: other?.rank || null, startedBy: l.requestedBy === kidId ? 'your child' : other?.displayName });
          }
        }
        for (const gr of await groups()) {
          for (const m of gr.members) {
            if (!kidIds.has(m.kidId) || m.status !== 'pending' || m.guardianOk) continue;
            approvals.push({ kind: 'group', id: gr.id, kidId: m.kidId, kidName: await nameOf(m.kidId), groupName: gr.name, members: await Promise.all(gr.members.filter((x) => x.kidId !== m.kidId && x.status !== 'declined').map((x) => nameOf(x.kidId))) });
          }
        }
        const children = [];
        for (const c of g.fam.children) {
          const k = kids.find((x) => x.studentId === c.id);
          const consent = consents.find((x) => x.studentId === c.id) || null;
          let stats = null;
          if (k) {
            const friends = allLinks.filter((l) => (l.a === k.id || l.b === k.id) && l.status === 'active').length;
            const convIds = new Set([...allLinks.filter((l) => l.a === k.id || l.b === k.id).map((l) => l.id), ...(await groups()).filter((x) => x.members.some((m) => m.kidId === k.id)).map((x) => x.id)]);
            const flagged = (await store.list('msg')).filter((m) => m.flags.length && convIds.has(m.convId)).length;
            stats = { friends, flagged };
          }
          children.push({
            studentId: c.id, firstName: c.firstName,
            consent: consent ? { id: consent.id, status: consent.status, ref: consent.status === 'pending' ? consent.ref : null, verifiedAt: consent.verifiedAt || null } : null,
            account: k ? { id: k.id, username: k.username, displayName: k.displayName, avatar: k.avatar, status: k.status, friendCode: k.friendCode, retentionDays: k.retentionDays, createdAt: k.createdAt, rank: k.rank || null, favoriteMoves: k.favoriteMoves || [], techniques: k.techniques || [], email: k.email ? { masked: maskEmail(k.email), on: !!k.emailSignIn } : null, emailPending: k.emailPending ? maskEmail(k.emailPending.email) : null } : null,
            stats,
          });
        }
        return json(200, { children, approvals, consentVersion: KIDS_CONSENT_VERSION, retentionChoices: RETENTION_CHOICES, avatars: AVATARS });
      }
      if (route === 'POST /family-api/kids/guardian/consent') {
        const b = await body(req);
        const child = g.mine.get(b.studentId);
        if (!child) return err(403, 'not_your_child', "We couldn't find that student on your account.");
        if (b.agree !== true || b.version !== KIDS_CONSENT_VERSION) return err(400, 'consent_required', 'Please read and agree to the kid account terms.');
        const existing = (await store.list('consent')).find((c) => c.studentId === child.id && ['pending', 'verified'].includes(c.status));
        if (existing) return json(200, { id: existing.id, status: existing.status, ref: existing.status === 'pending' ? existing.ref : null });
        const c = { id: newKidsId('kc'), studentId: child.id, familyTag: g.ftag, guardianFirstName: g.gname, version: KIDS_CONSENT_VERSION, method: 'in_person_staff', ref: newFriendCode().slice(3), status: 'pending', requestedAt: iso(now()) };
        await store.put('consent', c);
        await audit('consent_requested', `family:${g.ftag}`, { consent: tag(c.id) });
        return json(201, { id: c.id, status: c.status, ref: c.ref });
      }
      const cw = /^POST \/family-api\/kids\/guardian\/consent\/(kc_[A-Za-z0-9]{16})\/withdraw$/.exec(route);
      if (cw) {
        const c = await store.get('consent', cw[1]);
        if (!c || !g.mine.has(c.studentId)) return err(404, 'not_found', 'Not found.');
        const k = (await store.list('kid')).find((x) => x.studentId === c.studentId);
        if (k) await deleteKid(k, `family:${g.ftag}`);
        c.status = 'withdrawn';
        c.withdrawnAt = iso(now());
        await store.put('consent', c);
        await audit('consent_withdrawn', `family:${g.ftag}`, { consent: tag(c.id) });
        return json(200, { id: c.id, status: c.status });
      }

      if (route === 'POST /family-api/kids/guardian/kids') {
        const b = await body(req);
        const child = g.mine.get(b.studentId);
        if (!child) return err(403, 'not_your_child', "We couldn't find that student on your account.");
        const consent = (await store.list('consent')).find((c) => c.studentId === child.id && c.status === 'verified');
        if (!consent) return err(403, 'consent_needed', 'A coach needs to confirm your consent at the front desk first.');
        if ((await store.list('kid')).some((k) => k.studentId === child.id)) return err(409, 'exists', `${child.firstName} already has an account.`);
        const username = String(b.username || '').toLowerCase();
        const up = usernameProblem(username, { lastName: child.lastName });
        if (up) return err(400, 'bad_username', up);
        if (await store.get('uname', username)) return err(409, 'username_taken', 'That username is taken. Try another.');
        const pp = pinProblem(b.pin);
        if (pp) return err(400, 'bad_pin', pp);
        const kid = {
          id: newKidsId('kid'), studentId: child.id, consentId: consent.id, createdBy: g.ftag, username,
          displayName: `${child.firstName} ${child.lastName ? child.lastName.charAt(0) + '.' : ''}`.trim(),
          avatar: AVATARS.includes(b.avatar) ? b.avatar : AVATARS[0], rank: child.rank || null,
          pin: hashPin(b.pin), friendCode: newFriendCode(), status: 'active', sv: 1, retentionDays: kcfg.retentionDefaultDays,
          favoriteMoves: [], techniques: [], createdAt: iso(now()),
        };
        await store.put('kid', kid);
        await store.put('uname', { id: username, kidId: kid.id });
        await audit('kid_created', `family:${g.ftag}`, { kid: tag(kid.id) });
        return json(201, { id: kid.id, friendCode: kid.friendCode, displayName: kid.displayName });
      }

      const gk = /^(PUT|POST|GET) \/family-api\/kids\/guardian\/kids\/(kid_[A-Za-z0-9]{16})(\/[a-z-]+(?:\/[a-z-]+)?)?$/.exec(route);
      if (gk) {
        const kid = await store.get('kid', gk[2]);
        if (!guardianOf(g, kid)) return err(404, 'not_found', 'Not found.');
        const sub = gk[3] || '';
        if (gk[1] === 'PUT' && !sub) {
          const b = await body(req);
          if (b.status !== undefined) {
            if (!['active', 'paused'].includes(b.status)) return err(400, 'bad_payload', 'Status is active or paused.');
            if (kid.status === 'suspended') return err(409, 'suspended', 'The studio paused this account. Please talk to the front desk.');
            kid.status = b.status;
            if (b.status === 'paused') kid.sv += 1; // signs the kid out everywhere
          }
          if (b.retentionDays !== undefined) {
            if (!RETENTION_CHOICES.includes(Number(b.retentionDays))) return err(400, 'bad_payload', 'Pick 30, 90, 180 or 365 days.');
            kid.retentionDays = Number(b.retentionDays);
          }
          if (b.avatar !== undefined && AVATARS.includes(b.avatar)) kid.avatar = b.avatar;
          if (b.newFriendCode === true) kid.friendCode = newFriendCode();
          if (b.pin !== undefined) {
            const pp = pinProblem(b.pin);
            if (pp) return err(400, 'bad_pin', pp);
            kid.pin = hashPin(b.pin);
            kid.sv += 1;
          }
          await store.put('kid', kid);
          await audit('kid_updated', `family:${g.ftag}`, { kid: tag(kid.id), fields: Object.keys(b).filter((x) => x !== 'pin').concat(b.pin ? ['pin'] : []) });
          if (b.retentionDays !== undefined) await purge(true);
          return json(200, { id: kid.id, status: kid.status, retentionDays: kid.retentionDays, friendCode: kid.friendCode, avatar: kid.avatar });
        }
        if (gk[1] === 'POST' && sub === '/device-code') {
          if (kid.status !== 'active') return err(409, 'not_active', 'Turn the account back on first.');
          if (!limiter.hit(`kdc:${g.ftag}`, 10, 3600_000)) return err(429, 'slow_down', 'Too many codes. Try again later.');
          const code = newDeviceCode();
          await store.put('code', { id: sha(`dc:${code.replace('-', '')}`), kidId: kid.id, expiresAt: iso(now() + 10 * 60_000), used: false });
          await audit('device_code', `family:${g.ftag}`, { kid: tag(kid.id) });
          return json(201, { code, expiresAt: iso(now() + 10 * 60_000) });
        }
        // Kid email sign-in, guardian-controlled: the guardian types the kid's address, a code goes to that
        // inbox, and the guardian types the code here. Only then can the kid sign in with email. Off again any time.
        if (gk[1] === 'POST' && sub === '/email') {
          if (!email) return err(503, 'email_not_ready', 'Email sign-in is not set up yet.');
          if (kid.status !== 'active') return err(409, 'not_active', 'Turn the account back on first.');
          const b = await body(req);
          const e = normEmail(b.email);
          if (!e) return err(400, 'bad_email', 'Enter an email address like name@example.com.');
          if (!limiter.hit(`kem:${g.ftag}`, 6, 3600_000)) return err(429, 'slow_down', 'Too many tries. Try again later.');
          const taken = await store.get('kemail', sha(`ke:${e}`));
          if (taken && taken.kidId !== kid.id) return err(409, 'email_taken', 'That email is already used by another kid account.');
          kid.emailPending = { email: e, at: iso(now()) };
          await store.put('kid', kid);
          const sent = await email.start('kidlink', e, { kidId: kid.id });
          await audit('kid_email_added', `family:${g.ftag}`, { kid: tag(kid.id), sent: !!sent?.ok });
          return json(200, { ok: true, sentTo: maskEmail(e) });
        }
        if (gk[1] === 'POST' && sub === '/email/confirm') {
          if (!email || !kid.emailPending) return err(409, 'no_pending', 'Add the email first.');
          const b = await body(req);
          if (!limiter.hit(`kec:${g.ftag}`, 10, 3600_000)) return err(429, 'slow_down', 'Too many tries. Try again later.');
          const e = kid.emailPending.email;
          if (!(await email.check('kidlink', e, String(b.code || ''))).ok) return err(401, 'bad_code', "That code didn't work. Check the email and try again.");
          if (kid.email && kid.email !== e) await store.del('kemail', sha(`ke:${kid.email}`));
          kid.email = e;
          kid.emailSignIn = true;
          kid.emailPending = null;
          kid.emailConfirmedAt = iso(now());
          await store.put('kemail', { id: sha(`ke:${e}`), kidId: kid.id });
          await store.put('kid', kid);
          await audit('kid_email_confirmed', `family:${g.ftag}`, { kid: tag(kid.id) });
          return json(200, { ok: true, email: { masked: maskEmail(e), on: true } });
        }
        if (gk[1] === 'POST' && (sub === '/email/off' || sub === '/email/on' || sub === '/email/remove')) {
          if (sub === '/email/remove') {
            if (kid.email) await store.del('kemail', sha(`ke:${kid.email}`));
            kid.email = null;
            kid.emailPending = null;
            kid.emailSignIn = false;
          } else {
            if (!kid.email) return err(409, 'no_email', 'Add and confirm an email first.');
            kid.emailSignIn = sub === '/email/on';
          }
          if (sub !== '/email/on') kid.sv += 1; // signs the kid out everywhere
          await store.put('kid', kid);
          await audit(`kid_email_${sub.split('/')[2]}`, `family:${g.ftag}`, { kid: tag(kid.id) });
          return json(200, { ok: true, email: kid.email ? { masked: maskEmail(kid.email), on: !!kid.emailSignIn } : null });
        }
        if (gk[1] === 'POST' && sub === '/delete') {
          await deleteKid(kid, `family:${g.ftag}`);
          return json(200, { deleted: true });
        }
        if (gk[1] === 'GET' && sub === '/conversations') {
          // Rule 4: a guardian sees ALL of their child's conversations (and only those).
          const out = [];
          for (const l of (await links()).filter((l) => (l.a === kid.id || l.b === kid.id) && l.status !== 'pending' && l.status !== 'declined')) out.push(await guardianConversation({ ...l, kind: 'link' }));
          for (const gr of (await groups()).filter((x) => x.members.some((m) => m.kidId === kid.id && m.status !== 'declined' && m.status !== 'pending'))) out.push(await guardianConversation({ ...gr, kind: 'group' }));
          await audit('guardian_read', `family:${g.ftag}`, { kid: tag(kid.id), count: out.length });
          return json(200, { kid: { id: kid.id, displayName: kid.displayName }, conversations: out });
        }
        return err(404, 'not_found', 'Not found.');
      }

      const gl = /^POST \/family-api\/kids\/guardian\/links\/(fl_[A-Za-z0-9]{16})\/(approve|decline|remove|unblock)$/.exec(route);
      if (gl) {
        const l = await store.get('link', gl[1]);
        if (!l) return err(404, 'not_found', 'Not found.');
        const [ka, kb] = await Promise.all([store.get('kid', l.a), store.get('kid', l.b)]);
        const side = guardianOf(g, ka) ? 'a' : guardianOf(g, kb) ? 'b' : null;
        if (!side) return err(404, 'not_found', 'Not found.');
        const act = gl[2];
        if (act === 'approve') {
          if (l.status !== 'pending') return err(409, 'not_pending', 'Nothing to approve.');
          l.ok[side === 'a' ? 'ga' : 'gb'] = g.ftag;
          await maybeActivateLink(l);
        } else if (act === 'decline') {
          if (l.status !== 'pending') return err(409, 'not_pending', 'Nothing to decline.');
          l.status = 'declined';
        } else if (act === 'remove') {
          if (!['active', 'pending'].includes(l.status)) return err(409, 'not_active', 'Already ended.');
          l.status = 'removed';
          l.removedBy = `guardian:${side}`;
        } else if (act === 'unblock') {
          if (l.status !== 'blocked' || l.blockedBy !== (side === 'a' ? l.a : l.b)) return err(409, 'not_blocked', 'Only the grown-up of the child who blocked can undo it.');
          l.status = 'removed'; // they can send a fresh friend request, which needs both guardians again
        }
        await store.put('link', l);
        await audit(`guardian_link_${act}`, `family:${g.ftag}`, { link: tag(l.id) });
        return json(200, { id: l.id, status: l.status });
      }

      const gg = /^POST \/family-api\/kids\/guardian\/groups\/(kg_[A-Za-z0-9]{16})\/members\/(kid_[A-Za-z0-9]{16})\/(approve|decline|remove)$/.exec(route);
      if (gg) {
        const gr = await store.get('group', gg[1]);
        const kid = await store.get('kid', gg[2]);
        if (!gr || !guardianOf(g, kid)) return err(404, 'not_found', 'Not found.');
        const m = gr.members.find((x) => x.kidId === kid.id);
        if (!m) return err(404, 'not_found', 'Not found.');
        if (gg[3] === 'approve') {
          if (m.status !== 'pending') return err(409, 'not_pending', 'Nothing to approve.');
          m.guardianOk = g.ftag;
        } else if (gg[3] === 'decline') m.status = 'declined';
        else m.status = 'left';
        refreshGroup(gr);
        await store.put('group', gr);
        await audit(`guardian_group_${gg[3]}`, `family:${g.ftag}`, { group: tag(gr.id) });
        return json(200, { id: gr.id, status: gr.status, memberStatus: m.status });
      }

      // ---------- island families events board (guardians only; staff approve before it shows) ----------
      if (route === 'GET /family-api/kids/events') {
        const today = new Date(now() - 10 * 3600_000).toISOString().slice(0, 10);
        const list = (await store.list('event')).filter((e) => e.date >= today && (e.status === 'approved' || (e.hostTag === g.ftag && e.status === 'pending')));
        list.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
        return json(200, { events: list.map((e) => ({ id: e.id, title: e.title, kind: e.kind, date: e.date, time: e.time, area: e.area, ages: e.ages, details: e.details, hostName: e.hostName, status: e.status, mine: e.hostTag === g.ftag, going: Object.values(e.rsvps).reduce((a, n) => a + n, 0), myRsvp: e.rsvps[g.ftag] || 0 })) });
      }
      if (route === 'POST /family-api/kids/events') {
        if (!limiter.hit(`ev:${g.ftag}`, 5, DAY)) return err(429, 'slow_down', 'That is a lot of events for one day.');
        const b = await body(req);
        const kind = ['beach', 'bbq', 'playdate', 'party', 'open_mat', 'other'].includes(b.kind) ? b.kind : 'other';
        const title = String(b.title || '').trim().slice(0, 80);
        const area = String(b.area || '').trim().slice(0, 80);
        const details = String(b.details || '').trim().slice(0, 600);
        if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(b.date || '') || !/^\d{1,2}:\d{2}$/.test(b.time || '') || !area) return err(400, 'bad_payload', 'Add a title, date, time and a general place (a park or beach).');
        for (const t of [title, area, details]) {
          const sc = screenKidText(t, { maxLen: 600 });
          if (sc.flags.some((f) => f.startsWith('contact_'))) return err(400, 'no_contact', 'Please leave out phone numbers, home addresses and links. Use a park or beach name; families RSVP here and can ask the studio for details.');
        }
        const e = { id: newKidsId('ev'), kind, title, date: b.date, time: b.time, area, ages: String(b.ages || 'All ages').slice(0, 40), details, hostTag: g.ftag, hostName: g.gname, status: 'pending', rsvps: {}, createdAt: iso(now()) };
        await store.put('event', e);
        await audit('event_posted', `family:${g.ftag}`, { event: tag(e.id) });
        return json(201, { id: e.id, status: e.status });
      }
      const er = /^POST \/family-api\/kids\/events\/(ev_[A-Za-z0-9]{16})\/rsvp$/.exec(route);
      if (er) {
        const b = await body(req);
        const e = await store.get('event', er[1]);
        if (!e || e.status !== 'approved') return err(404, 'not_found', 'Not found.');
        const n = Math.max(0, Math.min(10, Number(b.count) || 0));
        if (n) e.rsvps[g.ftag] = n;
        else delete e.rsvps[g.ftag];
        await store.put('event', e);
        return json(200, { id: e.id, myRsvp: n });
      }
      return err(404, 'not_found', 'Not found.');
    }

    // ---------- kid side ----------
    const kid = await kidSession(req);
    if (!kid) return err(401, 'kid_signed_out', 'Please sign in with your kid account.');
    if (route === 'GET /family-api/kids/me') {
      const [st] = await directory.loadStudents([kid.studentId]);
      if (st && (st.rank || null) !== (kid.rank || null)) {
        kid.rank = st.rank || null; // promotions show up (and unlock moves) without a re-sign-in
        await store.put('kid', kid);
      }
      return json(200, await kidOverview(kid));
    }
    if (route === 'GET /family-api/kids/me/training') {
      // Phase 8: the kid's own belt, streak and next classes. Own student record only.
      if (!cfg.flags.kidTraining) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
      const [st, classes] = await Promise.all([directory.loadStudentFull ? directory.loadStudentFull(kid.studentId) : directory.loadStudents([kid.studentId]).then((l) => l[0] || null), directory.listClasses()]);
      if (!st) return err(404, 'not_found', 'Not found.');
      if (withHistory) await withHistory(kid.studentId, [st]);
      const assisting = assistingCredits ? await assistingCredits(kid.studentId, st) : null;
      const hidden = (cfg.studio && cfg.studio.hiddenClassCodes) || [];
      const byId = new Map(classes.filter((c) => !hidden.includes(c.code)).map((c) => [c.id, c]));
      const hst = new Date(now() - 10 * 3600_000);
      return json(200, kidTraining({ assistingCredits: assisting, student: st, classesById: byId, today: hst.toISOString().slice(0, 10), nowMinutes: hst.getUTCHours() * 60 + hst.getUTCMinutes() }));
    }
    if (route === 'PUT /family-api/kids/me/moves') {
      const b = await body(req);
      // Rule: no free text on profiles. Moves come from the studio catalog only.
      // Curriculum rule: favorites and "got it" only from the kid's belt level or below; "learning" may
      // include the next level. The belt is re-read from the directory so a promotion unlocks moves right away.
      const [st] = await directory.loadStudents([kid.studentId]);
      if (st && st.rank !== undefined) kid.rank = st.rank || null;
      const clean = cleanMoves(kid.rank, b.favoriteMoves, b.techniques);
      kid.favoriteMoves = clean.favoriteMoves;
      kid.techniques = clean.techniques;
      if (b.avatar && AVATARS.includes(b.avatar)) kid.avatar = b.avatar;
      await store.put('kid', kid);
      return json(200, { favoriteMoves: kid.favoriteMoves, techniques: kid.techniques, avatar: kid.avatar });
    }
    if (route === 'POST /family-api/kids/friends') {
      if (!limiter.hit(`kf:${tag(kid.id)}`, 10, DAY)) return err(429, 'slow_down', 'That is a lot of friend codes today. Try again tomorrow.');
      const b = await body(req);
      const code = String(b.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^MM/, '');
      const other = code.length === 5 ? (await store.list('kid')).find((k) => k.friendCode === `MM-${code}` && k.status === 'active') : null;
      // Rule 5: no discovery. Unknown, blocked or self codes all get the same answer.
      if (!other || other.id === kid.id) return err(404, 'not_found', "We couldn't find that friend code. Check it with your friend.");
      const existing = await linkBetween(kid.id, other.id);
      if (existing && existing.status === 'blocked') return err(404, 'not_found', "We couldn't find that friend code. Check it with your friend.");
      if (existing && ['pending', 'active'].includes(existing.status)) return json(200, { linkId: existing.id, status: existing.status });
      const l = { id: newKidsId('fl'), a: kid.id, b: other.id, requestedBy: kid.id, ok: { ga: null, gb: null, kb: false }, status: 'pending', createdAt: iso(now()) };
      await store.put('link', l);
      await audit('friend_requested', `kid:${tag(kid.id)}`, { link: tag(l.id) });
      return json(201, { linkId: l.id, status: 'pending', name: other.displayName });
    }
    const kf = /^(GET|POST) \/family-api\/kids\/friends\/(fl_[A-Za-z0-9]{16})(\/(accept|decline|block))?$/.exec(route);
    if (kf) {
      const l = await store.get('link', kf[2]);
      if (!l || (l.a !== kid.id && l.b !== kid.id)) return err(404, 'not_found', 'Not found.');
      const otherId = l.a === kid.id ? l.b : l.a;
      if (kf[1] === 'GET' && !kf[3]) {
        if (l.status !== 'active') return err(404, 'not_found', 'Not found.');
        const other = await store.get('kid', otherId);
        return json(200, { friend: other ? kidPublic(other) : null });
      }
      const act = kf[4];
      if (act === 'accept' || act === 'decline') {
        if (l.b !== kid.id || l.status !== 'pending') return err(409, 'not_pending', 'Nothing to answer.');
        if (act === 'accept') {
          l.ok.kb = true;
          await maybeActivateLink(l);
        } else l.status = 'declined';
      } else if (act === 'block') {
        if (l.status === 'blocked') return json(200, { id: l.id, status: l.status });
        l.status = 'blocked';
        l.blockedBy = kid.id;
        l.blockedAt = iso(now());
        // Also leave any group they share is NOT automatic; guardians see the block and can remove group links.
      } else return err(404, 'not_found', 'Not found.');
      await store.put('link', l);
      await audit(`friend_${act}`, `kid:${tag(kid.id)}`, { link: tag(l.id) });
      return json(200, { id: l.id, status: l.status });
    }
    if (route === 'POST /family-api/kids/groups') {
      if (!limiter.hit(`kg:${tag(kid.id)}`, 5, DAY)) return err(429, 'slow_down', 'Too many new groups today.');
      const b = await body(req);
      const name = screenKidText(String(b.name || '').slice(0, 40));
      if (!name.text || !name.deliver || name.flags.includes('profanity')) return err(400, 'bad_name', 'Pick a friendly group name (no numbers, links or app names).');
      const ids = [...new Set(Array.isArray(b.memberIds) ? b.memberIds : [])].filter((x) => x !== kid.id);
      if (ids.length < 1 || ids.length > MAX_GROUP - 1) return err(400, 'bad_members', `Pick 1–${MAX_GROUP - 1} friends.`);
      for (const id of ids) {
        const l = await linkBetween(kid.id, id);
        if (!l || l.status !== 'active') return err(403, 'not_friends', 'You can only add friends to a group.');
      }
      const gr = { id: newKidsId('kg'), name: name.text, createdBy: kid.id, status: 'pending', createdAt: iso(now()), members: [{ kidId: kid.id, kidOk: true, guardianOk: null, status: 'pending' }, ...ids.map((id) => ({ kidId: id, kidOk: false, guardianOk: null, status: 'pending', invitedBy: kid.id }))] };
      await store.put('group', gr);
      await audit('group_created', `kid:${tag(kid.id)}`, { group: tag(gr.id), size: gr.members.length });
      return json(201, { id: gr.id, status: gr.status });
    }
    const kg = /^POST \/family-api\/kids\/groups\/(kg_[A-Za-z0-9]{16})\/(accept|decline|leave|members)$/.exec(route);
    if (kg) {
      const gr = await store.get('group', kg[1]);
      const me = gr?.members.find((m) => m.kidId === kid.id);
      if (!gr || !me) return err(404, 'not_found', 'Not found.');
      if (kg[2] === 'accept' || kg[2] === 'decline') {
        if (me.status !== 'pending') return err(409, 'not_pending', 'Nothing to answer.');
        if (kg[2] === 'accept') me.kidOk = true;
        else me.status = 'declined';
      } else if (kg[2] === 'leave') {
        me.status = 'left';
      } else {
        if (me.status !== 'active') return err(403, 'not_member', 'Only group members can add friends.');
        const b = await body(req);
        const l = await linkBetween(kid.id, b.kidId);
        if (!l || l.status !== 'active') return err(403, 'not_friends', 'You can only add your friends.');
        if (gr.members.filter((m) => ['active', 'pending'].includes(m.status)).length >= MAX_GROUP) return err(409, 'full', 'This group is full.');
        const ex = gr.members.find((m) => m.kidId === b.kidId);
        if (ex && ['active', 'pending'].includes(ex.status)) return json(200, { id: gr.id, status: gr.status });
        if (ex) Object.assign(ex, { kidOk: false, guardianOk: null, status: 'pending', invitedBy: kid.id });
        else gr.members.push({ kidId: b.kidId, kidOk: false, guardianOk: null, status: 'pending', invitedBy: kid.id });
      }
      refreshGroup(gr);
      await store.put('group', gr);
      await audit(`group_${kg[2]}`, `kid:${tag(kid.id)}`, { group: tag(gr.id) });
      return json(200, { id: gr.id, status: gr.status, myStatus: me.status });
    }
    if (route === 'GET /family-api/kids/my-events') {
      // Studio events this kid's grown-up said yes (or maybe) to. Read-only for kids: no RSVP, no host contact.
      if (!myEvents) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
      return json(200, { events: await myEvents(kid.studentId) });
    }
    const mc = /^POST \/family-api\/kids\/conversations\/((?:fl|kg)_[A-Za-z0-9]{16})\/moves-card$/.exec(route);
    if (mc) {
      // Share my favorite moves into a chat as a card. Catalog-only content, so it skips the text screen.
      const conv = await conversation(mc[1]);
      if (!conv || !kidCanRead(kid, conv)) return err(404, 'not_found', 'Not found.');
      if (!kidCanSend(kid, conv)) return err(403, 'cannot_send', 'You can’t send here yet.');
      if (!limiter.hit(`km:${tag(kid.id)}`, 30, 60_000)) return err(429, 'slow_down', 'Whoa, slow down a little!');
      const moves = (kid.favoriteMoves || []).slice(0, 5);
      if (!moves.length) return err(400, 'no_moves', 'Pick your favorite moves first.');
      const m = { id: newKidsId('km'), convId: conv.id, from: kid.id, kind: 'moves', moves, text: `⭐ My favorite moves: ${moves.join(', ')}`, state: 'delivered', flags: [], createdAt: iso(now()) };
      await store.put('msg', m);
      return json(201, { id: m.id, state: m.state, moves });
    }
    const kc = /^(GET|POST) \/family-api\/kids\/conversations\/((?:fl|kg)_[A-Za-z0-9]{16})\/messages$/.exec(route);
    if (kc) {
      const conv = await conversation(kc[2]);
      if (!conv || !kidCanRead(kid, conv)) return err(404, 'not_found', 'Not found.');
      if (kc[1] === 'GET') {
        const names = new Map();
        for (const id of everMembers(conv)) names.set(id, await nameOf(id));
        const ms = (await messagesOf(conv.id)).filter((m) => m.state !== 'held' || m.from === kid.id);
        return json(200, {
          id: conv.id, kind: conv.kind === 'link' ? 'dm' : 'group', title: conv.kind === 'link' ? names.get(conv.a === kid.id ? conv.b : conv.a) : conv.name,
          canSend: kidCanSend(kid, conv), linkId: conv.kind === 'link' ? conv.id : null,
          notice: 'Grown-ups of everyone in this chat can read it.',
          messages: ms.map((m) => ({ id: m.id, mine: m.from === kid.id, fromName: names.get(m.from) || 'Former member', text: m.state === 'removed' ? null : m.text, state: m.state, at: m.createdAt, ...(m.moves && m.state !== 'removed' ? { moves: m.moves } : {}) })),
        });
      }
      if (!kidCanSend(kid, conv)) return err(403, 'cannot_send', conv.kind === 'link' && conv.status === 'blocked' ? 'This chat is closed.' : 'You can’t send here yet.');
      if (!limiter.hit(`km:${tag(kid.id)}`, 30, 60_000) || !limiter.hit(`kmd:${tag(kid.id)}`, 500, DAY)) return err(429, 'slow_down', 'Whoa, slow down a little!');
      const b = await body(req);
      const sc = screenKidText(b.text);
      if (!sc.text) return err(400, 'empty', 'Type a message first.');
      const m = { id: newKidsId('km'), convId: conv.id, from: kid.id, text: sc.text, state: sc.deliver ? 'delivered' : 'held', flags: sc.flags, createdAt: iso(now()) };
      await store.put('msg', m);
      if (sc.flags.length) {
        await store.put('mod', { id: newKidsId('mod'), kind: 'filter', msgId: m.id, convId: conv.id, fromKid: kid.id, flags: sc.flags, excerpt: sc.text, priority: sc.flags.includes('severe') ? 3 : sc.deliver ? 1 : 2, status: 'open', createdAt: iso(now()) });
        await audit('message_flagged', `kid:${tag(kid.id)}`, { flags: sc.flags.join(',') });
      }
      return json(201, { id: m.id, state: m.state, text: m.text, note: sc.reasonForKid });
    }
    const kr = /^POST \/family-api\/kids\/messages\/(km_[A-Za-z0-9]{16})\/report$/.exec(route);
    if (kr) {
      const m = await store.get('msg', kr[1]);
      const conv = m ? await conversation(m.convId) : null;
      if (!m || !conv || !kidCanRead(kid, conv) || (m.state === 'held' && m.from !== kid.id)) return err(404, 'not_found', 'Not found.');
      if (!limiter.hit(`kr:${tag(kid.id)}`, 20, DAY)) return err(429, 'slow_down', 'Thanks — we have your reports. A coach will look.');
      const b = await body(req);
      const reason = ['mean', 'scary', 'private_info', 'other'].includes(b.reason) ? b.reason : 'other';
      await store.put('mod', { id: newKidsId('mod'), kind: 'report', msgId: m.id, convId: conv.id, fromKid: m.from, reporterKid: kid.id, reason, flags: m.flags, excerpt: m.text, priority: reason === 'scary' ? 3 : 2, status: 'open', createdAt: iso(now()) });
      await audit('message_reported', `kid:${tag(kid.id)}`, { reason });
      return json(201, { ok: true, note: 'Thanks for telling us. A coach will look at it, and your grown-up can see it too.' });
    }
    return err(404, 'not_found', 'Not found.');
  };

  async function deleteKid(kid, who) {
    for (const l of (await links()).filter((l) => l.a === kid.id || l.b === kid.id)) {
      l.status = 'removed';
      l.removedBy = 'account_deleted';
      await store.put('link', l);
    }
    for (const gr of (await groups()).filter((x) => x.members.some((m) => m.kidId === kid.id))) {
      for (const m of gr.members) if (m.kidId === kid.id) m.status = 'left';
      await store.put('group', gr);
    }
    for (const m of (await store.list('msg')).filter((m) => m.from === kid.id)) await store.del('msg', m.id);
    await store.del('uname', kid.username);
    if (kid.email) await store.del('kemail', sha(`ke:${kid.email}`));
    await store.del('kid', kid.id);
    await audit('kid_deleted', who, { kid: tag(kid.id) });
  }
}
