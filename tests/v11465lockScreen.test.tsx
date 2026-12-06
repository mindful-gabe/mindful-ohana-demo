/** @vitest-environment happy-dom */
// v1.14.65 (Gemini review of TEST 1.14.62): the lock screen shows the TEST badge (from the server's environment, never the
// hostname); "Change my PIN" is centred over a strong dim instead of pinned to y=0 over the logo and the "Who's coaching?" grid;
// Renee's SAVED job title stays "Office" but the screen says "Admin" (Gabe, Nov 26 answer 2). Made-up coaches.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { LockEnvBadge } from '../src/ui/App';
import { appEnvironment } from '../src/state/environment';
import { ChangePinSheet } from '../src/ui/CoachLogin';
import { changePinOpen, loginCoaches } from '../src/state/coachLogin';
import { displayLabel, displayTitle } from '../src/config/studio';

let host: HTMLDivElement;
const mount = async (node: preact.VNode) => {
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => render(node, host));
};
afterEach(() => { render(null, host); host.remove(); appEnvironment.value = null; changePinOpen.value = null; loginCoaches.value = null; });

describe('lock screen TEST badge', () => {
  it('TEST: the orange TEST badge; LIVE or not yet known: nothing', async () => {
    appEnvironment.value = 'test';
    await mount(h(LockEnvBadge, {}));
    expect(host.querySelector('[data-testid=lock-env-badge] .env-badge--test')?.textContent).toBe('TEST');
    appEnvironment.value = 'live';
    await act(async () => render(h(LockEnvBadge, {}), host));
    expect(host.querySelector('[data-testid=lock-env-badge]')).toBeNull();
    appEnvironment.value = null;
    await act(async () => render(h(LockEnvBadge, {}), host));
    expect(host.querySelector('[data-testid=lock-env-badge]')).toBeNull();
  });
  it('the lock screen renders it', () => {
    expect(readFileSync('src/ui/App.tsx', 'utf8')).toMatch(/<div class=(?:"lockscreen"|\{[^}\n]*'lockscreen'[^}\n]*\})>\s*\{\/\*[^]*?\*\/\}\s*<LockEnvBadge \/>/);
  });
});

describe('"Change my PIN" sheet', () => {
  it('is centred over a strong dim (never top-pinned); the role shows "Admin" for a saved "Office" title', async () => {
    loginCoaches.value = { coaches: [{ key: 'gabe', first: 'Gabe', title: 'Head Coach' }, { key: 'renee', first: 'Renee', title: 'Office' }] } as never;
    changePinOpen.value = { coach: '' };
    await mount(h(ChangePinSheet, {}));
    const wrap = host.querySelector('[data-testid=change-pin-sheet]')!;
    expect(wrap.classList.contains('modal-wrap--center')).toBe(true);
    expect(wrap.classList.contains('scrim--strong')).toBe(true);
    expect(host.textContent).toContain('Admin');
    expect(host.textContent).not.toMatch(/Office/);
    const css = readFileSync('src/styles/v11463.css', 'utf8');
    expect(css).toMatch(/\.modal-wrap\.modal-wrap--center > \* \{ margin-top: auto; margin-bottom: auto; \}/);
    expect(css).toMatch(/\.scrim--strong \{ background: rgba\(10, 22, 38, 0\.82\); \}/);
  });
  it('display helpers: the saved title is unchanged, only the words on screen', () => {
    expect(displayTitle('Office')).toBe('Admin');
    expect(displayTitle('Head Coach')).toBe('Head Coach');
    expect(displayLabel('Office Renee')).toBe('Admin Renee');
    expect(displayLabel('Coach Milo')).toBe('Coach Milo');
    expect(readFileSync('server/coachPins.mjs', 'utf8')).toMatch(/COACH_TITLES = Object\.freeze\(\['Head Coach', 'Coach', 'Assistant Coach', 'Assistant', 'Office'\]\)/);
  });
});
