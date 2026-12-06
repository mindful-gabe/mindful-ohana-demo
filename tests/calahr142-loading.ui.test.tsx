/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render, type ComponentChildren } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { requestAdmin } from '../src/admin/api';
import { gated, gateStats } from '../src/api/http/requestGate';
import { cachedAdminResource, clearAdminResourceCache, useAdminResource } from '../src/admin/useAdminResource';
import { StudentDirectory } from '../src/admin/StudentDirectory';
import { EnrollmentDirectory } from '../src/admin/EnrollmentDirectory';
import { PauseReturns } from '../src/admin/PauseReturns';
import { TrialsWaitlist } from '../src/admin/TrialsWaitlist';
vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(), AdminRequestError: Error }));
const session = { coachToken: 'fixture' };
const props = { session, onUnauthorized: vi.fn(), onSelect: vi.fn() };
let root: HTMLDivElement;
beforeEach(() => { clearAdminResourceCache(); vi.resetAllMocks(); root = document.createElement('div'); });
afterEach(() => { act(() => render(null, root)); clearAdminResourceCache(); });
function show(node: ComponentChildren) { act(() => render(node, root)); }
function Read({ path = 'students', revision = 0 }: { path?: string; revision?: number }) {
  const { data } = useAdminResource<unknown[]>(path, session, revision, props.onUnauthorized);
  return <p>{data ? `Loaded ${data.length}` : 'Loading'}</p>;
}
it('shares ordinary in-flight reads and survives one consumer unmounting', async () => {
  let finish!: (data: unknown[]) => void;
  vi.mocked(requestAdmin).mockReturnValue(new Promise((resolve) => { finish = resolve; }));
  show(<><Read key="a" /><Read key="b" /></>);
  expect(requestAdmin).toHaveBeenCalledTimes(1);
  show(<><Read key="b" /></>);
  expect(vi.mocked(requestAdmin).mock.calls[0][2]?.signal?.aborted).toBe(false);
  await act(async () => finish([]));
  await vi.waitFor(() => expect(root.textContent).toBe('Loaded 0'));
});
it('aborts an abandoned read and starts a fresh read on immediate reopen', async () => {
  vi.mocked(requestAdmin).mockImplementationOnce((_path, _session, options) => gated(() => new Promise((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }))).mockResolvedValueOnce(['fresh']);
  show(<Read />);
  const signal = vi.mocked(requestAdmin).mock.calls[0][2]?.signal;
  expect(gateStats().active).toBe(1);
  show(null);
  expect(signal?.aborted).toBe(true);
  show(<Read />);
  expect(requestAdmin).toHaveBeenCalledTimes(2);
  await vi.waitFor(() => {
    expect(root.textContent).toBe('Loaded 1');
    expect(gateStats().active).toBe(0);
  });
  expect(cachedAdminResource('students', session)).toEqual(['fresh']);
});
it('bounds a shared read even if a consumer stays mounted', () => {
  vi.useFakeTimers();
  try {
    vi.mocked(requestAdmin).mockImplementation(() => new Promise(() => {}));
    show(<Read />);
    const signal = vi.mocked(requestAdmin).mock.calls[0][2]?.signal;
    act(() => { vi.advanceTimersByTime(30_000); });
    expect(signal?.aborted).toBe(true);
    show(<><Read /><Read /></>);
    expect(requestAdmin).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
it.each(['students', 'enrollments', 'pauses', 'trials'])('keeps loaded empty %s visible during refresh', async (screen) => {
  const emptyReport = { asOf: '2026-11-28', week: { from: '2026-11-23', to: '2026-11-29' },
    totals: { trialsThisWeek: 0, waitlisted: 0, classesWithOpenSpots: 0 }, classes: [] };
  vi.mocked(requestAdmin).mockImplementation(async (path) => path.endsWith('/status') ? { enabled: true }
    : path === 'pause-student/signals' ? { items: [] } : path === 'trials-waitlist' ? emptyReport : []);
  show(screen === 'students' ? <StudentDirectory {...props} /> : screen === 'enrollments' ? <EnrollmentDirectory {...props} />
    : screen === 'pauses' ? <PauseReturns {...props} /> : <TrialsWaitlist {...props} />);
  await vi.waitFor(() => {
    expect(root.querySelector('[aria-busy="true"]')).toBeNull();
    expect(root.textContent).toMatch(/No students|No enrollments|No pauses|0 classes/);
  });
  vi.mocked(requestAdmin).mockImplementation(() => new Promise(() => {}));
  act(() => [...root.querySelectorAll('button')].find((b) => b.textContent === 'Refresh')!.click());
  expect(root.querySelector('[aria-busy="true"]')).toBeNull();
  expect(root.textContent).toMatch(/No students|No enrollments|No pauses|0 classes/);
});

it('explicit Refresh replaces a pre-mutation pending read and caches only the newer result', async () => {
  let finishOld!: (data: unknown[]) => void;
  vi.mocked(requestAdmin).mockReturnValueOnce(new Promise((resolve) => { finishOld = resolve; }))
    .mockResolvedValueOnce(['new']);
  show(<Read />);
  show(<Read revision={1} />);
  await vi.waitFor(() => expect(root.textContent).toBe('Loaded 1'));
  await act(async () => finishOld([]));
  expect(root.textContent).toBe('Loaded 1');
  expect(requestAdmin).toHaveBeenCalledTimes(2);
  expect(cachedAdminResource('students', session)).toEqual(['new']);
});
