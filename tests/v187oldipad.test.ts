/** @vitest-environment happy-dom */
// v1.8.7 LIVE hotfix (Gabe, 18 Nov 2026): old iPad "Could not load the roster (app error: SyntaxError)" + header swipe.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { classTimeMinutes } from '../src/domain/roster';
import { datePickerOpen, rosterLoadMessage, RosterApplyError, selectedDate, today } from '../src/state/store';
import { Header } from '../src/ui/Header';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
function walk(dir: string, out: string[] = []) {
  for (const f of fs.readdirSync(path.join(root, dir))) {
    const p = path.join(dir, f);
    if (fs.statSync(path.join(root, p)).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(f)) out.push(p);
  }
  return out;
}

describe('old iPad SyntaxError', () => {
  it('no regex lookbehind anywhere in the app (Safari < 16.4 throws SyntaxError)', () => {
    const bad = walk('src').filter((f) => /\(\?<[=!]/.test(fs.readFileSync(path.join(root, f), 'utf8').replace(/^\s*\/\/.*$/gm, '')));
    expect(bad).toEqual([]);
  });
  it('labels without a colon still sort ("#08_Wed_4pm" was the one that threw)', () => {
    expect(classTimeMinutes('#08_Wed_4pm')).toBe(16 * 60);
    expect(classTimeMinutes('#01_Mon_3pm')).toBe(15 * 60);
    expect(classTimeMinutes('Sat 10am Little Dragons')).toBe(10 * 60);
    expect(classTimeMinutes('Room 123pm')).toBe(24 * 60);
    expect(classTimeMinutes('4:00 Samurai Squad')).toBe(16 * 60);
  });
  it('build target is Safari 12 / iOS 12 and polyfills load first', () => {
    expect(fs.readFileSync(path.join(root, 'vite.config.ts'), 'utf8')).toMatch(/target:\s*\['safari12', 'ios12'\]/);
    expect(fs.readFileSync(path.join(root, 'src/main.tsx'), 'utf8').split('\n')[0]).toContain('./platform/polyfills');
  });
  it('the app-error text names the device version, never data', () => {
    expect(rosterLoadMessage(new RosterApplyError(new SyntaxError('x')))).toMatch(/^Could not load the roster \(app error: SyntaxError; [A-Za-z0-9 .]+\)\.$/);
  });
});

describe('header swipe (touch)', () => {
  let host: HTMLElement;
  beforeEach(() => {
    host = document.createElement('div');
    document.body.appendChild(host);
    datePickerOpen.value = false;
    selectedDate.value = today.value;
  });
  afterEach(() => {
    render(null, host);
    host.remove();
  });
  const touch = (el: Element, type: string, x: number, y: number) => {
    const t = { identifier: 3, clientX: x, clientY: y, target: el } as unknown as Touch;
    const ev = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
    Object.defineProperty(ev, 'touches', { value: type === 'touchend' ? [] : [t] });
    Object.defineProperty(ev, 'changedTouches', { value: [t] });
    el.dispatchEvent(ev);
    return ev;
  };
  it('left swipe = tomorrow, right swipe = back; a tap still opens the calendar', async () => {
    const start = today.value;
    render(h(Header, {}), host);
    await wait(30);
    const btn = host.querySelector('.dateheader')! as HTMLButtonElement;
    touch(btn, 'touchstart', 300, 40);
    touch(btn, 'touchmove', 285, 41);
    touch(btn, 'touchmove', 200, 42);
    touch(btn, 'touchend', 200, 42);
    await wait(200);
    expect(selectedDate.value > start).toBe(true);
    touch(btn, 'touchstart', 100, 40);
    touch(btn, 'touchmove', 140, 40);
    touch(btn, 'touchmove', 230, 40);
    touch(btn, 'touchend', 230, 40);
    await wait(200);
    expect(selectedDate.value).toBe(start);
    touch(btn, 'touchstart', 300, 40);
    touch(btn, 'touchend', 301, 40);
    btn.click();
    await wait(50);
    expect(datePickerOpen.value).toBe(true);
    expect(selectedDate.value).toBe(start);
  });
});
