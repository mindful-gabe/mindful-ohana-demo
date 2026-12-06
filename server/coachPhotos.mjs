// v1.14.133 (Gabe 28 Nov): the coach sign-in picker shows each coach's photo. The names list (/api/auth/coaches) needs no session,
// so photos are NOT in it: this route answers only a device that holds its trusted-device token (the device was allowlisted with
// Google), and an unknown device simply sees initials tiles. The photo is the coach's own Students record main_photo: the record in
// the coach's app entry (staffId) when set, else the studio's configured staff member with that first name (Gabe, Milo
// Strong, Thea Brook). READ only; cached 10 minutes; nothing but key -> photo URL leaves the server.
import gymConfig from '../src/config/gyms/mima.json' with { type: 'json' };
import { SF_NAMES, studentToPick } from './mapping.mjs';

export const COACH_PHOTOS_PATH = '/api/auth/coach-photos';
export const COACH_PHOTOS_CACHE_MS = 10 * 60_000;
const REC = /^rec[A-Za-z0-9]{14}$/;
const SAFE_NAME = /^[\p{L}\p{M} .'’-]{2,60}$/u;
const plain = (s) => String(s ?? '').replace(/^\s*coach\s+/i, '').trim().toLowerCase();

/** coach -> what to look up: { id } (staffId) or { name } (configured staff full name with the same first name), or null. */
export function coachPhotoTarget(coach, staff = gymConfig.timeTracking?.timeClockStaff ?? []) {
  if (coach?.staffId && REC.test(coach.staffId)) return { id: coach.staffId };
  const first = plain(coach?.first);
  const hits = staff.filter((s) => plain(s.name).split(/\s+/)[0] === first);
  return hits.length === 1 && SAFE_NAME.test(hits[0].name) ? { name: hits[0].name } : null;
}

/** One Airtable formula for every target (record ids and exact names), or null when there is nothing to look up. */
export function coachPhotoFormula(targets) {
  const parts = [];
  for (const t of targets) {
    if (t?.id && REC.test(t.id)) parts.push(`RECORD_ID()="${t.id}"`);
    // v1.14.137: FIND, so a Students name like "Coach Milo Hartwell" matches too
    else if (t?.name && SAFE_NAME.test(t.name)) parts.push(`FIND("${t.name.toLowerCase()}", LOWER({${SF_NAMES.name}}&""))`);
  }
  return parts.length ? `OR(${parts.join(', ')})` : null;
}

export function createCoachPhotos({ client, coachList, trust, now = () => Date.now(), log = () => {} }) {
  let cache = null; // { t, photos }
  async function build() {
    const list = (await coachList()) || [];
    const targets = list.map((c) => ({ key: c.key, t: coachPhotoTarget(c) }));
    const formula = coachPhotoFormula(targets.map((x) => x.t));
    const photos = {};
    if (!formula) return photos;
    const picks = (await client.searchStudents(formula)).map(studentToPick);
    for (const { key, t } of targets) {
      const hit = t?.id ? picks.find((p) => p.id === t.id) : t?.name ? picks.find((p) => plain(p.name) === plain(t.name)) ?? picks.find((p) => plain(p.name).includes(plain(t.name))) : null;
      if (hit?.photo && /^https:\/\//.test(hit.photo)) photos[key] = hit.photo;
    }
    return photos;
  }
  return async function coachPhotos(body) {
    const token = body && typeof body === 'object' && typeof body.trust === 'string' ? body.trust : '';
    if (!token || Object.keys(body).some((k) => k !== 'trust')) return [400, { error: 'bad_request' }];
    if (!(await trust.check(token, 'device'))) return [401, { error: 'trust_invalid' }];
    if (!cache || now() - cache.t >= COACH_PHOTOS_CACHE_MS) {
      try {
        cache = { t: now(), photos: await build() };
      } catch {
        log('coach photos unavailable');
        return [200, { photos: cache?.photos ?? {} }];
      }
    }
    return [200, { photos: cache.photos }];
  };
}
