import { describe, expect, it, vi } from 'vitest';
import { practicePromotionBoard } from '../src/state/promotionPractice';
import { cleanPromotionBoard, groupedDue, lastClassBoard, promotionUndoRecent, PROMOTION_CONFIRM_COPY, PROMOTION_UNDO_RULE } from '../src/domain/promotionsExperience';
import { PLACEHOLDER_STUDENT_ID } from '../src/domain/placeholder';
import { UNDO_MS } from '../src/domain/promotions';
// @ts-expect-error plain server module
import { promoPracticeEnabled, promotionExperienceBoard, promotionUndoAccess } from '../server/promotions.mjs';

const TODAY = '2026-11-22';
const NOW = Date.parse('2026-11-23T10:30:00Z');
const board = () => practicePromotionBoard(TODAY);

describe('Job M rollout and safe board filtering', () => {
  it.each([
    [{}, false], [{ AIRTABLE_PROFILE: 'test' }, true], [{ AIRTABLE_PROFILE: 'production' }, false],
    [{ AIRTABLE_PROFILE: 'test', MIMA_PROMO_PRACTICE: '0' }, false],
    [{ AIRTABLE_PROFILE: 'production', MIMA_PROMO_PRACTICE: '1' }, true],
    [{ AIRTABLE_PROFILE: 'test', MIMA_PROMO_PRACTICE: 'unexpected', MIMA_FLAG_DEFAULTS: '0' }, true],
    [{ AIRTABLE_PROFILE: 'production', MIMA_FLAG_DEFAULTS: '1' }, false],
  ])('explicit values win and unset defaults only to the TEST profile: %j', (env, expected) => {
    expect(promoPracticeEnabled(env)).toBe(expected);
  });
  it('OFF returns the identical original response, with no new behavior or filtering', () => {
    const b = board();
    expect(promotionExperienceBoard(b, { AIRTABLE_PROFILE: 'test', MIMA_PROMO_PRACTICE: '0' }, true)).toBe(b);
  });
  it('removes the known booking ID, blank/placeholder names and placeholder details everywhere', () => {
    const b = board();
    const real = b.rows[0];
    for (const [id, name] of [[PLACEHOLDER_STUDENT_ID, 'Booking'], ['blank', ''], ['nameless', 'Student'], ['placeholder', 'Ω.PLACEHOLDER STUDENT']]) {
      b.people[id] = { ...b.people[real.studentId], id, name };
      b.due.push(id);
      b.rows.push({ ...real, rowId: id, studentId: id, name });
      b.pastSotm.push({ id, studentId: id, name, date: TODAY });
    }
    b.rows.push({ ...real, rowId: 'detail-placeholder', detail: 'Placeholder booking' });
    b.pastSotm.push({ id: 'missing', studentId: 'missing-student', name: null, date: TODAY });
    const filtered = cleanPromotionBoard(b);
    expect(filtered.rows).toHaveLength(8);
    expect(filtered.due).toHaveLength(6);
    expect(filtered.pastSotm).toEqual([]);
    expect(filtered.people).toHaveProperty(real.studentId);
    expect(promotionExperienceBoard(b, { AIRTABLE_PROFILE: 'test' }, true)).toEqual(filtered);
    expect(b.rows.length).toBeGreaterThan(filtered.rows.length); // no mutation
  });
});

describe('Job M default date', () => {
  it('keeps today without any extra read when classes exist', async () => {
    const b = board(); const read = vi.fn();
    expect(await lastClassBoard(b, read)).toBe(b);
    expect(read).not.toHaveBeenCalled();
  });
  it('looks backward through empty days to the latest real class, with writes disabled', async () => {
    const empty = { ...board(), rows: [] };
    const read = vi.fn(async (date: string) => ({ ...board(), rows: date === '2026-11-20' ? board().rows.map((r) => ({ ...r, date })) : [] }));
    const result = await lastClassBoard(empty, read);
    expect(read.mock.calls.map(([date]) => date)).toEqual(['2026-11-21', '2026-11-20']);
    expect(result).toMatchObject({ viewDate: '2026-11-20', writes: false });
  });
  it('uses All due when there are no class rows in the bounded lookback', async () => {
    const b = { ...board(), rows: [] };
    const read = vi.fn(async () => b);
    expect(await lastClassBoard(b, read)).toBeNull();
    expect(read).toHaveBeenCalledTimes(28);
  });
});

describe('Job M All due and one undo rule', () => {
  it('groups and counts by class, searchable by name or class with actionable rows first', () => {
    const b = board();
    const groups = groupedDue(b);
    expect(groups.map((g) => g.lines.length)).toEqual([2, 2, 2]);
    expect(groupedDue(b, ' RIVER ')[0].lines.map((l) => l.person.name)).toEqual(['River Example']);
    expect(groupedDue(b, 'mini ninjas')[0].lines).toHaveLength(2);
    expect(groupedDue(b, 'no match')).toEqual([]);
    const warriors = groups.find((g) => g.label.includes('Warriors'))!;
    expect(warriors.lines[0].row?.blocked).toBeNull();
    const absent = b.people[b.rows[0].studentId];
    b.rows = b.rows.filter((r) => r.studentId !== absent.id);
    expect(groupedDue(b).find((g) => g.classId === 'unassigned')?.lines[0].person.id).toBe(absent.id);
  });
  it('includes a due student once per class, never duplicates within a class', () => {
    const b = board(); const r = b.rows[0];
    b.rows.push({ ...r, rowId: 'second-row' });
    expect(groupedDue(b).find((g) => g.classId === r.classId)?.lines).toHaveLength(2);
    b.rows.push({ ...r, rowId: 'other-class', classId: b.classes[1].id, className: b.classes[1].label });
    expect(groupedDue(b).find((g) => g.classId === b.classes[1].id)?.lines).toHaveLength(3);
  });
  it.each([0, 24 * 3600_000])('accepts a recorded promotion at elapsed %i ms', (age) => {
    const at = new Date(NOW - age).toISOString();
    expect(promotionUndoRecent(at, NOW)).toBe(true);
    expect(promotionUndoAccess(at, false, NOW)).toBe(true);
  });
  it('rejects older, future, invalid and date-only timestamps for coaches; older requires admin', () => {
    const older = new Date(NOW - 24 * 3600_000 - 1).toISOString();
    for (const at of [older, new Date(NOW + 1).toISOString(), 'bad-date', TODAY, undefined]) {
      expect(promotionUndoRecent(at, NOW)).toBe(false);
      expect(promotionUndoAccess(at, false, NOW)).toBe(false);
    }
    expect(promotionUndoAccess(older, true, NOW)).toBe(true);
    expect(promotionUndoAccess(undefined, true, NOW)).toBe(true);
    expect(promotionUndoAccess(new Date(NOW + 1).toISOString(), true, NOW)).toBe(false);
  });
  it('confirm and undo help share the exact same rule and actual countdown duration', () => {
    expect(PROMOTION_CONFIRM_COPY).toContain(`${UNDO_MS / 1000} seconds`);
    expect(PROMOTION_CONFIRM_COPY).toContain(PROMOTION_UNDO_RULE);
    expect(PROMOTION_UNDO_RULE).toContain('within 24 hours with a PIN');
    expect(PROMOTION_CONFIRM_COPY).not.toContain('After 10 seconds, ask');
  });
});
