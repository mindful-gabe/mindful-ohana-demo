// v1.14: studio closures for the "back on the mats next week?" check. READ only.
//   GET /api/closures?from=YYYY-MM-DD&to=YYYY-MM-DD  (iPad session + coach session)
//   -> { status: 'ok' | 'not_configured' | 'failed', closures: [{ date, title, source: 'calendar' }] }
// Source: the studio calendar shown on the website, as its public iCal (.ics) feed, env MIMA_CLOSURES_ICS_URL (https, Google
// Calendar or Wix hosts only). The app's built-in holiday list is merged on the iPad (src/domain/closures.ts). Wix Bookings'
// own API needs credentials this app does not have. Cached 10 minutes per function instance.
export const CLOSURES_PATH = '/api/closures';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ICS_HOSTS = ['calendar.google.com', 'www.google.com', 'www.wix.com', 'www.wixapis.com'];
export const CLOSURE_WORDS = /\b(closed|closure|no class(es)?|holiday|studio closed|cancel+ed|day off|break)\b/i;

export function closuresIcsUrl(env = {}) {
  const v = String(env.MIMA_CLOSURES_ICS_URL || '').trim();
  if (!v) return null;
  try {
    const u = new URL(v);
    return u.protocol === 'https:' && ICS_HOSTS.includes(u.host) ? u.toString() : null;
  } catch {
    return null;
  }
}

/** Unfold iCal lines and read the VEVENTs: { start: YYYY-MM-DD, end: YYYY-MM-DD (exclusive), title }. */
export function parseIcs(text) {
  const lines = String(text ?? '').replace(/\r?\n[ \t]/g, '').split(/\r?\n/);
  const out = [];
  let ev = null;
  const day = (v) => {
    const m = /(\d{4})(\d{2})(\d{2})/.exec(v || '');
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  };
  for (const line of lines) {
    if (line === 'BEGIN:VEVENT') ev = {};
    else if (line === 'END:VEVENT') {
      if (ev?.start) out.push({ start: ev.start, end: ev.end && ev.end > ev.start ? ev.end : null, title: ev.title || '' });
      ev = null;
    } else if (ev) {
      const i = line.indexOf(':');
      if (i < 0) continue;
      const key = line.slice(0, i).split(';')[0].toUpperCase();
      const val = line.slice(i + 1);
      if (key === 'DTSTART') ev.start = day(val);
      else if (key === 'DTEND') ev.end = day(val);
      else if (key === 'SUMMARY') ev.title = val.replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ').slice(0, 80);
    }
  }
  return out;
}

const addDay = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Closure-like events between from and to, one entry per day (multi-day all-day events expanded, at most 45 days). */
export function closuresFromEvents(events, from, to) {
  const out = [];
  for (const e of events) {
    if (!CLOSURE_WORDS.test(e.title)) continue;
    const end = e.end ?? addDay(e.start, 1);
    for (let d = e.start, n = 0; d < end && n < 45; d = addDay(d, 1), n++) if (d >= from && d <= to) out.push({ date: d, title: e.title.trim() || 'Studio closed', source: 'calendar' });
  }
  return out;
}

export function createClosureRoutes(cfg, { fetchImpl = globalThis.fetch, now = () => Date.now(), url: icsUrl = null }) {
  let cache = null;
  /** v1.14.5: the calendar's closures from..to for the rolling-attendance planner (null = not configured / failed). */
  async function list(from, to) {
    if (!icsUrl) return null;
    try {
      if (!cache || now() - cache.at > 600_000) {
        const r = await fetchImpl(icsUrl, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(6000) });
        if (!r.ok) throw new Error(`ics ${r.status}`);
        const text = await r.text();
        if (text.length > 2_000_000) throw new Error('ics too large');
        cache = { at: now(), events: parseIcs(text) };
      }
      return closuresFromEvents(cache.events, from, to);
    } catch {
      return null;
    }
  }
  route.list = list;
  return route;
  async function route(req, url, { method, json, note, coachSession }) {
    if (method !== 'GET') return note('method', 405);
    if (!coachSession()) return note('no_coach_session', 403);
    const from = url.searchParams.get('from') || '';
    const to = url.searchParams.get('to') || '';
    if (!DAY.test(from) || !DAY.test(to) || to < from || [...url.searchParams.keys()].some((k) => k !== 'from' && k !== 'to')) return note('bad_query', 400);
    if (!icsUrl) return json(200, { status: 'not_configured', closures: [] });
    try {
      if (!cache || now() - cache.at > 600_000) {
        const r = await fetchImpl(icsUrl, { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(6000) });
        if (!r.ok) throw new Error(`ics ${r.status}`);
        const text = await r.text();
        if (text.length > 2_000_000) throw new Error('ics too large');
        cache = { at: now(), events: parseIcs(text) };
      }
      return json(200, { status: 'ok', closures: closuresFromEvents(cache.events, from, to) });
    } catch {
      return json(200, { status: 'failed', closures: [] });
    }
  }
}
