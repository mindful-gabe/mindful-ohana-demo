// Family photos P1 routes. Flag FAMILY_FLAG_PHOTOS
// (OFF by default): off = every /family-api/photos*, /family-api/notifications*, /family-api/staff/photos* route answers 404.
// Family (guardian session):
//   GET  /family-api/photos/me                              own children + the landing child (no feed route exists)
//   GET  /family-api/photos/profile/:childId?block=&page=   tagged | uploads | academy, 24 per page, own child only
//   GET  /family-api/photos/:id                             one photo (display URL, 5 min) if canSee
//   POST|DELETE /family-api/photos/:id/like                 one like per family; counts only, never who
//   GET /family-api/photos/classmates[/:childId]           (FAMILY_FLAG_PHOTO_PROFILES) sharing-on classmates; their family's uploads
//   GET|PUT /family-api/photos/settings/:childId            profileVisible, academyPhotoOptOut, allowParentUploadsOfMyChild
//   GET  /family-api/notifications ; POST /family-api/notifications/read
// Staff (mima_staff session; uploads need the PERSONAL coach PIN handoff, shared PIN = 403):
//   POST /family-api/staff/photos/uploads                   presigned PUTs (5 min) for thumb + display, per photo
//   POST /family-api/staff/photos/:id/finalize              64 KB ranged read: JPEG, no EXIF/XMP/GPS, sizes; else deleted
//   POST /family-api/staff/photos/:id/tags ; GET /family-api/staff/photos/needs-tags
//   GET  /family-api/staff/photos/roster[?classId=]          class list / the students enrolled in a class (staff tagging)
//   POST /family-api/staff/photos/consents                  photo release on file (Blobs mirror until Airtable PH1 is GO'd)
//   DELETE /family-api/staff/photos/:id
// Image bytes never pass through this function except the finalize header read. Logs carry hashed ids and route only.
import { BATCH_MAX, LIMITS, SETTINGS_DEFAULTS, blockOf, canSee, checkJpegHead, newId, newPhotoId, notificationText, notifyChild, page, purgeNotifications, sweepOrphans } from './photos.mjs';
import { GET_DISPLAY_SECONDS, GET_THUMB_SECONDS, HEAD_BYTES, photoKey } from './photoStore.mjs';
import { readKidToken, verifyKidSession } from './kids.mjs';
import { readUnsubscribeToken } from './photoDigest.mjs';
import { createAudit, createChildSettings, fromPhotoSettings, ohanaKeys, toPhotoSettings } from './ohana/foundations.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const CHILD = /^rec[A-Za-z0-9]{14}$/;

