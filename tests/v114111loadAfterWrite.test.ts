/** @vitest-environment happy-dom */
// v1.14.111: a forced Action items load (every write ends with one) never reuses a read that started before the write. Identical
// GETs in flight are shared, so without this a background poll still in flight would hand the post-write reload the list from
// before the write. Mock API; made-up items.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { actionItems, loadActionItems, resetActionItems } from '../src/state/actionItems';
import { officeStatus } from '../src/state/office';
import { elevation } from '../src/state/store';

afterEach(() => { vi.restoreAllMocks(); resetActionItems(); officeStatus.value = null; elevation.value = null; });
const item = (status: string) => ({ id: 'recDemolnJaOeXWwl', title: 'Call back about Tuesday', status, section: status === 'Closed' ? 'closed' : 'today', priority: 'High', category: 'Concern' });

describe('a forced load after a write never shows the list from before the write', () => {
  it('a read in flight (stale) finishes first; the forced load then asks again and shows the fresh list', async () => {
    officeStatus.value = { enabled: true, actionItems: true, actionItemsWrites: true } as never;
    elevation.value = { token: 'coach-fixture', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 };
    let releaseStale!: () => void;
    const stale = new Promise<void>((r) => { releaseStale = r; });
    const get = vi.spyOn(api, 'getActionItems')
      .mockImplementationOnce(async () => { await stale; return { items: [item('Closed')], writes: true } as never; })
      .mockImplementationOnce(async () => ({ items: [item('Open')], writes: true }) as never);
    const poll = loadActionItems(true); // started before the write (e.g. the 5-minute poll)
    const afterWrite = loadActionItems(true); // the reload after the write
    releaseStale();
    await Promise.all([poll, afterWrite]);
    expect(get).toHaveBeenCalledTimes(2);
    expect((actionItems.value as { status: string }[])[0].status).toBe('Open');
  });
  it('a plain (not forced) load while one is in flight just waits for it (no extra request)', async () => {
    officeStatus.value = { enabled: true, actionItems: true, actionItemsWrites: true } as never;
    elevation.value = { token: 'coach-fixture', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 };
    const get = vi.spyOn(api, 'getActionItems').mockResolvedValue({ items: [item('Open')], writes: true } as never);
    await Promise.all([loadActionItems(true), loadActionItems(false)]);
    expect(get).toHaveBeenCalledTimes(1);
  });
});
