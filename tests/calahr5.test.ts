/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { isJunkLeadName, isStalePipelineRow } from '../src/state/office';
import { displayName } from '../src/domain/roles';
import { readFileSync } from 'node:fs';
import { draftFor, cadenceOf } from '../src/domain/pipeline';
import { demoOffice } from '../src/api/mock/officeFixtures';
import type { OfficeItem } from '../src/api/contract';

describe('CALAHR round 5 (v1.14.54)', () => {
  it('hides cleanup-tagged and placeholder leads', () => {
    for (const n of ['Kai Merged Into recAbc123', 'Ready For Deletion - Sam', 'DEPRECATED Lee', 'Suggested For Deletion', 'Lead (no name)', 'Jane unknown_last_name_77', 'Fb Mi', 'Test Kid', 'This is a duplicate of x']) {
      expect(isJunkLeadName(n), n).toBe(true);
    }
  });
  it('keeps real people, including single-word names and Guy', () => {
    for (const n of ['Lynch', 'Holmes', 'Willows', 'Guy', 'Owen Field-Clover', 'Mia Testa']) {
      expect(isJunkLeadName(n), n).toBe(false);
    }
  });
  it('pipeline stale split: >60 days overdue or >60 days out', () => {
    const t = '2026-11-23';
    expect(isStalePipelineRow({ cadence: { due: '2026-09-01' } }, t)).toBe(true);
    expect(isStalePipelineRow({ cadence: { due: '2027-03-01' } }, t)).toBe(true);
    expect(isStalePipelineRow({ cadence: { due: '2026-11-01' } }, t)).toBe(false);
    expect(isStalePipelineRow({ cadence: { due: '2026-12-20' } }, t)).toBe(false);
    expect(isStalePipelineRow({ cadence: { due: null } }, t)).toBe(false);
  });
  it('all-caps student names show in title case on the roster', () => {
    expect(displayName('OWEN FIELD-CLOVER', 'student')).toBe('Owen Field-Clover');
  });
  it('PINs page wording', () => {
    const src = readFileSync('src/ui/AdminPins.tsx', 'utf8');
    expect(src).toContain('Head coach only.');
    expect(src).toContain('Admin PIN again'); // v1.14.66: "Admin" everywhere on screen
    expect(src).not.toContain('Head coach / admin only');
  });
  it('walk-in results and class filter', () => {
    expect(readFileSync('src/ui/StudentPicker.tsx', 'utf8')).toContain('displayPersonName(s.name)');
    expect(readFileSync('src/admin/StudentDirectory.tsx', 'utf8')).toMatch(/deprecated/i);
  });
  it('placeholder "Child of X" reads "your child" in suggested replies', () => {
    const T = '2026-11-18';
    const it0 = { ...demoOffice(T).items[0], id: 'recY', name: 'Child of Leah Stonebridge', firstName: 'Child', inquiryDate: T, trialDate: null, trialing: false, lastActionOn: null, actionNeededBy: null } as OfficeItem;
    const t = draftFor(it0, cadenceOf(it0, T), 'Leah Stonebridge');
    expect(t).not.toMatch(/Child of/);
    expect(t).toMatch(/your child/);
  });
});
