import { expect, it } from 'vitest';
// @ts-expect-error existing fixture is plain JavaScript
import { adminFixture, sampleId } from './interaction/admin-fixture.mjs';

it('rejects missing privileges and write methods across the Admin GET routes before contacting Airtable', async () => {
  const fixture = adminFixture();
  for (const path of ['classes', 'enrollments-by-day', 'store-catalog', 'square', 'billing', 'students', 'student-names', `students/${sampleId}`,
    'enrollments?scope=all', 'data-health?issue=student-dob', 'guardians?name=Sample', 'attendance-report?from=2026-11-01&to=2026-11-19', 'feature-settings']) {
    expect((await fixture.request(path, { device: false })).status).toBe(401);
    expect((await fixture.request(path, { coach: false })).status).toBe(403);
    expect((await fixture.request(path, { personal: false })).status).toBe(403);
    expect((await fixture.request(path, { method: 'POST' })).status).toBe(405);
    expect((await fixture.request(path, { method: 'PATCH' })).status).toBe(405);
    expect((await fixture.request(path, { method: 'DELETE' })).status).toBe(405);
  }
  expect(fixture.calls).toHaveLength(0);
});

it('rejects unrecognized query parameters on every simple read, while unknown routes remain 404', async () => {
  const fixture = adminFixture();
  for (const path of ['access', 'classes', 'enrollments-by-day', 'store-catalog', 'square', 'billing', 'students', 'student-names', `students/${sampleId}`, 'feature-settings']) {
    expect((await fixture.request(`${path}?unexpected=1`)).status).toBe(400);
  }
  expect((await fixture.request('unknown?unexpected=1')).status).toBe(404);
  expect(fixture.calls).toHaveLength(0);
});
