// v1.14.7 (Gabe 20 Nov 2026 3:25 PM): END-OF-DAY REVIEW > class-by-class evaluation. COACH-ONLY data, kept in the server's
// Netlify Blobs store (same store as ratings / Move of the Day). NO Airtable write.
//   key  eval:<YYYY-MM-DD HST>   value { "<classId>": { classId, transcript, curriculum: { planned, status, note }, by, at } }
//   GET  /api/evaluations?date=YYYY-MM-DD   (coach session)  -> { date, evaluations: [...] }
//   POST /api/evaluations { date, classId, transcript, curriculum: { planned?, status, note? } }  (coach session)
//        status: 'did' | 'added' | 'differed' | null. Saved only when the coach taps "Approve and save" in the review.
// The per-student picks (performance ratings, Move of the Day) are saved through their own stores (ratings.mjs, moveOfDay.mjs).
export const EVAL_PATH = '/api/evaluations';
export const CURRICULUM_STATUS = Object.freeze(['did', 'added', 'differed']);
const REC = /^rec[A-Za-z0-9]{14}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const clip = (v, n) => (typeof v === 'string' ? v.replace(/\u0000/g, '').slice(0, n) : '');

export function createEvaluationRoutes(cfg, { store, now = () => Date.now() }) {
  const key = (date) => `eval:${date}`;
  return async function route(req, url, { method, json, note, readBody, coachSession, todayHst }) {
    const c = coachSession();
    if (!c) return note('no_coach_session', 403);
    if (method === 'GET') {
      const keys = [...url.searchParams.keys()];
      const date = url.searchParams.get('date') || '';
      if (keys.length !== 1 || keys[0] !== 'date' || !DATE.test(date)) return note('bad_query', 400);
      return json(200, { date, evaluations: Object.values((await store.get(key(date))) || {}) });
    }
    if (method !== 'POST') return note('method', 405);
    const b = await readBody(req, 16_000);
    if (Object.keys(b || {}).some((k) => !['date', 'classId', 'transcript', 'curriculum'].includes(k))) return note('field_not_allowed', 400);
    const cur = b.curriculum && typeof b.curriculum === 'object' ? b.curriculum : {};
    if (Object.keys(cur).some((k) => !['planned', 'status', 'note'].includes(k))) return note('field_not_allowed', 400);
    if (!DATE.test(String(b.date)) || !REC.test(String(b.classId)) || typeof b.transcript !== 'string' || b.transcript.length > 6000) return note('bad_request', 400);
    if (!(cur.status == null || CURRICULUM_STATUS.includes(cur.status))) return note('bad_request', 400);
    if (b.date > todayHst()) return note('future_date', 409);
    const v = (await store.get(key(b.date))) || {};
    v[b.classId] = {
      classId: b.classId,
      transcript: clip(b.transcript, 6000),
      curriculum: { planned: clip(cur.planned, 1000) || null, status: cur.status ?? null, note: clip(cur.note, 1000) || null },
      by: c.r,
      at: new Date(now()).toISOString(),
    };
    await store.set(key(b.date), v);
    return json(200, { ok: true, date: b.date, evaluations: Object.values(v) });
  };
}
