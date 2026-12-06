import { describe, expect, it } from 'vitest';
// @ts-expect-error test-only fixture is plain JavaScript
import { adminFixture, classId, sampleId } from './interaction/admin-fixture.mjs';

describe('read-only attendance report', () => {
  const path = 'attendance-report?from=2026-11-05&to=2026-11-19';

  it('requires the feature flag and a personal admin session and accepts only GET', async () => {
    const off = adminFixture({ enabled: false });
    expect((await off.request(path)).status).toBe(404);
    expect(off.calls).toHaveLength(0);
    const on = adminFixture();
    expect((await on.request(path, { personal: false })).status).toBe(403);
    expect((await on.request(path, { method: 'POST' })).status).toBe(405);
    expect(on.calls).toHaveLength(0);
  });

  it('rejects malformed, extra, duplicate, reversed, future and oversized date bounds before reading', async () => {
    const fixture = adminFixture();
    for (const query of [
      'from=2026-02-30&to=2026-03-01', 'from=2026-11-06&to=2026-11-05',
      'from=2026-11-01&to=2026-11-20', 'from=2026-01-01&to=2026-11-19',
      'from=2026-11-05&from=2026-11-19', 'from=2026-11-05&to=2026-11-19&extra=value',
    ]) {
      expect((await fixture.request(`attendance-report?${query}`)).status).toBe(400);
    }
    expect(fixture.calls).toHaveLength(0);
  });

  it('combines current and archive reads and returns derived marks only', async () => {
    const fixture = adminFixture();
    const response = await fixture.request(path);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const raw = await response.text();
    expect(raw).not.toMatch(/attendance_code|CREDIT|fld[A-Za-z0-9]{14}/);
    const { rows } = JSON.parse(raw);
    expect(rows).toHaveLength(3);
    expect(rows.find((row: { studentId: string; classId: string }) => row.studentId === sampleId && row.classId === classId))
      .toMatchObject({
        present: 1, absent: 1, unmarked: 2,
        sessions: [
          { date: '2026-11-19', mark: 'present' }, { date: '2026-11-13', mark: 'unmarked' },
          { date: '2026-11-12', mark: 'absent' }, { date: '2026-11-06', mark: 'unmarked' },
        ],
      });
    expect(fixture.calls.length).toBeGreaterThan(0);
    expect(fixture.calls.every(({ method }: { method: string }) => method === 'GET')).toBe(true);
  });
});
