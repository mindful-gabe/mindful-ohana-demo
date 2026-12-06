// v1.11.2 (Gabe t264u "The crop tool really doesn't work hardly at all"): crop math the preview and the saved JPEG share.
import { describe, expect, it } from 'vitest';
import {
  MAX_ZOOM,
  applyGesture,
  clampPan,
  fitWithin,
  orientationTransform,
  orientedSize,
  previewLayout,
  readExifOrientation,
  squareCropRect,
  zoomAroundCentre,
} from '../src/photos/crop';

const W = 1600;
const H = 1200;
const F = 500; // frame px


describe('v1.11.2 crop: preview = saved crop', () => {
  it('the preview puts exactly the crop rect inside the frame, at any zoom and pan', () => {
    for (const [z, px, py] of [
      [1, 0, 0],
      [1, 150, 0],
      [2.5, -200, 120],
      [4, 9999, -9999],
    ]) {
      const r = squareCropRect(W, H, z, px, py);
      const L = previewLayout(W, H, z, px, py, F);
      // crop rect's top-left lands on the frame's top-left, its size fills the frame
      expect(L.left + r.x * L.scale).toBeCloseTo(0, 6);
      expect(L.top + r.y * L.scale).toBeCloseTo(0, 6);
      expect(r.size * L.scale).toBeCloseTo(F, 6);
      // the photo always covers the frame (no black gaps)
      expect(L.left).toBeLessThanOrEqual(1e-9);
      expect(L.top).toBeLessThanOrEqual(1e-9);
      expect(L.left + L.width).toBeGreaterThanOrEqual(F - 1e-9);
      expect(L.top + L.height).toBeGreaterThanOrEqual(F - 1e-9);
    }
  });

  it('at zoom 1 a landscape photo is centred and fills the frame height', () => {
    const L = previewLayout(W, H, 1, 0, 0, F);
    expect(L.height).toBeCloseTo(F);
    expect(L.left).toBeCloseTo(-(L.width - F) / 2);
  });
});

describe('v1.11.2 crop: one-finger drag and pinch', () => {
  const start = (zoom = 1, panX = 0, panY = 0, midX = 250, midY = 250, dist = 0) => ({ zoom, panX, panY, midX, midY, dist });

  it('dragging right by d screen px moves the photo right by d px (pan goes left in photo px)', () => {
    const s = start(1);
    const g = applyGesture(W, H, F, s, 250 + 40, 250, 0);
    const before = previewLayout(W, H, s.zoom, s.panX, s.panY, F);
    const after = previewLayout(W, H, g.zoom, g.panX, g.panY, F);
    expect(after.left - before.left).toBeCloseTo(40, 6);
    expect(g.zoom).toBe(1);
  });

  it('drag stops at the photo edge (frame never shows past the photo)', () => {
    const g = applyGesture(W, H, F, start(1), 250 + 5000, 250 + 5000, 0);
    expect(g).toEqual({ zoom: 1, panX: -200, panY: 0 });
    const L = previewLayout(W, H, g.zoom, g.panX, g.panY, F);
    expect(L.left).toBeCloseTo(0, 6);
  });

  it('pinching apart doubles the zoom and keeps the photo point between the fingers still', () => {
    const s = start(1, 0, 0, 100, 300, 100);
    const r0 = squareCropRect(W, H, 1, 0, 0);
    const sx = r0.x + (100 / F) * r0.size;
    const sy = r0.y + (300 / F) * r0.size;
    const g = applyGesture(W, H, F, s, 100, 300, 200);
    expect(g.zoom).toBeCloseTo(2, 6);
    const r1 = squareCropRect(W, H, g.zoom, g.panX, g.panY);
    expect(r1.x + (100 / F) * r1.size).toBeCloseTo(sx, 6);
    expect(r1.y + (300 / F) * r1.size).toBeCloseTo(sy, 6);
  });

  it('zoom is clamped 1..4 and pinching in past 1 snaps back to cover', () => {
    expect(applyGesture(W, H, F, start(1, 0, 0, 250, 250, 300), 250, 250, 10).zoom).toBe(1);
    expect(applyGesture(W, H, F, start(3, 0, 0, 250, 250, 100), 250, 250, 900).zoom).toBe(MAX_ZOOM);
  });

  it('slider zoom keeps the pan inside the photo', () => {
    const g = zoomAroundCentre(W, H, -390, 290, 1);
    expect(g).toEqual({ zoom: 1, ...{ panX: -200, panY: 0 } });
    expect(clampPan(W, H, 2, -390, 290)).toEqual({ panX: -390, panY: 290 });
  });

  it('a zero-size frame or photo never throws or returns NaN', () => {
    const g = applyGesture(0, 0, 0, start(1), 10, 10, 0);
    expect(Number.isFinite(g.zoom) && Number.isFinite(g.panX) && Number.isFinite(g.panY)).toBe(true);
  });
});

describe('v1.11.2 photo prep: size and EXIF rotation', () => {
  it('a 4032×3024 iPad photo is scaled to 1600×1200; small photos are not enlarged', () => {
    expect(fitWithin(4032, 3024)).toEqual({ w: 1600, h: 1200 });
    expect(fitWithin(3024, 4032)).toEqual({ w: 1200, h: 1600 });
    expect(fitWithin(800, 600)).toEqual({ w: 800, h: 600 });
  });

  it('reads EXIF orientation from a JPEG (6 = iPad held upright) and 1 when there is none', () => {
    // JPEG start, EXIF header, big-endian TIFF header, one orientation entry, JPEG end.
    const tagged = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe1, 0, 34,
      0x45, 0x78, 0x69, 0x66, 0, 0,
      0x4d, 0x4d, 0, 42, 0, 0, 0, 8,
      0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0,
      0, 0, 0, 0, 0xff, 0xd9,
    ]);
    expect(readExifOrientation(tagged.buffer)).toBe(6);
    expect(readExifOrientation(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer)).toBe(1);
    expect(readExifOrientation(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)).toBe(1);
    expect(readExifOrientation(new ArrayBuffer(0))).toBe(1);
  });

  it('orientations 5–8 swap width and height', () => {
    expect(orientedSize(4032, 3024, 6)).toEqual({ w: 3024, h: 4032 });
    expect(orientedSize(4032, 3024, 3)).toEqual({ w: 4032, h: 3024 });
  });

  it('each orientation transform maps the raw photo onto the upright canvas (corners land inside it)', () => {
    const rw = 4;
    const rh = 3;
    // where raw top-left (0,0) must end up for each EXIF orientation, on the upright canvas
    const topLeftGoesTo: Record<number, [number, number]> = { 1: [0, 0], 2: [4, 0], 3: [4, 3], 4: [0, 3], 5: [0, 0], 6: [3, 0], 7: [3, 4], 8: [0, 4] };
    for (let o = 1; o <= 8; o++) {
      const { w: cw, h: ch } = orientedSize(rw, rh, o);
      const [a, b, c, d, e, f] = orientationTransform(o, cw, ch);
      const map = (x: number, y: number) => [a * x + c * y + e, b * x + d * y + f];
      expect(map(0, 0)).toEqual(topLeftGoesTo[o]);
      for (const [x, y] of [[rw, 0], [0, rh], [rw, rh]]) {
        const [X, Y] = map(x, y);
        expect(X).toBeGreaterThanOrEqual(0);
        expect(X).toBeLessThanOrEqual(cw);
        expect(Y).toBeGreaterThanOrEqual(0);
        expect(Y).toBeLessThanOrEqual(ch);
      }
    }
  });
});
