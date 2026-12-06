import { describe, expect, it } from 'vitest';
import { curriculumStatusOf, parseEvaluation } from '../src/domain/evaluationParse';

const st = [
  { rowId: 'r1', first: 'Kai', full: 'Kai A' },
  { rowId: 'r2', first: 'Lani', full: 'Lani B' },
  { rowId: 'r3', first: 'Noa', full: 'Noa C' },
];
describe('v1.14.7 local evaluation parser', () => {
  it('reads curriculum status, ratings and move of the day from the coach words', () => {
    const p = parseEvaluation('We did the planned curriculum and added a shrimping drill. Kai was excellent. Noa was poor and Lani got move of the day.', st);
    expect(p.curriculum.status).toBe('added');
    expect(p.ratings).toEqual(expect.arrayContaining([{ rowId: 'r1', rating: 'excellent' }, { rowId: 'r3', rating: 'poor' }]));
    expect(p.motd).toEqual(['r2']);
  });
  it('curriculum statuses', () => {
    expect(curriculumStatusOf('We did it as planned')).toBe('did');
    expect(curriculumStatusOf('We added an extra game')).toBe('added');
    expect(curriculumStatusOf('We did something else instead')).toBe('differed');
    expect(curriculumStatusOf('Good class')).toBeNull();
  });
  it('unacceptable wins only for named students; unnamed marks are ignored', () => {
    const p = parseEvaluation('Behavior was unacceptable for Kai. Somebody was excellent.', st);
    expect(p.ratings).toEqual([{ rowId: 'r1', rating: 'unacceptable' }]);
    expect(p.motd).toEqual([]);
  });
});
it('names before a shared mark get it too', () => {
  const p = parseEvaluation('Kai and Lani were excellent, Noa got move of the day', st);
  expect(p.ratings).toEqual([{ rowId: 'r1', rating: 'excellent' }, { rowId: 'r2', rating: 'excellent' }]);
  expect(p.motd).toEqual(['r3']);
});
it('when every first name is the same, the other name words still point to one student (shared words never do)', () => {
  const same = [
    { rowId: 'a', first: 'Sample', full: 'Sample Kid Alpha' },
    { rowId: 'f', first: 'Sample', full: 'Sample Kid Foxtrot', also: ['Foxy'] },
  ];
  const p = parseEvaluation('Alpha was excellent. Sample was poor. Foxy got move of the day.', same);
  expect(p.ratings).toEqual([{ rowId: 'a', rating: 'excellent' }]);
  expect(p.motd).toEqual(['f']);
});
