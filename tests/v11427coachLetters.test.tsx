/** @vitest-environment happy-dom */
// v1.14.27 (Gabe 22 Nov 2026, item 2): the Coach PIN dialog on LIVE still showed a number keypad. It now takes the coach's own
// passcode (the first 4 letters of their name, any case) on a letter keyboard; the old numeric shared coach PIN and the Admin
// PIN keep working during the transition. Throwaway PINs; fake Airtable; mock API for the dialog.
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { describe, expect, it } from 'vitest';
import { PinPromptOverlay } from '../src/ui/Overlays';
import { elevation, pinPrompt, requestPin, submitPrompt } from '../src/state/store';
import { setTestTool } from '../src/testTools';

describe('v1.14.27 Coach PIN dialog: a letter keyboard (the app)', () => {
  it('v1.14.37 (Gabe 5:17 PM, numbers only): the coach dialog is the number pad, no letters field or ABC switch', async () => {
    setTestTool('latencyMs', 0);
    const host = document.createElement('div');
    document.body.appendChild(host);
    void requestPin('coach', 'Coach mode needs a coach.', { fresh: true });
    await act(async () => render(<PinPromptOverlay />, host));
    expect(host.textContent).toContain('Coach passcode');
    expect(host.textContent).toMatch(/4-number PIN/);
    expect(host.textContent).not.toMatch(/letters/i);
    expect(host.querySelector('input.pin-text')).toBeNull();
    expect([...host.querySelectorAll('button')].some((b) => /Use letters|ABC/.test(b.textContent || ''))).toBe(false);
    expect([...host.querySelectorAll('button.pin-key')].map((b) => b.getAttribute('aria-label')).filter((l) => /^\d$/.test(l || '')).length).toBe(10);
    // the mock takes a demo coach's own passcode (demo Gabe = 1111) and names the coach
    const r = await submitPrompt('1111');
    expect(r.ok).toBe(true);
    expect(pinPrompt.value).toBeNull();
    expect(elevation.value?.who?.first).toBe('Gabe');
    await act(async () => render(null, host));
    host.remove();
    elevation.value = null;
  });
  it('the Admin PIN dialog stays the number pad', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    void requestPin('admin', 'Admin needed.', { fresh: true });
    await act(async () => render(<PinPromptOverlay />, host));
    expect(host.textContent).toContain('Admin PIN');
    expect(host.querySelector('input.pin-text')).toBeNull();
    pinPrompt.value?.resolve(null);
    await act(async () => render(null, host));
    host.remove();
  });
});
