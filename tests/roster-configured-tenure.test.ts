import { expect, it } from 'vitest';
import { configuredStaffStart } from '../src/domain/roster';
import { tenureLine } from '../src/domain/tenure';

const EXPECTED = 'Member since 2026 (9 mos)'; // v1.14.128: was 'Connected for 9 months'

it('uses the verified historical start for Milo regardless of how the roster was loaded', () => {
  const label = (name: string, rosterStart: string | null) => tenureLine({
    role: 'coach', headCoach: false, start: configuredStaffStart(name) ?? rosterStart, today: '2026-11-22',
  });
  expect(label('Coach Milo Hartwell', '2026-02-02')).toBe(EXPECTED);
  expect(label('Milo Hartwell', '2026-08-15')).toBe(EXPECTED);
  expect(label('Coach Milo Hartwell', null)).toBe(EXPECTED);
});
