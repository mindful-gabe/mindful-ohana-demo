/** @vitest-environment happy-dom */
// v1.14.60 (Gabe 23 Nov 2026): hidden-row add-back, parent participants, one photo PIN, quiet Mark completed, Purchase above history + water, close/margin.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-expect-error plain .mjs
import { DEFAULT_PICKER_TYPES, studentSearchFormula, studentToPick } from '../server/mapping.mjs';
// @ts-expect-error plain .mjs
import { SALE_ITEMS } from '../server/purchases.mjs';
import { PURCHASE_ITEMS, priceText } from '../src/domain/purchaseCatalog';

const read = (p: string) => readFileSync(p, 'utf8');

describe('v1.14.60', () => {
  it('picker: parent participants and staff/advisors are findable (case-insensitive type match)', () => {
    expect(DEFAULT_PICKER_TYPES).toContain('parent');
    const f = studentSearchFormula('mary', {});
    expect(f).toContain('LOWER({type_student_or_prospect}&"")');
    expect(f).toContain('FIND("parent"');
    const pick = studentToPick({ id: 'recDemolJtucWHTWz', fields: { fldDemoOpchgloHXk: ['Parent Participant'], fldDemoanOklPBrtX: 'Auntie Mary' } });
    expect(pick.active).toBe(true);
  });
  it('a hidden row no longer blocks the picker; the sheet offers Add back as Make-up', () => {
    const ui = read('src/ui/StudentPicker.tsx');
    expect(ui).toMatch(/r\.studentId && isVisible\(r\)\)\.map/);
    expect(ui).toContain('Add back as Make-up');
    const st = read('src/state/studentPicker.ts');
    expect(st).toContain('api.unhideToMakeup(dup.id, token)');
  });
  it('server: hidden_row 409 + unhide route writes only detail + present', () => {
    const s = read('server/secure.mjs');
    expect(s).toContain("error: 'hidden_row'");
    expect(s).toContain('/unhide');
    const a = read('server/airtable.mjs');
    expect(a).toMatch(/\{ fields: \{ \[DETAIL_FIELD\]: WALKIN_DETAIL, \[F\.present\]: true, \[FIELDS\.absent\]: false \}, typecast: false/); // v1.14.68 MED-1
  });
  it('photo: one PIN (details unlock first; re-crop re-uses the unlock)', () => {
    const v = read('src/ui/AttendanceViews.tsx');
    expect((v.match(/pinFirst=\{!coachModeOn\.value\}/g) ?? []).length).toBe(2);
    expect(read('src/state/store.ts')).toMatch(/photoUnlockToken\(studentId\) \?\? \(await requestPin\('coach', 'Cropping/);
  });
  it('Mark attendance completed is quiet (gray) in Student Mode only', () => {
    expect(read('src/ui/Tabs.tsx')).toContain("coachModeOn.value ? '' : 'btn-complete--quiet'");
    expect(read('src/styles/v11460.css')).toMatch(/\.btn-complete--quiet/);
  });
  it('Purchase: above the attendance history, $1 water, belts still need Gabe\'s price', () => {
    const v = read('src/ui/AttendanceViews.tsx');
    expect(v.indexOf('sv2__purchase')).toBeGreaterThan(0);
    expect(v.indexOf('sv2__purchase')).toBeLessThan(v.indexOf('<AttendanceHistoryPanel'));
    const w = PURCHASE_ITEMS.find((i) => i.key === 'water-bottle')!;
    expect(w.name).toBe('Bottle of water');
    expect(priceText(w, {})).toBe('$1.00');
    expect(SALE_ITEMS.find((i: any) => i.key === 'water-bottle')).toMatchObject({ priceCents: 100 });
    expect(PURCHASE_ITEMS.filter((i) => i.key.startsWith('belt')).every((i) => i.pending)).toBe(true);
  });
  it('details window: more margin, red top-right Close (48px) in both modes', () => {
    const css = read('src/styles/v11460.css');
    expect(css).toMatch(/\.cv-wrap \{ padding: clamp\(40px/);
    expect(css).toMatch(/\.cv__close \{[^}]*min-width: 48px; height: 48px[^}]*background: #c62828/s);
    const v = read('src/ui/AttendanceViews.tsx');
    expect(v).toContain('class="cv__close"');
    expect(v).not.toContain('cv__back');
  });
});

import { reviewOrder } from '../src/state/messages';
import { parseEvaluation } from '../src/domain/evaluationParse';
import { RATING_LABEL } from '../src/state/ratings';
describe('v1.14.60 end-of-class review', () => {
  it('ratings: new words, same stored keys (history and reports keep working)', () => {
    expect(RATING_LABEL).toEqual({ excellent: 'Did great today', poor: 'Minor concern', unacceptable: 'Major concern' });
    const r = parseEvaluation('Kai did great today, Noa minor concern, Lani major concern', [
      { rowId: 'a', first: 'Kai', full: 'Kai X', also: [] }, { rowId: 'b', first: 'Noa', full: 'Noa X', also: [] }, { rowId: 'c', first: 'Lani', full: 'Lani X', also: [] },
    ]);
    expect(Object.fromEntries(r.ratings.map((x) => [x.rowId, x.rating]))).toEqual({ a: 'excellent', b: 'poor', c: 'unacceptable' });
  });
  it('review order: this week first, absences lead, last week after', () => {
    const m = (id: string, kind: string, date: string, createdAt: number) => ({ id, kind, date, createdAt }) as any;
    const out = reviewOrder([m('oldTrial', 'trial-followup', '2026-11-16', 9), m('trial', 'trial-followup', '2026-11-23', 5), m('abs', 'absence-checkin', '2026-11-23', 1), m('oldAbs', 'absence-checkin', '2026-11-17', 8)], '2026-11-23');
    expect(out.map((x) => x.id)).toEqual(['abs', 'trial', 'oldAbs', 'oldTrial']);
  });
});

describe('v1.14.61 clock-in range', () => {
  it('2 hours back, 1 hour ahead on the iPad picker and the server', () => {
    const s = readFileSync('server/payrollClock.mjs', 'utf8');
    expect(s).toContain('CLOCK_IN_EARLIEST_MS = 120 * 60_000');
    expect(s).toContain('CLOCK_IN_LATEST_MS = 60 * 60_000');
    const c = readFileSync('src/state/payrollClock.ts', 'utf8');
    expect(c).toContain('CLOCK_IN_BEFORE_MIN = 120');
    expect(c).toContain('CLOCK_IN_AFTER_MIN = 60');
  });
});

describe('v1.14.62', () => {
  it('signatures: "<Coach> (drafted with AI help)", a bare -Coach Gabe is replaced, never doubled; client == server', async () => {
    // @ts-ignore plain JS server module
    const { signReviewedText: serverSign } = await import('../server/reviewers.mjs');
    const { signReviewedText: clientSign } = await import('../src/domain/reviewSignature');
    const gabe = { key: 'gabe', title: 'Head Coach', first: 'Gabe', label: 'Head Coach Gabe', head: true };
    const milo = { key: 'milo', title: 'Coach', first: 'Milo', label: 'Coach Milo', head: false };
    for (const r of [gabe, milo]) {
      const name = r.head ? 'Coach Gabe' : 'Coach Milo';
      for (const t of ['See you Tuesday! - Mindful Martial Arts team', 'Thanks! -Coach Gabe', 'Hi\n- Mindful Martial Arts Team (message reviewed by Coach Milo for accuracy)', 'Hi\n- Coach Milo (drafted with AI help)']) {
        const out = serverSign(t, r);
        expect(out.endsWith(`Aloha, ${name} (drafted with some AI help)`)).toBe(true); // v1.14.65 wording
        expect(out.match(/drafted with (?:some )?AI help/g)).toHaveLength(1);
        expect(out).not.toMatch(/-Coach Gabe$/);
        expect(serverSign(out, r)).toBe(out);
        expect(clientSign(t, r)).toBe(out);
      }
    }
    expect(serverSign('We missed Noah!', gabe, undefined, 'absence-checkin')).toBe('We missed Noah!\nAloha, Coach Gabe (drafted with some AI help)');
  });
  it('this week\'s absentees: a missed regular class in the last 7 days, not paused, not back since', async () => {
    const { weekAbsentees } = await import('../src/state/weekAbsences');
    const sig = (id: string, o: Record<string, unknown> = {}) => ({ student: { id, name: id }, lastPresent: '2026-10-01', missedSinceLast: 6, pausedNow: false, ...o }) as never;
    // v1.14.86 (CALAHR item 8): the window is the current HST week (Mon 23 Nov .. today Thu 26 Nov), marked Absent only
    const rows = [{ signals: sig('kanou'), concerns: [] }, { signals: sig('paused', { pausedNow: true }), concerns: [] }, { signals: sig('back', { lastPresent: '2026-11-25' }), concerns: [] }, { signals: sig('old'), concerns: [] }];
    // [date, kind, present, absent]: v1.14.72, only a class MARKED Absent counts
    const ev = new Map<string, [string, string, number, number][]>([['kanou', [['2026-11-24', 'r', 0, 1]]], ['paused', [['2026-11-24', 'r', 0, 1]]], ['back', [['2026-11-24', 'r', 0, 1]]], ['old', [['2026-11-20', 'r', 0, 1]]]]);
    expect(weekAbsentees(rows, ev as never, '2026-11-26').map((a) => a.signals.student.id)).toEqual(['kanou']); // 'old' (Fri 20th) was last week
    // v1.14.72 (CALAHR: the bell jumped 4 -> 90): a class where attendance was never taken (not Present, not Absent) is not a miss
    const rows2 = [{ signals: sig('unmarked'), concerns: [] }];
    expect(weekAbsentees(rows2, new Map([['unmarked', [['2026-11-18', 'r', 0, 0], ['2026-11-20', 'r', 0, 0]]]]) as never, '2026-11-23')).toEqual([]);
  });
  it('week-absence cards lead the review, ahead of trials', async () => {
    const { reviewOrder } = await import('../src/state/messages');
    const m = (id: string, kind: string, o: Record<string, unknown> = {}) => ({ id, kind, date: '2026-11-23', createdAt: 1, status: 'proposed', ...o }) as never;
    expect(reviewOrder([m('t', 'trial-followup'), m('w', 'retention-checkin', { weekAbsence: true, date: '2026-11-21' }), m('r', 'retention-checkin')], '2026-11-23').map((x: { id: string }) => x.id)).toEqual(['w', 't', 'r']);
  });
  it('Purchase window uses the same red Close; Messages names the AI-help signature', () => {
    expect(readFileSync('src/ui/StorePicker.tsx', 'utf8')).toContain('class="cv__close store__close"');
    expect(readFileSync('src/ui/Messages.tsx', 'utf8')).toContain('studio.voice.reviewedSignatureTemplate'); // v1.14.65: the sign-off comes from the studio voice
  });
});
