// v1.14.126 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): contractor app part 3, time off. The Contractor Welcome Kit asks coaches to
// tell Gabe ahead of time, in writing, so classes can be covered. A coach writes their own dates + a short note with their personal
// passcode; Gabe / Renee see everyone's upcoming time off (Admin session). It is a written note only: no approval workflow, no
// texts, no emails, no calendar or Airtable writes. A coach can withdraw their own note; nothing is ever deleted.

export const TIMEOFF_KEY_PREFIX = 'contractor-timeoff-v1:';
export const TIMEOFF_MAX_PER_COACH = 40;
export const TIMEOFF_NOTE_MAX = 200;
export const TIMEOFF_MAX_DAYS_AHEAD = 366;
const KEY_RE = /^[a-z0-9_-]{1,40}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ID_RE = /^to_[a-z0-9]{8,24}$/;

const validDate = (d) => typeof d === 'string' && DATE_RE.test(d) && !Number.isNaN(Date.parse(`${d}T12:00:00Z`)) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
const addDays = (d, n) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const clean = (raw) => (Array.isArray(raw?.items) ? raw.items : [])
  .filter((x) => x && ID_RE.test(String(x.id)) && validDate(x.from) && validDate(x.to))
  .map((x) => ({ id: x.id, from: x.from, to: x.to, note: typeof x.note === 'string' ? x.note.slice(0, TIMEOFF_NOTE_MAX) : '', at: String(x.at || ''), withdrawnAt: typeof x.withdrawnAt === 'string' ? x.withdrawnAt : null }));

/** store: { get(key) -> json | null, set(key, json) }. today: () => 'YYYY-MM-DD' (studio time zone). now: () => ms. newId: () => string. */
export function createContractorTimeOff({ store, today, now = () => Date.now(), newId = () => `to_${Math.random().toString(36).slice(2, 14).padEnd(10, '0')}` }) {
  const keyOf = (coachKey) => {
    if (!KEY_RE.test(String(coachKey))) throw new Error('bad_coach_key');
    return TIMEOFF_KEY_PREFIX + coachKey;
  };
  const read = async (coachKey) => clean(await store.get(keyOf(coachKey)));
  /** Own notes, newest dates first; past ones older than 60 days drop off the list (they stay stored). */
  async function mine(coachKey) {
    const cutoff = addDays(today(), -60);
    return (await read(coachKey)).filter((x) => x.to >= cutoff).sort((a, b) => b.from.localeCompare(a.from));
  }
  return {
    mine,
    async write(coachKey, body) {
      if (!body || typeof body !== 'object' || Array.isArray(body)) return { status: 400, error: 'bad_request' };
      const keys = Object.keys(body).sort().join(',');
      const items = await read(coachKey);
      if (keys === 'id,withdraw') {
        if (body.withdraw !== true) return { status: 400, error: 'bad_request' };
        const it = items.find((x) => x.id === body.id);
        if (!it) return { status: 404, error: 'not_found' };
        if (!it.withdrawnAt) it.withdrawnAt = new Date(now()).toISOString();
      } else if (keys === 'from,note,to' || keys === 'from,to') {
        const t = today();
        if (!validDate(body.from) || !validDate(body.to) || body.to < body.from) return { status: 400, error: 'bad_dates' };
        if (body.from < t || body.from > addDays(t, TIMEOFF_MAX_DAYS_AHEAD) || body.to > addDays(body.from, 120)) return { status: 400, error: 'bad_dates' };
        if (body.note !== undefined && typeof body.note !== 'string') return { status: 400, error: 'bad_request' };
        if (items.length >= TIMEOFF_MAX_PER_COACH) return { status: 409, error: 'too_many' };
        items.push({ id: newId(), from: body.from, to: body.to, note: String(body.note ?? '').replace(/\s+/g, ' ').trim().slice(0, TIMEOFF_NOTE_MAX), at: new Date(now()).toISOString(), withdrawnAt: null });
      } else return { status: 400, error: 'bad_request' };
      await store.set(keyOf(coachKey), { items });
      return { status: 200, body: { items: await mine(coachKey) } };
    },
    /** Admin: everyone's time off that is not over yet and not withdrawn, soonest first. */
    async upcoming(coaches) {
      const t = today();
      const out = [];
      for (const c of coaches || []) {
        if (!c || !KEY_RE.test(String(c.key))) continue;
        for (const x of await read(c.key)) if (!x.withdrawnAt && x.to >= t) out.push({ ...x, coachKey: c.key, label: c.first || c.label || c.key });
      }
      return { items: out.sort((a, b) => a.from.localeCompare(b.from) || a.label.localeCompare(b.label)) };
    },
  };
}
