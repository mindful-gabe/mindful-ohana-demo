import { expect } from '@playwright/test';
import { closeDetails, dragTouch, enterCoachMode, enterCoachPin, expectCoachPrompt, studentDetails, studentEye, test } from './support.mjs';
import { sampleAttendancePath, sampleStudent } from './fixture.mjs';
import { measureTargets } from './target-size.mjs';

test('student check-in cycles through Absent, unmarked and Present', async ({ page, roster }) => {
  const photo = page.getByRole('button', { name: new RegExp(`^${sampleStudent}\\.`) });
  await expect(photo).toHaveAttribute('aria-pressed', 'true');
  for (const [mark, present, absent] of [['Absent', false, true], ['Not yet marked', false, false], ['Present', true, false]]) {
    await roster.capture(`Mark student ${mark}`, async () => {
      const [response] = await Promise.all([
        page.waitForResponse((res) => new URL(res.url()).pathname === sampleAttendancePath &&
          res.request().method() === 'PATCH', { timeout: 7500 }),
        photo.tap(),
      ]);
      expect(response.ok()).toBe(true);
      await expect(photo).toHaveAccessibleName(new RegExp(`^Sample Kid Alpha\\. ${mark}\\.`));
      await expect(photo).toHaveAttribute('aria-pressed', String(present));
      expect(roster.markRequests.at(-1)).toEqual({ present, absent });
    });
  }
  expect(roster.markRequests).toHaveLength(3);
});

test('opens and closes student details by touch', async ({ page, roster }) => {
  await roster.capture('Open student detail', async () => {
    await studentEye(page).tap();
    await expect(studentDetails(page)).toBeVisible();
    await expect(studentDetails(page).getByRole('heading', { name: new RegExp(`^${sampleStudent}(?:,|$)`) })).toBeVisible();
  });
  await roster.capture('Close student detail', async () => {
    await closeDetails(page).tap();
    await expect(studentDetails(page)).toBeHidden();
    await expect(studentEye(page)).toBeVisible();
  });
});

test('enters Coach Mode and opens and closes the coach menu', async ({ page, roster }, { project }) => {
  await enterCoachMode(page, roster.capture, project.name);
  const toggle = page.getByTestId('coach-menu');
  const menu = page.getByRole('menu', { name: 'Coach tools' });
  await roster.capture('Open coach menu', async () => {
    await toggle.tap();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(menu).toBeVisible();
  });
  await roster.capture('Close coach menu', async () => {
    // The menu has a scrim. Tap it to dismiss instead of forcing a tap through it.
    const scrim = page.locator('.coach-menu__scrim');
    await scrim.tap({ position: { x: 8, y: 8 } });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(menu).toBeHidden();
  });
});

test('reviews a purchase from student detail and stops at Confirm', async ({ page, roster }, { project }) => {
  const purchase = page.getByRole('dialog', { name: 'Purchase', exact: true });
  await roster.capture('Open student detail for purchase', async () => {
    await studentEye(page).tap();
    await expect(studentDetails(page)).toBeVisible();
  });
  await roster.capture('Open Purchase', async () => {
    await studentDetails(page).getByRole('button', { name: 'Purchase', exact: true }).tap();
    // v1.14.20: on the phone (Coach view) "Purchase" is a tab with an "Open Purchase" button
    const open = studentDetails(page).getByRole('button', { name: 'Open Purchase', exact: true });
    if (await open.count()) await open.tap();
    await expect(purchase).toBeVisible();
    await expect(purchase.getByText(`For ${sampleStudent}.`, { exact: false })).toBeVisible();
  });
  await roster.capture('Choose one-day uniform rental', async () => {
    await purchase.getByRole('button', { name: /One-day uniform rental/i }).tap();
    // Since v1.14.27 every device signs in at launch, so the iPad may not ask again.
    const paid = purchase.getByRole('radio', { name: /Already paid/i });
    await expect(page.locator('.review-pick, .pinpad').first().or(paid)).toBeVisible();
  });
  if (await page.locator('.review-pick, .pinpad').count()) await enterCoachPin(page, roster.capture, project.name);
  await roster.capture('Choose Already paid', async () => {
    const method = purchase.getByRole('radio', { name: /Already paid/i });
    await expect(method).toBeEnabled();
    await method.tap();
    await expect(method).toHaveAttribute('aria-checked', 'true');
  });
  await roster.capture('Choose Cash', async () => {
    await purchase.getByRole('button', { name: 'Cash', exact: true }).tap();
    await expect(purchase.getByRole('button', { name: 'Cash', exact: true })).toHaveClass(/chip--on/);
  });
  await roster.capture('Confirm screen, before recording', async () => {
    await purchase.getByRole('button', { name: /^Review \$10(?:\.00)?$/ }).tap();
    await expect(purchase.getByText('Confirm', { exact: true })).toBeVisible();
    await expect(purchase.getByRole('button', { name: /Record \$10.*with my PIN/i })).toBeVisible();
    expect(roster.markRequests).toHaveLength(0);
  });
  await roster.capture('Close Purchase without recording', async () => {
    await purchase.getByRole('button', { name: 'Close', exact: true }).tap();
    await expect(purchase).toBeHidden();
  });
});

