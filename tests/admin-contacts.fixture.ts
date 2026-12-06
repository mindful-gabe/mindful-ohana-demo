// Fictional records only. No production data or sessions.
// @ts-expect-error existing server module is plain JavaScript
import { CLS, ENR, GUARDIAN_FIELDS, GUARDIAN_LINKS, NEW_GUARDIAN, SF } from '../server/mapping.mjs';
import { buildContactsDirectory } from '../netlify/admin/contactsDirectory';
type FixtureRecord = { id: string; fields: Record<string, unknown> };
export const contactId = (letter: string) => 'rec' + letter.repeat(14);
export function contactsInput() {
  const student = (letter: string, name: string, guardian: string | null): FixtureRecord => ({ id: contactId(letter), fields: {
    [SF.name]: name, ...(guardian ? { [GUARDIAN_LINKS[0]]: [contactId(guardian)] } : {}),
    [GUARDIAN_FIELDS[0].relationship]: ['Parent'],
  } });
  const enrollment = (letter: string, student: string, cls: string, status = 'Enrolled!'): FixtureRecord => ({ id: contactId(letter), fields: {
    fldDemoTYEQJkdOCx: [contactId(student)], [ENR.classLink]: [contactId(cls)], [ENR.status]: status, [ENR.firstDay]: '2026-01-01',
  } });
  const guardian = (letter: string, phone: string, email: string): FixtureRecord => ({ id: contactId(letter), fields: {
    [NEW_GUARDIAN.first]: 'Fixture', [NEW_GUARDIAN.last]: `Guardian ${letter}`, [NEW_GUARDIAN.phone]: phone, [NEW_GUARDIAN.email]: email,
  } });
  return {
    today: '2026-11-22',
    classes: [
      { id: contactId('m'), fields: { [CLS.name]: 'ID_01 - Mon 4pm - Fixture Monday', [CLS.day]: 'Monday', [CLS.active]: 'Active: Current' } },
      { id: contactId('t'), fields: { [CLS.name]: 'ID_04 - Tue 3:10pm - Fixture Tuesday', [CLS.day]: 'Tuesday', [CLS.active]: 'Active: Current' } },
    ],
    students: [student('a', 'Sample Alpha', 'g'), student('b', 'Sample Bravo', 'h'), student('c', 'Sample Charlie', null),
      student('d', 'Sample Sibling', 'g'), student('f', 'Sample Trial', 'j')],
    guardians: [guardian('g', '808-555-0101', 'alpha@example.com'), guardian('h', '+1 (808) 555-0101', ''), guardian('j', '', 'trial@example.com')],
    enrollments: [enrollment('A', 'a', 'm'), enrollment('B', 'a', 't'), enrollment('C', 'b', 't', 'Enrolled! - Cancelling Soon'),
      enrollment('D', 'c', 'm', 'Enrolled! - Switching Soon'), enrollment('E', 'd', 'm'), enrollment('F', 'f', 't', 'Onboarding/Trial')],
    staff: [{ id: 'fixture-coach', name: 'Fixture Coach', role: 'Coach' }],
  };
}
export const contactsReport = (includeTrials = false) => buildContactsDirectory({ ...contactsInput(), includeTrials });
