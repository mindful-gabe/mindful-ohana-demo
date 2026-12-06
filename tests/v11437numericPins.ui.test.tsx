/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PinPad } from '../src/ui/PinPad';
import { CoachLoginPanel, ChangePinSheet } from '../src/ui/CoachLogin';
import { PersonalPinSheet } from '../src/ui/PersonalPinSheet';
import { CoachPinsSection } from '../src/ui/AdminCoachPins';
import { api, ApiError, type CoachPinsStatus } from '../src/api';
import { loginCoaches, changePinOpen } from '../src/state/coachLogin';
import { reviewersInfo, reviewerSession } from '../src/state/review';
import { personalPinAsk } from '../src/state/personal';
import { elevation } from '../src/state/store';
import { officeAdminSession } from '../src/state/adminSession';

const fixturePin = (offset: number) => Array.from({ length: 4 }, (_, i) => (i * 3 + offset) % 10).join('');
const person = { key: 'milo', first: 'Milo', title: 'Coach', label: 'Coach Milo', head: false };
let host: HTMLDivElement;
const tick = async () => { for (let i = 0; i < 4; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
async function mount(node: preact.ComponentChildren) {
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => { render(node, host); }); await tick();
}
async function click(selector: string) {
  const button = host.querySelector<HTMLButtonElement>(selector);
  expect(button).toBeTruthy();
  await act(async () => { button!.click(); }); await tick();
}
function numericPad() {
  const pad = host.querySelector('.pinpad');
  expect(pad).toBeTruthy();
  const labels = [...pad!.querySelectorAll('button')].map((b) => b.textContent?.trim());
  for (let d = 0; d < 10; d++) expect(labels).toContain(String(d));
  expect(labels.some((label) => /^(?:[A-Z]|ABC|A-Z|Use letters|123)$/i.test(label ?? ''))).toBe(false);
  expect(pad!.querySelector('.pin-text')).toBeNull();
}
async function digits(pin: string) {
  for (const d of pin) {
    const button = [...host.querySelectorAll<HTMLButtonElement>('.pin-key')].find((b) => b.textContent === d);
    expect(button).toBeTruthy();
    await act(async () => { button!.click(); });
  }
  await tick();
}
afterEach(async () => {
  if (host) { await act(async () => { render(null, host); }); host.remove(); }
  vi.restoreAllMocks();
  loginCoaches.value = null; changePinOpen.value = null; personalPinAsk.value = null;
  reviewersInfo.value = null; reviewerSession.value = null; elevation.value = null; officeAdminSession.value = null;
});

describe('v1.14.37 rendered numeric PIN surfaces', () => {
  // src/ui/PinPad.tsx:6-11,71-72,99-107: legacy alpha/keypad/lettersFirst ignored; fourth digit submits.
  it('ignores all legacy letters props, ignores hardware letters, and auto-submits exactly at four on-screen digits', async () => {
    const submit = vi.fn(async () => ({ ok: true }));
    await mount(<PinPad alpha keypad lettersFirst title="Fixture PIN" onSubmit={submit} />);
    numericPad();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'a' })); });
    const pin = fixturePin(2);
    await digits(pin.slice(0, 3));
    expect(submit).not.toHaveBeenCalled();
    await digits(pin.slice(3));
    expect(submit).toHaveBeenCalledExactlyOnceWith(pin);
  });

  // src/ui/CoachLogin.tsx:58-65 + PinPad.tsx:71-72,99-107: actual coach-login caller still passes lettersFirst.
  it('coach login renders numeric keys and calls login after four taps', async () => {
    loginCoaches.value = { coaches: [person], pinLength: 4, suggestChange: false };
    const login = vi.spyOn(api, 'coachLogin').mockRejectedValue(new ApiError(401, 'bad_pin', 'Fixture refusal'));
    await mount(<CoachLoginPanel />); await click('.coach-tile'); // v1.14.133: photo tiles numericPad();
    const pin = fixturePin(3);
    await digits(pin.slice(0, 3)); expect(login).not.toHaveBeenCalled();
    await digits(pin.slice(3));
    expect(login).toHaveBeenCalledExactlyOnceWith(person.key, pin, { remember: true });
  });

  // src/ui/PersonalPinSheet.tsx:55-65 + PinPad.tsx:71-72: alpha/keypad cannot restore letters.
  it('personal sheet renders numbers and submits a personal PIN after four taps', async () => {
    reviewersInfo.value = { reviewers: [person] } as never;
    personalPinAsk.value = { why: 'for this fixture', coachMode: true };
    const auth = vi.spyOn(api, 'reviewerAuth').mockRejectedValue(new ApiError(401, 'bad_pin', 'Fixture refusal'));
    await mount(<PersonalPinSheet />); await click('.coach-tile'); /* v1.14.137: photo tiles */ numericPad();
    const pin = fixturePin(4);
    await digits(pin.slice(0, 3)); expect(auth).not.toHaveBeenCalled();
    await digits(pin.slice(3));
    expect(auth).toHaveBeenCalledWith(person.key, pin, undefined);
  });

  // src/ui/CoachLogin.tsx:114-132: each of current/new/confirm is numeric and four taps advance/submit.
  it('change sheet advances through three numeric pads and submits the typed values', async () => {
    changePinOpen.value = { coach: person.key };
    const change = vi.spyOn(api, 'changeMyPin').mockResolvedValue({ ok: true } as never);
    const current = fixturePin(5), next = fixturePin(6);
    await mount(<ChangePinSheet />); numericPad();
    await digits(current); expect(host.textContent).toContain('Your new PIN'); numericPad();
    await digits(next); expect(host.textContent).toContain('Your new PIN again'); numericPad();
    await digits(next.slice(0, 3)); expect(change).not.toHaveBeenCalled();
    await digits(next.slice(3));
    expect(change).toHaveBeenCalledExactlyOnceWith({ coach: person.key, currentPin: current, newPin: next, confirmPin: next });
    expect(host.textContent).toContain('PIN changed');
  });

  // src/ui/AdminCoachPins.tsx:9,24-34,63-65: admin reset uses password INPUTS, not PinPad.
  // It needs two typed numeric PINs and confirming admin PIN; no name-derived default or auto-submit.
  it('admin reset has numeric password fields, refuses missing confirmation, and sends typed temporary values', async () => {
    const status = { enabled: true, pinLength: 4, titles: ['Coach'], coaches: [{ ...person, source: 'setup', staffId: null, changedAt: null }], disabled: [] } as CoachPinsStatus;
    officeAdminSession.value = { role: 'admin', token: 'fixture-admin-session', gymId: 'fixture', expiresAt: Date.now() + 60_000 };
    vi.spyOn(api, 'getCoachPins').mockResolvedValue(status);
    const reset = vi.spyOn(api, 'changeCoachPin').mockResolvedValue(status);
    await mount(<CoachPinsSection />);
    const change = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Change');
    await act(async () => { change!.click(); }); await tick();
    expect(host.querySelector('.pinpad')).toBeNull();
    expect([...host.querySelectorAll('button')].some((b) => /^(ABC|A-Z|Use letters)$/.test(b.textContent?.trim() ?? ''))).toBe(false);
    const inputs = [...host.querySelectorAll<HTMLInputElement>('input[type=password]')];
    expect(inputs).toHaveLength(3);
    for (const input of inputs) { expect(input.inputMode).toBe('numeric'); expect(input.value).toBe(''); }
    await click('[data-testid=reset-coach-pin]');
    expect(reset).not.toHaveBeenCalled(); expect(host.textContent).toContain('to confirm');
    const temporary = fixturePin(7), own = fixturePin(8);
    const type = async (input: HTMLInputElement, value: string) => {
      await act(async () => { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); }); await tick();
    };
    await type(inputs[2], own);
    await click('[data-testid=reset-coach-pin]');
    expect(reset).not.toHaveBeenCalled(); expect(host.textContent).toContain('temporary 4-number PIN twice');
    await type(inputs[0], 'x' + temporary + 'z');
    await type(inputs[1], temporary);
    expect(inputs[0].value).toBe(temporary);
    expect(reset).not.toHaveBeenCalled();
    await click('[data-testid=reset-coach-pin]');
    expect(reset).toHaveBeenCalledExactlyOnceWith({ action: 'reset', key: person.key, newPin: temporary, confirmPin: temporary, currentAdminPin: own }, 'fixture-admin-session');
    expect(host.textContent).toContain('temporary PIN you typed');
    expect(host.textContent?.includes(temporary)).toBe(false);
  });
});
