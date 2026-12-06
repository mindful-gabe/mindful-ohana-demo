// v1.12.0 (Gabe t268u, 18 Nov 2026): "make it simple for coaches to indicate that a student got move of the day".
// The live base has NO move-of-the-day field on Current_Attendances (checked read-only 18 Nov 2026, 5:45 PM HST:
// 77 fields, none for it; no record_coach_note option either). Marks are kept in a PENDING server-side store (Netlify Blobs,
// key motd:<date>) — NO Airtable write at all. Read: iPad session. Write: iPad session AND coach/admin session.
//   GET  /api/move-of-day?date=YYYY-MM-DD           -> { date, rowIds: [...], pending: true }
//   POST /api/move-of-day  { rowId, date, on }       -> { ok, date, rowIds, pending: true }
// The row is read first (it must exist and carry that date). Nothing else is stored (no names, no phones).
export const MOTD_PATH = '/api/move-of-day';
const REC = /^rec[A-Za-z0-9]{14}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function createMoveOfDayRoutes(cfg, { store, client, now = () => Date.now() }) {
  const key = (date) => `motd:${date}`;
  const list = async (date) => {
    const v = (await store.get(key(date))) || {};
    return Object.keys(v).filter((id) => v[id] && v[id].on === true);
  };
  /** v1.14.7: marks a STUDENT claimed on the locked screen that no coach has confirmed yet. */
  const claimed = async (date) => {
    const v = (await store.get(key(date))) || {};
    return Object.keys(v).filter((id) => v[id] && v[id].on === true && v[id].claimed === true);
  };
  const reply = async (date) => ({ date, rowIds: await list(date), claimed: await claimed(date), pending: true });
  return async function route(req, url, { method, json, note, readBody, coachSession, dateOfRow, todayHst = null }) {
    if (method === 'GET') {
      const keys = [...url.searchParams.keys()];
      const date = url.searchParams.get('date') || '';
      if (keys.length !== 1 || keys[0] !== 'date' || !DATE.test(date)) return note('bad_query', 400);
      return json(200, await reply(date));
    }
    if (method !== 'POST') return note('method', 405);
    const c = coachSession();
    const body = await readBody(req);
    const keys = Object.keys(body || {});
    if (keys.some((k) => !['rowId', 'date', 'on', 'claim'].includes(k))) return note('field_not_allowed', 400);
    const { rowId, date, on } = body;
    // v1.14.7 (Gabe 3:25 PM): on the locked / student screen a student taps "Achieved Move of the Day" with NO PIN (iPad
    // session only). That is a CLAIM: shown at once (gold badge), confirmed or removed by a coach in the end-of-day review.
    // A claim can only add a mark or take back its own unconfirmed claim; everything else still needs the coach session.
    const claim = body.claim === true;
    if (body.claim !== undefined && body.claim !== true) return note('bad_request', 400);
    if (!claim && !c) return note('no_coach_session', 403);
    if (!REC.test(String(rowId)) || !DATE.test(String(date)) || typeof on !== 'boolean') return note('bad_request', 400);
    if (claim && todayHst && date !== todayHst()) return note('not_today', 409);
    const rowDate = await dateOfRow(rowId);
    if (!rowDate) return note('not_found', 404);
    if (rowDate !== date) return note('wrong_date', 409);
    const v = (await store.get(key(date))) || {};
    const at = new Date(now()).toISOString();
    if (claim) {
      if (on && !v[rowId]?.on) v[rowId] = { on: true, at, by: 'student', claimed: true };
      else if (!on && v[rowId]?.claimed === true) delete v[rowId]; // a student can take back only their own unconfirmed claim
    } else if (on) v[rowId] = { on: true, at, by: c.r }; // a coach sets it, or confirms a claim (claimed cleared)
    else delete v[rowId];
    await store.set(key(date), v);
    return json(200, { ok: true, ...(await reply(date)) });
  };
}
