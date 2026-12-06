// Phase 1 test switches (open them by tapping the TEST MODE strip at the
// bottom). They only affect the in-browser mock proxy.
import { signal, effect } from '@preact/signals';

export interface TestToolState {
  /** Pretend the network is down (like airplane mode). */
  offline: boolean;
  /** Make every write fail with a server error, to see the Error state. */
  failWrites: boolean;
  /** Simulated proxy round-trip in ms. */
  latencyMs: number;
}

const KEY = 'mima.testTools.v1';

function load(): TestToolState {
  const base: TestToolState = { offline: false, failWrites: false, latencyMs: 250 };
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...base, ...JSON.parse(raw) };
  } catch {
    /* storage can be unavailable; defaults are fine */
  }
  return base;
}

export const testTools = signal<TestToolState>(load());

effect(() => {
  try {
    localStorage.setItem(KEY, JSON.stringify(testTools.value));
  } catch {
    /* ignore */
  }
});

export function setTestTool<K extends keyof TestToolState>(key: K, value: TestToolState[K]) {
  testTools.value = { ...testTools.value, [key]: value };
}
