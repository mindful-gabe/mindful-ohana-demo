// Platform reliability: the last-good roster cache.
//
// Incident 17 Nov 2026: the roster API answered with an error while Gabe's older iPad had NO saved copy of today, so
// the screen said "Could not load the roster." This module:
//   - keeps every successfully loaded roster per date in a VERSIONED envelope (schema + app version + savedAt), so a
//     build can tell how old a copy is and refuse a copy whose shape it no longer understands;
//   - still reads the pre-platform copies (bare RosterResponse under the old key), so nothing saved today is lost;
//   - mirrors the newest copy of each of the last few dates to localStorage (IndexedDB on older Safari can fail);
//   - is fed ahead of time by prefetching tomorrow (rows are generated a week ahead), so the next day starts with a
//     planned copy on the iPad even if the first load of the morning fails;
//   - prunes old dates so storage never grows without bound.
import { get as idbGet, setMany as idbSetMany, del as idbDel, keys as idbKeys } from 'idb-keyval';
import type { RosterResponse, RosterRow } from '../api/contract';

/** Bump when RosterResponse changes in a way an older saved copy can't be shown with. */
export const ROSTER_CACHE_SCHEMA = 2;
/** Dates kept on the iPad (IndexedDB). */
export const KEEP_DATES = 21;
/** Dates also mirrored to localStorage (small; older Safari safety net). */
export const MIRROR_DATES = 3;
/** Skip the localStorage mirror for a roster bigger than this (characters of JSON). */
export const MIRROR_MAX_CHARS = 600_000;

export interface RosterCacheEnvelope {
  schema: number;
  gymId: string;
  date: string;
  appVersion: string;
  /** ms since epoch when the server answered (or when a local edit was saved over it). */
  savedAt: number;
  /** 'network' = straight from the server; 'local' = server copy + this iPad's own saved edits. */
  origin: 'network' | 'local';
  data: RosterResponse;
}

export interface CachedRoster {
  data: RosterResponse;
  savedAt: number | null; // null = an old-format copy with no timestamp
  origin: 'network' | 'local' | 'legacy';
  from: 'idb' | 'localStorage' | 'legacy';
}

export const legacyKey = (gymId: string, date: string) => `cache:${gymId}:roster:${date}`;
export const envelopeKey = (gymId: string, date: string) => `cache:${gymId}:roster:v${ROSTER_CACHE_SCHEMA}:${date}`;
const mirrorKey = (gymId: string, date: string) => `mima.rosterMirror.${gymId}.${date}`;
const mirrorIndexKey = (gymId: string) => `mima.rosterMirror.${gymId}.index`;

function ls(): Storage | null {
  try {
    const s = globalThis.localStorage;
    return s && typeof s.getItem === 'function' ? s : null;
  } catch {
    return null;
  }
}

/** True when `x` looks like a roster this build can show. */
export function isShowableRoster(x: unknown, date?: string): x is RosterResponse {
  if (!x || typeof x !== 'object') return false;
  const r = x as RosterResponse;
  if (!Array.isArray(r.classes) || !Array.isArray(r.rows)) return false;
  if (date && r.date && r.date !== date) return false;
  return r.rows.every((row) => !!row && typeof row === 'object' && typeof row.id === 'string');
}

function validEnvelope(x: unknown, gymId: string, date: string): x is RosterCacheEnvelope {
  if (!x || typeof x !== 'object') return false;
  const e = x as RosterCacheEnvelope;
  return e.schema === ROSTER_CACHE_SCHEMA && e.gymId === gymId && e.date === date && typeof e.savedAt === 'number' && isShowableRoster(e.data, date);
}

export async function saveRoster(
  gymId: string,
  data: RosterResponse,
  opts: { appVersion: string; origin?: 'network' | 'local'; now?: number },
): Promise<void> {
  const date = data.date;
  if (!date || !isShowableRoster(data, date)) return;
  const env: RosterCacheEnvelope = {
    schema: ROSTER_CACHE_SCHEMA,
    gymId,
    date,
    appVersion: opts.appVersion,
    savedAt: opts.now ?? Date.now(),
    origin: opts.origin ?? 'network',
    data,
  };
  writeMirror(gymId, env); // synchronous first: survives even if the page closes before IndexedDB finishes
  // One IndexedDB transaction for both keys. The old key is kept so a rollback to an older build still finds the copy.
  await idbSetMany([
    [envelopeKey(gymId, date), env],
    [legacyKey(gymId, date), data],
  ]).catch(() => undefined);
}

