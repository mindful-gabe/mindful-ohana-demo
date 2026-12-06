// Tiny, made-up rehearsal roster. Production-safe: no mock adapter, storage, or network imports.
import type { PromotionBoard, PromotionPerson, PromotionRow } from '../api/contract';
import type { SotmAdapter } from '../domain/promotions';

export function practicePromotionBoard(today: string): PromotionBoard {
  const classes = ['4:00 Samurai Squad', '4:45 Mini Ninjas', '5:30 Mindful Warriors', '6:15 Adult class'].map((label, i) => ({ id: `practice-class-${i}`, label }));
  const names = ['River Example', 'Sky Example', 'Robin Example', 'Sage Example', 'Ash Example', 'Wren Example', 'Pine Example', 'Reed Example'];
  const people: Record<string, PromotionPerson> = {};
  const rows: PromotionRow[] = names.map((name, i) => {
    const id = `practice-student-${i}`;
    const cls = classes[Math.floor(i / 2)];
    people[id] = { id, name, firstName: name.split(' ')[0], rank: 'White belt', due: i < 6 ? 'YES - nominated' : null,
      nextRank: i < 6 ? 'First yellow stripe' : null, lastPromotion: null, startedOn: null, presents60Any: 12,
      alreadyPromoted: i === 6 };
    return { rowId: `practice-row-${i}`, studentId: id, name, classId: cls.id, className: cls.label, detail: 'Regular',
      rank: 'White belt', startedOn: null, presents60Class: 10, presents60Any: 12, promoted: i === 6, present: i !== 4,
      date: today, recordedAt: i === 6 ? new Date().toISOString() : undefined,
      promotionTo: i < 7 ? 'First yellow stripe' : null, blocked: i === 6 ? 'already_ticked' : i === 7 ? 'not_due' : i === 4 ? 'not_present' : null,
      promotionEvent: i === 1 ? 'Nominated For Student Of Month' : i === 7 ? 'Not Nominated' : 'Nominated for Rank Promotion' };
  });
  return { today, people, rows, classes, due: Object.values(people).filter((p) => p.due).map((p) => p.id), promotedThisMonth: [],
    pastSotm: [], complete: true, writes: true, promotionUndo: true, sotm: true, sotmWrites: false,
    promoPractice: true, promoPracticeAllowed: true, readAt: new Date().toISOString() };
}

export function memoryPracticeSotm(): SotmAdapter {
  const marks = new Map<string, Set<string>>();
  return { kind: 'device', marked: (month) => [...(marks.get(month) ?? [])],
    mark(id, month) { const set = marks.get(month) ?? new Set<string>(); set.add(id); marks.set(month, set); },
    unmark(id, month) { marks.get(month)?.delete(id); } };
}
