// v1.8.1: post-trial outcome texts. A few checks only (Gabe: fresh-eyes review is the main check).
import { describe, expect, it } from 'vitest';
import { DEFAULT_CLASS_LINKS, DEFAULT_GI_LINK, normalizeOutcome, OUTCOME_LABEL, TRIAL_OUTCOMES, trialOutcomeText, trialReady, type TrialChild } from '../src/domain/trialTexts';

const kid = (p: Partial<TrialChild>): TrialChild => ({ rowId: 'r1', firstName: 'Elsie', classLabel: 'Mon 3:10pm Mini Ninjas', classCode: 'ID_01', pronoun: 'he', outcome: 'well', ...p });
const base = { guardianFirst: 'Andy', date: '2026-11-16', today: '2026-11-16', links: DEFAULT_CLASS_LINKS, giLink: DEFAULT_GI_LINK };

describe('v1.8.1 post-trial texts', () => {
  it('went well: class link, gi link, he/him, Gabe sign-off', () => {
    const t = trialOutcomeText({ ...base, kids: [kid({})] });
    expect(t).toMatch(/^Hi Andy, Coach Gabe here following up personally\./);
    expect(t).toContain("reserve Elsie's spot in the program Mondays at 3:10pm: https://www.mindfulmartialarts.com/product/id-01");
    expect(t).toContain('purchase his gi (uniform). We will size him in the studio on Monday');
    expect(t).toMatch(/I'm looking forward to having you join our academy! -Coach Gabe$/);
  });
  it('siblings share one text with one link per child', () => {
    const t = trialOutcomeText({ ...base, guardianFirst: 'Nora', kids: [kid({ firstName: 'Owen' }), kid({ rowId: 'r2', firstName: 'Clara', pronoun: 'she', classLabel: 'Mon 4pm Samurai', classCode: 'ID_02' })] });
    expect(t).toContain('both Owen and Clara really enjoyed their classes today');
    expect(t).toContain("Here's the link for Clara, for Mondays at 4pm: https://www.mindfulmartialarts.com/product/id-02");
    expect(t).toContain('their gis (uniforms)');
  });
  it('blank gender: name / their, never guessed; another trial has no purchase link', () => {
    const t = trialOutcomeText({ ...base, kids: [kid({ pronoun: null, outcome: 'another-trial' })] });
    expect(t).not.toMatch(/\b(he|him|his|she|her)\b/);
    expect(t).not.toContain('http');
  });
  it('want to join + another trial: the gi line covers only the enrolling child', () => {
    const t = trialOutcomeText({ ...base, kids: [kid({}), kid({ rowId: 'r2', firstName: 'Mia', pronoun: 'she', outcome: 'another-trial', otherClassCode: 'ID_02' })] });
    expect(t).toContain("Also, here's the link to purchase Elsie's gi (uniform). We will size Elsie in the studio on Monday");
    expect(t).not.toContain('their gis');
  });
  it("needs an outcome before drafting; Gabe's four labels in order; another trial may name a different class", () => {
    expect(trialOutcomeText({ ...base, kids: [kid({ outcome: null })] })).toBe('');
    expect(trialReady([kid({ outcome: 'another-trial', otherClassCode: null })])).toBe(true);
    expect(trialOutcomeText({ ...base, kids: [kid({ outcome: 'another-trial', otherClassCode: 'ID_02' })] })).toContain("I'd suggest trying Mondays at 4pm next time");
    expect(TRIAL_OUTCOMES.map((o) => OUTCOME_LABEL[o])).toEqual(['They said they want to join.', 'They probably want to join.', "It's unsure if they want to join.", 'They should do another trial.']);
    expect(normalizeOutcome('poorly')).toBe('another-trial');
  });
});

import { studentViewCount } from '../src/domain/roster';
describe('v1.8.1 Student-view 60-day count', () => {
  it('students show the all-classes total, 0 included', () => {
    expect(studentViewCount({ role: 'student', attendanceDetail: 'Regular', presents60ThisEnrollment: 5, presents60AnyClass: 9 })).toEqual({ value: 9, scope: 'anyClass' });
    expect(studentViewCount({ role: 'student', attendanceDetail: 'Regular', presents60ThisEnrollment: 5, presents60AnyClass: 0 }).value).toBe(0);
  });
});

import { mergeClassLinks } from '../src/domain/trialTexts';
describe('v1.8.2 purchase links from Square', () => {
  it('an older saved two-link list keeps its edits and gains the missing class codes', () => {
    const saved = [{ code: 'ID_01', when: 'Mondays at 3:10pm', link: 'https://example.test/edited' }];
    const out = mergeClassLinks(saved);
    expect(out[0]).toEqual(saved[0]);
    expect(out.map((l) => l.code)).toEqual(['ID_01', 'ID_02', 'ID_03', 'ID_04', 'ID_05', 'ID_06', 'ID_07', 'ID_08', 'ID_09', 'ID_10', 'ID_11', 'ID_12']);
    expect(mergeClassLinks(null)).toBe(DEFAULT_CLASS_LINKS);
  });
});
