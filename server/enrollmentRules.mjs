// P2: canonical enrollment write choices. Existing Airtable options only; never typecast.
import { PROFILES } from './config.mjs';
import { ENR } from './mapping.mjs';
export const ENROLL_FIELDS = Object.freeze({
  student: 'fldDemoTYEQJkdOCx', classLink: ENR.classLink, status: ENR.status,
  firstDay: ENR.firstDay, lastDay: ENR.lastDay,
  pauseStart: 'fldDemotrdkuiZBlE', pauseEnd: 'fldDemoZTTxioMuvD',
  defaultDetail: 'fldDemoObdSmDCnBt',
});
export { ENROLL_STATUS, ENROLL_ALLOWED_STATUSES, ENROLL_RESTORE_STATUSES, countsEnrollmentSpot, enrollmentFullness, validEnrollmentDate } from '../src/shared/enrollmentRules.mjs';
import { isEnrollmentWriteBody as validateBody } from '../src/shared/enrollmentRules.mjs';
export function enrollmentWritesEnabled(env = {}, profile = 'test', baseId = PROFILES.test.baseId) {
  if (profile !== 'test' || baseId !== PROFILES.test.baseId) return false;
  const value = String(env.MIMA_ENROLL_WRITES ?? '').trim();
  if (/^(0|off|false)$/i.test(value)) return false;
  if (/^(1|on|true)$/i.test(value)) return true;
  return !/^(0|off|false)$/i.test(String(env.MIMA_FLAG_DEFAULTS ?? '').trim());
}
export function enrollmentWriteScope(cfg) {
  return cfg.enrollWrites === true && cfg.profile === 'test' && cfg.baseId === PROFILES.test.baseId;
}
export function isEnrollmentWriteBody(body, options) {
  return validateBody(body, options, ENROLL_FIELDS);
}
