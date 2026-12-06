// Platform phase 2: scheduled nightly backup (OFF unless MIMA_NIGHTLY_BACKUP=1). See server/backup.mjs and
//. Runs at 13:30 UTC = 3:30 AM HST, after the day's classes and automations.
import { getStore } from '@netlify/blobs';
import { PROFILES } from '../../server/config.mjs';
import { BACKUP_STORE, backupEnabled, createBackupReader, runBackup } from '../../server/backup.mjs';

function envObject() {
  try {
    // eslint-disable-next-line no-undef
    if (typeof Netlify !== 'undefined' && Netlify.env && Netlify.env.toObject) return { ...process.env, ...Netlify.env.toObject() };
  } catch {
    /* fall through */
  }
  return { ...process.env };
}

export default async function nightlyBackup() {
  const env = envObject();
  if (!backupEnabled(env)) {
    console.log('[mima-backup] off (MIMA_NIGHTLY_BACKUP=0 or MIMA_FLAG_DEFAULTS=0)');
    return new Response(null, { status: 204 });
  }
  try {
    // Same base selection as the API (loadSecureConfig): profile + pinned base, LIVE refused on the test profile.
    const profile = env.AIRTABLE_PROFILE || 'production';
    if (!PROFILES[profile]) throw new Error('unknown_profile');
    const pat = String(env.AIRTABLE_PAT || '').trim();
    if (!pat) throw new Error('no_pat');
    const readTable = createBackupReader({ baseId: env.AIRTABLE_BASE_ID || PROFILES[profile].baseId, profile, pat });
    const blobs = getStore({ name: BACKUP_STORE, consistency: 'strong' });
    await runBackup({ readTable, blobs, profile, log: (s) => console.log(`[mima-backup] ${s}`) });
  } catch (e) {
    // GuardError / Airtable status only; never the token.
    console.log(`[mima-backup] FAILED: ${e && e.name === 'GuardError' ? e.message : (e && e.message) || 'error'}`);
  }
  return new Response(null, { status: 204 });
}

export const config = { schedule: '30 13 * * *' };
