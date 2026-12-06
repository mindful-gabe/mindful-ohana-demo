import { expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { classId, sampleId } from './admin-fixture.mjs';
import { origin, sampleStudent } from './fixture.mjs';
import { birthdayReport } from '../admin-birthdays.fixture.ts';

// Registration is checked from this checkout, not inferred from an absent UI
// button (which could conceal a broken enabled gate).
const menuSource = readFileSync(new URL('../../src/admin/AdminMenu.tsx', import.meta.url), 'utf8');
export const trialsRegistered = /key:\s*['"]trials-waitlist['"]/.test(menuSource);
export const newScreenRoutes = ['attendance-trends', 'contacts', 'feature-flags', 'admin-declutter', 'trials-waitlist', 'birthdays'];
export const registeredStatusRoutes = newScreenRoutes.filter((name) => name !== 'trials-waitlist' || trialsRegistered);

function reports() {
  const metrics = {
    recent: { from: '2026-10-23', to: '2026-11-19', scheduled: 4, attended: 2, rate: 50 },
    previous: { from: '2026-09-25', to: '2026-10-22', scheduled: 4, attended: 4, rate: 100 },
    drop: 50, absenceStreak: 2, lastAttended: '2026-11-05', daysSinceLastAttended: 14,
  };
  return {
    birthdays: birthdayReport(),
    'attendance-trends': {
      asOf: '2026-11-19', historyFrom: '2026-09-25',
      enrollments: [{ ...metrics, studentId: sampleId, studentName: sampleStudent,
        enrollmentId: 'recDemoDKrFIWBwhy', classId, className: 'Sample Thursday class', day: 'Thursday' }],
      students: [{ ...metrics, studentId: sampleId, studentName: sampleStudent,
        fallingClasses: [{ classId, className: 'Sample Thursday class', drop: 50 }] }],
    },
    contacts: {
      asOf: '2026-11-19', availability: { emergencyContact: false, preferredContact: false },
      students: [{ studentId: sampleId, studentName: sampleStudent,
        classes: [{ id: classId, name: 'Sample Thursday class', day: 'Thursday', time: '16:00',
          code: null, dayOfWeek: 'Thursday', enrollmentId: 'recDemoDKrFIWBwhy', status: 'Active', contactStatus: 'Active' }],
        guardians: [{ id: 'fixture-guardian', name: 'Sample Guardian', relationship: 'Parent',
          phone: '808-555-0100', email: 'guardian@example.invalid', preferredContact: null }],
        emergencyContact: null,
        flags: { noGuardian: false, missingPhone: false, missingEmail: false, duplicatePhoneFamilies: 0 },
      }],
      staff: [{ id: 'fixture-staff', name: 'Sample Coach', role: 'Coach' }],
    },
    'feature-flags': {
      currentSite: 'TEST', flags: [{ name: 'MIMA_ADMIN_APP', label: 'Admin app', group: 'Admin',
        TEST: { enabled: true, source: 'set on this site' }, LIVE: { enabled: null, source: 'not computed' } }],
      notInRegistry: ['MIMA_ADMIN_TRENDS'],
    },
    // Declutter currently has only a status route.
    'admin-declutter': { groups: [] },
    // Shape: src/admin/trialsWaitlistTypes.ts (TrialsWaitlistReport).
    'trials-waitlist': {
      asOf: '2026-11-19',
      week: { from: '2026-11-16', to: '2026-11-22' },
      totals: { trialsThisWeek: 1, waitlisted: 0, classesWithOpenSpots: 1 },
      classes: [{
        id: 'fixture-class', name: 'Samurai Squad 5', code: null, status: 'Active', dayOfWeek: 'Thursday', day: 'Thu',
        time: '4pm', capacity: 12, filled: 8, available: 4, readyToOffer: true,
        enrollments: [{
          enrollmentId: 'fixture-enrollment', studentId: 'fixture-trial', studentName: 'Trial Kid Zulu', status: 'Trial',
          enrollmentStatus: 'Trial', startDate: '2026-11-19', createdDate: '2026-11-12', waitingSince: null,
          daysWaiting: null, age: 9, birthMonth: null,
        }],
      }],
    },
  };
}

// Layer only the new reads over admin-support's real Admin access/data fixture.
// Route registration happens before roster navigation via an automatic fixture.
export async function installNewScreensFixture(page, enabled) {
  const calls = [];
  const data = reports();
  await page.route(`${origin}/admin-api/**`, async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.slice('/admin-api/'.length);
    const feature = path.replace(/\/status$/, '');
    if (!newScreenRoutes.includes(feature)) return route.fallback();
    expect(request.method()).toBe('GET');
    calls.push(path);
    if (path.endsWith('/status')) return route.fulfill({ json: { enabled } });
    expect(enabled, 'Disabled features must not request their reports').toBe(true);
    return route.fulfill({ json: data[feature] });
  });
  return calls;
}
