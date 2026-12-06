// v1.14.27 (Gabe 22 Nov 2026, item 5): the feedback Dictate button failed in Chrome on a MacBook ("Dictation stopped. Check the
// microphone permission ..."). Root cause: the site's Permissions-Policy header was microphone=() (no page may use the mic),
// so Chrome refused speech recognition before asking. Now microphone=(self), and the app shows the real reason per error code.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { SITE_HEADERS, headersFile } from '../server/siteHeaders.mjs';
import { dictationErrorCode, dictationErrorText, micBlockedByPolicy, MIC_POLICY_TEXT } from '../src/ui/dictationError';

describe('v1.14.27 Permissions-Policy lets this site use the microphone (and nobody else)', () => {
  it('microphone=(self); camera stays (self); the rest stays off', () => {
    const pp = SITE_HEADERS['Permissions-Policy'];
    expect(pp).toContain('microphone=(self)');
    expect(pp).not.toContain('microphone=()');
    expect(pp).toContain('camera=(self)');
    expect(pp).toContain('geolocation=()');
    expect(headersFile()).toContain('Permissions-Policy: camera=(self), microphone=(self)');
  });
});

describe('v1.14.27 the real dictation error', () => {
  const allowed = { permissionsPolicy: { allowsFeature: () => true } };
  const blocked = { permissionsPolicy: { allowsFeature: (f: string) => f !== 'microphone' } };
  it('reads the error code from the event', () => {
    expect(dictationErrorCode({ error: 'network' })).toBe('network');
    expect(dictationErrorCode({})).toBe('unknown');
    expect(dictationErrorCode(null)).toBe('unknown');
  });
  it('one clear message per code; stopping it yourself shows nothing', () => {
    expect(dictationErrorText({ error: 'aborted' })).toBeNull();
    expect(dictationErrorText({ error: 'not-allowed' }, allowed)).toMatch(/Microphone to Allow/);
    expect(dictationErrorText({ error: 'not-allowed' }, allowed)).toMatch(/System Settings > Privacy & Security > Microphone/);
    expect(dictationErrorText({ error: 'not-allowed' }, blocked)).toBe(MIC_POLICY_TEXT);
    expect(dictationErrorText({ error: 'network' })).toMatch(/internet/);
    expect(dictationErrorText({ error: 'no-speech' })).toMatch(/Didn't hear anything/);
    expect(dictationErrorText({ error: 'audio-capture' })).toMatch(/No microphone/);
    expect(dictationErrorText({ error: 'service-not-allowed' })).toMatch(/speech service/);
    expect(dictationErrorText({ error: 'something-new' })).toMatch(/\(something-new\)/);
  });
  it('the page policy check', () => {
    expect(micBlockedByPolicy(blocked)).toBe(true);
    expect(micBlockedByPolicy(allowed)).toBe(false);
    expect(micBlockedByPolicy({ featurePolicy: { allowsFeature: () => false } })).toBe(true);
    expect(micBlockedByPolicy({})).toBe(false); // Safari: no API, never blocks
  });
  it('both Dictate buttons (App feedback, class evaluation) use it; the old vague text is gone', () => {
    for (const f of ['src/ui/FeedbackSheet.tsx', 'src/ui/useDictation.ts']) {
      const src = readFileSync(f, 'utf8');
      expect(src).toMatch(/dictationErrorText\(e\)/);
      expect(src).toMatch(/micBlockedByPolicy\(\)/);
      expect(src).not.toContain('Dictation stopped. Check the microphone permission');
    }
  });
});
