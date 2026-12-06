// Platform: the server-side half of a studio's config. Airtable base, table and field IDs never
// go to the iPad (scripts/check-prod-bundle.mjs fails the build if they do), so they live here. This module COMPOSES
// the constants the server already uses (config.mjs, mapping.mjs, secure.mjs, reviewers.mjs) into one per-studio map
// instead of copying them, so MiMA's behavior can't drift. A second studio adds an entry to STUDIO_DATA with its own
// IDs;. (Moving the request handlers to read from this map is phase 2.)
import { LIVE_BASE_ID, PROFILES } from './config.mjs';
import {
  CLASSES_TABLE,
  CLS,
  ENR,
  ENROLLMENTS_TABLE,
  F,
  GUARDIANS_TABLE,
  HIST,
  HISTORICAL_TABLE,
  NEVER_WRITE,
  SF,
  STU,
  STUDENTS_TABLE,
  WRITE_FIELDS,
} from './mapping.mjs';
import { DEFAULT_REVIEWERS, TEAM_SIGNATURE } from './reviewers.mjs';
import { STUDIO_VOICES } from './voice.mjs';

export const PINNED_ATTENDANCE_TABLE = 'tblDemoBtlcYXsjdg'; // Current_Attendances (same as secure.mjs PINNED_TABLE)

export const STUDIO_DATA = Object.freeze({
  mima: Object.freeze({
    studioId: 'mima',
    name: 'Mindful Martial Arts',
    timezone: 'Pacific/Honolulu',
    backend: 'airtable',
    airtable: Object.freeze({
      liveBaseId: LIVE_BASE_ID,
      profiles: PROFILES,
      tables: Object.freeze({
        attendance: PINNED_ATTENDANCE_TABLE,
        students: STUDENTS_TABLE,
        classes: CLASSES_TABLE,
        enrollments: ENROLLMENTS_TABLE,
        guardians: GUARDIANS_TABLE,
        historical: HISTORICAL_TABLE,
      }),
      fields: Object.freeze({ attendance: F, students: SF, studentRollups: STU, classes: CLS, enrollments: ENR, historical: HIST }),
      writeFields: WRITE_FIELDS,
      neverWrite: NEVER_WRITE,
    }),
    voice: Object.freeze({ ...STUDIO_VOICES.mima, reviewedTeamSignature: TEAM_SIGNATURE }),
    reviewers: DEFAULT_REVIEWERS,
  }),
});

export function studioData(id = 'mima') {
  const s = STUDIO_DATA[id];
  if (!s) throw new Error(`Unknown studio ${id}`);
  return s;
}

/** Problems with a studio's server map (empty = OK). */
export function validateStudioData(s) {
  const p = [];
  const isId = (prefix, v) => new RegExp(`^${prefix}[A-Za-z0-9]{14}$`).test(String(v));
  for (const [name, prof] of Object.entries(s.airtable.profiles)) if (!isId('app', prof.baseId)) p.push(`profile ${name}: bad base id`);
  for (const [name, id] of Object.entries(s.airtable.tables)) if (!isId('tbl', id)) p.push(`table ${name}: bad id`);
  for (const [group, map] of Object.entries(s.airtable.fields))
    for (const [k, id] of Object.entries(map)) if (!isId('fld', id)) p.push(`field ${group}.${k}: bad id`);
  if (!s.airtable.neverWrite.length) p.push('neverWrite must list attendance_code');
  return p;
}
