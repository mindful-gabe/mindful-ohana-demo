import { createHash } from 'node:crypto';
import { expect, test as base } from '@playwright/test';
import { origin, rosterTime, sampleAttendancePath, sampleStudent } from './fixture.mjs';
import { fixtureCoachPasscode, fixtureSharedCoachPasscode } from './coach-login-fixture.mjs';

const authPaths = new Set(['/api/auth', '/api/auth/coach', '/api/auth/open', '/api/auth/trusted', '/api/auth/coach-trusted', '/api/review/auth', '/api/session/refresh']);

export const test = base.extend({
  longRoster: [false, { option: true }],
  phoneSignInOnLaunch: [false, { option: true }],
  roster: async ({ page, context, longRoster }, use, testInfo) => {
    const markRequests = [];
    const blocked = [];
    // The harness has a per-IP limit. Give each fresh browser context its own
    // documentation-range mock IP so unrelated scenarios don't share a quota.
    const id = createHash('sha256').update(testInfo.testId).digest();
    const mockIp = `198.51.100.${1 + id[0] % 254}`;
    await context.route('**/*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      const headers = { ...request.headers(), 'x-test-ip': mockIp };
      if (url.origin !== origin) {
        blocked.push(`${method} ${url.origin}`);
        return route.abort('blockedbyclient');
      }
      if (method === 'POST' && url.pathname === '/api/beacon') return route.fulfill({ status: 204 });
      if (method === 'POST' && url.pathname === '/api/auth/offline-coaches') {
        // These scenarios use online sign-in and have no saved offline passcodes.
        return route.fulfill({ json: { coaches: [] } });
      }
      if (method === 'PATCH' && url.pathname === sampleAttendancePath) {
        const patch = request.postDataJSON();
        const fields = Object.keys(patch).sort().join(',');
        if (fields === 'absent,present' && typeof patch.present === 'boolean' &&
            typeof patch.absent === 'boolean' && !(patch.present && patch.absent)) {
          markRequests.push(patch);
          return route.continue({ headers });
        }
      }
      if (longRoster && method === 'GET' && url.pathname === '/api/roster') {
        // Extend the mock GET result for this browser only. The fake server
        // keeps its original rows and the added cards have no write path.
        const response = await route.fetch({ headers, maxRedirects: 0 });
        if (!response.ok()) return route.fulfill({ response });
        const body = await response.json();
        const sample = body.rows.find((row) => row.studentName === sampleStudent);
        if (sample) {
          const extra = Array.from({ length: 16 }, (_, index) => ({
            ...sample,
            id: `recEXT${String(index).padStart(11, '0')}`,
            studentId: `recEXS${String(index).padStart(11, '0')}`,
            studentName: `Sample Kid Scroll ${String(index + 1).padStart(2, '0')}`,
          }));
          body.rows.push(...extra);
        }
        return route.fulfill({ json: body });
      }
      if (['GET', 'HEAD'].includes(method) || (method === 'POST' && authPaths.has(url.pathname))) {
        return route.continue({ headers });
      }
      blocked.push(`${method} ${url.pathname}`);
      return route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', (socket) => socket.close());
    await page.clock.install({ time: new Date(rosterTime) });
    let step = 0;
    const capture = (label, run) => test.step(label, async () => {
      const name = `${String(++step).padStart(2, '0')}-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, '')}.png`;
      const path = testInfo.outputPath(name);
      try {
        return await run();
      } finally {
        if (!page.isClosed()) {
          await page.screenshot({ path, animations: 'disabled', timeout: 5000 });
          await testInfo.attach(name, { path, contentType: 'image/png' });
        }
      }
    });

    try {
      await capture('Student Mode roster', async () => {
        await page.goto('/');
        await expect(page.locator('.intro')).toBeHidden();
        // Fresh devices now unlock through CoachLoginPanel on every project.
        // Keep phoneSignInOnLaunch as a compatibility option for existing callers;
        // the launch login itself is no longer optional on either device type.
        await expect(page.getByRole('dialog', { name: "Who's coaching?", exact: true })).toBeVisible();
        await enterCoachPin(page, capture, testInfo.project.name);
        // The harness disables one-PIN iPad sign-in. Phones still open in Coach Mode.
        const badge = testInfo.project.name === 'iphone'
          ? page.getByRole('button', { name: 'Coach Mode · Gabe is on.', exact: true })
          : page.getByRole('button', { name: /Student Mode.*enter coach mode/i });
        await expect(badge).toBeVisible();
        await expect(page.locator('.grid .card')).toHaveCount(longRoster ? 24 : 8);
        await expect(page.getByRole('button', { name: new RegExp(`^${sampleStudent}\\.`) })).toBeVisible();
        expect(await page.evaluate(() => navigator.maxTouchPoints)).toBeGreaterThan(0);
      });
      await use({ capture, markRequests });
    } finally {
      expect(blocked, 'Unexpected network operations were blocked before reaching an upstream service').toEqual([]);
    }
  },
});

export async function enterCoachMode(page, capture, projectName) {
  // v1.14.20: the phone is already in Coach Mode (signed in at launch)
  if (projectName === 'iphone' && (await page.getByRole('button', { name: /Coach Mode.*is on/i }).count())) {
    await capture('Coach Mode roster (phone: since launch)', async () => {
      await expect(page.getByRole('button', { name: /Coach Mode.*is on/i })).toBeVisible();
    });
    return;
  }
  let prompted = true;
  await capture('Open Coach Mode PIN prompt', async () => {
    await page.getByRole('button', { name: /Student Mode.*enter coach mode/i }).tap();
    // With one-PIN iPad sign-in disabled, entering Coach Mode requires its own PIN.
    const onBadge = page.getByRole('button', { name: /Coach Mode.*is on/i });
    await expect(page.locator('.review-pick, .pinpad').first().or(onBadge)).toBeVisible();
    prompted = (await page.locator('.review-pick, .pinpad').count()) > 0;
    if (projectName !== 'iphone') expect(prompted, 'iPad must ask for a PIN to enter Coach Mode').toBe(true);
  });
  if (prompted) await enterCoachPin(page, capture, projectName);
  await capture('Coach Mode roster', async () => {
    await expect(page.getByRole('button', { name: /Coach Mode.*is on/i })).toBeVisible();
  });
}

export async function expectCoachPrompt(page, projectName) {
  await expect(page.locator('.review-pick, .pinpad').first()).toBeVisible();
}

export async function enterCoachPin(page, capture, projectName) {
  // Admin callers may already be signed in on the phone. Do not reopen a pad.
  if (projectName === 'iphone' && !(await page.locator('.review-pick, .pinpad').count())) {
    await expect(page.getByRole('button', { name: 'Coach Mode · Gabe is on.', exact: true })).toBeVisible();
    return;
  }
  const picker = page.locator('.review-pick');
  const personal = await picker.count() > 0;
  if (personal) {
    await capture('Select the fixture coach', async () => {
      await picker.getByRole('button', { name: /^Gabe\b/ }).tap();
      await expect(page.locator('.pinpad')).toBeVisible();
    });
  }
  await capture('Enter the fixture coach passcode', async () => {
    const pad = page.locator('.pinpad');
    await expect(pad).toBeVisible();
    const passcode = personal ? fixtureCoachPasscode : fixtureSharedCoachPasscode;
    // Password inputs have no implicit textbox role; use their accessible label.
    const input = pad.getByLabel('PIN (letters or digits)', { exact: true });
    if (await input.count()) {
      // PersonalPinSheet's non-coach-mode prompts retain the text-entry variant.
      await input.fill(passcode);
      await pad.locator('.pinpad__confirm').tap();
    } else {
      await expect(pad.locator('.pin-key').first()).toBeVisible();
        // Real key events; PinPad auto-submits the fourth digit.
      // v1.14.37 (Gabe 5:17 PM): staff PINs are numbers only, so no A-Z keypad anywhere.
      await expect(pad.locator('.pin-key--letter')).toHaveCount(0);
      for (const key of passcode) await page.keyboard.press(key);
      // v1.14.38 (review R2): the shared-PIN pads take 4 to 8 digits and submit on OK
      if (!personal && (await pad.locator('.pinpad__confirm').count())) await pad.locator('.pinpad__confirm').tap();
    }
    await expect(pad).toBeHidden();
  });
}

export async function dragTouch(page, from, to) {
  const cdp = await page.context().newCDPSession(page);
  const dispatch = (type, point) => cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: point ? [{ ...point, id: 1 }] : [],
  });
  try {
    await dispatch('touchStart', from);
    for (let step = 1; step <= 8; step++) {
      await dispatch('touchMove', {
        x: Math.round(from.x + (to.x - from.x) * step / 8),
        y: Math.round(from.y + (to.y - from.y) * step / 8),
      });
    }
    await dispatch('touchEnd');
  } finally {
    await cdp.detach();
  }
}

// v1.14.20: the phone is always in Coach Mode, so its eye opens "Student details, Coach mode" (closed with "Back to roster")
export const studentDetails = (page) => page.getByRole('dialog', { name: /^Student details/ });
export const studentEye = (page) => page.getByRole('button', { name: new RegExp(`^(Students' View|Coach view) for ${sampleStudent}$`) });
export const closeDetails = (page) => studentDetails(page).getByRole('button', { name: /^(Close info|Close student details|Back to roster)$/ });
