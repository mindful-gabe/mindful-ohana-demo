// Gabe 30 Nov 2026 (relayed by DSB): active students / members are identified ONLY by Students."enrolled?"
// (fldDemohdbCjvlnYN = "yes"), never by the "active student" type tag. Pickers, the placeholder match pool,
// Office / Do Today and Retention must agree. Everything is mocked (no Airtable).
/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { OfficeItem } from '../src/api/contract';
import { classifyDoTodayAudience } from '../src/domain/doToday';
// @ts-expect-error plain .mjs server module
import { ACTIVE_TYPES, DEFAULT_PICKER_SEARCH_EXTRA, DEFAULT_PICKER_TYPES, ENROLLED_FIELD, ENROLLED_FORMULA, SF, isEnrolledStudent, isEnrolledValue, studentSearchFormula, studentToPick } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs server module
import { RET_STU, RET_STUDENTS_FORMULA, retentionStudentOf } from '../server/retention.mjs';
// @ts-expect-error plain .mjs server module
import { OFFICE_STU, officeItemOf } from '../server/office.mjs';
// @ts-expect-error plain .mjs server module
import { loadSecureConfig, hashPin } from '../server/secure.mjs';
// @ts-expect-error plain .mjs server module
import { createAirtableClient } from '../server/airtable.mjs';
// @ts-expect-error plain .mjs server module
import { walkInStudentOf } from '../server/walkins.mjs';

const TYPE = 'fldDemoOpchgloHXk';
const NAME = 'fldDemoanOklPBrtX';
type Case = { label: string; enrolled: string | undefined; types: string[]; member: boolean };
const CASES: Case[] = [
  { label: 'tagged "active student" but NOT enrolled', enrolled: 'no', types: ['active student'], member: false },
  { label: 'tagged, enrolled? blank (Airtable leaves it out)', enrolled: undefined, types: ['Active Student'], member: false },
  { label: 'enrolled but untagged', enrolled: 'yes', types: [], member: true },
  { label: 'enrolled and tagged', enrolled: 'yes', types: ['active student'], member: true },
  { label: 'neither', enrolled: 'no', types: [], member: false },
  { label: 'drop-in tag, not enrolled', enrolled: 'no', types: ['drop-in student'], member: false },
  { label: 'changing_class_schedule tag, not enrolled', enrolled: 'no', types: ['changing_class_schedule'], member: false },
];
const fieldsOf = (c: Case) => ({ [NAME]: 'Kai Test', [TYPE]: c.types, ...(c.enrolled === undefined ? {} : { [ENROLLED_FIELD]: c.enrolled }) });

