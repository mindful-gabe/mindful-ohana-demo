// v1.11.0 LIVE release: with the same env LIVE has today (production profile, live base, NO feature flags), every risky
// feature is OFF, and promotion undo requires separate LIVE confirmation.
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs
import { hashPin, loadSecureConfig } from '../server/secure.mjs';
// @ts-expect-error plain .mjs
import { promotionUndoEnabled, promotionWritesEnabled, sotmWritesEnabled } from '../server/promotions.mjs';
// @ts-expect-error plain .mjs
import { backupEnabled } from '../server/backup.mjs';

const LIVE_BASE = 'appDemohSDeqkOvhL';
const base = { AIRTABLE_PAT: 'patFAKEliveflags.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), AIRTABLE_PROFILE: 'production', AIRTABLE_BASE_ID: LIVE_BASE, MIMA_PLACEHOLDER_RESOLVE: '1' };

describe('LIVE env: nothing risky is on', () => {
  const cfg = loadSecureConfig(base);
  it('production profile on the live base', () => {
    expect(cfg.profile).toBe('production');
    expect(cfg.baseId).toBe(LIVE_BASE);
    expect(cfg.isTestBase).toBe(false);
  });
  it('placeholderResolve is the one write that is ON, with MIMA_PLACEHOLDER_RESOLVE=1', () => {
    expect(cfg.placeholderResolve).toBe(true);
  });
  // v1.14.18 (Gabe t387u, recorded as BOTDEC-393..402): everything finished is ON by default on LIVE too; =0 turns one off;
  // MIMA_FLAG_DEFAULTS=0 restores every old default. Only the truly risky ones stay off.
  const ON_LIVE = ['office', 'officeWrites', 'retention', 'lostFound', 'officeMemberships', 'officeToday', 'officePrint', 'officeSignin', 'officeBelts',
    'officeWalkIns', 'coachPromotions', 'sotm', 'placeholderConvert', 'detailEdit', 'adminApp'];
  it('v1.14.18: every finished feature is ON in LIVE by default (Gabe t387u)', () => {
    for (const k of ON_LIVE) expect(!!(cfg as Record<string, unknown>)[k], k).toBe(true);
    expect(cfg.purchase.mode).toBe('off'); // 22 Nov release: money flow needs explicit MIMA_PURCHASES=1 on LIVE
    expect(cfg.parentSms).toBe(false); // explicit MIMA_PARENT_SMS=1 only on LIVE
    expect(backupEnabled({})).toBe(true);
  });
  it("v1.14.18: Gabe's exceptions stay OFF on LIVE: autocharge, rolling generate, promotion undo, SOTM writes; promotion writes inert without their PAT + E1", () => {
    for (const k of ['rollingGenerate', 'sotmWrites', 'promotionUndo', 'promotionWrites']) expect(!!(cfg as Record<string, unknown>)[k], k).toBe(false);
  });
  it('v1.14.18: each flag still turns off with =0, and MIMA_FLAG_DEFAULTS=0 puts every old default back (all off on LIVE)', () => {
    expect(loadSecureConfig({ ...base, MIMA_OFFICE_WRITES: '0' }).officeWrites).toBe(false);
    expect(loadSecureConfig({ ...base, MIMA_OFFICE: '0' }).officeWrites).toBe(false); // writes need Office
    expect(loadSecureConfig({ ...base, MIMA_DETAIL_EDIT: 'off' }).detailEdit).toBe(false);
    expect(loadSecureConfig({ ...base, MIMA_PURCHASES: '0' }).purchase.mode).toBe('off');
    const old = loadSecureConfig({ ...base, MIMA_FLAG_DEFAULTS: '0' });
    for (const k of ON_LIVE) expect(!!(old as Record<string, unknown>)[k], k).toBe(false);
    expect(old.purchase.mode).toBe('off');
    expect(backupEnabled({ MIMA_FLAG_DEFAULTS: '0' })).toBe(false);
    expect(old.placeholderResolve).toBe(true); // explicit =1 still wins
    expect(loadSecureConfig({ ...base, MIMA_FLAG_DEFAULTS: '0', MIMA_OFFICE: '1', MIMA_OFFICE_WRITES: '1' }).officeWrites).toBe(true);
  });
  it('no review reviewers, no SMS (no Quo key) without env', () => {
    expect(cfg.reviewers.length).toBe(0);
    expect(cfg.sms).toBeNull();
  });
  it('promotion writes require E1 and a separate PAT, and the obsolete placeholder flag cannot enable undo', () => {
    expect(promotionWritesEnabled({ MIMA_COACH_PROMOTIONS: '1', MIMA_PROMOTION_WRITES: '1' }, 'production', LIVE_BASE)).toBe(false);
    expect(promotionWritesEnabled({ MIMA_COACH_PROMOTIONS: '1', MIMA_PROMOTION_WRITES: '1', MIMA_PROMOTION_E1_CONFIRMED: '1' }, 'production', LIVE_BASE)).toBe(false);
    expect(sotmWritesEnabled({ MIMA_COACH_PROMOTIONS: '1', MIMA_SOTM: '1' }, 'production', LIVE_BASE)).toBe(false);
    expect(promotionUndoEnabled({ MIMA_COACH_PROMOTIONS: '1', MIMA_PROMOTION_UNDO: '1', MIMA_PROMOTION_UNDO_PLACEHOLDER_ONLY: '1' }, 'production', LIVE_BASE)).toBe(false);
    expect(promotionUndoEnabled({ MIMA_COACH_PROMOTIONS: '1', MIMA_PROMOTION_UNDO: '1' }, 'test', LIVE_BASE)).toBe(false);
  });
  it('v1.12.x: coach notes + personal coach PINs on; v1.14.18: parent texting ON by default, never in dry run on LIVE', () => {
    expect(cfg.coachNotes).toBe(true);
    expect(cfg.adminPins).toBe(true);
    expect(cfg.parentSms).toBe(false);
    expect(loadSecureConfig({ ...base, MIMA_PARENT_SMS: '1' }).parentSms).toBe(true);
    expect(cfg.smsDryRun).toBeFalsy();
    expect(loadSecureConfig({ ...base, MIMA_PARENT_SMS: '0' }).parentSms).toBe(false);
    // no Quo key on this env -> nothing can actually be sent (every text also needs a reviewer's personal-PIN approval)
    expect(cfg.sms).toBeNull();
  });
});

describe('v1.13.0 LIVE env: coach clock-in / My hours is ON (Gabe t278u) and writes nowhere else', () => {
  it('on with the same env LIVE has today; MIMA_PAYROLL_CLOCK=0 turns it off', () => {
    expect(loadSecureConfig(base).payrollClock).toBe(true);
    expect(loadSecureConfig({ ...base, MIMA_PAYROLL_CLOCK: '0' }).payrollClock).toBe(false);
  });
});
