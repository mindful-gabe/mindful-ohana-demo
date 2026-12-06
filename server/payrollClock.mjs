// Coach clock-in / clock-out and "My hours" record time and compute pay.
//
//   * A coach clocks in/out and reads their own hours with their PERSONAL PIN session (X-Reviewer-Token). Each personal-PIN
//     coach maps to a pay-rate name (Office > Pay & hours, Admin). Without a mapping the coach cannot clock in.
//   * Rates live on the server only (Netlify Blobs "payroll-rates-v1", with demo defaults below).
//     They go only to (a) the signed-in coach for THEIR OWN rate and (b) an Admin session. Never to student mode.
//   * Pay is based on actual clocked time. Each shift (one
//     clock-in/clock-out pair) is rounded to the nearest 5 minutes (halves up), and a counted shift under 15 minutes is paid as
//     15 (MIN_SHIFT_MINUTES). Setup and breakdown are paid because coaches clock in on arrival and out when they leave. A break =
//     clock out, then clock in again: any number of pairs per day, each its own shift.
//   * Pay type: Standard or Event. Friday Night Fun = Standard (never an events rate). The Event rate applies only to Event
//     shifts, and only if that person has one; otherwise Standard. No default has an events rate any more.
//   * A pay name with standard: null (Gabe) clocks in and has hours recorded, but has no rate: pay is always $0 / not shown.
//   * Legacy flag-off behavior only: a shift left open too long (> MAX_OPEN_HOURS) is NOT closed automatically: it is flagged and left out of totals until an
//     Admin fixes it (with a reason; the old values stay in the shift's edit history). Nothing is ever deleted (void instead).
//   * Clock v2 closes open shifts at 23:55 HST, flags them for review and sends personal notifications.
//     Payroll sync is a separate adapter, OFF by default; exact export names never leave the server except to that adapter.
import crypto from 'node:crypto';
import { dateAt, roundClock, endOfNightTime } from './clockV2.mjs';
import { EXPORT_MAP_KEY } from './payrollSync.mjs';

export const RATES_KEY = 'payroll-rates-v1';
export const MAP_KEY = 'payroll-map-v1';
export const ROUND_MINUTES = 5;
/** v1.14.2 (Gabe t312u): a counted shift under 15 minutes is paid as 15. */
export const MIN_SHIFT_MINUTES = 15;
export const MAX_OPEN_HOURS = 14;
export const MAX_SHIFT_HOURS = 16;
/** v1.14.61 (Gabe, 23 Nov 7:33 PM): a chosen clock-in time may be up to 2 hours before now or 1 hour after (default now). */
export const CLOCK_IN_EARLIEST_MS = 120 * 60_000;
export const CLOCK_IN_LATEST_MS = 60 * 60_000;
const CLOCK_IN_SLACK_MS = 5 * 60_000; // the picker's 5-minute steps start from 'now' rounded, and was opened a moment before the tap
/** ON unless MIMA_PAYROLL_CLOCK=0, on TEST and LIVE (Gabe t278u). */
export function payrollClockEnabled(env = {}) {
  const v = String(env.MIMA_PAYROLL_CLOCK ?? '').trim().toLowerCase();
  return !(v === '0' || v === 'off' || v === 'false');
}
export const PAY_TYPES = Object.freeze(['Standard', 'Event']);
export const AUDIT_MAX = 200;

/**
 * Fictional demo hourly rates in cents. Gabe's null rate records hours only.
 * A null event rate uses the standard rate. Saved rates override these defaults.
 */
export const DEFAULT_RATES = Object.freeze({
  'Milo Hartwell': { standard: 3000, events: null },
  'Gabe': { standard: null, events: null },
  'Thea Brook': { standard: 1500, events: null },
  'Renee Vale': { standard: 2500, events: null },
  'Levi Krey': { standard: 2000, events: null },
  'Jamie Elm': { standard: 2500, events: null },
  'River Moss': { standard: 2000, events: null },
  Other: { standard: 2000, events: null },
});

