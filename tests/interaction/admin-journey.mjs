import { expect } from '@playwright/test';
import { sampleStudent } from './fixture.mjs';

export async function tourAdmin(admin, project, capture) {
  const nav = admin.getByRole('navigation', { name: 'Admin sections' });
  const menu = () => nav.getByRole('button', { name: 'Admin menu', exact: true }).tap();
  const visit = async (label) => {
    await menu();
    await admin.getByRole('main').getByRole('button', { name: label }).tap();
  };

  await expect(admin.getByText('In sync', { exact: true })).toBeVisible();
  await expect(admin.locator('.mima-admin-square-banner')).toContainText('Out of sync');
  const tuesday = admin.getByRole('button', { name: /Tue 4pm Samurai Squad/ });
  if (await tuesday.getAttribute('aria-expanded') === 'false') await tuesday.tap();
  await expect(tuesday).toContainText(/8\s*Enrolled/);
  const roster = admin.locator('.mima-admin-class-body:not([hidden])');
  await expect(roster.getByRole('row')).toHaveCount(9);
  const rosterButton = await roster.getByRole('button', { name: 'View class enrollments' }).boundingBox();
  expect(rosterButton.width).toBeGreaterThanOrEqual(44);
  expect(rosterButton.height).toBeGreaterThanOrEqual(44);
  await capture('classes-square');

  await menu();
  await expect(admin.getByRole('heading', { name: 'Admin menu', exact: true })).toBeVisible();
  await capture('menu');

  await visit(/^All enrollments/);
  await expect(admin.getByText('14 enrollments', { exact: true })).toBeVisible();
  await capture('enrollments');
  if (project === 'iphone') {
    await admin.getByRole('button', { name: 'Filters', exact: true }).tap();
    await capture('enrollments-filters');
  }

  const scope = admin.getByRole('combobox', { name: 'Scope', exact: true });
  await scope.selectOption('current');
  await expect(admin.getByRole('heading', { name: 'Current enrollments', exact: true })).toBeVisible();
  await expect(admin.getByText('14 enrollments', { exact: true })).toBeVisible();
  await capture('current-enrollments');

  await visit(/^Enrollments by day/);
  await admin.getByRole('button', { name: 'Thursday', exact: true }).tap();
  const dayStudent = admin.locator('.mima-admin-day-students li').filter({ hasText: sampleStudent });
  await expect(dayStudent.getByText('Enrolled!', { exact: true })).toBeVisible();
  const rosterCsv = admin.getByRole('button', { name: 'Download roster CSV', exact: true });
  await expect(rosterCsv).toBeInViewport();
  await capture('enrollments-by-day');
  await admin.getByRole('button', { name: 'Preview sign-in sheet', exact: true }).tap();
  const sheet = admin.page().getByRole('dialog', { name: 'Class sign-in sheet', exact: true });
  await expect(sheet.getByRole('rowheader', { name: sampleStudent })).toBeVisible();
  await capture('class-sign-in-sheet');
  await sheet.getByRole('button', { name: 'Close preview', exact: true }).tap();

  await visit(/^Pause returns/);
  await expect(admin.getByRole('region', { name: 'Returning soon' })).toContainText('Nov 26, 2026');
  await capture('pause-returns');

  await visit(/^Square store catalog/);
  await expect(admin.getByRole('article', { name: 'One-day uniform rental' })).toContainText('$10.00');
  await expect(admin.getByRole('article', { name: 'Gi rental · 1 month' })).toContainText('$30.00');
  await capture('store-catalog');

  await visit(/^Students Age/);
  const student = admin.getByRole('article', { name: sampleStudent });
  await expect(student).toContainText('Sample Guardian');
  await capture('students');
  if (project === 'iphone') {
    const filters = admin.getByRole('button', { name: 'Filters', exact: true });
    await filters.tap();
    await capture('students-filters');
    await filters.tap();
  }

  await student.getByRole('button', { name: sampleStudent, exact: true }).tap();
  await expect(admin.getByRole('tabpanel', { name: 'Overview' })).toContainText('Sample Family Plan');
  await capture('student-overview');
  await admin.getByRole('tab', { name: 'Enrollments', exact: true }).tap();
  await expect(admin.getByRole('tabpanel', { name: 'Enrollments' })).toContainText('Thu 4pm Samurai Squad');
  await capture('student-enrollments');
  await admin.getByRole('tab', { name: 'Attendance history' }).tap();
  await expect(admin.getByRole('heading', { name: 'Classes ever attended' })).toBeVisible();
  await capture('student-attendance-history');

  await visit(/^Guardian directory/);
  await admin.getByRole('searchbox', { name: 'Student or guardian name' }).fill('Alpha');
  await admin.getByRole('button', { name: 'Search', exact: true }).tap();
  await expect(admin.getByRole('article', { name: 'Sample Guardian' })).toContainText('family@example.invalid');
  await capture('guardian-directory');

  await nav.getByRole('button', { name: 'Attendance report', exact: true }).tap();
  await admin.getByLabel('Start date').fill('2026-11-12');
  await admin.getByLabel('End date').fill('2026-11-19');
  await admin.getByRole('button', { name: 'Run report' }).tap();
  await expect(admin.getByRole('heading', { name: 'Nov 12, 2026 to Nov 19, 2026' })).toBeVisible();
  await expect(admin.getByRole('searchbox')).toHaveCount(1);
  const counts = admin.locator('.mima-admin-report-counts').first();
  await expect(counts).toHaveCSS('display', 'grid');
  await expect(counts.locator('dt')).toHaveText(['Present', 'Absent', 'Unmarked', 'Rate']);
  await expect(admin.getByRole('button', { name: 'Download report CSV', exact: true })).toBeInViewport();
  await capture('attendance-report');

  await nav.getByRole('button', { name: 'Billing overview', exact: true }).tap();
  await expect(admin.getByRole('row', { name: /^Spark/ })).toContainText('$125.00');
  await capture('billing-overview');
  const system = admin.getByRole('button', { name: 'Spark', exact: true });
  await system.tap();
  const plans = admin.getByRole('region', { name: 'Spark plans' });
  await expect(plans).toContainText('Sample Family Plan');
  await capture('billing-system-plans');
  await system.tap();
  const actions = admin.getByRole('group', { name: 'Billing actions' });
  await expect(actions.getByRole('button', { name: 'Refresh', exact: true })).toBeVisible();
  await expect(actions.getByRole('button', { name: 'View billing by student', exact: true })).toBeVisible();
  const csv = actions.getByRole('button', { name: 'Download billing coverage CSV', exact: true });
  await csv.scrollIntoViewIfNeeded();
  await expect(csv).toBeInViewport();
  await capture('billing-coverage-csv');
  await admin.getByRole('button', { name: 'View billing by student' }).tap();
  await expect(admin.getByText('Sample Family Plan').first()).toBeVisible();
  await expect(admin.getByRole('searchbox', { name: 'Find a student' })).toHaveAttribute('placeholder', 'Student name');
  await capture('billing-by-student');

  await visit(/^Data Health/);
  await expect(admin.getByRole('heading', { name: 'Data Health', exact: true })).toBeVisible();
  const current = nav.getByRole('button', { name: 'Data Health', exact: true });
  await expect(current).toHaveAttribute('aria-current', 'page');
  await expect(current).toBeInViewport();
  await expect(nav.getByRole('button', { name: 'Admin menu', exact: true })).not.toHaveAttribute('aria-current');
  const issues = admin.locator('.mima-admin-health-check');
  await expect(issues).toHaveCount(5);
  await expect(issues.locator('summary').filter({ hasText: /Checking|Check failed/ })).toHaveCount(0);
  await capture('data-health');
  const mismatches = issues.filter({ hasText: 'Square spot mismatches' });
  await expect(mismatches.locator('.mima-admin-chip[data-tone="urgent"]')).toHaveText('1');
  await expect(issues.filter({ hasText: 'Students missing date of birth' }).locator('.mima-admin-chip[data-tone="warning"]')).toHaveText('1');
  await mismatches.locator('summary').tap();
  await expect(mismatches.getByText('Square: 1 · Airtable: 0')).toBeVisible();
  await capture('data-health-mismatches');

  await visit(/^Settings & feature flags/);
  await expect(admin.getByRole('columnheader', { name: /TEST Current site/ })).toBeVisible();
  await capture('feature-settings');
}
