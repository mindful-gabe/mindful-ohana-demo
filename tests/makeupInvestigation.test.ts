/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

import { defaultAddDetail, isMakeupDetail } from '../src/domain/attendanceDetail';
import {
  TEAM_SIGNOFF,
  mockScenario,
  runMockMakeupInvestigation,
} from '../src/domain/makeupInvestigation';
import {
  inboxBadgeCount,
  inboxItems,
  holdMessage,
  resetInbox,
  sendMessage,
  setInvestigationDelay,
  showAdminReviewConfirm,
  confirmCard,
  startMakeupInvestigation,
  updateDraft,
} from '../src/state/inbox';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const css = readFileSync(join(root, 'src/styles/app.css'), 'utf8');
const addSheet = readFileSync(join(root, 'src/ui/AddStudentSheet.tsx'), 'utf8');
const store = readFileSync(join(root, 'src/state/store.ts'), 'utf8');
const staffbar = readFileSync(join(root, 'src/ui/CoachClock.tsx'), 'utf8');

afterEach(() => {
  resetInbox();
  setInvestigationDelay(1400);
});

describe('new student default and Investigate make-up (v1.4.3)', () => {
  it('defaults a new student attendance detail to Make-up, not Trial', () => {
    expect(defaultAddDetail({ isNew: true })).toBe('Make Up');
    expect(isMakeupDetail(defaultAddDetail({ isNew: true }))).toBe(true);
    expect(addSheet).toMatch(/useState<string>\(DETAIL\.MAKE_UP\)/);
    expect(addSheet).toMatch(/Defaults to Make-up/);
    expect(addSheet).not.toMatch(/Defaults to Trial/);
  });

  it('shows an Investigate make-up button when Make-up is selected', () => {
    expect(addSheet).toMatch(/Investigate make-up/);
    expect(addSheet).toMatch(/isMakeupDetail\(newType\)/);
    expect(addSheet).toMatch(/isMakeupDetail\(type\)/);
    expect(addSheet).toMatch(/startMakeupInvestigation/);
    expect(addSheet).toMatch(/You can close this/);
  });
});

describe('mock make-up investigation', () => {
  it('runs Wix/Square, Quo, and enrollment checks and signs the draft for the team', () => {
    const result = runMockMakeupInvestigation({
      studentName: 'Akoni Reyes',
      guardianName: 'Jordan Reyes',
      classLabel: '3:10 Mini Ninjas',
      date: '2026-11-14',
      isNewStudent: false,
      studentId: 'stuAkoni',
    });
    expect(mockScenario({ studentName: 'Akoni Reyes', classLabel: 'x', date: '2026-11-14', isNewStudent: false })).toBe(
      'booked-missed',
    );
    expect(result.checks.map((c) => c.id)).toEqual(['wix-square-booking', 'quo-texts', 'enrollment-changes']);
    expect(result.checks[0].status).toBe('hit');
    expect(result.checks[0].summary).toMatch(/missed/i);
    expect(result.checks[1].status).toBe('hit');
    expect(result.checks[1].summary).toMatch(/Quo/i);
    expect(result.findings.length).toBe(3);
    expect(result.draftText).toMatch(/Hi Jordan,/);
    expect(result.draftText).toMatch(/Akoni came to 3:10 Mini Ninjas/);
    expect(result.draftText.trim().endsWith(TEAM_SIGNOFF)).toBe(true);
    expect(TEAM_SIGNOFF).toBe('- Mindful Martial Arts team');
  });

  it('for a new student, reports no hits and still drafts a signed parent text', () => {
    const result = runMockMakeupInvestigation({
      studentName: 'New Kid',
      guardianName: 'Alex Parent',
      classLabel: '4:00 Samurai Squad',
      date: '2026-11-14',
      isNewStudent: true,
    });
    expect(result.checks.every((c) => c.status === 'none')).toBe(true);
    expect(result.draftText).toMatch(/did not find/);
    expect(result.draftText).toContain(TEAM_SIGNOFF);
  });
});

describe('inbox and send/hold (TEST, nothing really sends)', () => {
  it('runs in the background, then shows a Message ready for review badge', async () => {
    setInvestigationDelay(0);
    expect(inboxBadgeCount()).toBe(0);
    const id = startMakeupInvestigation({
      studentName: 'Isla Kim',
      classLabel: '4:00 Samurai Squad',
      date: '2026-11-14',
      isNewStudent: false,
    });
    expect(inboxItems.value[0].status).toBe('investigating');
    expect(inboxBadgeCount()).toBe(0);
    await new Promise((r) => setTimeout(r, 5));
    const item = inboxItems.value.find((i) => i.id === id);
    expect(item?.status).toBe('ready');
    expect(item?.title).toBe('Message ready for review');
    expect(item?.draftText).toContain(TEAM_SIGNOFF);
    expect(inboxBadgeCount()).toBe(1);
  });

  it('lets the coach edit the draft, Hold it, or mark Send without sending anything', async () => {
    setInvestigationDelay(0);
    const id = startMakeupInvestigation({
      studentName: 'Gina Matsuda',
      classLabel: '9:00 Adults',
      date: '2026-11-14',
      isNewStudent: false,
    });
    await new Promise((r) => setTimeout(r, 5));
    updateDraft(id, 'Edited draft\n\n- Mindful Martial Arts team');
    expect(inboxItems.value[0].draftText).toMatch(/^Edited draft/);
    holdMessage(id);
    expect(inboxItems.value[0].status).toBe('held');
    expect(inboxBadgeCount()).toBe(0);

    setInvestigationDelay(0);
    const id2 = startMakeupInvestigation({
      studentName: 'Gina Matsuda',
      classLabel: '9:00 Adults',
      date: '2026-11-14',
      isNewStudent: false,
    });
    await new Promise((r) => setTimeout(r, 5));
    sendMessage(id2);
    const sent = inboxItems.value.find((i) => i.id === id2);
    // v1.5.0-dev: Send became Approve; it only marks the draft approved (never sends).
    expect(sent?.status).toBe('approved');
    expect(sent?.sentNote).toMatch(/no text was sent/i);
    expect(inboxBadgeCount()).toBe(0);
  });

  it('places the bell near Hours and uses a large confirmation card, not a toast, for suggestions', () => {
    expect(staffbar).toMatch(/InboxBell/);
    expect(staffbar).toMatch(/staffbar__hours/);
    expect(store).toMatch(/showAdminReviewConfirm\(\)/);
    expect(store).not.toMatch(/showToast\('Suggested for admin review/);
    showAdminReviewConfirm();
    expect(confirmCard.value).toEqual({
      title: 'Suggested for admin review.',
      body: 'No enrollment was created.',
    });
    const card = css.match(/\.confirm-card h2\s*\{[^}]+\}/);
    expect(card).toBeTruthy();
    expect(card![0]).toMatch(/font-size:\s*36px/);
    expect(css).toMatch(/\.confirm-card__icon/);
    expect(css).toMatch(/\.confirm-card__ok/);
    expect(css).toMatch(/\.staffbar__inbox/);
  });
});
