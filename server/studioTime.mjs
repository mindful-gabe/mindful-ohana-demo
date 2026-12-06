// Platform phase 4: the studio day (today's date, end of day) in the studio's time zone. MiMA = Pacific/Honolulu
// (UTC-10, no DST); zones with daylight saving are handled. Same algorithm as src/lib/hstDay.ts (tests compare).
import { studioVoice } from './voice.mjs';

export const DEFAULT_TZ = 'Pacific/Honolulu';

/**
 * The site's studio zone from env STUDIO_ID (one studio per Netlify site), for the few date helpers that have no cfg
 * (Office/retention field dates). Everything with a cfg uses cfg.timezone.
 */
export function serverStudioTz(env = globalThis.process?.env ?? {}) {
  try {
    return studioVoice(String(env.STUDIO_ID || 'mima').trim()).timezone || DEFAULT_TZ;
  } catch {
    return DEFAULT_TZ;
  }
}

/** "YYYY-MM-DD" in the zone. */
export function dayIn(ms, tz = DEFAULT_TZ) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(ms));
}

/** Local wall time minus UTC, in ms (whole seconds), at instant `ms`. */
export function tzOffsetMs(ms, tz = DEFAULT_TZ) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
      .formatToParts(new Date(ms))
      .map((x) => [x.type, x.value]),
  );
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
}

/** Midnight (ms) that ends the zone's day containing `ms`. */
export function midnightAfter(ms, tz = DEFAULT_TZ) {
  const d = new Date(`${dayIn(ms, tz)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  const wall = d.getTime();
  let t = wall - tzOffsetMs(wall, tz);
  t = wall - tzOffsetMs(t, tz);
  return t;
}
