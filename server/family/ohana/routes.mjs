// Mindful Ohana D2.3: the per-child settings routes, behind FAMILY_FLAG_OHANA_FOUNDATIONS (OFF by
// default; off = 404). A signed-in guardian reads / changes ONLY their own child's settings, and only today's options
// (profileVisible off/all_members, academyPhotoOptOut, parentUploadsOfMyChild off/all_members). Same record photos P1 reads.
//   GET /family-api/ohana/settings/:childId   -> { childId, settings, todayOptions }
//   PUT /family-api/ohana/settings/:childId   { profileVisible?, academyPhotoOptOut?, parentUploadsOfMyChild? }
// Not built yet: approvals / consent routes (the models are ready; they need the signed-in guardian's own id on the session).
import { TODAY_OPTIONS, createAudit, createChildSettings, ohanaKeys } from './foundations.mjs';

export function createOhanaRoutes({ cfg, directory, store, now, tag, json, err, body, familySession }) {
  const audit = createAudit(store, { now });
  const settings = createChildSettings(store, { now, audit });
  let keys = null;
  const okeys = () => (keys ||= ohanaKeys(cfg.secret));
  return async function route(routeKey, req, path) {
    if (!cfg.flags.ohanaFoundations) return err(404, 'not_enabled', 'This part of Mindful Ohana is not turned on yet.');
    const m = /^\/family-api\/ohana\/settings\/(rec[A-Za-z0-9]{14})$/.exec(path);
    if (!m) return err(404, 'not_found', 'Not found.');
    const s = familySession(req);
    if (!s) return err(401, 'signed_out', 'Please sign in again.');
    const fam = await directory.loadFamily(s.gids);
    if (!(fam.children || []).some((c) => c.id === m[1])) return err(404, 'not_found', 'Not found.'); // another family's child
    const key = okeys().student(m[1]);
    if (routeKey.startsWith('GET ')) return json(200, { childId: m[1], settings: await settings.get(key), todayOptions: TODAY_OPTIONS });
    if (!routeKey.startsWith('PUT ')) return err(405, 'method', 'Not allowed.');
    const b = await body(req, 2000);
    const actor = `fam:${String(tag(s.fam)).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40).padEnd(6, '0')}`;
    const r = await settings.set(key, b, { actor });
    if (!r.ok) return err(400, r.error, `That setting can't be changed here (${r.field}).`);
    return json(200, { childId: m[1], settings: r.settings, todayOptions: TODAY_OPTIONS });
  };
}
