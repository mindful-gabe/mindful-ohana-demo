// v1.14.43 (CALAHR 23 Nov H): walk-in / Add student search order and when "Create new student" shows.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { CREATE_NEW_MIN_LETTERS, rankByNamePrefix } from '../src/domain/searchRank';

describe('H: first-name prefix first', () => {
  it('first-name prefix, then any word, then the rest; stable inside each group', () => {
    const names = ['Jamie Mitchell', 'Milo Hallow', 'Ami Lee', 'Mira Thistle', 'Kai Mi-Sun'];
    expect(rankByNamePrefix(names, 'mi', (n) => n)).toEqual(['Milo Hallow', 'Mira Thistle', 'Jamie Mitchell', 'Kai Mi-Sun', 'Ami Lee']);
    expect(rankByNamePrefix(names, '  ', (n) => n)).toEqual(names);
  });
  it('"Create new student" needs 3 or more letters in both dialogs', () => {
    expect(CREATE_NEW_MIN_LETTERS).toBe(3);
    expect(readFileSync('src/ui/StudentPicker.tsx', 'utf8')).toMatch(/p\.q\.trim\(\)\.length >= CREATE_NEW_MIN_LETTERS/);
    expect(readFileSync('src/ui/AddStudentSheet.tsx', 'utf8')).toMatch(/q\.trim\(\)\.length >= CREATE_NEW_MIN_LETTERS/);
  });
});
