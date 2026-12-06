/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { INTRO_PLAY_MS } from '../src/ui/IntroSequence';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('v1.4.8 intro typography slides and persistent tagline', () => {
  it('v1.14.19 (Gabe item 1): no separate sliding name any more; the header\'s own name and tagline appear as the stage fades', () => {
    const intro = read('src/ui/IntroSequence.tsx');
    expect(intro).not.toMatch(/<BrandWordmark/);
    expect(intro).toMatch(/stage\.style\.opacity = String\(1 - e\)/);
    expect(INTRO_PLAY_MS).toBeGreaterThanOrEqual(2000); // v1.14.13 (Gabe): half as long (was >= 4000)
  });

  it('keeps the tagline after the intro and on the passcode screen under the top-left name', () => {
    const css = read('src/styles/app.css');
    const app = read('src/ui/App.tsx');
    expect(css).not.toMatch(/intro-tag-out/);
    expect(css).not.toMatch(/\.intro--done \.brand-wordmark__tagline \{ opacity: 0/);
    expect(app).toMatch(/brand-wordmark__tagline/);
    // Platform phase 3: the tagline comes from the studio config (MiMA's value pinned here).
    expect(app).toMatch(/\{studio\.branding\.tagline\}/);
    expect(read('src/config/gyms/mima.studio.json')).toMatch(/"tagline": "Focus, Discipline, Confidence"/);
    expect(app).toMatch(/title="Enter Studio Passcode"/);
    expect(css).toMatch(/\.lockscreen \.brand-wordmark--lock\s*\{[^}]*left:\s*110px/s);
    expect(css).toMatch(/\.lockscreen \.brand-wordmark__tagline/);
  });
});
