/** @vitest-environment happy-dom */
// v1.14.85 (CALAHR 3:15 PM item 7: Check-ins cards stuck on "To: looking up guardian…"). The look-up now always ends: no coach
// session, a failed read or a read over 10 s -> 'error' (the card says "couldn't look up the guardian" + Try again); a read that
// answers with nobody -> 'none' ("no guardian on file"). Made-up ids; no network.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { elevation } from '../src/state/store';
import { GUARDIAN_LOOKUP_CAP_MS, loadRetentionGuardians, retentionGuardians } from '../src/state/retention';

const S1 = 'recDemoToVcDoAwpu';
const flush = () => new Promise((r) => setTimeout(r, 60));
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); elevation.value = null; retentionGuardians.value = {}; });
const signIn = () => { elevation.value = { token: 'coach-fixture', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 }; };

describe('item 7: a guardian look-up always ends', () => {
  it('no coach session: error at once (it used to stay undefined = "looking up" forever)', async () => {
    await loadRetentionGuardians(S1);
    expect(retentionGuardians.value[S1]).toBe('error');
  });
  it('a failed read: error; Try again (force) reads again and shows the guardian', async () => {
    signIn();
    const spy = vi.spyOn(api, 'getRetentionGuardiansBatch').mockRejectedValueOnce(new Error('busy')).mockResolvedValueOnce({ [S1]: { guardians: [{ name: 'Pat Guardian', phone: '+18085550100' }] } } as never);
    await loadRetentionGuardians(S1); await flush();
    expect(retentionGuardians.value[S1]).toBe('error');
    await loadRetentionGuardians(S1, true); await flush();
    expect(retentionGuardians.value[S1]).toEqual([{ name: 'Pat Guardian', phone: '+18085550100' }]);
    expect(spy).toHaveBeenCalledTimes(2);
  });
  it('a read that never answers: error after the cap', async () => {
    signIn();
    vi.useFakeTimers();
    vi.spyOn(api, 'getRetentionGuardiansBatch').mockImplementation(() => new Promise(() => {}));
    void loadRetentionGuardians(S1);
    await vi.advanceTimersByTimeAsync(100);
    expect(retentionGuardians.value[S1]).toBe('loading');
    await vi.advanceTimersByTimeAsync(GUARDIAN_LOOKUP_CAP_MS + 10);
    expect(retentionGuardians.value[S1]).toBe('error');
  });
  it('answered with nobody linked: "no guardian on file" (none), not an error', async () => {
    signIn();
    vi.spyOn(api, 'getRetentionGuardiansBatch').mockResolvedValue({ [S1]: { guardians: [] } } as never);
    await loadRetentionGuardians(S1); await flush();
    expect(retentionGuardians.value[S1]).toBe('none');
  });
  it('both card screens show the error with Try again', () => {
    for (const f of ['src/ui/Retention.tsx', 'src/ui/Office.tsx']) expect(readFileSync(f, 'utf8')).toMatch(/gState === 'error' \? <>couldn't look up the guardian <button[^>]*data-testid="guardian-retry"/);
  });
});
