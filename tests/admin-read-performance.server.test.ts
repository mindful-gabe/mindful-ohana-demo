import { expect, it, vi } from 'vitest';
import { readCache } from '../netlify/admin/readCache';
// @ts-expect-error existing interaction fixture is plain JavaScript
import { adminFixture } from './interaction/admin-fixture.mjs';

it('shares pending reads, bases freshness on completion, and expires bounded entries', async () => {
  let clock = 0;
  const get = readCache<number>(100, 2, () => clock);
  let complete!: (value: number) => void;
  const first = get('classes', () => new Promise((resolve) => { complete = resolve; }));
  await Promise.resolve();
  const reload = vi.fn(async () => 2);
  clock = 500;
  expect(get('classes', reload)).toBe(first);
  complete(1);
  expect(await first).toBe(1);
  clock = 599;
  expect(await get('classes', reload)).toBe(1);
  clock = 600;
  expect(await get('classes', reload)).toBe(2);
  expect(reload).toHaveBeenCalledTimes(1);
  await get('student1', async () => 3);
  await get('student2', async () => 4);
  await get('classes', reload);
  expect(reload).toHaveBeenCalledTimes(2);
});

it('evicts rejected reads immediately for retry', async () => {
  const get = readCache<number>(100, 2, () => 0);
  await expect(get('rosters', async () => { throw new Error('Incomplete'); })).rejects.toThrow('Incomplete');
  await expect(get('rosters', async () => 2)).resolves.toBe(2);
});

it('returns the class summary before reading attendance or enrollment tables and reuses the roster window', async () => {
  const fixture = adminFixture({ fullStudent: true });
  expect((await fixture.request('classes?view=summary', { personal: false })).status).toBe(403);
  expect((await fixture.request('classes?view=summary&view=rosters')).status).toBe(400);
  expect(fixture.calls).toHaveLength(0);
  const summary = await fixture.request('classes?view=summary');
  expect(summary.status).toBe(200);
  expect(await summary.json()).toEqual(expect.arrayContaining([expect.objectContaining({ capacity: 8 })]));
  expect(fixture.calls).toHaveLength(1);
  expect(fixture.calls[0].url).toContain('tblDemoSCRuFZWgTH');
  expect((await fixture.request('classes?view=rosters')).status).toBe(200);
  const attendanceRead = ({ url }: { url: string }) => new URL(url).pathname.includes('/tblDemoBtlcYXsjdg');
  expect(fixture.calls.filter(attendanceRead)).toHaveLength(1);
  expect((await fixture.request('enrollments?scope=all')).status).toBe(200);
  expect(fixture.calls.filter(attendanceRead)).toHaveLength(1);
  const calls = fixture.calls.length;
  expect((await fixture.request('classes?view=rosters')).status).toBe(200);
  expect(fixture.calls).toHaveLength(calls);
  expect(fixture.calls.every(({ method }: { method: string }) => method === 'GET')).toBe(true);
});
