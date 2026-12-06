/** @vitest-environment happy-dom */
import { render } from 'preact';
import { expect, it } from 'vitest';
import { ClassSquareSync } from '../src/admin/ClassSquareSync';
import type { AdminClass, SquareCheck } from '../src/admin/types';

const entry: AdminClass = { id: 'class', code: 'ID_01', name: 'Minis', status: 'Active', capacity: 8, filled: 6, available: 2, enrollments: [] };

it('distinguishes matches, overbooked classes, mismatches and unknown Square availability', () => {
  const host = document.createElement('div');
  const check = (square: SquareCheck | null, available = entry.available) => {
    render(<ClassSquareSync entry={{ ...entry, available, square }} />, host);
    return host.textContent;
  };
  expect(check({ status: 'checked', available: 2 })).toBe('In sync · Square has 2');
  expect(check({ status: 'checked', available: 0 }, -1)).toBe('In sync · Square has 0');
  expect(check({ status: 'checked', available: 1 })).toContain('Out of sync Square has 1 · Airtable has 2');
  expect(host.textContent).toContain('Adjust inventory in Square');
  expect(host.querySelector('.mima-admin-square-banner svg[aria-hidden=true]')).not.toBeNull();
  expect(check({ status: 'checked', available: 1 }, null)).toBe('Unknown · Airtable availability is missing');
  expect(check({ status: 'unconfigured' })).toBe('Square check off');
  expect(check({ status: 'untracked' })).toBe('Unknown · Square not tracking stock');
  expect(check(null)).toBe('Unknown · No Square product');
  expect(check({ status: 'unavailable' })).toBe('Unknown · Could not read Square');
});
