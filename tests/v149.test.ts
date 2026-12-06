/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { APP_VERSION } from '../src/config';
import { INTRO_DROP_MS, INTRO_FILL_MS, INTRO_OUTLINE_MS, INTRO_PLAY_MS } from '../src/ui/IntroSequence';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');

describe('v1.4.9 version', () => {
  it('is 1.14.62 with a matching service worker cache id', () => {
    const viteCfg = read('vite.config.ts');
    expect(APP_VERSION).toBe('1.14.152');
    expect(viteCfg).toMatch(/cacheId: PRODUCTION \? 'mima-attendance-1\.14\.152-live-1' : 'mima-attendance-1\.14\.152'/);
    expect(viteCfg).toMatch(/const APP_VERSION = '1\.14\.152'/);
    expect(JSON.parse(read('package.json')).version).toMatch(/^1\.14\.152/);
  });
});

describe('v1.14.19 (Gabe 21 Nov item 1): two laser passes, then a drop onto the header logo', () => {
  it('one laser: the outline, then the fill; no video clip (the many-laser clip looked hectic)', () => {
    const intro = read('src/ui/IntroSequence.tsx');
    expect(intro).not.toMatch(/<video/);
    expect(intro).toMatch(/class="intro__outline"/);
    expect(intro).toMatch(/class="intro__fill" d=\{LOGO_PATH\} clip-path="url\(#intro-fill-clip\)"/);
    expect(intro.match(/class="intro__laser"/g)).toHaveLength(1);
    expect(INTRO_OUTLINE_MS + INTRO_FILL_MS + INTRO_DROP_MS).toBeLessThanOrEqual(INTRO_PLAY_MS);
    expect(INTRO_PLAY_MS).toBeGreaterThanOrEqual(2500); // "the length is about right" (was 2750)
    expect(INTRO_PLAY_MS).toBeLessThanOrEqual(3000);
    expect(intro).toMatch(/phase === 'play' \? finish/);
    expect(intro).toMatch(/Tap to skip/);
  });
  it('v1.14.23: no unused video is downloaded (the intro is an SVG)', async () => {
    const { existsSync } = await import('node:fs');
    expect(read('vite.config.ts')).toMatch(/globPatterns: \['\*\*\/\*\.\{js,css,html,png,svg,woff2\}'\]/);
    expect(existsSync(join(root, 'public/brand/mima-etch.mp4'))).toBe(false);
    expect(read('src/ui/IntroSequence.tsx')).not.toMatch(/mp4/);
  });
});
