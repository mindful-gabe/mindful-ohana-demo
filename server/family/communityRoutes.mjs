// HTTP routes for the community layer. Mounted by handler.mjs. See community.mjs for the rules.
import crypto from 'node:crypto';
import { CommunityError, GRANT_DEFAULT_MIN, GRANT_MAX_MIN, VERIFY_MAX_MS, VERIFY_TTLS, cleanSharing, newId, prospectView, signToken, verifyToken } from './community.mjs';
import { splitClassName } from './directory.mjs';
import { maskPhone, toE164US } from './otp.mjs';
import { tenure } from './tenure.mjs';

export function createCommunityRoutes({ cfg, directory, store, otp, limiter, now, log, tag, json, err, body, familySession, staffAuth, siteUrl = '', assistingFor = null, beltGuide = null }) {
  const secret = cfg.secret;
  const prospectMinutes = cfg.community?.prospectMinutes ?? GRANT_DEFAULT_MIN;
  const iso = (ms) => new Date(ms).toISOString();
  const handleOf = (studentId, sessionId) => 'h_' + crypto.createHmac('sha256', secret).update(`h:${studentId}:${sessionId}`).digest('base64url').slice(0, 16);

  async function audit(action, who, detail = {}) {
    await store.log({ at: iso(now()), action, who, ...detail });
  }

  async function prospect(req) {
    const auth = req.headers.get('authorization') || '';
    const m = /^Prospect\s+(\S+)$/.exec(auth);
    const v = m ? verifyToken(m[1], 'pro', secret, now()) : null;
    if (!v) return null;
    const s = await store.getGrant(v.id);
    if (!s || s.kind !== 'session' || s.revoked) return null;
    if (s.fromGrant) {
      const g = await store.getGrant(s.fromGrant);
      if (!g || g.revoked) return null; // revoking a grant ends every session it opened
    }
    return s;
  }

  async function openProspectSession(via, { fromGrant = null, phoneTag = null, expMs }) {
    const id = newId('ps');
    const exp = Math.min(expMs, now() + GRANT_MAX_MIN * 60_000);
    await store.putGrant({ id, kind: 'session', via, fromGrant, phoneTag, createdAt: iso(now()), expiresAt: iso(exp), revoked: false });
    await audit('prospect_session_open', `prospect:${tag(id)}`, { via });
    return { token: signToken('pro', id, exp, secret), expiresAt: iso(exp) };
  }

  async function issueGrant({ by, byTag, minutes, label }) {
    const mins = Math.max(5, Math.min(Number(minutes) || GRANT_DEFAULT_MIN, by === 'member' ? 24 * 60 : GRANT_MAX_MIN));
    const id = newId('gr');
    // The LINK is valid for 7 days to be opened; access then lasts `mins` from opening.
    const linkExp = now() + 7 * 86400_000;
    await store.putGrant({ id, kind: 'grant', by, byTag, minutes: mins, label: String(label || '').slice(0, 60), createdAt: iso(now()), linkExpiresAt: iso(linkExp), uses: 0, maxUses: 1, revoked: false });
    await audit('grant_issued', `${by}:${byTag}`, { grant: tag(id), minutes: mins });
    const token = signToken('grant', id, linkExp, secret);
    return { id, url: `${siteUrl}/community?grant=${encodeURIComponent(token)}`, minutes: mins, linkExpiresAt: iso(linkExp) };
  }

  async function sharedRoster(sessionId) {
    const shared = await store.listShared();
    if (!shared.length) return [];
    const [students, classes] = await Promise.all([directory.loadStudents(shared.map((x) => x.studentId)), directory.listClasses()]);
    const byId = new Map(students.map((s) => [s.id, s]));
    const cls = new Map(classes.map((c) => [c.id, c.name]));
    return shared
      .map((x) => {
        const s = byId.get(x.studentId);
        if (!s) return null;
        // Program title only ("Samurai Squad"), never the day/time: no schedules beyond the class name.
        const className = [...new Set((s.enrollments || []).map((e) => cls.get(e.classId)).filter(Boolean).map((n) => splitClassName(n).title))].join(', ');
        return { studentId: s.id, familyId: x.familyId, view: prospectView(s, x.settings, handleOf(s.id, sessionId), className) };
      })
      .filter((x) => x && x.view);
  }

  function verifyPublicView(link, s, assisting) {
    const t = tenure(s.firstDay, new Date(now() - 10 * 3600_000).toISOString().slice(0, 10));
    const r = s.record || {};
    return {
      verifiedBy: cfg.studio.name,
      verificationId: link.id,
      issuedAt: link.createdAt,
      expiresAt: link.expiresAt,
      recipient: link.recipient,
      student: { name: `${s.firstName} ${s.lastName}`.trim(), photoUrl: s.photoUrl || null },
      memberSince: s.firstDay || null,
      tenure: t ? t.long : null,
      currentRank: s.rank || null,
      classesAttended: r.totalClasses ?? null,
      promotions: (r.promotions || []).slice(0, 40),
      awards: (r.awards || []).slice(0, 40),
      assistantHours: assisting === undefined ? r.assistantHours ?? null : assisting,
      ...(assisting ? { assistantHoursSince: 'since Apr 2026' } : {}),
      // Phase 11: the button only exists once the guide text is published (beltGuide.published() is false while placeholders remain).
      beltGuide: !!(beltGuide && beltGuide.published()),
      achievements: (r.achievements || []).slice(0, 40),
    };
  }

  return async function route(route, req, ip) {
    const ipTag = tag(`ip:${ip}`);

    // ---------- family side (signed-in family) ----------
    if (route.startsWith('GET /family-api/community/') || route.startsWith('PUT /family-api/community/') || route.startsWith('POST /family-api/community/')) {
      const s = familySession(req);
      if (!s) return err(401, 'signed_out', 'Please sign in.');
      const ftag = tag(s.fam);
      const fam = await directory.loadFamily(s.gids);
      const mine = new Map(fam.children.map((c) => [c.id, c]));

      if (route === 'GET /family-api/community/sharing') {
        const out = [];
        for (const c of fam.children) out.push({ studentId: c.id, settings: (await store.getSharing(c.id))?.settings ?? cleanSharing(null) });
        return json(200, { sharing: out });
      }
      if (route === 'PUT /family-api/community/sharing') {
        const b = await body(req);
        if (!mine.has(b.studentId)) return err(403, 'not_your_child', "We couldn't find that student on your account.");
        const settings = cleanSharing(b.settings);
        const before = (await store.getSharing(b.studentId))?.settings ?? cleanSharing(null);
        await store.setSharing(b.studentId, { familyId: s.fam, settings, updatedAt: iso(now()) });
        await audit('sharing_changed', `family:${ftag}`, { student: tag(b.studentId), before, after: settings });
        return json(200, { studentId: b.studentId, settings });
      }
      if (route === 'POST /family-api/community/referral') {
        if (!limiter.hit(`ref:${ftag}`, 5, 86400_000)) return err(429, 'slow_down', 'That is a lot of invites for one day. Try again tomorrow.');
        const b = await body(req);
        const g = await issueGrant({ by: 'member', byTag: ftag, minutes: b.minutes, label: b.label });
        return json(201, { grant: g });
      }
      if (route === 'GET /family-api/community/recommendations') {
        const list = await store.recsForFamily(s.fam);
        return json(200, { requests: list.map(({ id, studentId, prospectName, note, status, createdAt }) => ({ id, studentName: mine.get(studentId)?.firstName ?? '', prospectName, note, status, createdAt })) });
      }
      const rec = /^POST \/family-api\/community\/recommendations\/(rr_[A-Za-z0-9_-]{16})\/(accept|decline)$/.exec(route);
      if (rec) {
        const r = await store.getRec(rec[1]);
        if (!r || r.familyId !== s.fam) return err(404, 'not_found', 'Not found.');
        if (r.status !== 'new') return err(409, 'already', 'You already answered this one.');
        r.status = rec[2] === 'accept' ? 'accepted' : 'declined';
        r.answeredAt = iso(now());
        if (r.status === 'declined') r.prospectContact = null; // nothing to introduce: drop it
        // Accepting never reveals anyone's phone or email: the studio introduces them (coach-reviewed message).
        await store.putRec(r);
        await audit(`recommendation_${r.status}`, `family:${ftag}`, { rec: tag(r.id) });
        return json(200, { id: r.id, status: r.status });
      }
      if (route === 'GET /family-api/community/verify-links') {
        const list = await store.linksForFamily(s.fam);
        return json(200, { links: list.map((l) => ({ id: l.id, studentId: l.studentId, recipient: l.recipient, ttlLabel: l.ttlLabel, createdAt: l.createdAt, firstUsedAt: l.firstUsedAt, expiresAt: l.expiresAt, revoked: l.revoked, views: l.views.length })) });
      }
      if (route === 'POST /family-api/community/verify-links') {
        if (!limiter.hit(`vl:${ftag}`, 10, 86400_000)) return err(429, 'slow_down', 'Too many links today.');
        const b = await body(req);
        if (!mine.has(b.studentId)) return err(403, 'not_your_child', "We couldn't find that student on your account.");
        const recipient = String(b.recipient || '').replace(/\s+/g, ' ').trim().slice(0, 80);
        if (!recipient) return err(400, 'bad_payload', 'Who is this for? (for example, the school name)');
        let ttlMs = VERIFY_TTLS[b.ttl];
        if (b.ttl === 'custom') ttlMs = Math.round(Number(b.customHours) * 3600_000);
        if (!Number.isFinite(ttlMs) || ttlMs < 15 * 60_000 || ttlMs > VERIFY_MAX_MS) return err(400, 'bad_payload', 'Pick how long the link works after it is first opened (15 minutes to 90 days).');
        const id = newId('vl');
        const outer = now() + VERIFY_MAX_MS; // must be opened within 90 days
        const ttlLabel = b.ttl === 'custom' ? `${Number(b.customHours)} hours` : { '1h': '1 hour', '1d': '1 day', '1w': '1 week' }[b.ttl];
        await store.putLink({ id, familyId: s.fam, studentId: b.studentId, recipient, ttlMs, ttlLabel, createdAt: iso(now()), firstUsedAt: null, expiresAt: null, revoked: false, boundViewer: null, views: [] });
        await audit('verify_link_created', `family:${ftag}`, { link: tag(id), ttlMs });
        return json(201, { id, url: `${siteUrl}/v/${signToken('vfy', id, outer, secret)}`, recipient, ttlLabel });
      }
      const rv = /^POST \/family-api\/community\/verify-links\/(vl_[A-Za-z0-9_-]{16})\/revoke$/.exec(route);
      if (rv) {
        const l = await store.getLink(rv[1]);
        if (!l || l.familyId !== s.fam) return err(404, 'not_found', 'Not found.');
        l.revoked = true;
        await store.putLink(l);
        await audit('verify_link_revoked', `family:${ftag}`, { link: tag(l.id) });
        return json(200, { id: l.id, revoked: true });
      }
      return err(404, 'not_found', 'Not found.');
    }

    // ---------- staff (admin app) ----------
    const isStaff = () => !!staffAuth(req);
    if (route === 'GET /family-api/staff/introductions') {
      // Accepted recommendation requests waiting for the studio to introduce the two families. The intro message itself is
      // drafted by staff and goes through the coach review queue + Quo ; nothing sends here.
      if (!isStaff()) return err(401, 'staff_only', 'Staff only.');
      const list = (await store.allRecs()).filter((r) => r.status === 'accepted' && !r.introducedAt);
      const out = [];
      for (const r of list) {
        const [st] = await directory.loadStudents([r.studentId]);
        out.push({ id: r.id, studentId: r.studentId, studentName: st ? `${st.firstName} ${st.lastName}`.trim() : null, prospectName: r.prospectName, prospectContact: r.prospectContact || null, note: r.note, answeredAt: r.answeredAt });
      }
      return json(200, { introductions: out });
    }
    const ri = /^POST \/family-api\/staff\/introductions\/(rr_[A-Za-z0-9_-]{16})\/done$/.exec(route);
    if (ri) {
      if (!isStaff()) return err(401, 'staff_only', 'Staff only.');
      const r = await store.getRec(ri[1]);
      if (!r || r.status !== 'accepted') return err(404, 'not_found', 'Not found.');
      r.introducedAt = iso(now());
      r.prospectContact = null; // data minimization: drop the prospect's contact once the intro is done
      await store.putRec(r);
      await audit('recommendation_introduced', 'staff', { rec: tag(r.id) });
      return json(200, { id: r.id, introducedAt: r.introducedAt });
    }
    if (route === 'POST /family-api/staff/grants') {
      if (!isStaff()) return err(401, 'staff_only', 'Staff only.');
      const b = await body(req);
      return json(201, { grant: await issueGrant({ by: 'staff', byTag: 'staff', minutes: b.minutes, label: b.label }) });
    }
    const rg = /^POST \/family-api\/staff\/grants\/(gr_[A-Za-z0-9_-]{16})\/revoke$/.exec(route);
    if (rg) {
      if (!isStaff()) return err(401, 'staff_only', 'Staff only.');
      const g = await store.getGrant(rg[1]);
      if (!g) return err(404, 'not_found', 'Not found.');
      g.revoked = true;
      await store.putGrant(g);
      await audit('grant_revoked', 'staff', { grant: tag(g.id) });
      return json(200, { id: g.id, revoked: true });
    }

    // ---------- prospects ----------
    if (route === 'POST /family-api/prospect/grant') {
      if (!limiter.hit(`pg:${ipTag}`, 10, 3600_000)) return err(429, 'slow_down', 'Please try again later.');
      const b = await body(req);
      const v = verifyToken(b.grant, 'grant', secret, now());
      const g = v ? await store.getGrant(v.id) : null;
      if (!g || g.kind !== 'grant' || g.revoked || g.uses >= g.maxUses) return err(403, 'grant_invalid', 'This invite link has expired or was already used. Ask the person who shared it for a new one.');
      g.uses += 1;
      await store.putGrant(g);
      return json(200, await openProspectSession('grant', { fromGrant: g.id, expMs: now() + g.minutes * 60_000 }));
    }
    if (route === 'POST /family-api/prospect/otp/start') {
      if (!otp) return err(503, 'phone_not_ready', 'Phone confirmation is not set up yet.');
      const b = await body(req);
      const e164 = toE164US(b.phone);
      if (!e164) return err(400, 'bad_phone', 'Enter a 10-digit US mobile number.');
      const pk = tag(`pp:${e164}`);
      if (!limiter.hit(`pos:${ipTag}`, 5, 3600_000) || !limiter.hit(`pop:${pk}`, 3, 15 * 60_000)) return err(429, 'slow_down', 'Too many codes. Please wait 15 minutes.');
      await otp.start(e164);
      return json(200, { ok: true, sentTo: maskPhone(e164) });
    }
    if (route === 'POST /family-api/prospect/otp/verify') {
      if (!otp) return err(503, 'phone_not_ready', 'Phone confirmation is not set up yet.');
      const b = await body(req);
      const e164 = toE164US(b.phone);
      const code = String(b.code ?? '').replace(/\D/g, '');
      if (!e164 || code.length !== 6) return err(400, 'bad_code', 'Enter the 6-digit code.');
      const pk = tag(`pp:${e164}`);
      if (limiter.locked(`pol:${pk}`) || !limiter.hit(`pov:${pk}`, 5, 15 * 60_000)) {
        limiter.lock(`pol:${pk}`, 15 * 60_000);
        return err(429, 'locked', 'Too many tries. Please wait 15 minutes.');
      }
      if (!(await otp.check(e164, code)).ok) return err(401, 'bad_code', "That code didn't work.");
      return json(200, await openProspectSession('otp', { phoneTag: pk, expMs: now() + prospectMinutes * 60_000 }));
    }
    if (route === 'GET /family-api/prospect/roster') {
      const p = await prospect(req);
      if (!p) return err(401, 'no_access', 'Your access has ended. Confirm your phone again or ask for a new invite.');
      const list = await sharedRoster(p.id);
      await audit('roster_viewed', `prospect:${tag(p.id)}`, { count: list.length });
      return json(200, { expiresAt: p.expiresAt, viewer: p.phoneTag ? 'phone-confirmed guest' : 'invited guest', students: list.map((x) => x.view) });
    }
    if (route === 'POST /family-api/prospect/recommend') {
      const p = await prospect(req);
      if (!p) return err(401, 'no_access', 'Your access has ended.');
      if (!limiter.hit(`pr:${tag(p.id)}`, 3, 86400_000)) return err(429, 'slow_down', 'You can ask up to 3 families a day.');
      const b = await body(req);
      const list = await sharedRoster(p.id);
      const hit = list.find((x) => x.view.handle === b.handle && x.view.recommend);
      if (!hit) return err(404, 'not_found', 'That family is not taking recommendation requests right now.');
      const name = String(b.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      if (!name) return err(400, 'bad_payload', 'Add your first name so the family knows who is asking.');
      // Optional: how the studio can reach the prospect for the intro. Staff-only; never shown to the family.
      const contact = String(b.contact || '').trim().slice(0, 120);
      const prospectContact = contact ? toE164US(contact) || (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact) ? contact.toLowerCase() : null) : null;
      if (contact && !prospectContact) return err(400, 'bad_contact', 'Enter a mobile number or email, or leave it blank.');
      const r = { id: newId('rr'), familyId: hit.familyId, studentId: hit.studentId, prospectSession: p.id, prospectName: name, prospectContact, note: String(b.note || '').replace(/\s+/g, ' ').trim().slice(0, 300), status: 'new', createdAt: iso(now()) };
      await store.putRec(r);
      await audit('recommendation_requested', `prospect:${tag(p.id)}`, { rec: tag(r.id) });
      return json(201, { ok: true });
    }

    // ---------- public "How belts and stripes work" (no sign-in, no student data) ----------
    if (route === 'GET /family-api/verify/belt-guide' && beltGuide) {
      if (!limiter.hit(`bg:${ipTag}`, 60, 3600_000)) return err(429, 'slow_down', 'Too many views. Try again later.');
      return json(200, beltGuide.view());
    }

    // ---------- public verified record ----------
    const vf = /^GET \/family-api\/verify\/(vfy\.[A-Za-z0-9_.-]{20,120})$/.exec(route);
    if (vf) {
      if (!limiter.hit(`vf:${ipTag}`, 30, 3600_000)) return err(429, 'slow_down', 'Too many views. Try again later.');
      const v = verifyToken(vf[1], 'vfy', secret, now());
      const l = v ? await store.getLink(v.id) : null;
      if (!l || l.revoked) return err(410, 'gone', 'This verification link is no longer active.');
      const viewer = String(req.headers.get('x-viewer') || '').slice(0, 64);
      if (!/^[A-Za-z0-9_-]{16,64}$/.test(viewer)) return err(400, 'bad_viewer', 'Please open this link in a normal browser window.');
      const vTag = tag(`viewer:${viewer}`);
      const t = now();
      if (!l.firstUsedAt) {
        l.firstUsedAt = iso(t);
        l.expiresAt = iso(t + l.ttlMs);
        l.boundViewer = vTag; // single recipient: the first browser that opens it
      }
      if (l.boundViewer !== vTag) {
        l.views.push({ at: iso(t), ip: ipTag, ok: false });
        await store.putLink(l);
        return err(403, 'other_viewer', 'This link was already opened by its recipient. Ask the family for a new link.');
      }
      if (Date.parse(l.expiresAt) <= t) return err(410, 'expired', 'This verification link has expired.');
      l.views.push({ at: iso(t), ip: ipTag, ok: true });
      await store.putLink(l);
      await audit('verify_link_viewed', `viewer:${vTag}`, { link: tag(l.id) });
      const [s] = await directory.loadStudents([l.studentId]);
      if (!s) return err(410, 'gone', 'This record is no longer available.');
      // Phase 11: assisting credits (flag + configured list + read token). undefined = leave the old value alone (flag off).
      let assisting;
      if (assistingFor) assisting = await assistingFor(`vfy:${s.id}`, s);
      return json(200, verifyPublicView(l, s, assisting));
    }
    return null;
  };
}

export { CommunityError };