export function createPhotosRoutes({ cfg, directory, meta, photoStore, now, tag, json, err, body, familySession, staffAuth, limiter, kids = null, log = () => {} }) {
  const iso = (ms) => new Date(ms).toISOString();
  const audit = (action, who, detail = {}) => meta.put('audit', { id: newId('au'), at: iso(now()), action, who, ...detail });
  // Mindful Ohana D2.3: the photo settings ARE the shared per-child settings record (one per child, opaque key), read through
  // the photo field names. Photos are not live, so nothing needed migrating.
  let keysCache = null;
  const okeys = () => (keysCache ||= ohanaKeys(cfg.secret));
  const childSettings = createChildSettings(meta, { now, audit: createAudit(meta, { now }) });
  const photoSettingsOf = async (childId) => toPhotoSettings(await childSettings.get(okeys().student(childId)));

  async function context() {
    const [settings, releases] = await Promise.all([meta.list('childSettings'), meta.list('release')]);
    const sMap = new Map(settings.map((s) => [s.id, s.values]));
    const rMap = new Map(releases.map((r) => [r.id, r]));
    return {
      settingsOf: (c) => ({ ...SETTINGS_DEFAULTS, ...(sMap.has(okeys().student(c)) ? toPhotoSettings(sMap.get(okeys().student(c))) : {}) }),
      releaseOnFile: (c) => !!rMap.get(c)?.onFile,
    };
  }
  async function family(req) {
    const s = familySession(req);
    if (!s) return null;
    const fam = await directory.loadFamily(s.gids);
    const children = (fam.children || []).map((c) => ({ id: c.id, firstName: c.firstName || '' }));
    const classIds = [...new Set((fam.children || []).flatMap((c) => (c.enrollments || []).map((e) => e.classId)).filter(Boolean))];
    return { ftag: tag(s.fam), children, classIds, viewer: { kind: 'family', ftag: tag(s.fam), childIds: new Set(children.map((c) => c.id)) } };
  }
  const uploaderLabel = (p) => (p.uploadedBy?.role === 'guardian' ? 'A parent' : p.uploadedBy?.staffName || 'The studio');
  const likerKey = (f) => `f:${f.ftag}`;
  // Mindful Ohana D2.8 (B9): likes are private. The count is shown only to the family that uploaded the photo; everyone else
  // sees only their own "liked" state (null count). Never names.
  const likeCount = (p, f) => (p.uploadedBy?.role === 'guardian' && p.uploadedBy.ftag === f.ftag ? (p.likes || []).length : null);
  function tile(p, f) {
    return {
      id: p.id,
      takenOn: p.takenOn,
      uploader: uploaderLabel(p),
      likes: likeCount(p, f),
      liked: (p.likes || []).includes(likerKey(f)),
      thumb: photoStore.presignGet(p.renditions.thumb, { seconds: GET_THUMB_SECONDS }),
    };
  }

  async function familyRoute(route, req, path, url) {
    const f = await family(req);
    if (!f) return err(401, 'signed_out', 'Please sign in again.');

    if (route === 'GET /family-api/photos/me') return json(200, { children: f.children, landing: f.children[0]?.id ?? null });

    let m = /^\/family-api\/photos\/profile\/([^/]+)$/.exec(path);
    if (m && route.startsWith('GET ')) {
      const child = f.children.find((c) => c.id === m[1]);
      if (!child) return err(404, 'not_found', 'Not found.'); // another family's child: same answer as "no such child"
      const block = url.searchParams.get('block') || 'tagged';
      if (!['tagged', 'uploads', 'academy'].includes(block)) return err(400, 'bad_block', 'Unknown block.');
      const ctx = await context();
      const visible = (await meta.list('photo')).filter((p) => canSee(f.viewer, p, ctx) && blockOf(p, child.id, f.viewer) === block);
      const pg = page(visible, url.searchParams.get('page'));
      return json(200, { child, block, items: pg.items.map((p) => tile(p, f)), page: pg.page, older: pg.older, newer: pg.newer });
    }

    // P1 "Classmates" (also needs FAMILY_FLAG_PHOTO_PROFILES): children in the same classes as this family's
    // children whose families turned "Share my photos" ON. First name + last initial only. Anyone else = 404.
    if (path === '/family-api/photos/classmates' || path.startsWith('/family-api/photos/classmates/')) {
      if (!cfg.flags.photoProfiles) return err(404, 'not_found', 'Not found.');
      if (!route.startsWith('GET ')) return err(405, 'method', 'Not allowed.');
      const mine = new Set(f.children.map((c) => c.id));
      const seen = new Map();
      if (directory.classRoster) for (const cid of f.classIds.slice(0, 8)) for (const s of await directory.classRoster(cid)) if (!mine.has(s.id)) seen.set(s.id, s);
      const ctx = await context();
      const list = [...seen.values()]
        .filter((s) => ctx.settingsOf(s.id).profileVisible)
        .map((s) => ({ id: s.id, label: `${s.firstName}${s.lastName ? ` ${s.lastName[0]}.` : ''}` }))
        .sort((a, b) => a.label.localeCompare(b.label));
      if (path === '/family-api/photos/classmates') return json(200, { classmates: list });
      const id = decodeURIComponent(path.slice('/family-api/photos/classmates/'.length));
      const c = list.find((x) => x.id === id);
      if (!c) return err(404, 'not_found', 'Not found.'); // sharing off, not a classmate, or no such child: same answer
      // Only the photos THAT family uploaded of their child (rule 4); academy photos already follow rule 3 elsewhere.
      const theirs = (await meta.list('photo')).filter((p) => p.status === 'live' && p.uploadedBy?.role === 'guardian' && (p.uploadedBy.childIds || []).includes(c.id));
      const pg = page(theirs, url.searchParams.get('page'));
      return json(200, { child: c, items: pg.items.map((p) => tile(p, f)), page: pg.page, older: pg.older, newer: pg.newer });
    }

    m = /^\/family-api\/photos\/settings\/([^/]+)$/.exec(path);
    if (m) {
      const child = f.children.find((c) => c.id === m[1]);
      if (!child) return err(404, 'not_found', 'Not found.');
      const shown = await photoSettingsOf(child.id);
      if (route.startsWith('GET ')) return json(200, { childId: child.id, settings: shown });
      if (!route.startsWith('PUT ')) return err(405, 'method', 'Not allowed.');
      const b = await body(req, 2000);
      const keys = Object.keys(b);
      if (!keys.length || keys.some((k) => !(k in SETTINGS_DEFAULTS) || typeof b[k] !== 'boolean')) return err(400, 'bad_payload', 'Only the three photo settings can be changed.');
      // Hashed ids only; never names (the shared audit line + the photos audit line).
      const r = await childSettings.set(okeys().student(child.id), fromPhotoSettings(b), { actor: `fam:${String(f.ftag).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40).padEnd(6, '0')}` });
      if (!r.ok) return err(400, 'bad_payload', 'Only the three photo settings can be changed.');
      const next = toPhotoSettings(r.settings);
      await audit('photo_settings', f.ftag, { child: tag(child.id), before: shown, after: next });
      return json(200, { childId: child.id, settings: next });
    }

    if (route === 'GET /family-api/notifications') {
      await purgeNotifications(meta, now());
      const mine = new Map(f.children.map((c) => [c.id, c]));
      const items = (await meta.list('notify'))
        .filter((n) => mine.has(n.childId))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 30)
        .map((n) => ({ id: n.id, type: n.type, childId: n.childId, text: notificationText(n, mine.get(n.childId).firstName), createdAt: n.createdAt, read: !!n.readBy?.[f.ftag] }));
      // Mindful Ohana D2.9 (C10): a dot, never a number: `unread` is true / false.
      return json(200, { unread: items.some((i) => !i.read), items });
    }
    if (route === 'POST /family-api/notifications/read') {
      const b = await body(req, 4000);
      const ids = Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === 'string').slice(0, 100) : [];
      if (!b.all && !ids.length) return err(400, 'bad_payload', 'Say which items, or all.');
      const mine = new Set(f.children.map((c) => c.id));
      let n = 0;
      for (const it of await meta.list('notify')) {
        if (!mine.has(it.childId) || (!b.all && !ids.includes(it.id)) || it.readBy?.[f.ftag]) continue;
        it.readBy = { ...(it.readBy || {}), [f.ftag]: iso(now()) };
        await meta.put('notify', it);
        n++;
      }
      return json(200, { ok: true, marked: n });
    }

    m = /^\/family-api\/photos\/(ph_[A-Za-z0-9_-]{8,40})(\/like)?$/.exec(path);
    if (m) {
      const p = await meta.get('photo', m[1]);
      const ctx = await context();
      if (!canSee(f.viewer, p, ctx)) return err(404, 'not_found', 'Not found.');
      if (m[2]) {
        if (!route.startsWith('POST ') && !route.startsWith('DELETE ')) return err(405, 'method', 'Not allowed.');
        const likes = new Set(p.likes || []);
        if (route.startsWith('POST ')) likes.add(likerKey(f));
        else likes.delete(likerKey(f));
        p.likes = [...likes];
        await meta.put('photo', p);
        return json(200, { likes: likeCount(p, f), liked: likes.has(likerKey(f)) });
      }
      if (!route.startsWith('GET ')) return err(405, 'method', 'Not allowed.');
      const mine = new Map(f.children.map((c) => [c.id, c]));
      const tagged = (p.tags || []).filter((t) => t.state === 'confirmed').map((t) => t.childId);
      return json(200, {
        ...tile(p, f),
        display: photoStore.presignGet(p.renditions.display, { seconds: GET_DISPLAY_SECONDS }),
        // Own children by first name; everyone else is "a classmate" (never another child's name).
        tags: tagged.map((c) => (mine.has(c) ? mine.get(c).firstName : 'a classmate')),
        canDownload: tagged.some((c) => mine.has(c)),
      });
    }
    return null;
  }

  /**
   * Family photos P1: the KID session's own photos, behind FAMILY_FLAG_KIDS +
   * FAMILY_FLAG_PHOTOS + FAMILY_FLAG_KID_PHOTOS (all off by default). Same canSee rule (kid viewer = own tagged photos only).
   * No likes, no downloads, no other child's name, no uploader beyond "the studio" / the coach's first name.
   *   GET /family-api/kids/photos?page=   -> 24 per page, newest first
   *   GET /family-api/kids/photos/:id     -> one photo (display URL, 5 min)
   */
  async function kidRoute(route, req, path, url) {
    if (!cfg.flags.kids || !cfg.flags.kidPhotos || !kids) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
    if (!route.startsWith('GET ')) return err(405, 'method', 'Not allowed.');
    const v = verifyKidSession(readKidToken(req), cfg.secret, { now: now(), gym: cfg.gym });
    const kid = v ? await kids.get('kid', v.kid) : null;
    if (!kid || kid.status !== 'active' || kid.sv !== v.sv || !kid.studentId) return err(401, 'signed_out', 'Please sign in again.');
    const viewer = { kind: 'kid', childId: kid.studentId };
    const ctx = await context();
    const kidTile = (p) => ({ id: p.id, takenOn: p.takenOn, uploader: uploaderLabel(p), thumb: photoStore.presignGet(p.renditions.thumb, { seconds: GET_THUMB_SECONDS }) });
    if (path === '/family-api/kids/photos') {
      const visible = (await meta.list('photo')).filter((p) => canSee(viewer, p, ctx));
      const pg = page(visible, url.searchParams.get('page'));
      return json(200, { items: pg.items.map(kidTile), page: pg.page, older: pg.older, newer: pg.newer });
    }
    const m = /^\/family-api\/kids\/photos\/(ph_[A-Za-z0-9_-]{8,40})$/.exec(path);
    if (!m) return err(404, 'not_found', 'Not found.');
    const p = await meta.get('photo', m[1]);
    if (!canSee(viewer, p, ctx)) return err(404, 'not_found', 'Not found.');
    const others = (p.tags || []).filter((t) => t.state === 'confirmed' && t.childId !== kid.studentId).length;
    return json(200, { ...kidTile(p), display: photoStore.presignGet(p.renditions.display, { seconds: GET_DISPLAY_SECONDS }), classmates: others });
  }

  let lastSweep = 0;
  async function staffRoute(route, req, path) {
    const staff = staffAuth(req);
    if (!staff) return err(401, 'staff_only', 'Staff only.');
    // P1: unfinished uploads older than an hour are swept (objects deleted), at most every 10 minutes.
    if (now() - lastSweep > 600_000) {
      lastSweep = now();
      const n = await sweepOrphans(meta, photoStore, now()).catch(() => 0);
      if (n) log(`photos orphan sweep n=${n}`);
    }
    const needPersonal = () => (staff.personal ? null : err(403, 'personal_pin_required', 'Photo uploads need your personal coach PIN (open Families from the iPad again).'));

    if (route === 'POST /family-api/staff/photos/uploads') {
      const no = needPersonal();
      if (no) return no;
      const b = await body(req, 8000);
      const count = Number(b.count);
      const takenOn = typeof b.takenOn === 'string' && DATE.test(b.takenOn) ? b.takenOn : null;
      const childIds = Array.isArray(b.childIds) ? [...new Set(b.childIds)] : [];
      if (!Number.isInteger(count) || count < 1 || count > BATCH_MAX || !takenOn || childIds.some((c) => !CHILD.test(c)) || Object.keys(b).some((k) => !['count', 'takenOn', 'childIds', 'classId'].includes(k))) {
        return err(400, 'bad_payload', `1 to ${BATCH_MAX} photos, a date, and roster tags only.`);
      }
      if (childIds.length && (await directory.loadStudents(childIds)).length !== childIds.length) return err(400, 'bad_tag', 'Unknown student.');
      const batch = newId('bt');
      const out = [];
      for (let i = 0; i < count; i++) {
        const id = newPhotoId();
        const renditions = { thumb: photoKey(cfg.gym, id, 'thumb'), display: photoKey(cfg.gym, id, 'display') };
        await meta.put('photo', {
          id, batch, takenOn, status: 'uploading', renditions, classId: typeof b.classId === 'string' && CHILD.test(b.classId) ? b.classId : null,
          uploadedBy: { role: 'coach', staffName: staff.name }, createdAt: iso(now()), likes: [],
          tags: childIds.map((c) => ({ childId: c, source: 'coach', state: 'confirmed', createdAt: iso(now()) })),
        });
        out.push({ id, put: { thumb: photoStore.presignPut(renditions.thumb), display: photoStore.presignPut(renditions.display) } });
      }
      log(`${route} n=${count} batch=${tag(batch)}`);
      return json(200, { batch, photos: out });
    }

    let m = /^\/family-api\/staff\/photos\/(ph_[A-Za-z0-9_-]{8,40})\/finalize$/.exec(path);
    if (m && route.startsWith('POST ')) {
      const no = needPersonal();
      if (no) return no;
      const p = await meta.get('photo', m[1]);
      if (!p || p.status !== 'uploading') return err(404, 'not_found', 'Not found.');
      const bad = async (reason) => {
        for (const k of Object.values(p.renditions)) await photoStore.del(k).catch(() => undefined);
        await meta.put('photo', { ...p, status: 'deleted', failed: reason });
        log(`${route} 422 ${reason} photo=${tag(p.id)}`);
        return err(422, 'rejected', `That photo could not be used (${reason}). Nothing was kept.`);
      };
      for (const [r, key] of Object.entries(p.renditions)) {
        const h = await photoStore.head(key);
        if (!h) return bad('missing');
        const max = r === 'thumb' ? LIMITS.thumbMaxBytes : LIMITS.displayMaxBytes;
        if (h.size < LIMITS.minBytes || h.size > max) return bad('size');
        const start = await photoStore.readStart(key, HEAD_BYTES);
        const c = checkJpegHead(start);
        if (!c.ok) return bad(c.reason);
      }
      const live = { ...p, status: 'live', finalizedAt: iso(now()) };
      await meta.put('photo', live);
      for (const t of live.tags) await notifyChild(meta, { type: 'photos_added', childId: t.childId, count: 1, by: p.uploadedBy.staffName, nowMs: now() });
      return json(200, { ok: true, id: p.id, status: 'live' });
    }

    m = /^\/family-api\/staff\/photos\/(ph_[A-Za-z0-9_-]{8,40})\/tags$/.exec(path);
    if (m && route.startsWith('POST ')) {
      const p = await meta.get('photo', m[1]);
      if (!p || p.status === 'deleted') return err(404, 'not_found', 'Not found.');
      const b = await body(req, 4000);
      const ids = Array.isArray(b.childIds) ? [...new Set(b.childIds)] : [];
      if (!ids.length || ids.length > 60 || ids.some((c) => !CHILD.test(c))) return err(400, 'bad_payload', 'Pick students from the roster.');
      if ((await directory.loadStudents(ids)).length !== ids.length) return err(400, 'bad_tag', 'Unknown student.');
      const have = new Set(p.tags.map((t) => t.childId));
      const added = ids.filter((c) => !have.has(c));
      p.tags.push(...added.map((c) => ({ childId: c, source: 'staff', state: 'confirmed', createdAt: iso(now()) })));
      await meta.put('photo', p);
      if (p.status === 'live') for (const c of added) await notifyChild(meta, { type: 'photos_added', childId: c, count: 1, by: p.uploadedBy.staffName, nowMs: now() });
      return json(200, { ok: true, tags: p.tags.length });
    }

    // P1 uploader UI: the class list, and the students enrolled in one class (names for staff only, to tag photos).
    if (route === 'GET /family-api/staff/photos/roster') {
      const classId = new URL(req.url).searchParams.get('classId');
      if (!classId) return json(200, { classes: (await directory.listClasses()).map((c) => ({ id: c.id, name: c.name })) });
      if (!CHILD.test(classId)) return err(400, 'bad_payload', 'Pick a class.');
      const kids = directory.classRoster ? await directory.classRoster(classId) : [];
      return json(200, { classId, students: kids.map((s) => ({ id: s.id, name: `${s.firstName} ${s.lastName}`.trim() })) });
    }

    if (route === 'GET /family-api/staff/photos/needs-tags') {
      const list = (await meta.list('photo')).filter((p) => p.status === 'live' && !p.tags.length);
      return json(200, { items: page(list, 0).items.map((p) => ({ id: p.id, takenOn: p.takenOn, thumb: photoStore.presignGet(p.renditions.thumb, { seconds: GET_THUMB_SECONDS }) })) });
    }

    if (route === 'POST /family-api/staff/photos/consents') {
      const b = await body(req, 2000);
      if (!CHILD.test(String(b.childId)) || !(b.releaseOnFile === null || (typeof b.releaseOnFile === 'string' && DATE.test(b.releaseOnFile)))) return err(400, 'bad_payload', 'A student and a date (or null).');
      await meta.put('release', { id: b.childId, onFile: b.releaseOnFile, by: staff.name, at: iso(now()) });
      await audit('photo_release', `staff:${tag(staff.name)}`, { child: tag(b.childId), onFile: !!b.releaseOnFile });
      return json(200, { ok: true });
    }

    m = /^\/family-api\/staff\/photos\/(ph_[A-Za-z0-9_-]{8,40})$/.exec(path);
    if (m && route.startsWith('DELETE ')) {
      const p = await meta.get('photo', m[1]);
      if (!p) return err(404, 'not_found', 'Not found.');
      for (const k of Object.values(p.renditions)) await photoStore.del(k).catch(() => undefined);
      await meta.put('photo', { ...p, status: 'deleted', tags: [], likes: [], deletedAt: iso(now()) });
      await audit('photo_delete', `staff:${tag(staff.name)}`, { photo: tag(p.id) });
      return json(200, { ok: true });
    }
    return null;
  }

  return async function route(route, req, ip) {
    const url = new URL(req.url);
    const path = url.pathname.replace(/\/+$/, '');
    if (!cfg.flags.photos || !photoStore) return err(404, 'not_found', 'Not found.');
    if (!limiter.hit(`ph:${tag(`ip:${ip}`)}`, 240, 60_000)) return err(429, 'slow_down', 'Too many requests. Try again in a minute.');
    // §4.3: the weekly email's one-tap unsubscribe (signed per guardian; no sign-in needed; works even if the digest is off).
    if (path === '/family-api/photos/digest/unsubscribe') {
      const gid = readUnsubscribeToken(cfg.secret, url.searchParams.get('t'));
      if (!gid) return err(400, 'bad_link', 'That link is not valid.');
      await meta.put('digestOff', { id: gid, at: iso(now()) });
      await audit('photo_digest_unsubscribe', `g:${tag(gid)}`);
      const page = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Unsubscribed</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem"><h1>Done</h1><p>You won\'t get the weekly photo email any more. Your photos are still on your family page.</p></body>';
      return new Response(page, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-robots-tag': 'noindex' } });
    }
    const out = path.startsWith('/family-api/kids/photos') ? await kidRoute(route, req, path, url) : path.startsWith('/family-api/staff/photos') ? await staffRoute(route, req, path) : await familyRoute(route, req, path, url);
    return out || err(404, 'not_found', 'Not found.');
  };
}