export const PAYROLL_ERROR_TEXT = Object.freeze({
  not_mapped: 'Your name is not set up for pay yet. Ask Gabe to map you in Admin › Pay & hours.',
  already_in: 'You are already clocked in.',
  not_in: 'You are not clocked in.',
  needs_fix: 'Your last shift was never clocked out. Ask Gabe to fix it, then you can clock in again.',
  bad_request: 'That did not look right. Try again.',
  bad_pay_type: 'Pick Standard or Event.',
  bad_rate: 'A rate is dollars per hour, like 20 or 20.50 (at most 500).',
  bad_name: 'Pick a pay name from the list, or type a name (letters only).',
  bad_time: 'Use a date and time like 2026-11-18 and 16:30.',
  clock_in_window: 'Pick a clock-in time from 2 hours ago to 1 hour from now.',
  bad_order: 'Clock-out has to be after clock-in, and a shift can be at most 16 hours.',
  // v1.14.68 (Gemini LIVE review MED-2): a clock-out before a clock-in that was set for later
  not_started: 'Your shift has not started yet. Clock out after it starts, or correct the start time first (tap it).',
  reason_needed: 'Type a short reason for this fix.',
  wrong_admin: "Your current Admin PIN wasn't right.",
  no_admin_pin: 'There is no Admin PIN set up on this site yet.',
  not_found: 'Could not find that.',
  no_coach: 'No coach with that id.',
  bad_action: 'Unknown action.',
  overlap: 'That time overlaps another shift.',
  same_day: 'Choose a time today, in 5-minute steps, no later than now.',
  schedule_unavailable: 'Could not check the class schedule. Try again.',
});

const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const NAME_RE = /^[A-Za-zÀ-ÿ'’. -]{1,40}$/;
const KEY_RE = /^[a-z][a-z0-9_]{1,20}$/;
const ID_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** Nearest N minutes, halves up. */
export function roundMinutes(minutes, step = ROUND_MINUTES) {
  const m = Math.max(0, Number(minutes) || 0);
  return step > 1 ? Math.round(m / step) * step : Math.round(m);
}
/** v1.14.2: no rate (null) = $0. */
export const payCents = (roundedMinutes, rateCents) => (Number.isInteger(rateCents) ? Math.round((roundedMinutes * rateCents) / 60) : 0);
/** v1.14.2 (Gabe t312u): the minutes a COUNTED shift is paid for: nearest 5, at least 15. */
export const paidMinutes = (minutes) => Math.max(MIN_SHIFT_MINUTES, roundMinutes(minutes));

function partsIn(ms, tz) {
  const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const o = {};
  for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o;
}
export const monthOf = (ms, tz) => {
  const p = partsIn(ms, tz);
  return `${p.year}-${p.month}`;
};
/** "2026-11-18" + "16:30" in the studio zone -> epoch ms (null when not a real time). */
export function zonedToMs(date, time, tz) {
  if (!DATE_RE.test(date || '') || !TIME_RE.test(time || '')) return null;
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = (ms) => {
    const p = partsIn(ms, tz);
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
  };
  let ms = guess - off(guess);
  ms = guess - off(ms);
  const p = partsIn(ms, tz);
  return p.year === String(y) && +p.month === mo && +p.day === d && +p.hour === h && +p.minute === mi ? ms : null;
}

const centsFrom = (v) => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/^\$/, ''));
  if (!Number.isFinite(n) || n <= 0 || n > 500) return NaN;
  return Math.round(n * 100);
};

