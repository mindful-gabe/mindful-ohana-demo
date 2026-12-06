import { expect, it } from 'vitest';
// @ts-expect-error existing test fixture is plain JavaScript
import { adminFixture } from './interaction/admin-fixture.mjs';

it('returns only names and record IDs for Admin search through authenticated GET', async () => {
  const fixture = adminFixture({ fullStudent: true });
  expect((await fixture.request('student-names', { personal: false })).status).toBe(403);
  expect((await fixture.request('student-names', { method: 'POST' })).status).toBe(405);
  expect(fixture.calls).toHaveLength(0);
  const response = await fixture.request('student-names');
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const rows: Record<string, unknown>[] = await response.json();
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.every((entry) => Object.keys(entry).sort().join(',') === 'id,name')).toBe(true);
  expect((await fixture.request('student-names')).status).toBe(200);
  expect(fixture.calls).toHaveLength(1);
  expect(fixture.calls[0].method).toBe('GET');
});
