// v1.5.3: end of the studio day. The server sets and enforces the real session expiry; this mirrors it on the iPad.
// Platform phase 4: the day boundary follows the studio's time zone from its config (MiMA: Pacific/Honolulu,
// UTC-10 all year), with daylight saving handled for zones that have it. MiMA's numbers are unchanged (tested).
import { addDays, dateInTz, STUDIO_TZ, tzOffsetMinutes } from '../domain/dates';

/** Midnight (ms) that ends the studio-local day containing `ms`. */
export function studioMidnightAfter(ms: number, tz: string = STUDIO_TZ): number {
  const next = addDays(dateInTz(ms, tz), 1);
  const wall = Date.parse(`${next}T00:00:00Z`); // that wall-clock midnight read as if it were UTC
  let t = wall - tzOffsetMinutes(wall, tz) * 60_000;
  t = wall - tzOffsetMinutes(t, tz) * 60_000; // second pass settles a DST change between the guess and midnight
  return t;
}

/** 11:59:59 PM studio time on the studio day containing `ms` (name kept from v1.5.3: HST for MiMA). */
export function hstEndOfDay(ms: number, tz: string = STUDIO_TZ): number {
  return studioMidnightAfter(ms, tz) - 1000;
}
