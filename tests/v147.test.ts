/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { INTRO_PLAY_MS } from '../src/ui/IntroSequence';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('v1.4.7 intro always plays in full', () => {
  it('starts the full play sequence even when prefers-reduced-motion is on, and stays skippable', () => {
    const intro = read('src/ui/IntroSequence.tsx');
    const css = read('src/styles/app.css');
    const app = read('src/ui/App.tsx');
    // v1.14.19 (Gabe item 1): the intro is an overlay over the already-rendered app (lock screen or roster), not instead of it.
    expect(app).toMatch(/\{showIntro && <IntroSequence onDone=\{endIntro\} \/>\}\s*\{!unlocked\.value \? \([\s\S]*LockScreen/);
    expect(intro).toMatch(/setPhase\('play'\)/);
    expect(intro).not.toMatch(/prefersReducedMotion/);
    expect(intro).not.toMatch(/setPhase\(reduced \? 'fade' : 'play'\)/);
    expect(intro).not.toMatch(/INTRO_FADE_MS/);
    expect(intro).toMatch(/phase === 'play' \? finish/);
    expect(intro).toMatch(/Tap to skip/);
    expect(intro).toMatch(/requestAnimationFrame/);
    expect(INTRO_PLAY_MS).toBeGreaterThanOrEqual(2000); // v1.14.13 (Gabe): half as long (was >= 4000)
    expect(INTRO_PLAY_MS).toBeLessThanOrEqual(3000);
    expect(css).not.toMatch(/\.intro--fade/);
    expect(css).not.toMatch(/intro-fade-logo/);
    expect(css).not.toMatch(/\.intro, \.intro \* \{ animation: none !important/);
    expect(css).toMatch(/Always play the full intro/);
    expect(css).toMatch(/\.intro--play \.intro__logo/);
    expect(intro).not.toMatch(/matchMedia/); // plays in full with reduced motion too
  });
});

describe('v1.4.7 intro-to-passcode handoff', () => {
  it('keeps the logo and Mindful Martial Arts name in the top left on the passcode screen', () => {
    const app = read('src/ui/App.tsx');
    const css = read('src/styles/app.css');
    expect(app).toMatch(/title="Enter Studio Passcode"/);
    expect(app).not.toMatch(/title="Studio Passcode"/);
    expect(app).not.toMatch(/Enter the 4-digit studio passcode/);
    expect(app).toMatch(/<LogoMark /);
    // Platform phase 3: the name comes from the studio config (MiMA's value pinned here).
    expect(app).toMatch(/\{studio\.branding\.wordmark\}/);
    expect(read('src/config/gyms/mima.studio.json')).toMatch(/"wordmark": "Mindful Martial Arts"/);
    expect(app).toMatch(/lockscreen__brand/);
    // Brand is a sibling of the pad, not a centered PinPad top slot.
    expect(app).not.toMatch(/top=\{\s*<div class="lockscreen__brand"/);
    expect(css).toMatch(/\.lockscreen\s*\{[^}]*var\(--brand-blue\)/s);
    expect(css).toMatch(/\.lockscreen__logo\s*\{[^}]*left:\s*28px/s);
    expect(css).toMatch(/\.lockscreen__logo\s*\{[^}]*top:\s*22px/s);
    expect(css).toMatch(/\.lockscreen__logo\s*\{[^}]*width:\s*64px/s);
    // v1.14.19: the drop lands on the header logo (measured); the old top-left box is only the fallback.
    expect(read('src/ui/IntroSequence.tsx')).toMatch(/INTRO_FALLBACK: Box = \{ left: 28, top: 22, width: 64, height: 82 \}/);
    expect(css).toMatch(/\.lockscreen \.brand-wordmark--lock\s*\{[^}]*left:\s*110px/s);
    expect(css).toMatch(/\.lockscreen \.pin-dots i\.on[^}]*var\(--brand-gold\)/s);
  });
});
