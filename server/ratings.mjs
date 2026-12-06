// v1.13.0 (Gabe t291u, 19 Nov 2026): "a rating icon in the top left of the photo ... rate the student ... excellent, poor,
// or unacceptable, color-coded green, orange and red". No Airtable field exists for this and none may be added without
// schema approval, so ratings live only in the server's Netlify Blobs store (the same store as Move of the Day:
// getStore({ name: 'mima-auth-guard' }), see blobsStore in server/secure.mjs). NO Airtable write at all.
//   key  rating:<YYYY-MM-DD HST>   value { "<classId>|<studentId>": { rating, rowId, at, by } }
//   key  ratinglog:<YYYY-MM-DD HST> value [ { rowId, classId, studentId, rating, prev, by, at }, ... ] (last 1000)
// Read: iPad session (like every /api route). Write: iPad session AND a coach/admin session (X-Coach-Token).
//   GET  /api/ratings?date=YYYY-MM-DD                -> { date, ratings: [{ classId, studentId, rowId, rating }], pending: true }
//   POST /api/ratings { rowId, date, rating }         -> { ok, date, ratings, pending: true }   rating: excellent|poor|unacceptable|null (null clears)
// The row is read first: it must exist, carry that date, link exactly one real student (not the placeholder) and one class,
// and the date may not be in the future (HST). Nothing else is stored (no names, no phones, no notes).
export const RATINGS_PATH = '/api/ratings';
export const RATINGS = Object.freeze(['excellent', 'poor', 'unacceptable']);
const REC = /^rec[A-Za-z0-9]{14}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const PLACEHOLDER_STUDENT_ID = 'recDemoADzdQshCgM';

export function createRatingsRoutes(cfg, { store, now = () => Date.now() }) {
  const key = (date) => `rating:${date}`;
  const logKey = (date) => `ratinglog:${date}`;
  const list = async (date) => {
    const v = (await store.get(key(date))) || {};
    return Object.entries(v)
      .filter(([, e]) => e && RATINGS.includes(e.rating))
      .map(([k, e]) => {
        const [classId, studentId] = k.split('|');
        return { classId, studentId, rowId: e.rowId, rating: e.rating };
      });
  };
  return async function route(req, url, { method, json, note, readBody, coachSession, rowFacts, todayHst, who }) {
    if (method === 'GET') {
      // v1.14.7 (Gabe 3:25 PM): performance ratings are COACH-ONLY data: the locked / student screen can't read them.
      if (!coachSession()) return note('no_coach_session', 403);
      const keys = [...url.searchParams.keys()];
      const date = url.searchParams.get('date') || '';
      if (keys.length !== 1 || keys[0] !== 'date' || !DATE.test(date)) return note('bad_query', 400);
      return json(200, { date, ratings: await list(date), pending: true });
    }
    if (method !== 'POST') return note('method', 405);
    const c = coachSession();
    if (!c) return note('no_coach_session', 403);
    const body = await readBody(req);
    const keys = Object.keys(body || {});
    if (keys.some((k) => !['rowId', 'date', 'rating'].includes(k))) return note('field_not_allowed', 400);
    const { rowId, date, rating } = body;
    if (!REC.test(String(rowId)) || !DATE.test(String(date)) || !(rating === null || RATINGS.includes(rating))) return note('bad_request', 400);
    if (date > todayHst()) return note('future_date', 409);
    const f = await rowFacts(rowId);
    if (!f) return note('not_found', 404);
    if (f.date !== date) return note('wrong_date', 409);
    if (f.studentIds.length !== 1 || f.studentIds[0] === PLACEHOLDER_STUDENT_ID) return note('no_single_student', 409);
    if (f.classIds.length !== 1) return note('no_single_class', 409);
    const k = `${f.classIds[0]}|${f.studentIds[0]}`;
    const v = (await store.get(key(date))) || {};
    const prev = v[k]?.rating ?? null;
    const at = new Date(now()).toISOString();
    const by = who();
    if (rating) v[k] = { rating, rowId, at, by };
    else delete v[k];
    await store.set(key(date), v);
    const day = (await store.get(logKey(date))) || [];
    await store.set(logKey(date), [...(Array.isArray(day) ? day : []), { rowId, classId: f.classIds[0], studentId: f.studentIds[0], rating, prev, by, at }].slice(-1000));
    return json(200, { ok: true, date, ratings: await list(date), pending: true });
  };
}
