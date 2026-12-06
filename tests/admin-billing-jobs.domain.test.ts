/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import {
  BILLING_JOBS_CONFIG,
  buildJobReviewSummary,
  checkSparkLabel,
  computeSuggestedMonthlyCents,
  formatDollars,
  isMoneyJob,
  matchesConfirmPhrase,
  ordinalDay,
  pastDueCardWarning,
  requiredConfirmPhrase,
  validateBillingJobDraftInput,
  type BillingJobPayload,
} from '../src/shared/billingJobs';

const basePayload: BillingJobPayload = {
  type: 'create_membership',
  membershipId: null,
  studentIds: ['recDemoSEATCbMNds'],
  studentNames: ['Example Learner'],
  enrollmentIds: ['recDemoLCVepbUxbz'],
  enrollmentLabels: ['Big Kids 2x'],
  planName: 'Big Kids 2x',
  payerName: 'Example Guardian',
  monthlyRateCents: 14200,
  listRateCents: 17800,
  siblingDiscount: true,
  scholarshipPercent: 0,
  startDate: '2026-12-01',
  billDay: 28,
  sparkLabel: 'Big Kids 2x',
  sparkNotes: '',
  sendCardLink: true,
  autocharge: false,
  isPastDue: false,
  pastDueCents: null,
  downPaymentCents: 0,
};

describe('Billing Jobs pure domain rules', () => {
  it('keeps all option lists within Gabe 7-option rule and exports one central config', () => {
    expect(BILLING_JOBS_CONFIG.flag).toBe('MIMA_BILLING_JOBS');
    expect(BILLING_JOBS_CONFIG.maxLabelLength).toBe(20);
    expect(BILLING_JOBS_CONFIG.maxAttempts).toBe(3);
    expect(BILLING_JOBS_CONFIG.jobTypes.length).toBeLessThanOrEqual(BILLING_JOBS_CONFIG.maxOptionsPerGroup);
  });

  it('validates Spark 20-character label and moves overflow into Membership Notes', () => {
    const ok = checkSparkLabel('Big Kids 2x');
    expect(ok).toMatchObject({ valid: true, length: 11, remaining: 9, trimmedLabel: 'Big Kids 2x', overflow: '' });

    const exact = checkSparkLabel('12345678901234567890');
    expect(exact.valid).toBe(true);
    expect(exact.remaining).toBe(0);

    const tooLong = checkSparkLabel('Big Kids 2x Plus Sibling Discount Plan', 'Existing note');
    expect(tooLong.valid).toBe(false);
    expect(tooLong.length).toBeGreaterThan(20);
    expect(tooLong.trimmedLabel.length).toBeLessThanOrEqual(20);
    expect(tooLong.overflow.length).toBeGreaterThan(0);
    expect(tooLong.mergedNotes).toContain('Full label: Big Kids 2x Plus Sibling Discount Plan');
    expect(tooLong.mergedNotes).toContain('Existing note');
  });

  it('computes Rate Card suggestions with 20% sibling discount and scholarship percent', () => {
    expect(computeSuggestedMonthlyCents({ listRateCents: null })).toBeNull();
    expect(computeSuggestedMonthlyCents({ listRateCents: 18000 })).toBe(18000);
    expect(computeSuggestedMonthlyCents({ listRateCents: 18000, siblingDiscount: true })).toBe(14400);
    expect(computeSuggestedMonthlyCents({ listRateCents: 18000, scholarshipPercent: 50 })).toBe(9000);
    expect(
      computeSuggestedMonthlyCents({ listRateCents: 20000, siblingDiscount: true, scholarshipPercent: 25 }),
    ).toBe(12000);
    expect(computeSuggestedMonthlyCents({ listRateCents: 18000, scholarshipPercent: 100 })).toBe(0);
  });

  it('classifies money-moving jobs accurately', () => {
    expect(isMoneyJob(basePayload)).toBe(false);
    expect(isMoneyJob({ ...basePayload, downPaymentCents: 5000 })).toBe(true);
    expect(isMoneyJob({ ...basePayload, type: 'change_rate' })).toBe(true);
    expect(isMoneyJob({ ...basePayload, type: 'send_card_link', isPastDue: false })).toBe(false);
    expect(isMoneyJob({ ...basePayload, type: 'send_card_link', isPastDue: true })).toBe(true);
    expect(isMoneyJob({ ...basePayload, isPastDue: true, sendCardLink: true })).toBe(true);
  });

  it('formats dollar amounts, ordinal days, confirmation phrases, past-due warnings, and review summaries', () => {
    expect(formatDollars(14200)).toBe('$142');
    expect(formatDollars(14250)).toBe('$142.50');
    expect(ordinalDay(1)).toBe('1st');
    expect(ordinalDay(2)).toBe('2nd');
    expect(ordinalDay(3)).toBe('3rd');
    expect(ordinalDay(11)).toBe('11th');
    expect(ordinalDay(21)).toBe('21st');
    expect(ordinalDay(28)).toBe('28th');

    expect(requiredConfirmPhrase(basePayload)).toBe('OK $142');
    expect(matchesConfirmPhrase('  ok   $142 ', 'OK $142')).toBe(true);
    expect(matchesConfirmPhrase('OK $140', 'OK $142')).toBe(false);
    expect(requiredConfirmPhrase({ ...basePayload, type: 'pause' })).toBe('OK');

    expect(pastDueCardWarning(basePayload)).toBeNull();
    expect(
      pastDueCardWarning({ ...basePayload, isPastDue: true, pastDueCents: 14200, sendCardLink: true }),
    ).toBe('Adding a card now will charge $142 immediately');

    const summary = buildJobReviewSummary(basePayload);
    expect(summary).toBe(
      'Create Spark membership: Big Kids 2x · $142/mo · bills the 28th · payer Example Guardian · card link by email · effective 2026-12-01',
    );
  });

  it('validates draft payloads and refuses labels over 20 characters with overflow suggestion', () => {
    const valid = validateBillingJobDraftInput({
      ...basePayload,
      clientRequestId: 'bjreq_valid_001',
    });
    expect(valid.ok).toBe(true);

    const badLabel = validateBillingJobDraftInput({
      ...basePayload,
      clientRequestId: 'bjreq_label_002',
      sparkLabel: 'This Spark Label Is Way Too Long For Spark',
    });
    expect(badLabel.ok).toBe(false);
    if (!badLabel.ok) {
      expect(badLabel.error).toBe('label_too_long');
      expect(typeof badLabel.details?.trimmedLabel).toBe('string');
      expect((badLabel.details?.trimmedLabel as string).length).toBeLessThanOrEqual(20);
      expect(String(badLabel.details?.mergedNotes)).toContain('This Spark Label Is Way Too Long For Spark');
    }

    const badBillDay = validateBillingJobDraftInput({
      ...basePayload,
      clientRequestId: 'bjreq_day_003',
      billDay: 31,
    });
    expect(badBillDay.ok).toBe(false);
    if (!badBillDay.ok) expect(badBillDay.error).toBe('invalid_bill_day');
  });
});
