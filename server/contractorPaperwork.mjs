// v1.14.121 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): contractor paperwork checklist.
// A coach ticks their OWN items with their personal passcode; Gabe / Renee see everyone's
// ticks (Admin session). It stores ONLY done / not-done with the date and who ticked it: never a document, tax number, bank
// detail or any other personal data. Nothing is sent anywhere.

export const PAPERWORK_KEY_PREFIX = 'contractor-paperwork-v1:';
export const PAPERWORK_ITEMS = Object.freeze([
  Object.freeze({ key: 'w9', label: 'W-9 signed and given to Gabe', help: "IRS form W-9. Hand it to Gabe or email it to him. Don't upload or type it here.", link: 'https://www.irs.gov/pub/irs-pdf/fw9.pdf' }),
  Object.freeze({ key: 'ge_license', label: 'Hawaii GE tax license', help: 'As an independent contractor you file your own GE and income taxes.', link: 'https://tax.hawaii.gov/geninfo/get/' }),
  Object.freeze({ key: 'payment', label: 'Told Gabe how you want to be paid', help: 'Tell Gabe in person. Never type bank details here.', link: null }),
  Object.freeze({ key: 'conduct', label: 'Release form / code of conduct signed', help: 'Gabe is updating this form; he will give it to you.', link: null }),
]);
const ITEM_KEYS = new Set(PAPERWORK_ITEMS.map((i) => i.key));
const KEY_RE = /^[a-z0-9_-]{1,40}$/;

const clean = (raw) => {
  const out = {};
  for (const k of ITEM_KEYS) {
    const v = raw?.[k];
    if (v && v.done === true && typeof v.at === 'string') out[k] = { done: true, at: v.at.slice(0, 10), by: typeof v.by === 'string' ? v.by.slice(0, 40) : null };
  }
  return out;
};

/** store: { get(key) -> json | null, set(key, json) }. now: () => ms. today: () => 'YYYY-MM-DD' (studio time zone). */
export function createContractorPaperwork({ store, today }) {
  const keyOf = (coachKey) => {
    if (!KEY_RE.test(String(coachKey))) throw new Error('bad_coach_key');
    return PAPERWORK_KEY_PREFIX + coachKey;
  };
  async function mine(coachKey) {
    return clean(await store.get(keyOf(coachKey)));
  }
  return {
    items: PAPERWORK_ITEMS,
    mine,
    /** The signed-in coach ticks / unticks one of their own items. */
    async mark(coachKey, body, by) {
      const keys = body && typeof body === 'object' && !Array.isArray(body) ? Object.keys(body).sort() : null;
      if (!keys || keys.length !== 2 || keys[0] !== 'done' || keys[1] !== 'item') return { status: 400, error: 'bad_request' };
      if (!ITEM_KEYS.has(body.item) || typeof body.done !== 'boolean') return { status: 400, error: 'bad_request' };
      const cur = await mine(coachKey);
      if (body.done) cur[body.item] = { done: true, at: today(), by: typeof by === 'string' ? by.slice(0, 40) : null };
      else delete cur[body.item];
      await store.set(keyOf(coachKey), cur);
      return { status: 200, body: { items: PAPERWORK_ITEMS, mine: cur } };
    },
    /** Admin overview: every listed coach's ticks (labels only; nothing personal). */
    async all(coaches) {
      const people = [];
      for (const c of coaches || []) {
        if (!c || !KEY_RE.test(String(c.key))) continue;
        const done = await mine(c.key);
        people.push({ key: c.key, label: c.first || c.label || c.key, done, missing: PAPERWORK_ITEMS.filter((i) => !done[i.key]).map((i) => i.key) });
      }
      return { items: PAPERWORK_ITEMS, people };
    },
  };
}
