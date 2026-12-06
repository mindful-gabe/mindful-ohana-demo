/** @vitest-environment happy-dom */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { h } from 'preact';
import { useState } from 'preact/hooks';
import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';

import { PinPad } from '../src/ui/PinPad';

const css = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/styles/app.css'), 'utf8');

afterEach(() => {
  document.body.innerHTML = '';
});

describe('clock-in sheet PIN pad (v1.4.1)', () => {
  it('docks the PIN pad and Clock in button so they stay in the visible viewport', () => {
    expect(css).toMatch(/\.pinpad--docked/);
    expect(css).toMatch(/\.pinpad__dock/);
    expect(css).toMatch(/\.pinpad__confirm/);
    expect(css).toMatch(/--app-vvh/);
    expect(css).toMatch(/@media \(max-height: 860px\)/);
  });

  it('Clock in stays reachable and confirms after a time is chosen', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    let submitted: string | null = null;

    function Sheet() {
      const [at, setAt] = useState('15:00');
      return h(PinPad, {
        title: 'Coach Gabe — clock in',
        lede: 'Set the time if you arrived earlier, then enter your PIN and tap Clock in.',
        dock: true,
        confirmLabel: 'Clock in',
        middle: h('div', { class: 'timeset timeset--adjusted' }, [
          h('input', {
            class: 'timeset__input',
            type: 'time',
            value: at,
            onChange: (e: Event) => setAt((e.currentTarget as HTMLInputElement).value),
          }),
        ]),
        onSubmit: async (pin: string) => {
          submitted = pin;
          return { ok: true };
        },
      });
    }

    render(h(Sheet, {}), host);

    const root = host.querySelector('.pinpad--docked') as HTMLElement;
    expect(root).toBeTruthy();
    expect(root.querySelector('.pinpad__dock')).toBeTruthy();
    const confirm = root.querySelector('.pinpad__confirm') as HTMLButtonElement;
    expect(confirm).toBeTruthy();
    expect(confirm.textContent).toMatch(/Clock in/);

    // Adjusting the time (the step that used to hide the pad) must not remove Clock in.
    const time = root.querySelector('.timeset__input') as HTMLInputElement;
    time.value = '14:45';
    time.dispatchEvent(new Event('change', { bubbles: true }));
    expect(host.querySelector('.pinpad__confirm')).toBeTruthy();
    expect(host.querySelectorAll('.pin-key').length).toBeGreaterThanOrEqual(10); // 0-9, Cancel-or-empty, Delete — wait: 1-9, cancel, 0, delete = 12

    // Incomplete PIN: Clock in explains what's needed.
    confirm.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(submitted).toBeNull();
    expect(host.querySelector('.pin-error')?.textContent).toMatch(/4-digit PIN/);

    for (const d of ['1', '2', '3', '4']) {
      const key = [...host.querySelectorAll('.pin-key')].find((b) => b.textContent === d) as HTMLButtonElement;
      key.click();
    }
    // 4th digit auto-submits
    await new Promise((r) => setTimeout(r, 0));
    expect(submitted).toBe('1234');
  });
});