export function createPayrollRoutes(cfg, { store, now, lockout, verifyPin, parsePinHash, effectivePins, effectiveCoaches, getSchedule, notifications, syncShift, confirmAdminPin }) {
  const tz = cfg.timezone || 'Pacific/Honolulu';
  const iso = (ms) => new Date(ms).toISOString();
  const read = async (k, d) => {
    try {
      const v = await store.get(k);
      return v && typeof v === 'object' ? v : d;
    } catch (e) {
      if (cfg.clockV2) throw e;
      return d;
    }
  };
  async function rates() {
    const s = await read(RATES_KEY, { rates: {} });
    const out = {};
    for (const [n, r] of Object.entries(DEFAULT_RATES)) out[n] = { standard: r.standard, events: r.events, custom: false };
    for (const [n, r] of Object.entries(s.rates || {})) {
      if (r && r.removed) delete out[n];
      else if (r && Number.isInteger(r.standard)) out[n] = { standard: r.standard, events: Number.isInteger(r.events) ? r.events : null, custom: true };
    }
    return { rates: out, audit: Array.isArray(s.audit) ? s.audit : [] };
  }
  async function coachesList() {
    return (await effectiveCoaches(cfg, store, parsePinHash)).list;
  }
  /** coach key -> pay name: an Admin mapping, else the one rate name whose first word is the coach's first name. */
  async function payNameFor(coach, rateMap) {
    const m = await read(MAP_KEY, { map: {} });
    const set = m.map?.[coach.key];
    if (set && rateMap[set]) return set;
    const first = String(coach.first || '').trim().toLowerCase();
    if (!first) return null;
    const hits = Object.keys(rateMap).filter((n) => n !== 'Other' && n.split(' ')[0].toLowerCase() === first);
    return hits.length === 1 ? hits[0] : null;
  }
  const shiftKey = (coachKey, month) => `payroll-shifts:${coachKey}:${month}`;
  const openKey = (coachKey) => `payroll-open:${coachKey}`;
  const readShifts = async (coachKey, month) => (await read(shiftKey(coachKey, month), { shifts: [] })).shifts || [];
  const writeShifts = (coachKey, month, shifts) => store.set(shiftKey(coachKey, month), { shifts });
  const recentMonths = () => {
    const [y, m] = monthOf(now(), tz).split('-').map(Number);
    const out = [];
    for (let i = 0; i < 6; i++) {
      const d = new Date(Date.UTC(y, m - 1 - i, 1));
      out.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
    }
    return out;
  };
  const rateFor = (r, payType) => (payType === 'Event' && Number.isInteger(r.events) ? r.events : Number.isInteger(r.standard) ? r.standard : null);

  /** One shift as the screen shows it. Open shifts and shifts needing a fix are NOT in the totals. */
  function view(s, nowMs) {
    const inMs = Date.parse(s.inAt);
    const outMs = s.outAt ? Date.parse(s.outAt) : null;
    let status = 'done';
    let minutes = 0;
    if (s.voided) status = 'voided';
    else if (outMs === null) {
      status = !cfg.clockV2 && nowMs - inMs > MAX_OPEN_HOURS * 3600_000 ? 'needs_fix' : 'open';
      minutes = Math.max(0, Math.round((Math.min(nowMs, inMs + MAX_SHIFT_HOURS * 3600_000) - inMs) / 60_000));
    } else if ((cfg.clockV2 ? outMs < inMs : outMs <= inMs) || outMs - inMs > MAX_SHIFT_HOURS * 3600_000) status = 'needs_fix';
    else minutes = Math.round((outMs - inMs) / 60_000);
    if (s.needs_review && !s.voided) status = 'needs_review';
    const counted = status === 'done';
    const rounded = counted ? paidMinutes(minutes) : roundMinutes(minutes);
    return {
      needs_review: !!s.needs_review, clock_out_method: s.clock_out_method || null, clock_in_tapped_at: s.clock_in_tapped_at || null, clock_out_tapped_at: s.clock_out_tapped_at || null, edits: s.edits || [], id: s.id, inAt: s.inAt, outAt: s.outAt || null, payType: s.payType, status, source: s.source || 'clock',
      minutes, roundedMinutes: rounded, hours: Math.round((rounded / 60) * 100) / 100,
      minimumApplied: counted && roundMinutes(minutes) < MIN_SHIFT_MINUTES,
      rateCents: s.rateCents, payCents: counted ? payCents(rounded, s.rateCents) : 0, counted,
      edited: Array.isArray(s.edits) && s.edits.length > 0,
    };
  }
  const totals = (views) => {
    const t = views.filter((v) => v.counted);
    const roundedMinutes = t.reduce((a, v) => a + v.roundedMinutes, 0);
    return { roundedMinutes, hours: Math.round((roundedMinutes / 60) * 100) / 100, payCents: t.reduce((a, v) => a + v.payCents, 0), shifts: t.length };
  };
  async function openShift(coachKey) {
    const o = await read(openKey(coachKey), null);
    if (!o || !o.id || !MONTH_RE.test(o.month || '')) return null;
    const s = (await readShifts(coachKey, o.month)).find((x) => x.id === o.id && !x.outAt && !x.voided);
    return s ? { month: o.month, shift: s } : null;
  }

  async function me(coach, month) {
    if (cfg.clockV2) await closeOverdue(coach.key);
    const nowMs = now();
    const { rates: rm } = await rates();
    const payName = await payNameFor(coach, rm);
    const mon = MONTH_RE.test(month || '') ? month : monthOf(nowMs, tz);
    const views = (await readShifts(coach.key, mon)).map((s) => view(s, nowMs)).sort((a, b) => (a.inAt < b.inAt ? 1 : -1));
    const o = await openShift(coach.key);
    const r = payName ? rm[payName] : null;
    return {
      enabled: true, month: mon, months: recentMonths(), roundMinutes: ROUND_MINUTES, minShiftMinutes: MIN_SHIFT_MINUTES, tz,
      me: { key: coach.key, label: coach.first, mapped: !!payName },
      rate: r ? { standardCents: r.standard, eventsCents: r.events } : null,
      open: o ? view(o.shift, nowMs) : null,
      shifts: views, totals: totals(views),
    };
  }

  async function clock(coach, body) {
    const nowMs = now();
    const keys = Object.keys(body || {});
    if (keys.some((k) => !['action', 'payType', 'requestId', ...(cfg.clockV2 ? ['shiftId', 'field', 'time', 'month', 'inAt'] : [])].includes(k)) || !['in', 'out', ...(cfg.clockV2 ? ['edit'] : [])].includes(body?.action) || !ID_RE.test(String(body?.requestId))) return { status: 400, error: 'bad_request' };
    const requestId = body.requestId;
    if (cfg.clockV2) await closeOverdue(coach.key);
    if (body.action === 'edit') return editSelf(coach, body);
    const o = await openShift(coach.key);
    if (body.action === 'in') {
      const payType = body.payType == null ? 'Standard' : body.payType;
      if (!PAY_TYPES.includes(payType)) return { status: 400, error: 'bad_pay_type' };
      if (o) {
        if (cfg.clockV2 || o.shift.requestIn === requestId) return { status: 200, body: { ok: true, repeat: true, ...(await me(coach)) } };
        const v = view(o.shift, nowMs);
        return { status: 409, error: v.status === 'needs_fix' ? 'needs_fix' : 'already_in' };
      }
      const { rates: rm } = await rates();
      const payName = await payNameFor(coach, rm);
      if (!payName) return { status: 409, error: 'not_mapped' };
      // v1.14.57 (Gabe, 23 Nov 2:51 PM): the coach picks the clock-in time, from 2 hours before now to 1 hour after
      // (default now). Outside that window it is refused; the tap time is still recorded as clock_in_tapped_at.
      let chosenMs = nowMs;
      if (cfg.clockV2 && body.inAt !== undefined) {
        const t = typeof body.inAt === 'string' && body.inAt.length <= 40 ? Date.parse(body.inAt) : NaN;
        if (!Number.isFinite(t) || t < nowMs - CLOCK_IN_EARLIEST_MS - CLOCK_IN_SLACK_MS || t > nowMs + CLOCK_IN_LATEST_MS + CLOCK_IN_SLACK_MS) return { status: 400, error: 'clock_in_window' };
        chosenMs = t;
      }
      const month = monthOf(cfg.clockV2 ? roundClock(chosenMs) : nowMs, tz);
      const shifts = await readShifts(coach.key, month);
      if (shifts.some((s) => s.requestIn === requestId)) return { status: 200, body: { ok: true, repeat: true, ...(await me(coach)) } };
      const id = `sh_${iso(nowMs).slice(0, 10).replace(/-/g, '')}_${crypto.randomBytes(5).toString('hex')}`;
      const inMs = cfg.clockV2 ? roundClock(chosenMs) : nowMs;
      if (cfg.clockV2 && await overlaps(coach.key, inMs, null)) return { status: 409, error: 'overlap' };
      shifts.push({ id, ...(cfg.clockV2 ? { clock_in_tapped_at: iso(nowMs), schedule: await getSchedule(dateAt(nowMs, tz)) } : {}), inAt: iso(inMs), outAt: null, payType, payName, rateCents: rateFor(rm[payName], payType), source: 'clock', requestIn: requestId, by: coach.key });
      await writeShifts(coach.key, month, shifts);
      const index = await read('payroll-coaches-v2', { keys: [] });
      if (!index.keys.includes(coach.key)) await store.set('payroll-coaches-v2', { keys: [...index.keys, coach.key] });
      await store.set(openKey(coach.key), { id, month });
      return { status: 200, body: { ok: true, ...(await me(coach, month)) } };
    }
    if (!o) {
      const done = (await readShifts(coach.key, monthOf(nowMs, tz))).find((s) => s.requestOut === requestId);
      return done ? { status: 200, body: { ok: true, repeat: true, ...(await me(coach)) } } : { status: 409, error: 'not_in' };
    }
    if (view(o.shift, nowMs).status === 'needs_fix') return { status: 409, error: 'needs_fix' };
    const shifts = await readShifts(coach.key, o.month);
    const s = shifts.find((x) => x.id === o.shift.id);
    const outMs = cfg.clockV2 ? roundClock(nowMs) : nowMs;
    // v1.14.68 (Gemini LIVE review MED-2): a shift clocked in for later (up to 1 hour ahead) can't be clocked out before it starts
    if (cfg.clockV2 && outMs < Date.parse(s.inAt)) return { status: 409, error: 'not_started' };
    if (cfg.clockV2 && await overlaps(coach.key, Date.parse(s.inAt), outMs, s.id)) return { status: 409, error: 'bad_order' };
    s.outAt = iso(outMs);
    if (cfg.clockV2) { s.clock_out_tapped_at = iso(nowMs); s.clock_out_method = 'manual'; }
    s.requestOut = requestId;
    await writeShifts(coach.key, o.month, shifts);
    await store.set(openKey(coach.key), null);
    await trySync(s, coach.key);
    return { status: 200, body: { ok: true, ...(await me(coach, o.month)) } };
  }

  async function trySync(s, key) {
    if (!syncShift) return;
    try { await syncShift(s, key); }
    catch { // Time is already saved. Hold the export for a person, never repeat a clock action.
      await notifications?.put(key, { id: `sync:${s.id}`, type: 'clock', shiftId: s.id, text: 'Payroll sync needs attention. Ask Gabe to check the mapping and transport.' });
    }
  }
  async function overlaps(key, start, end, except) {
    // Adjacent months matter near midnight. Nothing is ever removed from the ledger.
    const open = await openShift(key);
    if (open && open.shift.id !== except && (end ?? Infinity) > Date.parse(open.shift.inAt)) return true;
    const months = new Set([monthOf(start - 86400_000, tz), monthOf(start, tz), monthOf((end || start) + 86400_000, tz)]);
    for (const m of months) for (const s of await readShifts(key, m)) {
      if (!s.voided && s.id !== except && start < (s.outAt ? Date.parse(s.outAt) : Infinity) && (end ?? Infinity) > Date.parse(s.inAt)) return true;
    }
    return false;
  }
  async function editSelf(coach, body) {
    if (!MONTH_RE.test(body.month || '') || !['in', 'out'].includes(body.field)) return { status: 400, error: 'bad_request' };
    const shifts = await readShifts(coach.key, body.month);
    const s = shifts.find((s) => s.id === body.shiftId && !s.voided);
    if (!s) return { status: 404, error: 'not_found' };
    if ((s.edits || []).some((e) => e.requestId === body.requestId)) return { status: 200, body: { ok: true, repeat: true, ...(await me(coach, body.month)) } };
    const date = dateAt(now(), tz);
    const ms = zonedToMs(date, body.time, tz);
    const field = body.field === 'in' ? 'inAt' : 'outAt';
    // v1.14.68 (Gemini LIVE review MED-2): a clock-in time may be corrected up to 1 hour ahead (the same window as clocking in),
    // so a shift clocked in "+1 hr" can be corrected without moving it to now; a clock-out time never in the future.
    const latest = now() + (field === 'inAt' ? CLOCK_IN_LATEST_MS + CLOCK_IN_SLACK_MS : 0);
    if (!s[field] || dateAt(Date.parse(s[field]), tz) !== date || ms === null || ms > latest || Number(body.time.slice(-2)) % 5) return { status: 400, error: 'same_day' };
    const a = field === 'inAt' ? ms : Date.parse(s.inAt);
    const b = field === 'outAt' ? ms : s.outAt ? Date.parse(s.outAt) : null;
    if (b !== null && (b <= a || b - a > MAX_SHIFT_HOURS * 3600_000)) return { status: 400, error: 'bad_order' };
    if (await overlaps(coach.key, a, b, s.id)) return { status: 409, error: 'overlap' };
    s.edits = [...(s.edits || []), { at: iso(now()), by: coach.key, requestId: body.requestId, before: { inAt: s.inAt, outAt: s.outAt || null }, reason: 'Coach corrected own time' }];
    s[field] = iso(ms);
    s.needs_review = false;
    await writeShifts(coach.key, body.month, shifts);
    await notifications?.resolveShift(coach.key, s.id);
    return { status: 200, body: { ok: true, ...(await me(coach, body.month)) } };
  }
  async function closeOverdue(key) {
    if (!cfg.clockV2 || !cfg.payrollClock) return;
    // Recover a durable close whose notification/pointer write was interrupted.
    const pointer = await read(openKey(key), null);
    if (pointer?.id && MONTH_RE.test(pointer.month || '')) {
      const done = (await readShifts(key, pointer.month)).find((s) => s.id === pointer.id && s.outAt);
      if (done) { await finishAutoClose(key, done); return; }
    }
    const o = await openShift(key);
    if (!o) return;
    const inMs = Date.parse(o.shift.inAt);
    const date = dateAt(inMs, tz);
    const deadline = zonedToMs(date, '23:55', tz);
    if (now() < deadline) return;
    const classes = o.shift.schedule || await getSchedule(date);
    const shifts = await readShifts(key, o.month);
    const s = shifts.find((s) => s.id === o.shift.id);
    if (!s || s.outAt) return;
    s.outAt = iso(endOfNightTime(inMs, classes));
    s.clock_out_method = 'auto_end_of_night';
    s.needs_review = true;
    await writeShifts(key, o.month, shifts);
    await finishAutoClose(key, s);
  }
  async function finishAutoClose(key, s) {
    const time = new Date(s.outAt).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
    if (s.clock_out_method === 'auto_end_of_night' && s.needs_review) await notifications?.put(key, { id: `auto:${s.id}`, type: 'clock', shiftId: s.id, text: `You were clocked out automatically at ${time}. Fix it in My hours if that's wrong.` });
    await trySync(s, key);
    await store.set(openKey(key), null);
  }
  async function endOfNight() {
    if (!cfg.clockV2 || !cfg.payrollClock) return;
    const keys = new Set([...(await coachesList()).map((c) => c.key), ...(await read('payroll-coaches-v2', { keys: [] })).keys]);
    for (const key of keys) {
      await serial(key, () => closeOverdue(key));
      // Catch closed unsent shifts too (e.g. sync enabled after a shift closed).
      if (syncShift && cfg.payrollSync) for (const m of recentMonths()) for (const s of await readShifts(key, m)) if (s.outAt && !s.voided) await trySync(s, key);
    }
  }
  async function signIn(coach) {
    if (!cfg.clockV2 || !cfg.payrollClock) return null;
    await closeOverdue(coach.key);
    // v1.14.57 (Gabe, 23 Nov 2:51 PM): sign-in no longer clocks in by itself. It asks: the app shows the clock-in window with
    // a time picker (60 min earlier to 30 min later, default now) and the coach saves the time they choose.
    const o = await openShift(coach.key);
    if (o) return { kind: 'in', already: true, name: coach.first, shift: view(o.shift, now()), month: o.month };
    return { kind: 'ask', name: coach.first };
  }

  async function adminView(month) {
    const nowMs = now();
    const mon = MONTH_RE.test(month || '') ? month : monthOf(nowMs, tz);
    const { rates: rm, audit } = await rates();
    const list = await coachesList();
    const exportMap = (await read(MAP_KEY, {})).exports || {};
    const coaches = [];
    let all = 0;
    let allMin = 0;
    for (const c of list) {
      const payName = await payNameFor(c, rm);
      const views = (await readShifts(c.key, mon)).map((s) => view(s, nowMs)).sort((a, b) => (a.inAt < b.inAt ? 1 : -1));
      const o = await openShift(c.key);
      const t = totals(views);
      all += t.payCents;
      allMin += t.roundedMinutes;
      coaches.push({ exportMapping: exportMap[c.key] || null, key: c.key, label: c.first, title: c.title, payName, mapped: !!payName, open: o ? view(o.shift, nowMs) : null, needsFix: views.some((v) => v.status === 'needs_fix' || v.status === 'needs_review'), shifts: views, totals: t });
    }
    return {
      enabled: true, month: mon, months: recentMonths(), roundMinutes: ROUND_MINUTES, minShiftMinutes: MIN_SHIFT_MINUTES, tz,
      rates: Object.entries(rm).map(([name, r]) => ({ name, standardCents: r.standard, eventsCents: r.events, custom: r.custom })),
      coaches, totals: { roundedMinutes: allMin, hours: Math.round((allMin / 60) * 100) / 100, payCents: all },
      audit: audit.slice(-20).reverse(),
    };
  }

  async function checkAdminPin(body, ip, actor) {
    // v1.14.38 (review R5): the shared Admin PIN or the signed-in Admin person's OWN PIN (Gabe / Renee)
    if (confirmAdminPin) {
      const r = await confirmAdminPin(body?.currentAdminPin, actor);
      if (r === 'no_admin_pin') return 'no_admin_pin';
      if (r !== 'ok') {
        await lockout.fail(ip);
        return 'wrong_admin';
      }
      return null;
    }
    const shared = await effectivePins(cfg, store, parsePinHash);
    if (!shared.admin) return 'no_admin_pin';
    if (!verifyPin(body?.currentAdminPin, shared.admin)) {
      await lockout.fail(ip);
      return 'wrong_admin';
    }
    return null;
  }
  async function logAudit(entry) {
    const s = await read(RATES_KEY, { rates: {} });
    const audit = Array.isArray(s.audit) ? s.audit : [];
    audit.push({ at: iso(now()), ...entry });
    await store.set(RATES_KEY, { ...s, audit: audit.slice(-AUDIT_MAX) });
  }

  /** Admin POST. Rates and mappings need the Admin PIN typed again; shift fixes need a reason. Nothing is deleted. */
  async function admin(body, { ip, actor = 'admin' }) {
    const action = body?.action;
    const month = body?.month;
    if (action === 'saveRate' || action === 'removeRate') {
      const bad = await checkAdminPin(body, ip, actor);
      if (bad) return { status: bad === 'wrong_admin' ? 422 : 409, error: bad };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!NAME_RE.test(name)) return { status: 400, error: 'bad_name' };
      const s = await read(RATES_KEY, { rates: {} });
      s.rates = s.rates || {};
      if (action === 'removeRate') {
        s.rates[name] = { removed: true };
        await store.set(RATES_KEY, s);
        await logAudit({ by: actor || 'admin', what: `removed rate ${name}` });
      } else {
        const std = centsFrom(body.standard);
        const ev = centsFrom(body.events);
        if (!std || Number.isNaN(std) || Number.isNaN(ev)) return { status: 400, error: 'bad_rate' };
        s.rates[name] = { standard: std, events: ev ?? null, at: iso(now()) };
        await store.set(RATES_KEY, s);
        // Amounts are not logged in the audit line (kept with the rate only).
        await logAudit({ by: actor || 'admin', what: `changed rate for ${name}` });
      }
      return { status: 200, body: { ok: true, ...(await adminView(month)) } };
    }
    if (action === 'setMap') {
      const bad = await checkAdminPin(body, ip, actor);
      if (bad) return { status: bad === 'wrong_admin' ? 422 : 409, error: bad };
      const key = typeof body.coachKey === 'string' ? body.coachKey : '';
      if (!KEY_RE.test(key) || !(await coachesList()).some((c) => c.key === key)) return { status: 404, error: 'no_coach' };
      const { rates: rm } = await rates();
      const m = await read(MAP_KEY, { map: {} });
      m.map = m.map || {};
      if (body.payName === null || body.payName === '') delete m.map[key];
      else if (typeof body.payName === 'string' && rm[body.payName]) m.map[key] = body.payName;
      else return { status: 400, error: 'bad_name' };
      if (body.exportName !== undefined || body.email !== undefined) {
        if (typeof body.exportName !== 'string' || !body.exportName.trim() || body.exportName.length > 120 || typeof body.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.email)) return { status: 400, error: 'bad_name' };
        const ex = await read(EXPORT_MAP_KEY, { map: {} });
        ex.exports = ex.exports || {};
        ex.exports[key] = { name: body.exportName, email: body.email };
        await store.set(EXPORT_MAP_KEY, ex);
      }
      const currentMap = await read(MAP_KEY, { map: {} });
      await store.set(MAP_KEY, { ...currentMap, map: m.map });
      await logAudit({ by: actor || 'admin', what: `mapped coach ${key}` });
      return { status: 200, body: { ok: true, ...(await adminView(month)) } };
    }
    if (action === 'fixShift' || action === 'addShift' || action === 'voidShift') {
      const key = typeof body.coachKey === 'string' ? body.coachKey : '';
      if (!KEY_RE.test(key) || !(await coachesList()).some((c) => c.key === key)) return { status: 404, error: 'no_coach' };
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 200) : '';
      if (!reason) return { status: 400, error: 'reason_needed' };
      const payType = body.payType == null ? undefined : body.payType;
      if (payType !== undefined && !PAY_TYPES.includes(payType)) return { status: 400, error: 'bad_pay_type' };
      const inMs = action === 'voidShift' ? null : zonedToMs(body.inDate, body.inTime, tz);
      const outMs = action === 'voidShift' ? null : zonedToMs(body.outDate, body.outTime, tz);
      if (action !== 'voidShift') {
        if (inMs === null || outMs === null) return { status: 400, error: 'bad_time' };
        if (outMs <= inMs || outMs - inMs > MAX_SHIFT_HOURS * 3600_000 || outMs > now() + 3600_000) return { status: 400, error: 'bad_order' };
      }
      if (cfg.clockV2 && action !== 'voidShift' && await overlaps(key, inMs, outMs, action === 'fixShift' ? body.shiftId : undefined)) return { status: 409, error: 'overlap' };
      const { rates: rm } = await rates();
      const coach = (await coachesList()).find((c) => c.key === key);
      if (action === 'addShift') {
        const payName = await payNameFor(coach, rm);
        if (!payName) return { status: 409, error: 'not_mapped' };
        const mon = monthOf(inMs, tz);
        const shifts = await readShifts(key, mon);
        const id = `sh_${iso(now()).slice(0, 10).replace(/-/g, '')}_${crypto.randomBytes(5).toString('hex')}`;
        shifts.push({ id, inAt: iso(inMs), outAt: iso(outMs), payType: payType || 'Standard', payName, rateCents: rateFor(rm[payName], payType || 'Standard'), source: 'admin', by: 'admin', edits: [{ at: iso(now()), by: 'admin', reason, before: null }] });
        await writeShifts(key, mon, shifts);
        await logAudit({ by: actor || 'admin', what: `added shift for ${key}` });
        return { status: 200, body: { ok: true, ...(await adminView(mon)) } };
      }
      const id = typeof body.shiftId === 'string' ? body.shiftId : '';
      const fromMonth = MONTH_RE.test(body.fromMonth || '') ? body.fromMonth : null;
      if (!ID_RE.test(id) || !fromMonth) return { status: 400, error: 'bad_request' };
      const shifts = await readShifts(key, fromMonth);
      const s = shifts.find((x) => x.id === id);
      if (!s) return { status: 404, error: 'not_found' };
      const before = { inAt: s.inAt, outAt: s.outAt || null, payType: s.payType, voided: !!s.voided };
      s.edits = [...(s.edits || []), { at: iso(now()), by: 'admin', reason, before }];
      const wasOpen = !s.outAt;
      if (action === 'voidShift') s.voided = true;
      else {
        s.inAt = iso(inMs);
        s.outAt = iso(outMs);
        s.needs_review = false;
        if (payType) {
          s.payType = payType;
          const r = rm[s.payName] || null;
          if (r) s.rateCents = rateFor(r, payType);
        }
      }
      const newMonth = action === 'voidShift' ? fromMonth : monthOf(inMs, tz);
      if (newMonth === fromMonth) await writeShifts(key, fromMonth, shifts);
      else {
        await writeShifts(key, fromMonth, shifts.filter((x) => x.id !== id));
        await writeShifts(key, newMonth, [...(await readShifts(key, newMonth)), s]);
      }
      if (wasOpen || s.voided) {
        const o = await read(openKey(key), null);
        if (o && o.id === id) await store.set(openKey(key), null);
      }
      await notifications?.resolveShift(key, s.id);
      await logAudit({ by: actor || 'admin', what: `${action === 'voidShift' ? 'voided' : 'fixed'} shift for ${key}` });
      return { status: 200, body: { ok: true, ...(await adminView(newMonth)) } };
    }
    return { status: 400, error: 'bad_action' };
  }

  /** Read-only view of one coach's shifts across multiple months (never mutates Blobs). */
  async function readCoachHistory(coach, months) {
    const nowMs = now();
    const { rates: rm } = await rates();
    const payName = await payNameFor(coach, rm);
    const r = payName ? rm[payName] : null;
    const byMonth = await Promise.all(
      months.map(async (mon) => ({
        month: mon,
        shifts: (await readShifts(coach.key, mon)).map((s) => view(s, nowMs)).sort((a, b) => (a.inAt < b.inAt ? 1 : -1)),
      }))
    );
    return {
      tz,
      roundMinutes: ROUND_MINUTES,
      minShiftMinutes: MIN_SHIFT_MINUTES,
      me: { key: coach.key, label: coach.first, mapped: !!payName },
      rate: r ? { standardCents: r.standard, eventsCents: r.events } : null,
      byMonth,
    };
  }

  /** Read-only lookup of one coach's mapped payroll full name (e.g. "Milo Hartwell"), for contractor schedule matching. */
  async function payNameForCoach(coach) {
    const { rates: rm } = await rates();
    return payNameFor(coach, rm);
  }

  // Serialize read-modify-write within an instance (Blobs is strongly consistent, not transactional).
  const tails = new Map();
  const serial = (key, fn) => {
    const work = (tails.get(key) || Promise.resolve()).then(fn);
    const tail = work.catch(() => {});
    tails.set(key, tail);
    return work.finally(() => { if (tails.get(key) === tail) tails.delete(key); });
  };
  return { me: (c, m) => cfg.clockV2 ? serial(c.key, () => me(c, m)) : me(c, m), readCoachHistory, payNameForCoach, clock: (c, b) => serial(c.key, () => clock(c, b)), signIn: (c) => serial(c.key, () => signIn(c)), endOfNight, adminView, admin: (b, ctx) => serial(b?.coachKey || 'admin', () => admin(b, ctx)) };
}
