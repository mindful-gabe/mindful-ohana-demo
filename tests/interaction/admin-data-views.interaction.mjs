import { expect } from '@playwright/test';
import { classId } from './admin-fixture.mjs';
import { sampleStudent } from './fixture.mjs';
import { openAdmin, test } from './admin-support.mjs';
import { dragTouch } from './support.mjs';

test('searches Students and expands the merged enrollment history', async ({ page, roster }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  if (project.name === 'iphone') {
    await roster.capture('Swipe across the Admin navigation', async () => {
      const nav = admin.getByRole('navigation', { name: 'Admin sections' });
      const tabs = await nav.getByRole('button').evaluateAll((buttons) => buttons.map((button) => button.getBoundingClientRect().top));
      expect(new Set(tabs).size).toBe(1);
      const box = await nav.boundingBox();
      const y = Math.round(box.y + box.height / 2);
      await dragTouch(page, { x: Math.round(box.x + box.width - 24), y }, { x: Math.round(box.x + 24), y });
      await expect.poll(() => nav.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
    });
  }
  await roster.capture('Find the fixture student in Students', async () => {
    await admin.getByRole('button', { name: 'Admin menu', exact: true }).tap();
    await admin.getByRole('button', { name: /^Students Age/ }).tap();
    const search = admin.getByRole('searchbox', { name: 'Find a student' });
    await search.fill('Nobody Here');
    await expect(admin.locator('.mima-admin-empty')).toHaveText('No students match these filters.');
    await search.fill('Alpha');
    if (project.name === 'iphone') {
      const filters = admin.getByRole('button', { name: /^Filters/ });
      const age = admin.getByRole('combobox', { name: 'Age', exact: true });
      await expect(age).toBeHidden();
      await filters.tap();
      await age.selectOption('7–9');
      await expect(filters).toHaveAccessibleName('Filters (1)');
      await filters.tap();
      await expect(age).toBeHidden();
    }
    const student = admin.getByRole('article', { name: sampleStudent });
    await expect(student).toContainText('Age9');
    await expect(student).toContainText('Thu 4pm Samurai Squad');
    await expect(student.getByText('Nov 10, 2026', { exact: true })).toBeHidden();
    const summary = student.getByText('Student details', { exact: true });
    const row = await summary.boundingBox();
    expect(row.height).toBeGreaterThanOrEqual(44);
    await summary.tap({ position: { x: row.width - 16, y: row.height / 2 } });
    await expect(student.getByText('Nov 10, 2026', { exact: true })).toBeVisible();
    await student.getByRole('button', { name: sampleStudent }).tap();
    await expect(admin.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    const profile = admin.locator('.mima-admin-profile-heading');
    await expect(profile.getByRole('heading', { name: sampleStudent })).toBeVisible();
    await expect(profile.getByText('Age 9', { exact: true })).toBeVisible();
    expect((await profile.getByRole('button', { name: 'Back to list' }).boundingBox()).width).toBeGreaterThanOrEqual(44);
    await admin.getByRole('tab', { name: 'Attendance history' }).tap();
    await expect(admin.getByRole('heading', { name: 'Classes ever attended' })).toBeVisible();
    const totals = admin.locator('[aria-label="Totals"]');
    await expect(totals).toContainText(/Classes ever\s*1\s*Rank credits\s*6/);
  });
  await roster.capture('Read the merged enrollment and separate carried-over credits', async () => {
    await admin.getByRole('tab', { name: 'Enrollments', exact: true }).tap();
    const summary = admin.locator('summary').filter({ hasText: 'Thu 4pm Samurai Squad · 1 attended · 1 absent · 2 unmarked' });
    await summary.tap();
    const details = summary.locator('..');
    await expect(details.getByText('Current and historical')).toBeVisible();
    await expect(details.getByText('Nov 12, 2026', { exact: true })).toBeVisible();
  });
  expect(roster.markRequests).toHaveLength(0);
});

test('opens a class roster and filters the all-enrollments directory', async ({ page, roster }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  await roster.capture('Open a class card to see its enrollments', async () => {
    const card = admin.getByRole('button', { name: /Thu 4pm Samurai Squad/ });
    if (await card.getAttribute('aria-expanded') === 'false') await card.tap();
    await expect(card).toContainText('Square');
    await expect(admin.getByRole('button', { name: sampleStudent })).toBeVisible();
  });
  await roster.capture('Filter the enrollment directory by class and Active status', async () => {
    await admin.getByRole('button', { name: 'View class enrollments' }).tap();
    const scope = admin.getByRole('combobox', { name: 'Scope', exact: true });
    await expect(scope).toHaveValue('all');
    await scope.selectOption('current');
    await expect(admin.getByRole('heading', { name: 'Current enrollments', exact: true })).toBeVisible();
    if (project.name === 'iphone') {
      const filters = admin.getByRole('button', { name: 'Filters (1)', exact: true });
      await expect(filters).toHaveAttribute('aria-expanded', 'false');
      await filters.tap();
    }
    await expect(admin.getByRole('combobox', { name: 'Class', exact: true })).toHaveValue(classId);
    await admin.getByText('Status groups', { exact: true }).tap();
    await admin.getByRole('checkbox', { name: 'Active', exact: true }).tap();
    const table = admin.getByRole('table', { name: 'Enrollment records' });
    if (project.name === 'iphone') {
      await expect(table).toBeHidden();
      await admin.getByRole('combobox', { name: 'Sort by', exact: true }).selectOption('3:true');
      const card = admin.locator('.mima-admin-enrollment-card').filter({ hasText: sampleStudent });
      await expect(card).toContainText('Active');
      await expect(card.getByText('Nov 10, 2026', { exact: true })).toBeHidden();
      await card.getByText('Enrollment details', { exact: true }).tap();
      await expect(card.getByText('Nov 10, 2026', { exact: true })).toBeVisible();
      await expect(card.getByText('Enrolled!', { exact: true })).toBeVisible();
    } else {
      const record = table.getByRole('row').filter({ hasText: sampleStudent });
      await expect(record).toContainText('Nov 10, 2026');
      await expect(record).toContainText('Active');
    }
  });
  expect(roster.markRequests).toHaveLength(0);
});


test('jumps to a student and class from header search and retries a 503', async ({ page, roster }, { project }) => {
  const admin = await openAdmin(page, roster.capture, project.name);
  const search = admin.getByRole('searchbox', { name: 'Search students or classes' });
  await roster.capture('Find a student and retry a temporarily unavailable detail', async () => {
    let attempts = 0;
    await page.route(/\/admin-api\/students\/recDemonINWPdmjUt$/, async (route) => {
      if (++attempts > 1) return route.fallback();
      expect(route.request().method()).toBe('GET');
      await route.fulfill({ status: 503, json: {} });
    });
    await search.fill('alpha');
    await admin.getByRole('button', { name: /Sample Kid Alpha Student/ }).tap();
    await expect(admin.getByRole('alert')).toContainText('Still loading student details');
    await admin.getByRole('button', { name: 'Retry student details', exact: true }).tap();
    await expect(admin.getByRole('tab', { name: 'Overview', exact: true })).toHaveAttribute('aria-selected', 'true');
    expect(attempts).toBe(2);
  });
  await roster.capture('Find a class and open its roster', async () => {
    await search.fill('thu samurai');
    await admin.getByRole('button', { name: /Thu 4pm Samurai Squad Class/ }).tap();
    await expect(admin.getByRole('button', { name: /Thu 4pm Samurai Squad/ })).toHaveAttribute('aria-expanded', 'true');
  });
  expect(roster.markRequests).toHaveLength(0);
});