describe('members = enrolled? alone (Gabe 30 Nov)', () => {
  it('one shared field id, used by the picker, Office and Retention', () => {
    expect(ENROLLED_FIELD).toBe('fldDemohdbCjvlnYN');
    expect(SF.enrolled).toBe(ENROLLED_FIELD);
    expect(RET_STU.enrolled).toBe(ENROLLED_FIELD);
    expect(OFFICE_STU.enrolled).toBe(ENROLLED_FIELD);
    expect(RET_STUDENTS_FORMULA).toBe(ENROLLED_FORMULA);
    expect(ENROLLED_FORMULA).toBe('{enrolled?}&"" = "yes"');
  });

  it('isEnrolledValue: only "yes"', () => {
    for (const v of ['yes', 'Yes', ' YES ', ['yes']]) expect(isEnrolledValue(v), String(v)).toBe(true);
    for (const v of ['no', '', null, undefined, 'yes please', ['yes', 'no'], 1, true]) expect(isEnrolledValue(v), String(v)).toBe(false);
  });

  it.each(CASES)('$label: picker active, Office enrolled, Retention active and Do Today agree', (c) => {
    const rec = { id: 'recDemoTEgbUiHwBO', fields: fieldsOf(c) };
    expect(isEnrolledStudent(rec.fields)).toBe(c.member);
    expect(studentToPick(rec).active).toBe(c.member);
    expect(retentionStudentOf(rec).active).toBe(c.member);
    const office = officeItemOf(rec, '2026-11-30');
    expect(office.enrolled).toBe(c.member);
    expect(classifyDoTodayAudience(office as OfficeItem)).toBe(c.member ? 'members' : null);
    expect(walkInStudentOf(rec).enrolled).toBe(c.member); // review F3: walk-ins use the shared check too
  });

  it('Do Today: a tagged but unenrolled prospect is still a prospect (prospect logic unchanged), never a member', () => {
    const rec = { id: 'recDemojuZRVGJyxM', fields: { [NAME]: 'Lani Test', [TYPE]: ['active student', 'active prospect'], [ENROLLED_FIELD]: 'no' } };
    const office = officeItemOf(rec, '2026-11-30') as OfficeItem;
    expect(office.prospect).toBe(true);
    expect(classifyDoTodayAudience(office)).toBe('prospects');
    const trial = officeItemOf({ id: 'recDemopuzESbOfpx', fields: { [NAME]: 'Noa Test', [TYPE]: ['active student'], [ENROLLED_FIELD]: 'no', [OFFICE_STU.trialDate]: '2026-11-20' } }, '2026-11-30') as OfficeItem;
    expect(classifyDoTodayAudience(trial)).toBe('prospects');
  });

  it('parent participants and staff/advisors stay findable and active in the picker (not students; v1.14.60)', () => {
    for (const t of ['Parent Participant', 'staff/advisor']) {
      expect(studentToPick({ id: 'recDemoJetlqGsRsm', fields: { [NAME]: 'Auntie Mary', [TYPE]: [t] } }).active).toBe(true);
    }
  });

  it('default "Active students" picker search: enrolled?, drop-ins / changing schedule (findable, NOT active), parent, staff; never "active student"', () => {
    const f = studentSearchFormula('kai', {});
    expect(f).toContain(ENROLLED_FORMULA);
    expect(f).not.toContain('active student');
    for (const t of ['drop-in student', 'changing_class_schedule', 'parent', 'staff/advisor']) expect(f).toContain(`FIND("${t}"`);
    expect(DEFAULT_PICKER_TYPES).toEqual(['parent', 'staff/advisor']);
    expect(DEFAULT_PICKER_SEARCH_EXTRA).toEqual(['drop-in student', 'changing_class_schedule']);
    // review F1: findable but not active -> shown "not active", attendance type defaults to Drop In
    for (const t of DEFAULT_PICKER_SEARCH_EXTRA) expect(studentToPick({ id: 'recDemodijtQjQEYD', fields: { [NAME]: 'Drop Kid', [TYPE]: [t] } }).active, t).toBe(false);
    // All students: no enrolled / type filter at all
    const all = studentSearchFormula('kai', { all: true });
    expect(all).not.toContain('enrolled?');
    expect(all).not.toContain('type_student_or_prospect');
  });

  it('placeholder match pool: enrolled? OR prospect/drop-in types, never the "active student" tag', async () => {
    expect(ACTIVE_TYPES).not.toContain('active student');
    const cfg = loadSecureConfig({
      AIRTABLE_PAT: 'patFAKEunitTest001.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48),
      MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test',
    });
    const formulas: string[] = [];
    const fetchImpl = async (url: string | URL) => {
      const u = new URL(String(url));
      formulas.push(u.searchParams.get('filterByFormula') ?? '');
      return new Response(JSON.stringify({ records: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const client = createAirtableClient(cfg, { fetchImpl, limiter: (fn: () => unknown) => Promise.resolve().then(fn) });
    await client.listStudentsForMatch();
    expect(formulas).toHaveLength(1);
    expect(formulas[0]).toContain(ENROLLED_FORMULA);
    expect(formulas[0]).not.toContain('"active student"');
    expect(formulas[0]).toContain('active prospect');
  });
});
