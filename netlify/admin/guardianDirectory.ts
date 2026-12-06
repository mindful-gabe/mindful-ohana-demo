// @ts-expect-error existing server module is plain JavaScript
import { GUARDIAN_LINKS, NEW_GUARDIAN, SF, isRecId, linkIds } from '../../server/mapping.mjs';
import type { GuardianSearchResult } from '../../src/admin/directoryTypes';

type DirectoryRecord = { id: string; fields?: Record<string, unknown> };
type DirectoryPage = { complete: boolean; records: DirectoryRecord[] };
type ReadDirectory = {
  readGuardians: (fields: string[]) => Promise<DirectoryPage>;
  readStudents: (fields: string[]) => Promise<DirectoryPage>;
  readContacts: (ids: string[], fields: string[]) => Promise<DirectoryRecord[]>;
};

const PAGE_SIZE = 25;
const guardianNameFields = [NEW_GUARDIAN.first, NEW_GUARDIAN.last];
const studentNameFields = [SF.name, SF.first, SF.last];

const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const fullName = (first: unknown, last: unknown) => [text(first), text(last)].filter(Boolean).join(' ');
const searchKey = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const linkList = (value: unknown): string[] => linkIds(value).filter(isRecId);

export function guardianSearchParams(query: URLSearchParams) {
  const name = query.get('name')?.trim().replace(/\s+/g, ' ') ?? '';
  const pageValue = query.get('page') ?? '1';
  if (query.getAll('name').length !== 1 || query.getAll('page').length > 1 ||
      [...query.keys()].some((key) => key !== 'name' && key !== 'page') ||
      name.length < 2 || name.length > 80 || !/\p{L}/u.test(name) || /[\p{Cc}]/u.test(name) ||
      !/^[1-9]\d{0,2}$/.test(pageValue)) return null;
  return { name, page: Number(pageValue) };
}

export async function searchGuardians({ readGuardians, readStudents, readContacts }: ReadDirectory,
  { name, page }: { name: string; page: number }): Promise<GuardianSearchResult> {
  // Index names and links first. Only fetch contact fields for the requested page.
  const [guardians, students] = await Promise.all([
    readGuardians([...guardianNameFields, NEW_GUARDIAN.students]),
    readStudents([...studentNameFields, ...GUARDIAN_LINKS]),
  ]);
  if (!guardians.complete || !students.complete) throw new Error('Incomplete contact directory');

  const studentNames = new Map<string, string>();
  const studentIdsByGuardian = new Map<string, Set<string>>();
  for (const { id, fields = {} } of students.records) {
    if (!isRecId(id)) continue;
    studentNames.set(id, text(fields[SF.name]) || fullName(fields[SF.first], fields[SF.last]) || 'Unnamed student');
    for (const key of GUARDIAN_LINKS) {
      for (const guardianId of linkList(fields[key])) {
        const ids = studentIdsByGuardian.get(guardianId) ?? new Set<string>();
        ids.add(id);
        studentIdsByGuardian.set(guardianId, ids);
      }
    }
  }

  const terms = searchKey(name).split(' ');
  const matches = (value: string) => {
    const key = searchKey(value);
    return terms.every((term) => key.includes(term));
  };
  const results = guardians.records.flatMap(({ id, fields = {} }) => {
    if (!isRecId(id)) return [];
    const name = fullName(fields[NEW_GUARDIAN.first], fields[NEW_GUARDIAN.last]) || 'Unnamed guardian';
    const linkedIds = new Set([...linkList(fields[NEW_GUARDIAN.students]), ...(studentIdsByGuardian.get(id) ?? [])]);
    const linked = [...linkedIds].map((studentId) => studentNames.get(studentId) ?? 'Unnamed student');
    if (!matches(name) && !linked.some(matches)) return [];
    return [{ id, name, students: linked.sort((a, b) => a.localeCompare(b)) }];
  }).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));

  const offset = (page - 1) * PAGE_SIZE;
  const selected = results.slice(offset, offset + PAGE_SIZE);
  const details = selected.length ? await readContacts(selected.map(({ id }) => id), [NEW_GUARDIAN.phone, NEW_GUARDIAN.email]) : [];
  const fieldsById = new Map(details.map(({ id, fields }) => [id, fields]));
  return {
    contacts: selected.map((entry) => {
      const fields = fieldsById.get(entry.id) ?? {};
      return { ...entry, phone: text(fields[NEW_GUARDIAN.phone]) || null, email: text(fields[NEW_GUARDIAN.email]) || null };
    }),
    total: results.length,
    pageSize: PAGE_SIZE,
  };
}