function writeMirror(gymId: string, env: RosterCacheEnvelope) {
  const s = ls();
  if (!s) return;
  try {
    const text = JSON.stringify(env);
    if (text.length > MIRROR_MAX_CHARS) return;
    s.setItem(mirrorKey(gymId, env.date), text);
    const idx: string[] = JSON.parse(s.getItem(mirrorIndexKey(gymId)) || '[]');
    const next = [env.date, ...idx.filter((d) => d !== env.date)];
    for (const old of next.slice(MIRROR_DATES)) s.removeItem(mirrorKey(gymId, old));
    s.setItem(mirrorIndexKey(gymId), JSON.stringify(next.slice(0, MIRROR_DATES)));
  } catch {
    /* quota: the IndexedDB copy is still there */
  }
}

/**
 * Gemini review of v1.14.44 (4.1): a change that synced (PATCH answered with the saved row) is written into this iPad's copy
 * of that date too, so opening the date again shows the new mark, not the pre-edit one. The copy keeps the time it last
 * came from the server (savedAt), so a patched copy never looks fresher than it is. No copy, or the row isn't in it: nothing.
 */
export async function patchCachedRow(gymId: string, row: RosterRow, opts: { appVersion: string }): Promise<boolean> {
  if (!row?.date || typeof row.id !== 'string') return false;
  const saved = await loadCachedRoster(gymId, row.date).catch(() => null);
  if (!saved) return false;
  const i = saved.data.rows.findIndex((r) => r.id === row.id);
  if (i < 0) return false;
  const rows = [...saved.data.rows.slice(0, i), row, ...saved.data.rows.slice(i + 1)];
  await saveRoster(gymId, { ...saved.data, rows }, { appVersion: opts.appVersion, origin: 'local', now: saved.savedAt ?? 0 });
  return true;
}

/** The best saved copy of `date`: the newest valid envelope (IndexedDB or mirror), else an old-format copy. */
export async function loadCachedRoster(gymId: string, date: string): Promise<CachedRoster | null> {
  const found: CachedRoster[] = [];
  try {
    const e = await idbGet<unknown>(envelopeKey(gymId, date));
    if (validEnvelope(e, gymId, date)) found.push({ data: e.data, savedAt: e.savedAt, origin: e.origin, from: 'idb' });
  } catch {
    /* IndexedDB unavailable */
  }
  try {
    const t = ls()?.getItem(mirrorKey(gymId, date));
    const e = t ? (JSON.parse(t) as unknown) : null;
    if (validEnvelope(e, gymId, date)) found.push({ data: e.data, savedAt: e.savedAt, origin: e.origin, from: 'localStorage' });
  } catch {
    /* corrupt mirror */
  }
  if (found.length) return found.sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))[0];
  try {
    const old = await idbGet<unknown>(legacyKey(gymId, date));
    if (isShowableRoster(old, date)) return { data: old, savedAt: null, origin: 'legacy', from: 'legacy' };
  } catch {
    /* ignore */
  }
  return null;
}

/** Drop saved rosters for dates more than KEEP_DATES days away from `today` (both directions). */
export async function pruneRosterCache(gymId: string, today: string): Promise<number> {
  let removed = 0;
  try {
    const t0 = Date.parse(`${today}T00:00:00Z`);
    const all = await idbKeys();
    for (const k of all) {
      if (typeof k !== 'string' || !k.startsWith(`cache:${gymId}:roster:`)) continue;
      const m = /(\d{4}-\d{2}-\d{2})$/.exec(k);
      if (!m) continue;
      const days = Math.abs(Date.parse(`${m[1]}T00:00:00Z`) - t0) / 86_400_000;
      if (days > KEEP_DATES) {
        await idbDel(k).catch(() => undefined);
        removed++;
      }
    }
  } catch {
    /* ignore */
  }
  return removed;
}

/**
 * The 17 Nov / v1.7.4 lesson: never SILENTLY replace a roster that had students with an empty one. A server answer with
 * no classes and no rows, for a date whose saved copy had rows, is treated as suspicious: the saved copy stays on screen
 * with a banner, and the app keeps retrying.
 */
export function isSuspiciousEmpty(fresh: RosterResponse, saved: CachedRoster | null): boolean {
  return !!saved && fresh.rows.length === 0 && fresh.classes.length === 0 && saved.data.rows.length > 0;
}

/** "4:37 PM", "Mon 4:37 PM" (other day), "just now" — studio time, for the stale banner. */
export function describeSavedAt(savedAt: number | null, now: number, timeZone: string): string {
  if (savedAt == null) return 'an earlier visit';
  const mins = Math.round((now - savedAt) / 60_000);
  if (mins < 1) return 'just now';
  const day = (ms: number) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
  const time = new Date(savedAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
  if (day(savedAt) === day(now)) return mins < 60 ? `${mins} min ago (${time})` : time;
  const wd = new Date(savedAt).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone });
  return `${wd}, ${time}`;
}
