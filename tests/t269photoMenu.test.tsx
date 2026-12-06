/** @vitest-environment happy-dom */
// t269u (Gabe 18 Nov 2026): crop centring root cause + the photo menu + Feedback in the coach menu.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previewPercent, squareCropRect } from '../src/photos/crop';
import type { RosterRow } from '../src/api';

describe('t269u crop: the preview shows exactly what is saved, whatever the frame size', () => {
  it('off-centre pan + zoom: the % preview region equals the saved crop rect (wide and tall photos)', () => {
    for (const [w, h, z, px, py] of [
      [2400, 1200, 1.8, 520, -140], // wide, panned right + up
      [1200, 2400, 2.2, -180, 600], // tall, panned left + down
      [4032, 3024, 3, 9999, 9999], // clamped to the corner
    ]) {
      const r = squareCropRect(w, h, z, px, py);
      const p = previewPercent(w, h, z, px, py);
      for (const frame of [310, 520, 800]) {
        // in frame px: the image's left edge sits at -x * (frame / size)
        const k = frame / r.size;
        expect((p.left / 100) * frame).toBeCloseTo(-r.x * k, 6);
        expect((p.top / 100) * frame).toBeCloseTo(-r.y * k, 6);
        expect((p.width / 100) * frame).toBeCloseTo(w * k, 6);
        expect((p.height / 100) * frame).toBeCloseTo(h * k, 6);
        // the frame's visible window maps back to exactly the saved square
        const visX = (-p.left / p.width) * w;
        const visY = (-p.top / p.height) * h;
        expect(visX).toBeCloseTo(r.x, 6);
        expect(visY).toBeCloseTo(r.y, 6);
        expect((100 / p.width) * w).toBeCloseTo(r.size, 6);
      }
    }
  });

  it('the crop step no longer measures the frame once (the stale-size bug)', () => {
    const src = readFileSync('src/ui/PhotoCrop.tsx', 'utf8');
    expect(src).toMatch(/previewPercent\(/);
    expect(src).not.toMatch(/translate\(\$\{/);
    expect(src).not.toMatch(/useLayoutEffect/);
  });
});

describe('t269u photo menu', () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });
  const row = (photos: RosterRow['photos']) => ({ id: 'rowT', studentId: 'recTEST00000000001', studentName: 'Bea Dunn', photos }) as unknown as RosterRow;

  it('one camera button opens Edit current photo / Take new photo (v1.14 C1); Edit is off with no photo', async () => {
    const { PhotoMenu } = await import('../src/ui/PhotoMenu');
    await act(async () => render(<PhotoMenu row={row([])} name="Bea" />, root));
    const cam = root.querySelector('.photo-cam') as HTMLButtonElement;
    expect(cam.getAttribute('aria-haspopup')).toBe('menu');
    expect(root.querySelector('[role=menu]')).toBe(null);
    await act(async () => cam.click());
    const items = [...root.querySelectorAll('[role=menuitem]')] as HTMLButtonElement[];
    expect(items.map((b) => b.textContent)).toEqual(['Edit current photo', 'Take new photo']);
    expect(items[0].disabled).toBe(true);
    const input = root.querySelector('input[type=file]') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    await act(async () => items[1].click());
    expect(click).toHaveBeenCalledTimes(1); // opens the camera synchronously (iPad Safari needs that)
    expect(root.querySelector('[role=menu]')).toBe(null);
  });

  it('Crop this photo is on when there is a photo', async () => {
    const { PhotoMenu } = await import('../src/ui/PhotoMenu');
    await act(async () => render(<PhotoMenu row={row([{ id: 'att1', url: 'https://x/p.jpg', filename: 'p.jpg' }])} name="Bea" />, root));
    await act(async () => (root.querySelector('.photo-cam') as HTMLButtonElement).click());
    expect((root.querySelector('[role=menuitem]') as HTMLButtonElement).disabled).toBe(false);
  });

  it('Student and Coach mode use the same PhotoMenu (same bottom-right spot)', () => {
    const v = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    expect(v.match(/<PhotoMenu row=\{row\} name=\{name\} pinFirst=\{!coachModeOn\.value\} \/>/g)?.length).toBe(2); // v1.14.60: one PIN in Student Mode
    expect(v).not.toMatch(/sv2__cam|cv-top__cam/);
    const css = readFileSync('src/styles/v1120.css', 'utf8');
    expect(css).toMatch(/\.photo-cam-wrap \{ position: absolute; right: 8px; bottom: 8px;/);
  });

  it('Feedback lives in the three-line coach menu, not the footer', () => {
    expect(readFileSync('src/ui/Footer.tsx', 'utf8')).not.toMatch(/FeedbackButton/);
    expect(readFileSync('src/ui/CoachMenu.tsx', 'utf8')).toMatch(/onClick=\{openFeedback\}/);
  });
});