test('opens the end-of-day Look Up confirmation and cancels', async ({ page, roster }, { project }) => {
  await enterCoachMode(page, roster.capture, project.name);
  const complete = page.getByRole('button', { name: 'Mark attendance completed' });
  const check = page.getByRole('alertdialog', { name: 'Look Up!' });
  const unmarked = page.locator('.grid .card--mark-blank');
  const unmarkedBefore = await unmarked.count();
  expect(unmarkedBefore, 'The mock roster must have an unmarked student').toBeGreaterThan(0);
  await roster.capture('Tap Mark completed and open Look Up', async () => {
    await complete.tap();
    await expect(check).toBeVisible();
    await expect(check.getByRole('listitem').filter({ hasText: /Trial Kid Zulu/ })).toBeVisible();
  });
  await roster.capture('Look Up confirmation choices appear', async () => {
    await expect(check.getByRole('button', { name: /Mark them absent/i })).toBeVisible();
    await expect(check.getByRole('button', { name: 'Whoops, cancel' })).toBeVisible();
  });
  await roster.capture('Cancel and leave attendance open', async () => {
    await check.getByRole('button', { name: 'Whoops, cancel' }).tap();
    await expect(check).toBeHidden();
    await expect(complete).toBeEnabled();
    await expect(unmarked).toHaveCount(unmarkedBefore);
    expect(roster.markRequests).toHaveLength(0);
  });
});

test('swipes the header and uses both arrows to navigate dates', async ({ page, roster }) => {
  const date = page.locator('.dateheader');
  async function swipe(direction) {
    const { x, y, width, height } = await date.boundingBox();
    const start = Math.round(x + width * (direction < 0 ? 0.8 : 0.2));
    const line = Math.round(y + height * 0.5);
    const end = Math.min(page.viewportSize().width - 5, Math.max(5, start + 96 * direction));
    await dragTouch(page, { x: start, y: line }, { x: end, y: line });
  }
  // v1.14.20/24 (Gabe 21 Nov 2026: "Never land on a date with no classes, on open or on swipe"): swipes and arrows step to the
  // next / previous CLASS date. This fixture has rows only today (Thu 19 Nov) and on earlier Tuesdays/Thursdays, so forward
  // there is no class within 3 weeks (the app stays on Thursday and says so) and back is Tuesday 17 Nov.
  await roster.capture('Swipe left: no class within 3 weeks here, so it stays on Thursday and says so', async () => {
    await swipe(-1);
    await expect(page.locator('.toast')).toContainText(/No classes found in the next 3 weeks/);
    await expect(date).toHaveAccessibleName(/Thu.*November 19|Thu.*Nov 19/i);
    await expect(date.locator('.dateheader__sub--today')).toBeVisible();
    await expect(date).toHaveAttribute('aria-expanded', 'false');
  });
  await roster.capture('Swipe right straight to Tuesday (the previous class date)', async () => {
    await swipe(1);
    await expect(date).toHaveAccessibleName(/Tue.*November 17|Tue.*Nov 17/i);
    await expect(date.locator('.dateheader__sub--past')).toBeVisible();
  });
  await roster.capture('Arrow right back to Thursday', async () => {
    await date.press('ArrowRight');
    await expect(date).toHaveAccessibleName(/Thu.*November 19|Thu.*Nov 19/i);
    await expect(date.locator('.dateheader__sub--today')).toBeVisible();
  });
  await roster.capture('Arrow left to Tuesday', async () => {
    await date.press('ArrowLeft');
    await expect(date).toHaveAccessibleName(/Tue.*November 17|Tue.*Nov 17/i);
  });
  await roster.capture('Arrow right back to Thursday again', async () => {
    await date.press('ArrowRight');
    await expect(date.locator('.dateheader__sub--today')).toBeVisible();
  });
});

