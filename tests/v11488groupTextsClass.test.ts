/** @vitest-environment happy-dom */
// v1.14.88 (CALAHR item 10: "picking only Mon 3:10 listed recipients from the 4:00 and 5:05 classes"). Choosing a day selects all
// its classes; the first tap on one of them now means "only this class" (it used to untick it and keep the others).
import { describe, expect, it } from 'vitest';
import { pickClass } from '../src/admin/GroupTexts';

const days = new Map([['mon', [{ id: 'recMON310' }, { id: 'recMON400' }, { id: 'recMON505' }]], ['tue', [{ id: 'recTUE310' }, { id: 'recTUE400' }]]]);
const g = (classIds: string[]) => ({ key: 'g1', classIds });

describe('item 10: group texts class filter', () => {
  it('all Monday classes ticked (day just chosen) + tap Mon 3:10 -> only Mon 3:10', () => {
    expect(pickClass(g(['recMON310', 'recMON400', 'recMON505']), 'recMON310', days).classIds).toEqual(['recMON310']);
  });
  it('other days are kept', () => {
    expect(pickClass(g(['recTUE310', 'recMON310', 'recMON400', 'recMON505']), 'recMON400', days).classIds).toEqual(['recTUE310', 'recMON400']);
  });
  it('after that, taps tick / untick as usual', () => {
    const only = pickClass(g(['recMON310', 'recMON400', 'recMON505']), 'recMON310', days);
    const two = pickClass(only, 'recMON505', days);
    expect(two.classIds).toEqual(['recMON310', 'recMON505']);
    expect(pickClass(two, 'recMON310', days).classIds).toEqual(['recMON505']);
  });
  it('a day with one class: a tap toggles it', () => {
    const one = new Map([['sat', [{ id: 'recSAT900' }]]]);
    expect(pickClass(g(['recSAT900']), 'recSAT900', one).classIds).toEqual([]);
  });
});
