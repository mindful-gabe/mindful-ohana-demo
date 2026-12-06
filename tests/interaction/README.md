# MiMA touch interaction tests

Run with Node 22 and Chromium.

```sh
npm ci
npx playwright install chromium
npm run test:interaction
```

The runner uses `/usr/bin/chromium` when Playwright's browser is missing and that system browser is available. To select another installed Chromium, set `PLAYWRIGHT_CHROMIUM_EXECUTABLE` for the test command. Use `npm run test:interaction -- --project=iphone` to run one viewport. These scenarios are outside Vitest's test-file patterns.

Playwright runs the same scenarios at 1180×820 and 820×1180 for iPad and 390×844 for iPhone. These are Chromium viewport simulations with touch enabled. Taps use Playwright's touch API. Horizontal date swipes and vertical roster scrolling use Chromium touch events. The footer scenario extends the mock roster response to 24 sample cards in its own browser context to require actual scrolling at all three sizes. Those extra cards exist only in that response. The target-size audit measures fully visible, enabled controls in Student Mode, student details, Coach Mode, and the open Coach Menu. It checks the clickable area along each centerline through at least 44 CSS pixels, including any CSS extension that receives taps.

The command builds the production PWA locally and starts `tests/interaction/harness.mjs` on loopback. It uses that harness's fake Airtable, sample roster and throwaway PINs. Both clocks use the fixture's Thursday class. Browser requests are limited to loopback, authentication and the fake Sample Kid Alpha attendance toggle are the only permitted mutations, and the harness blocks outbound fetches. The purchase scenario closes at Confirm, and the attendance completion scenario cancels at Look Up.

Open the HTML report after a run.

```sh
npx playwright show-report test-results/interaction/html
```

The report is saved at `test-results/interaction/html/index.html`. Step screenshots, including screenshots captured on assertion failures, and geometry attachments appear in the report. Original screenshots are also saved under `test-results/interaction/artifacts/`. The test command returns a failing exit code when an interaction or layout assertion fails.