test.describe('long mock roster', () => {
  test.use({ longRoster: true });

  test('touch-scrolls to the footer and keeps the last roster card above it', async ({ page, roster }, testInfo) => {
    const footer = page.locator('.footer');
    const last = page.locator('.grid .card').last();
    const position = () => last.evaluate((card) => {
      let scroller = document.scrollingElement;
      for (let element = card.parentElement; element; element = element.parentElement) {
        if (/^(auto|scroll)$/.test(getComputedStyle(element).overflowY) && element.scrollHeight > element.clientHeight) {
          scroller = element;
          break;
        }
      }
      const clipBottom = scroller === document.scrollingElement ? innerHeight : scroller.getBoundingClientRect().bottom;
      return { y: scroller.scrollTop, max: scroller.scrollHeight - scroller.clientHeight, clipBottom };
    });
    let initial;
    await roster.capture('Show a roster longer than the viewport', async () => {
      initial = await position();
      expect(initial.max, 'The long mock roster requires scrolling').toBeGreaterThan(1);
    });
    await roster.capture('Touch-scroll to the roster footer', async () => {
      const dock = await footer.boundingBox();
      const { width, height } = page.viewportSize();
      const from = { x: Math.round(width / 2), y: Math.round(Math.min(height, dock.y, initial.clipBottom) - 12) };
      const to = { x: from.x, y: Math.round(height * 0.32) };
      for (let attempt = 0; attempt < 8; attempt++) {
        const current = await position();
        if (current.max - current.y <= 1) break;
        await dragTouch(page, from, to);
        await expect.poll(async () => (await position()).y, { message: 'A vertical finger drag should scroll the roster' })
          .toBeGreaterThan(current.y);
      }
      const final = await position();
      await expect(footer).toBeInViewport();
      const cardBox = await last.boundingBox();
      const footerBox = await footer.boundingBox();
      const metrics = { initial, final, lastCard: cardBox, footer: footerBox, viewport: { width, height } };
      await testInfo.attach('footer geometry', { body: JSON.stringify(metrics, null, 2), contentType: 'application/json' });
      expect(final.max - final.y, 'Touch gestures reach the roster scroll limit').toBeLessThanOrEqual(1);
      expect(cardBox.y, 'Last card top is in the viewport').toBeGreaterThanOrEqual(0);
      expect(cardBox.y + cardBox.height, 'Last card bottom clears the docked footer and any scroll clipping')
        .toBeLessThanOrEqual(Math.min(footerBox.y, final.clipBottom, height) + 0.5);
    });
  });
});

test('enabled interactive controls have 44 × 44 CSS pixel touch targets', async ({ page, roster }, testInfo) => {
  async function audit(label, scope) {
    const targets = await measureTargets(scope);
    await testInfo.attach(`targets - ${label}`, { body: JSON.stringify(targets, null, 2), contentType: 'application/json' });
    expect(targets.length, `Enabled controls measured on ${label}`).toBeGreaterThan(0);
    const undersized = targets.filter(({ hit: [width, height] }) => width < 44 || height < 44);
    const summary = [...new Set(undersized.map(({ label: target, hit }) => `${target} (${hit.join(' × ')})`))];
    expect.soft(summary, `Touch targets under 44 × 44 on ${label}`).toEqual([]);
  }

  await roster.capture('Measure Student Mode targets', () => audit('Student Mode roster', page.locator('body')));
  await roster.capture('Measure student detail targets', async () => {
    await studentEye(page).tap();
    await expect(studentDetails(page)).toBeVisible();
    await audit('student detail', studentDetails(page));
  });
  await roster.capture('Close audited student detail', async () => {
    await closeDetails(page).tap();
    await expect(studentDetails(page)).toBeHidden();
  });
  await enterCoachMode(page, roster.capture, testInfo.project.name);
  await roster.capture('Measure Coach Mode targets', () => audit('Coach Mode roster', page.locator('body')));
  await roster.capture('Measure open coach menu targets', async () => {
    await page.getByTestId('coach-menu').tap();
    const menu = page.getByRole('menu', { name: 'Coach tools' });
    await expect(menu).toBeVisible();
    await audit('coach menu', menu);
  });
});
