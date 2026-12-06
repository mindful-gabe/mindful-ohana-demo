// Platform phase 2: nightly read-only backup of the core Airtable tables to Netlify Blobs (DESIGN + CODE, OFF).
//
// Runs only when MIMA_NIGHTLY_BACKUP=1 (default 0 = the scheduled function wakes, logs "off" and exits).
// - READ ONLY: this module can only issue GET requests (the method is hard-coded), only to the base pinned to the
//   profile (assertBaseForProfile, checked on every request) and only to the five tables in BACKUP_TABLES.
// - Writes ONE gzipped JSON snapshot per HST day to the Blobs store "mima-backups" (key snapshots/YYYY-MM-DD.json.gz)
//   and removes snapshots older than 30 days FROM THAT BLOB STORE ONLY. Nothing in Airtable is created, changed or
//   deleted (nothing is written to Airtable at all, so no protected field can ever be touched).
// - Logs counts and sizes only, never the token or record contents.
import { flagOn } from './flagDefaults.mjs';
import zlib from 'node:zlib';
import { assertBaseForProfile } from './config.mjs';

export const BACKUP_TABLES = Object.freeze([
  Object.freeze({ name: 'Students', id: 'tblDemoYbCKcAQWGf' }),
  Object.freeze({ name: 'Enrollments', id: 'tblDemouxUHCNlnbX' }),
  Object.freeze({ name: 'Current_Attendances', id: 'tblDemoBtlcYXsjdg' }),
  Object.freeze({ name: 'Guardians', id: 'tblDemoYzEzPfdHry' }),
  Object.freeze({ name: 'Billing_Memberships', id: 'tblDemojwblTISjAy' }),
]);
export const BACKUP_STORE = 'mima-backups';
export const BACKUP_PREFIX = 'snapshots/';
export const KEEP_DAYS = 30;
export const BACKUP_SCHEMA = 1;
/** Safety cap per table (100 records per page). Current_Attendances is the largest; the cap is logged if hit. */
export const MAX_PAGES = 400;
const GAP_MS = 250; // 4 requests/second, under Airtable's 5/s per base

// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function backupEnabled(env) {
  return flagOn(env, 'MIMA_NIGHTLY_BACKUP', false);
}

export const hstDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Pacific/Honolulu' }).format(new Date(ms));
export const snapshotKey = (day) => `${BACKUP_PREFIX}${day}.json.gz`;

/** GET-only reader for one table (all fields, by field id, every page). */
export function createBackupReader({ baseId, profile, pat, fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  const allowed = new Set(BACKUP_TABLES.map((t) => t.id));
  return async function readTable(tableId) {
    if (!allowed.has(tableId)) throw new Error('table_not_in_backup_list');
    const records = [];
    let offset;
    let pages = 0;
    do {
      const base = assertBaseForProfile(baseId, profile); // re-checked before every request
      const qs = new URLSearchParams({ pageSize: '100', returnFieldsByFieldId: 'true' });
      if (offset) qs.set('offset', offset);
      const res = await fetchImpl(`https://api.airtable.com/v0/${base}/${tableId}?${qs}`, {
        method: 'GET',
        headers: { Authorization: `Bearer ${pat}` },
      });
      if (!res.ok) {
        const err = new Error(`airtable_${res.status}`);
        err.status = res.status;
        throw err;
      }
      const page = await res.json();
      records.push(...(page.records || []));
      offset = page.offset;
      pages++;
      if (offset) await sleep(GAP_MS);
    } while (offset && pages < MAX_PAGES);
    return { records, complete: !offset, pages };
  };
}

/**
 * One backup run. `blobs` = a Netlify Blobs store ({ set, list, delete }). Returns a summary (counts only).
 * A table that fails (e.g. Billing_Memberships missing in the TEST base) is recorded in the snapshot and the run goes on.
 */
export async function runBackup({ readTable, blobs, now = Date.now(), profile, log = () => {} }) {
  const day = hstDay(now);
  const tables = {};
  const summary = { day, profile, tables: {}, bytes: 0, removed: [] };
  for (const t of BACKUP_TABLES) {
    try {
      const r = await readTable(t.id);
      tables[t.name] = { id: t.id, complete: r.complete, count: r.records.length, records: r.records };
      summary.tables[t.name] = { count: r.records.length, complete: r.complete };
    } catch (e) {
      tables[t.name] = { id: t.id, error: String(e?.message || 'error').slice(0, 60) };
      summary.tables[t.name] = { error: tables[t.name].error };
    }
  }
  const snapshot = { schema: BACKUP_SCHEMA, studio: 'mima', profile, takenAt: new Date(now).toISOString(), day, tables };
  const gz = zlib.gzipSync(Buffer.from(JSON.stringify(snapshot)), { level: 9 });
  summary.bytes = gz.length;
  await blobs.set(snapshotKey(day), gz, { metadata: { takenAt: snapshot.takenAt, profile, schema: BACKUP_SCHEMA } });
  // Retention: keep KEEP_DAYS days of snapshots in this blob store.
  const cutoff = hstDay(now - KEEP_DAYS * 86_400_000);
  const listed = await blobs.list({ prefix: BACKUP_PREFIX });
  for (const b of listed.blobs || []) {
    const m = /(\d{4}-\d{2}-\d{2})\.json\.gz$/.exec(b.key);
    if (m && m[1] < cutoff) {
      await blobs.delete(b.key);
      summary.removed.push(m[1]);
    }
  }
  log(`backup ${day} ${profile}: ${Object.entries(summary.tables).map(([n, v]) => `${n}=${v.error ? 'ERR:' + v.error : v.count}`).join(' ')} ${gz.length}B removed=${summary.removed.length}`);
  return summary;
}

/** Read a snapshot back (for restore scripts and tests). */
export function readSnapshot(buf) {
  return JSON.parse(zlib.gunzipSync(Buffer.from(buf)).toString('utf8'));
}
