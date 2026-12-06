/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { APP_VERSION } from '../src/config';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const clock = readFileSync(join(root, 'src/ui/CoachClock.tsx'), 'utf8');
const css = readFileSync(join(root, 'src/styles/app.css'), 'utf8');
const viteCfg = readFileSync(join(root, 'vite.config.ts'), 'utf8');
describe('v1.4.8+ coach clock-in suggested gate', () => {
  it('is on the current app version with a matching service worker cache id', () => {
    expect(APP_VERSION).toBe('1.14.152');
    expect(viteCfg).toMatch(/cacheId: PRODUCTION \? 'mima-attendance-1\.14\.152-live-1' : 'mima-attendance-1\.14\.152'/);
    expect(viteCfg).toMatch(/const APP_VERSION = '1\.14\.152'/);
  });

  it('labels the overlay Coach Clock In Suggested, not required', () => {
    expect(clock).toMatch(/Coach Clock In Suggested/);
    expect(clock).not.toMatch(/Coach login required/);
  });

  it('replaces the bottom paragraph with a Continue without clocking in button that dismisses like the X', () => {
    expect(clock).toMatch(/class="gate__skip btn-brand"/);
    expect(clock).toMatch(/Continue without clocking in/);
    expect(clock).toMatch(/<button type="button" class="gate__skip btn-brand" onClick=\{dismissGate\}>/);
    expect(clock).not.toMatch(/Not working today, or clocking in later/);
    expect(clock).not.toMatch(/gate__xnote/);
    // X is still present and still dismisses the gate.
    expect(clock).toMatch(/class="gate__close"/);
    expect(clock).toMatch(/<button class="gate__close" onClick=\{dismissGate\}/);
  });

  it('keeps Continue without clocking in and the X, without a red emergency flash', () => {
    expect(css).toMatch(/\.gate__skip\s*\{/);
    expect(css).not.toMatch(/@keyframes gate-flash/);
    expect(css).not.toMatch(/gate__siren/);
    expect(css).toMatch(/--brand-blue:\s*#128EFE/);
  });
});
