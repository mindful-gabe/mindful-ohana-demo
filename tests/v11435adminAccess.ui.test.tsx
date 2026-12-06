/** @vitest-environment happy-dom */
// v1.14.35 (Gabe item 9), the app side: when a known non-admin coach taps Admin or Office the app says "Admin is limited to Gabe and
// Renee." at once (the server refuses anyway); the Admin PIN dialog sends the signed-in coach and shows the server's refusal. Mock API.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { adminAllowed, adminLimitedNow, ADMIN_LIMITED_TEXT } from '../src/state/adminAccess';
import { reviewerSession } from '../src/state/review';
import { elevation, pinPrompt, requestPin, submitPrompt, toast } from '../src/state/store';
import { officeStatus } from '../src/state/office';
import { setTestTool } from '../src/testTools';

const later = () => Date.now() + 60_000;
const signIn = (key: string, first: string) =>
  (reviewerSession.value = { token: `demo-reviewer-${key}`, expiresAt: later(), reviewer: { key, label: first, title: 'Coach', first, head: key === 'gabe' } } as never);
afterEach(() => {
  reviewerSession.value = null;
  elevation.value = null;
  officeStatus.value = null;
  pinPrompt.value?.resolve(null);
});

describe('v1.14.35 Admin limited to Gabe and Renee (app side)', () => {
  it('who may: Gabe and Renee by default, or the site\'s list', () => {
    expect(adminAllowed('gabe')).toBe(true);
    expect(adminAllowed('renee_v')).toBe(true);
    expect(adminAllowed('milo')).toBe(false);
    expect(adminAllowed('thea')).toBe(false);
    expect(adminAllowed('gabe', ['renee'])).toBe(false);
  });
  it('Milo taps Admin / Office: the message shows and nothing opens; Gabe passes; unknown = the server decides', () => {
    signIn('milo', 'Milo');
    expect(adminLimitedNow()).toBe(true);
    expect(toast.value?.text).toBe(ADMIN_LIMITED_TEXT);
    signIn('gabe', 'Gabe');
    expect(adminLimitedNow()).toBe(false);
    reviewerSession.value = null;
    expect(adminLimitedNow()).toBe(false);
  });
  it('the Admin PIN dialog: Milo signed in -> the server\'s "Admin is limited to Gabe and Renee."; Gabe -> Admin', async () => {
    setTestTool('latencyMs', 0);
    signIn('milo', 'Milo');
    void requestPin('admin', 'Office needs the Admin PIN.', { fresh: true });
    const r = await submitPrompt('3333'); // Thea's demo PIN (not an admin person)
    expect(r).toEqual({ ok: false, message: ADMIN_LIMITED_TEXT });
    signIn('gabe', 'Gabe');
    const ok = await submitPrompt('1111'); // Gabe's demo PIN
    expect(ok.ok).toBe(true);
    expect(elevation.value?.role).toBe('admin');
  });
  it('the Office and Admin tiles check before opening', async () => {
    const { readFileSync } = await import('node:fs');
    expect(readFileSync('src/state/office.ts', 'utf8')).toMatch(/if \(adminLimitedNow\(\)\) return false;/);
    expect(readFileSync('src/ui/AdminAppHook.tsx', 'utf8')).toMatch(/if \(adminLimitedNow\(\)\) return;/);
    expect(readFileSync('src/admin/AdminGate.tsx', 'utf8')).toContain("'Admin is limited to Gabe and Renee.'");
  });
});
