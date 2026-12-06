// v1.9.5 (Gabe, Nov 18 2026): Office "Today" home for Renee. The home screen only re-uses existing READ routes and
// existing safe actions; this file is just the flag. TEST: on unless MIMA_OFFICE_TODAY=0. Production: only with =1.
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
import { flagOn } from './flagDefaults.mjs';
export function officeTodayEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_OFFICE_TODAY', profile !== 'production');
}

// v1.9.7: Office "Print / export" (a day sheet to print, and CSV downloads of what Office already loaded). No new
// routes: it only re-uses data on the iPad. TEST: on unless MIMA_OFFICE_PRINT=0. Production: only with =1.
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function officePrintEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_OFFICE_PRINT', profile !== 'production');
}

// v1.9.8: Office "Class sign-in sheets" (paper backup attendance sheets from the roster already on the iPad). No new
// routes. TEST: on unless MIMA_OFFICE_SIGNIN=0. Production: only with =1.
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function officeSigninEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_OFFICE_SIGNIN', profile !== 'production');
}

// v1.9.9: Office "Belt review sheets" (per-class print sheet of belt, time training and last-60-day attendance, so coaches can
// pick who to look at for the next belt). Built from the roster already on the iPad; no new routes. TEST: on unless
// MIMA_OFFICE_BELTS=0. Production: only with =1.
// v1.14.18 (Gabe t387u): ON by default on TEST and LIVE; =0 turns it off; MIMA_FLAG_DEFAULTS=0 = old default (server/flagDefaults.mjs).
export function officeBeltsEnabled(env = {}, profile = 'test') {
  return flagOn(env, 'MIMA_OFFICE_BELTS', profile !== 'production');
}
