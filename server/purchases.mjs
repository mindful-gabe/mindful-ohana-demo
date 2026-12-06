// v1.12.4 (Gabe t274u 7:02 PM + t275u 7:03 PM HST, 18 Nov 2026): the iPad RECORDS sales; it never charges anyone.
//   "Already paid" (cash / check / card in person / other) and "Venmo": the sale is written down, nothing else happens.
//   "Charge them (Spark)": the coach sends the parent a CONSENT text from the studio Quo line (editable, default wording below,
//     coach's personal PIN, signed, logged). The parent's reply is read back from Quo (read only). YES -> "consented, awaiting
//     Spark charge" and a row in the Spark billing queue; Spark Bot charges ONLY after Gabe approves that charge. NO -> declined.
//     Anything unclear (other words, two open sales for one number) is flagged for a coach / Renee and never processed.
// There is NO Square payment code any more (the v1.12.1 payment-link / card-on-file paths were removed, not hidden).
// Flag: MIMA_PURCHASES (TEST on unless =0; production only with =1). No keys needed to record a sale.
import { flagOn } from './flagDefaults.mjs';
import crypto from 'node:crypto';

export const SALE_METHODS = Object.freeze(['paid', 'venmo', 'charge']);
export const PAID_KINDS = Object.freeze(['cash', 'check', 'card-in-person', 'other']);
export const CONSENT_STATES = Object.freeze(['none', 'pending', 'yes', 'no', 'expired', 'needs-review']);
export const DEFAULT_MAX_CENTS = 30000;
/** A consent text with no reply after this long is "expired" (the coach can send a new one). */
export const CONSENT_TTL_MS = 72 * 3600_000;
export const BACKDATE_DAYS = 14;

/**
 * What the iPad may sell (server copy of src/config/gyms/mima.studio.json store.items; a test keeps them in step).
 * Square items are priced from a READ-ONLY Square catalog read (never invented). Items with no Square product carry the
 * price Gabe gave: one-day uniform rental $10 (t266u). Pending items can't be sold. `rental` = wording for the consent text.
 */
export const SALE_ITEMS = Object.freeze([
  { key: 'rental-1day', name: 'One-day uniform rental', priceCents: 1000, rental: 'an in-class rental {when} for a uniform' },
  { key: 'gi-rental-month', name: 'Gi rental · 1 month', squareId: 'VDKPPQMTESM7ZVNRC2Z5YZU7', rental: 'a one-month gi rental {when}' },
  { key: 'tshirt-premium-black', name: 'Premium T-shirt (black)', pending: true },
  { key: 'tshirt-standard-blue', name: 'Standard T-shirt (blue)', pending: true },
  { key: 'ID_01', name: 'Mondays 3:10pm · 1 month of classes', squareId: 'GNE4KBYBM5ZVCJUGJYACDVFF' },
  { key: 'ID_03', name: 'Mondays 5:05pm · 1 month of classes', squareId: 'X3RZ6P3ZXIOJHZG7B42JTMRB' },
  { key: 'ID_02', name: 'Mondays 4pm · 1 month of classes', squareId: 'IKWOK5GPL2AUK4OVK53HDEPC' },
  { key: 'ID_04', name: 'Tuesdays 3:10pm · 1 month of classes', squareId: 'NJYVTYI77IR4VEPRDFUY6E2S' },
  { key: 'ID_06', name: 'Tuesdays 5:05pm · 1 month of classes', squareId: 'U5QVRJIUSZ5MLEIRYIXXJX4W' },
  { key: 'ID_05', name: 'Tuesdays 4pm · 1 month of classes', squareId: 'KC4ZFRJRT4PXM5T5KXSVLEPD' },
  { key: 'ID_07', name: 'Wednesdays 3:10pm · 1 month of classes', squareId: 'UR33TOFYM4YDJ7NNY5NSXE7H' },
  { key: 'ID_08', name: 'Wednesdays 4pm · 1 month of classes', squareId: 'IHCJPMA4GO7OSYG6ZOBMIJ5Y' },
  { key: 'ID_09', name: 'Wednesdays 5pm · 1 month of classes', squareId: '2JKN47YLF254FSNIRZW4UJKM' },
  { key: 'ID_10', name: 'Thursdays 3:10pm · 1 month of classes', squareId: 'DIXSG43TGRJRGJUIEJDLDJ2I' },
  { key: 'ID_11', name: 'Thursdays 4pm · 1 month of classes', squareId: '5XRAG4MAZ46YSF6CWSY63YJ2' },
  { key: 'ID_12', name: 'Thursdays 5pm · 1 month of classes', squareId: 'WTMYS4PGOYEJ3OYLOYU3HHKR' },
  { key: 'gi-child', name: 'Gi Child (New)', squareId: 'CJC6P5YFWJZ2PJLIR44EPWMV' },
  { key: 'gi-adult', name: 'Gi Adult (New)', squareId: '5YJWRZNAGEPUK2ZSMWT7A5HV' },
  { key: 'belt-kid', name: 'Kid-sized belt', pending: true },
  { key: 'belt-adult', name: 'Adult-sized belt', pending: true },
  { key: 'water-bottle', name: 'Bottle of water', priceCents: 100 }, // v1.14.60 (Gabe 23 Nov): $1, no Square product
].map((x) => Object.freeze(x)));

// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function purchasesEnabled(env = {}, profile = 'test') {
  // LIVE release 22 Nov 2026: on production only an explicit MIMA_PURCHASES=1 turns purchases on (money flow stays off until Gabe says so).
  if (profile === 'production') return /^(1|on|true)$/i.test(String(env?.MIMA_PURCHASES ?? '').trim());
  return flagOn(env, 'MIMA_PURCHASES', true);
}

/** -> { mode: 'off'|'on', maxCents }. Recording needs no keys at all. */
export function purchaseConfig(env = {}, profile = 'test') {
  const maxRaw = Number(env.MIMA_PURCHASE_MAX_CENTS);
  const maxCents = Number.isInteger(maxRaw) && maxRaw > 0 && maxRaw <= 200000 ? maxRaw : DEFAULT_MAX_CENTS;
  return Object.freeze({ mode: purchasesEnabled(env, profile) ? 'on' : 'off', maxCents });
}

/** "$7" for whole dollars, "$7.50" otherwise (Gabe's wording style). */
export const usd = (c) => (c % 100 === 0 ? `$${c / 100}` : `$${(c / 100).toFixed(2)}`);
/** "$7.00" (receipts / logs). */
export const usd2 = (c) => `$${(c / 100).toFixed(2)}`;

const DAY_FMT = (date, tz) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

/**
 * Gabe's default consent wording (t275u). The coach can edit it before sending.
 *   rental + discount: "Hi {parent}, {student} did an in-class rental today for a uniform that's normally $10, and we're offering it to you for the
 *                       discounted price of $7. Is that fine with you? Reply yes and we'll go ahead and charge your card."
 *   rental, no discount / other items with or without a discount: same shape.
 */
export function consentTemplate({ parentFirst, studentFirst, item, listCents, discountCents, soldOn, today }) {
  const hi = `Hi ${String(parentFirst || '').trim() || 'there'}`;
  const kid = String(studentFirst || '').trim() || 'your child';
  const when = !soldOn || soldOn === today ? 'today' : `on ${DAY_FMT(soldOn)}`;
  const total = listCents - (discountCents || 0);
  const ask = 'Is that fine with you? Reply yes and we\'ll go ahead and charge your card.';
  let what;
  if (item.rental) {
    const r = item.rental.replace('{when}', when);
    what = discountCents
      ? `${kid} did ${r} that's normally ${usd(listCents)}, and we're offering it to you for the discounted price of ${usd(total)}.`
      : `${kid} did ${r}, which is ${usd(listCents)}.`;
  } else {
    const name = String(item.name || 'an item').replace(/\s*·\s*/g, ', ');
    what = discountCents
      ? `${kid} got ${/^(a|an|the)\b/i.test(name) ? name : `the ${name}`} ${when}. It's normally ${usd(listCents)}, and we're offering it to you for the discounted price of ${usd(total)}.`
      : `${kid} got ${/^(a|an|the)\b/i.test(name) ? name : `the ${name}`} ${when}, which is ${usd(listCents)}.`;
  }
  return `${hi}, ${what} ${ask}`;
}

/**
 * The parent's reply. Strict on purpose: only a short, clear yes / no counts; anything else is "other" (flagged for a person).
 * "Yes!", "yes please", "Yep 👍", "ok go ahead" -> yes. "No", "no thanks", "nope" -> no. "yes but only $5", "who is this?" -> other.
 */
export function classifyReply(text) {
  const t = String(text ?? '')
    .toLowerCase()
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, ' ')
    .replace(/[.!,;:)(\s]+/g, ' ')
    .trim();
  if (!t || t.length > 40) return 'other';
  const YES = /^(yes|yes please|yes thank you|yes thanks|yep|yeah|yup|ya|y|sure|ok|okay|ok go ahead|okay go ahead|go ahead|that's fine|thats fine|that is fine|fine|sounds good|yes that's fine|yes thats fine|yes go ahead|of course|absolutely|please do|approved|i agree|agree)( thank you| thanks| mahalo)?$/;
  const NO = /^(no|nope|nah|n|no thanks|no thank you|no thanks though|not now|no please don't|no please dont|don't|dont|do not|i don't agree|i do not agree|decline)( thank you| thanks| mahalo)?$/;
  if (YES.test(t)) return 'yes';
  if (NO.test(t)) return 'no';
  return 'other';
}

/**
 * Validates a sale body. priceOf(item) -> cents|null. Returns { ok, sale } or { ok:false, error }.
 * Charge also needs payerPhone (checked against the student's guardians by the caller) and the consent text.
 */
