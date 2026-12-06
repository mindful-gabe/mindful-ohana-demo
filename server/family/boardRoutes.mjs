// HTTP routes for studio events (FAMILY_FLAG_STUDIO_EVENTS) and the Opportunities board (FAMILY_FLAG_OPPORTUNITIES).
// Rules: board.mjs header. Guardian routes: /family-api/board/*. Staff routes: /family-api/staff/board/*.
// The kid "my events" list is served from kidsRoutes via myEventsFor() below (kid sessions never reach this file).
import { BUSINESS_CHECKS, BoardError, OPP_DEFAULT_DAYS, RSVP_STATUSES, clean, cleanEvent, cleanOpportunity, newBoardId } from './board.mjs';
import { REQUEST_SCHEMA, newRequestId } from './requests.mjs';

const DAY = 86400_000;
const HST_MS = -10 * 3600_000;
const hstToday = (ms) => new Date(ms + HST_MS).toISOString().slice(0, 10);

export function createBoardRoutes({ cfg, directory, store, requests, limiter, now, tag, json, err, body, familySession, staffAuth, log = () => {} }) {
  const iso = (ms) => new Date(ms).toISOString();
  const audit = (action, who, detail = {}) => store.put('audit', { id: newBoardId('au'), at: iso(now()), action, who, ...detail });
  const flags = cfg.flags;

  async function guardian(req) {
    const s = familySession(req);
    if (!s) return null;
    const fam = await directory.loadFamily(s.gids);
    return { s, ftag: tag(s.fam), fam, mine: new Map(fam.children.map((c) => [c.id, c])) };
  }
  /** Which of this family's children may RSVP to this event (class-limited events only show to those classes). */
  const eligible = (e, children) => children.filter((c) => !e.forClassIds?.length || (c.enrollments || []).some((en) => e.forClassIds.includes(en.classId)));
  const goingCount = (e) => Object.values(e.rsvps || {}).filter((r) => r.status === 'going').length;
  const upcoming = (e) => e.status === 'published' && e.date >= hstToday(now());

  function guardianEvent(e, kids) {
    return {
      id: e.id, kind: e.kind, title: e.title, date: e.date, time: e.time, endTime: e.endTime, place: e.place, details: e.details, ages: e.ages,
      capacity: e.capacity, rsvpBy: e.rsvpBy, going: goingCount(e), full: !!e.capacity && goingCount(e) >= e.capacity,
      closed: !!e.rsvpBy && e.rsvpBy < hstToday(now()),
      // Only this family's own children, never anyone else's names.
      children: kids.map((c) => ({ studentId: c.id, firstName: c.firstName, rsvp: e.rsvps?.[c.id]?.status || null })),
    };
  }

  /** For kidsRoutes: what a kid's grown-up said yes/maybe to (or waitlisted). Read-only, no RSVP lists. */
  async function myEventsFor(studentId) {
    if (!flags.studioEvents) return [];
    return (await store.list('sevent'))
      .filter((e) => upcoming(e) && ['going', 'maybe', 'waitlist'].includes(e.rsvps?.[studentId]?.status))
      .sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`))
      .map((e) => ({ id: e.id, kind: e.kind, title: e.title, date: e.date, time: e.time, endTime: e.endTime, place: e.place, myStatus: e.rsvps[studentId].status }));
  }

  async function staffEvent(e) {
    const ids = Object.keys(e.rsvps || {});
    const students = new Map((ids.length ? await directory.loadStudents(ids) : []).map((s) => [s.id, s]));
    const list = ids.map((id) => ({ studentId: id, name: students.get(id) ? `${students.get(id).firstName} ${students.get(id).lastName}`.trim() : 'Former student', status: e.rsvps[id].status, at: e.rsvps[id].at })).sort((a, b) => a.at.localeCompare(b.at));
    return { ...e, rsvps: undefined, going: goingCount(e), rsvpList: list };
  }

  function oppPublic(o) {
    const { submittedByTag, reviewNote, checks, ...rest } = o;
    return rest;
  }

  async function route(route, req, ip) {
    try {
      // ================= staff =================
      if (route.startsWith('GET /family-api/staff/board/') || route.startsWith('POST /family-api/staff/board/')) {
        const staff = staffAuth(req);
        if (!staff) return err(401, 'staff_only', 'Staff only.');
        const isEvents = route.includes('/staff/board/events');
        if (isEvents && !flags.studioEvents) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
        if (!isEvents && !flags.opportunities) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');

        if (route === 'GET /family-api/staff/board/events') {
          const all = (await store.list('sevent')).sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
          return json(200, { events: await Promise.all(all.filter((e) => e.date >= hstToday(now() - 14 * DAY)).map(staffEvent)), classes: (await directory.listClasses()).filter((c) => !cfg.studio.hiddenClassCodes.includes(c.code)).map((c) => ({ id: c.id, name: c.name })) });
        }
        if (route === 'POST /family-api/staff/board/events') {
          const b = await body(req);
          const classes = await directory.listClasses();
          const v = cleanEvent(b, { today: hstToday(now()), classIds: classes.map((c) => c.id) });
          const e = { id: newBoardId('se'), ...v, status: b.publish ? 'published' : 'draft', createdBy: staff.name, createdAt: iso(now()), updatedAt: iso(now()), rsvps: {} };
          await store.put('sevent', e);
          await audit('studio_event_created', `staff:${staff.name}`, { event: tag(e.id), status: e.status });
          return json(201, { event: await staffEvent(e) });
        }
        const se = /^POST \/family-api\/staff\/board\/events\/(se_[A-Za-z0-9]{16})$/.exec(route);
        if (se) {
          const b = await body(req);
          const e = await store.get('sevent', se[1]);
          if (!e) return err(404, 'not_found', 'Not found.');
          if (b.action === 'publish' && e.status === 'draft') e.status = 'published';
          else if (b.action === 'cancel' && e.status !== 'cancelled') e.status = 'cancelled';
          else if (b.action === 'unpublish' && e.status === 'published' && !Object.keys(e.rsvps).length) e.status = 'draft';
          else return err(409, 'bad_action', 'That change is not possible for this event.');
          e.updatedAt = iso(now());
          await store.put('sevent', e);
          await audit(`studio_event_${b.action}`, `staff:${staff.name}`, { event: tag(e.id) });
          return json(200, { event: await staffEvent(e) });
        }

        if (route === 'GET /family-api/staff/board/opportunities') {
          const order = { pending: 0, approved: 1, rejected: 2, archived: 3 };
          const all = (await store.list('opp')).sort((a, b) => order[a.status] - order[b.status] || b.createdAt.localeCompare(a.createdAt));
          return json(200, { opportunities: all.map(({ submittedByTag, ...o }) => o), checks: BUSINESS_CHECKS });
        }
        if (route === 'POST /family-api/staff/board/opportunities') {
          const b = await body(req, 8000);
          const v = cleanOpportunity(b);
          const checks = Object.fromEntries(BUSINESS_CHECKS.map((k) => [k, b.checks?.[k] === true]));
          if (v.category === 'business' && !BUSINESS_CHECKS.every((k) => checks[k])) return err(400, 'checks_needed', 'Tick all three checks before a business listing goes up.');
          const o = { id: newBoardId('op'), ...v, status: 'approved', source: 'staff', submitterName: cfg.studio.shortName, checks, createdAt: iso(now()), reviewedAt: iso(now()), reviewedBy: staff.name, expiresAt: iso(now() + (Number(b.days) > 0 ? Math.min(365, Number(b.days)) : OPP_DEFAULT_DAYS) * DAY) };
          await store.put('opp', o);
          await audit('opportunity_created', `staff:${staff.name}`, { opp: tag(o.id) });
          return json(201, { opportunity: o });
        }
        const so = /^POST \/family-api\/staff\/board\/opportunities\/(op_[A-Za-z0-9]{16})$/.exec(route);
        if (so) {
          const b = await body(req);
          const o = await store.get('opp', so[1]);
          if (!o) return err(404, 'not_found', 'Not found.');
          if (b.action === 'approve') {
            if (o.status !== 'pending') return err(409, 'bad_action', 'Only pending listings can be approved.');
            const checks = Object.fromEntries(BUSINESS_CHECKS.map((k) => [k, b.checks?.[k] === true]));
            if (o.category === 'business' && !BUSINESS_CHECKS.every((k) => checks[k])) return err(400, 'checks_needed', 'Tick all three checks before a business listing goes up.');
            o.checks = checks;
            o.status = 'approved';
            o.expiresAt = iso(now() + OPP_DEFAULT_DAYS * DAY);
          } else if (b.action === 'reject' && o.status === 'pending') o.status = 'rejected';
          else if (b.action === 'archive' && o.status === 'approved') o.status = 'archived';
          else return err(409, 'bad_action', 'That change is not possible for this listing.');
          o.reviewedAt = iso(now());
          o.reviewedBy = staff.name;
          o.reviewNote = clean(b.note, 300);
          await store.put('opp', o);
          await audit(`opportunity_${o.status}`, `staff:${staff.name}`, { opp: tag(o.id) });
          const { submittedByTag, ...out } = o;
          return json(200, { opportunity: out });
        }
        return err(404, 'not_found', 'Not found.');
      }

      // ================= guardians =================
      if (!route.includes(' /family-api/board/')) return null;
      const isEvents = route.includes('/family-api/board/events');
      if (isEvents && !flags.studioEvents) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
      if (!isEvents && !flags.opportunities) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
      const g = await guardian(req);
      if (!g) return err(401, 'signed_out', 'Please sign in as a grown-up.');

      if (route === 'GET /family-api/board/events') {
        const out = [];
        for (const e of (await store.list('sevent')).filter(upcoming)) {
          const kids = eligible(e, g.fam.children);
          if (kids.length) out.push(guardianEvent(e, kids));
        }
        out.sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
        return json(200, { events: out });
      }
      const rv = /^POST \/family-api\/board\/events\/(se_[A-Za-z0-9]{16})\/rsvp$/.exec(route);
      if (rv) {
        if (!limiter.hit(`rsvp:${g.ftag}`, 60, DAY)) return err(429, 'slow_down', 'That is a lot of changes today.');
        const b = await body(req);
        const e = await store.get('sevent', rv[1]);
        if (!e || !upcoming(e)) return err(404, 'not_found', 'Not found.');
        const child = g.mine.get(b.studentId);
        // Rule 1: a guardian answers only for their own child, and only for events that child is invited to.
        if (!child || !eligible(e, [child]).length) return err(403, 'not_your_child', "We couldn't find that student on your account.");
        if (e.rsvpBy && e.rsvpBy < hstToday(now())) return err(409, 'closed', 'RSVPs for this event are closed. Send us a message and we will help.');
        if (b.status === null || b.status === 'clear') delete e.rsvps[child.id];
        else {
          if (!RSVP_STATUSES.includes(b.status)) return err(400, 'bad_payload', 'Going, maybe or not going?');
          let status = b.status;
          const wasGoing = e.rsvps[child.id]?.status === 'going';
          if (status === 'going' && !wasGoing && e.capacity && goingCount(e) >= e.capacity) status = 'waitlist';
          e.rsvps[child.id] = { status, byTag: g.ftag, at: iso(now()) };
        }
        e.updatedAt = iso(now());
        await store.put('sevent', e);
        await audit('rsvp', `family:${g.ftag}`, { event: tag(e.id), status: e.rsvps[child.id]?.status || 'cleared' });
        return json(200, { event: guardianEvent(e, eligible(e, g.fam.children)) });
      }

      if (route === 'GET /family-api/board/opportunities') {
        const t = iso(now());
        const list = (await store.list('opp')).filter((o) => o.status === 'approved' && o.expiresAt > t).sort((a, b) => b.reviewedAt.localeCompare(a.reviewedAt));
        const mineSubmitted = (await store.list('opp')).filter((o) => o.submittedByTag === g.ftag).map((o) => ({ id: o.id, title: o.title, status: o.status, createdAt: o.createdAt }));
        return json(200, { opportunities: list.map(oppPublic), submitted: mineSubmitted });
      }
      if (route === 'POST /family-api/board/opportunities') {
        // Business-owner members (or a parent who knows a great program) suggest a listing. Staff review it first.
        if (!limiter.hit(`opps:${g.ftag}`, 3, DAY)) return err(429, 'slow_down', 'You can suggest up to 3 listings a day.');
        const b = await body(req, 8000);
        const v = cleanOpportunity(b);
        const o = { id: newBoardId('op'), ...v, status: 'pending', source: 'member', submittedByTag: g.ftag, submitterName: g.fam.guardians[0]?.firstName || 'A member family', checks: {}, createdAt: iso(now()), reviewedAt: null, reviewedBy: null, expiresAt: null };
        await store.put('opp', o);
        await audit('opportunity_submitted', `family:${g.ftag}`, { opp: tag(o.id) });
        return json(201, { id: o.id, status: o.status });
      }
      const oi = /^POST \/family-api\/board\/opportunities\/(op_[A-Za-z0-9]{16})\/interest$/.exec(route);
      if (oi) {
        if (!limiter.hit(`oppi:${g.ftag}`, 10, DAY)) return err(429, 'slow_down', 'That is a lot for one day. Send us a message instead.');
        const b = await body(req);
        const o = await store.get('opp', oi[1]);
        if (!o || o.status !== 'approved' || o.expiresAt <= iso(now())) return err(404, 'not_found', 'Not found.');
        const child = b.studentId ? g.mine.get(b.studentId) : null;
        if (b.studentId && !child) return err(403, 'not_your_child', "We couldn't find that student on your account.");
        const at = iso(now());
        // The studio connects the family (coach-reviewed message via Quo). No contact details are swapped here.
        const r = {
          id: newRequestId(), schema: REQUEST_SCHEMA, gym: cfg.gym, type: 'opportunity', risk: 'info', status: 'new',
          familyId: g.s.fam, guardianIds: g.s.gids, studentId: child?.id || null, studentName: child ? `${child.firstName} ${child.lastName}`.trim() : '',
          submittedBy: { via: g.s.via, display: g.fam.guardians[0]?.firstName || 'Family' },
          payload: { opportunityId: o.id, title: o.title, org: o.org, category: o.category },
          summary: `Interested in: ${o.title} (${o.org})`, familyNote: clean(b.note, 500), createdAt: at, updatedAt: at, history: [{ at, by: 'family', status: 'new' }],
        };
        await requests.put(r);
        log(`${route} 201 f=${g.ftag}`);
        return json(201, { requestId: r.id });
      }
      return err(404, 'not_found', 'Not found.');
    } catch (e) {
      if (e instanceof BoardError) return err(e.status, e.code, e.message);
      throw e;
    }
  }
  route.myEventsFor = myEventsFor;
  return route;
}
