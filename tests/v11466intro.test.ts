/** @vitest-environment happy-dom */
// v1.14.66 (CALAHR 1.14.64): the intro plays once per launch; a reload in the same tab session (an update applying at a quiet
// moment, e.g. after Student Mode or opening Messages) never replays it. Own file: it reloads the store module.
import 'fake-indexeddb/auto';
import { describe, expect, it, vi } from 'vitest';

describe('intro', () => {
  it('the intro plays once per launch: a reload in the same session never replays it', async () => {
    sessionStorage.clear();
    vi.resetModules();
    const first = await import('../src/state/store');
    expect(first.introPlayed.value).toBe(false);
    first.introPlayed.value = true;
    expect(sessionStorage.getItem('mima.introPlayed')).toBe('1');
    vi.resetModules();
    const reloaded = await import('../src/state/store');
    expect(reloaded.introPlayed.value).toBe(true);
    sessionStorage.clear();
  });
});