export function saleFromBody(body, { items, priceOf, maxCents, today }) {
  const allowed = ['requestId', 'studentId', 'studentName', 'rowId', 'itemKey', 'discountCents', 'method', 'paidKind', 'note', 'payerName', 'payerPhone', 'expectCents', 'soldOn', 'consentText', 'confirmDuplicate'];
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !allowed.includes(k))) return { ok: false, error: 'bad_request' };
  const requestId = typeof body.requestId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(body.requestId) ? body.requestId : null;
  const studentId = typeof body.studentId === 'string' && /^rec[A-Za-z0-9]{14}$/.test(body.studentId) ? body.studentId : null;
  const rowId = body.rowId == null ? null : typeof body.rowId === 'string' && /^rec[A-Za-z0-9]{14}$/.test(body.rowId) ? body.rowId : undefined;
  const studentName = typeof body.studentName === 'string' ? body.studentName.trim().slice(0, 80) : '';
  const method = SALE_METHODS.includes(body.method) ? body.method : null;
  if (!requestId || !studentId || rowId === undefined || !studentName || !method) return { ok: false, error: 'bad_request' };
  const item = items.find((i) => i.key === body.itemKey);
  if (!item || item.pending) return { ok: false, error: 'bad_item' };
  const listCents = priceOf(item);
  if (!Number.isInteger(listCents) || listCents <= 0) return { ok: false, error: 'no_price' };
  const discountCents = body.discountCents == null ? 0 : body.discountCents;
  if (!Number.isInteger(discountCents) || discountCents < 0 || discountCents > listCents) return { ok: false, error: 'bad_discount' };
  const totalCents = listCents - discountCents;
  if (totalCents > maxCents) return { ok: false, error: 'over_max' };
  if (body.expectCents !== totalCents) return { ok: false, error: 'price_changed', totalCents };
  // Sold today, or on a recent day (a sale the coach writes down afterwards).
  let soldOn = today;
  if (body.soldOn != null) {
    if (typeof body.soldOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.soldOn)) return { ok: false, error: 'bad_date' };
    const back = (Date.parse(`${today}T00:00:00Z`) - Date.parse(`${body.soldOn}T00:00:00Z`)) / 86400_000;
    if (!(back >= 0 && back <= BACKDATE_DAYS)) return { ok: false, error: 'bad_date' };
    soldOn = body.soldOn;
  }
  const paidKind = method === 'paid' ? (PAID_KINDS.includes(body.paidKind) ? body.paidKind : null) : null;
  if (method === 'paid' && !paidKind) return { ok: false, error: 'bad_paid_kind' };
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) : null;
  const payerName = typeof body.payerName === 'string' ? body.payerName.trim().slice(0, 80) : null;
  let payerPhone = null;
  let consentText = null;
  if (method === 'charge') {
    payerPhone = typeof body.payerPhone === 'string' ? body.payerPhone.trim().slice(0, 30) : null;
    if (!payerPhone) return { ok: false, error: 'no_payer_phone' };
    consentText = typeof body.consentText === 'string' ? body.consentText.trim() : '';
    if (!consentText || consentText.length > 1200) return { ok: false, error: 'bad_consent_text' };
    if (totalCents < 100) return { ok: false, error: 'too_small' };
  }
  return {
    ok: true,
    sale: { requestId, studentId, studentName, rowId, item: { key: item.key, name: item.name }, listCents, discountCents, totalCents, method, paidKind, note, payerName, payerPhone, consentText, soldOn, confirmDuplicate: body.confirmDuplicate === true },
  };
}

export const SALE_ERROR_TEXT = Object.freeze({
  bad_request: 'That sale could not be checked. Nothing was recorded.',
  bad_item: "That item isn't for sale from the iPad yet.",
  no_price: "There's no price for that item yet.",
  bad_discount: 'The discount must be between $0 and the item price.',
  over_max: 'That total is above the iPad limit.',
  price_changed: 'The price changed. Check the new total and confirm again.',
  bad_date: 'Pick today or a day in the last two weeks.',
  bad_paid_kind: 'Pick how they already paid (cash, check, card in person, other).',
  no_payer_phone: "Pick the parent to text (one with a phone number on file).",
  payer_not_guardian: "That phone number isn't one of this student's guardians on file.",
  bad_consent_text: 'Write the text to the parent (up to 1200 characters).',
  too_small: 'A charge needs at least $1.00. Record it as already paid instead.',
  purchases_off: 'Purchases are not turned on for this site.',
  sms_off: "Texting from the app isn't on for this site, so the consent text can't go out. Record it as already paid / Venmo, or text from Quo.",
  open_sale_same_phone: 'This parent already has a consent text waiting for an answer. Wait for that reply (or mark it) before sending another.',
});

export const newSaleId = () => `sale_${crypto.randomBytes(9).toString('base64url')}`;

/** What the iPad gets back for a sale (the parent's number only as its last 4 digits). */
export function publicSale(r) {
  if (!r) return r;
  const { payerPhone, consent, ...rest } = r;
  return { ...rest, payerPhoneLast4: payerPhone ? String(payerPhone).slice(-4) : null, consent: consent ? { ...consent, text: consent.text, replyText: consent.replyText ?? null } : { status: 'none' } };
}
