import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { plural } from '../src/admin/plural';

describe('Admin status plurals', () => {
  it.each([
    [0, '0 classes · 0 enrollments', '0 enrollments', '0 students', '0 of 0 flags shown.'],
    [1, '1 class · 1 enrollment', '1 enrollment', '1 student', '1 of 1 flag shown.'],
    [2, '2 classes · 2 enrollments', '2 enrollments', '2 students', '2 of 2 flags shown.'],
  ] as const)('formats status strings for %i', (count, waitlist, enrollments, students, flags) => {
    expect(`${count} ${plural(count, 'class', 'classes')} · ${count} ${plural(count, 'enrollment')}`).toBe(waitlist);
    expect(`${count} ${plural(count, 'enrollment')}`).toBe(enrollments);
    expect(`${count} ${plural(count, 'student')}`).toBe(students);
    expect(`${count} of ${count} ${plural(count, 'flag')} shown.`).toBe(flags);
  });
});

describe('Screen scoped panel padding', () => {
  it.each([
    ['trials-waitlist.css', 'mima-admin-waitlist'],
    ['attendance-trends.css', 'mima-admin-trends'],
    ['feature-flags-view.css', 'mima-admin-flags-view'],
  ])('%s gives its own panels 16px padding', (file, root) => {
    const css = readFileSync(`src/admin/${file}`, 'utf8');
    expect(css).toMatch(new RegExp(`\\.${root}\\s+\\.mima-admin-panel\\s*\\{[^}]*\\bpadding:\\s*16px\\s*;[^}]*\\}`));
  });
});
