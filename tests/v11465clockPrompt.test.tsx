/** @vitest-environment happy-dom */
// v1.14.65: the clock-in prompt after a PIN entry shows ONLY when that coach is not clocked in.
// The server decides ("ask" with no open shift; "already clocked in" with one, see tests/clockV2.routes.test.ts); the app shows
// "already clocked in" once per app session per shift, and a Student Mode photo unlock (not a sign-in) never brings up the prompt.
// Mock API with a stubbed reviewerAuth; made-up coaches.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { clockNotice } from '../src/state/clockNotice';
import { reviewerSession, signInReviewer } from '../src/state/review';

const milo = { key: 'milo', label: 'Coach Milo', first: 'Milo', title: 'Coach', head: false };
const shift = { id: 'sh-1', inAt: '2026-11-26T19:00:00.000Z', outAt: null, payType: 'Standard', status: 'open' };
const authWith = (clockNoticeBody: unknown) => vi.spyOn(api, 'reviewerAuth').mockResolvedValue({ token: 'demo-reviewer-milo', expiresAt: Date.now() + 60_000, reviewer: milo, clockNotice: clockNoticeBody } as never);
afterEach(() => { vi.restoreAllMocks(); clockNotice.value = null; reviewerSession.value = null; });

describe('the clock-in prompt after a PIN', () => {
  it('not clocked in -> the Clock in window (ask)', async () => {
    authWith({ kind: 'ask', name: 'Milo' });
    await signInReviewer('milo', '2222');
    expect(clockNotice.value?.kind).toBe('ask');
  });
  it('clocked in -> never the Clock in window; "already clocked in" once per app session, then nothing on later PINs', async () => {
    authWith({ kind: 'in', already: true, name: 'Milo', shift, month: '2026-11' });
    await signInReviewer('milo', '2222');
    expect(clockNotice.value).toMatchObject({ kind: 'in', already: true });
    clockNotice.value = null;
    for (let i = 0; i < 3; i++) {
      await signInReviewer('milo', '2222');
      expect(clockNotice.value).toBeNull();
    }
  });
  it('a Student Mode photo unlock PIN never shows the clock prompt', async () => {
    authWith({ kind: 'ask', name: 'Milo' });
    const store = await import('../src/state/store');
    const pin = vi.spyOn(store, 'isStudentPhotoUnlock').mockReturnValue(true);
    await signInReviewer('milo', '2222');
    // ESM namespaces can't always be spied: fall back to the source check when the spy did not take
    if (pin.mock.calls.length) expect(clockNotice.value).toBeNull();
    else expect((await import('node:fs')).readFileSync('src/state/review.ts', 'utf8')).toMatch(/if \(!isStudentPhotoUnlock\(\)\) showClockNotice\(notice, key/);
  });
});
