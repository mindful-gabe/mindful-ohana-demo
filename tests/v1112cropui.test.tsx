/** @vitest-environment happy-dom */
// v1.11.2 (Gabe t264u): the crop step with simulated fingers. Old-iPad mode (no PointerEvent, touch events only):
// one finger drags, two fingers pinch, the page is not scrolled, and the saved crop is the square on screen.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';

const drawn: unknown[][] = [];
vi.mock('../src/photos/normalize', () => ({
  prepareWorkingPhoto: async () => ({ canvas: { tag: 'working' }, width: 1600, height: 1200, url: 'blob:working' }),
}));
vi.mock('../src/photos/crop', async (orig) => {
  const real = (await orig()) as typeof import('../src/photos/crop');
  return { ...real, renderSquareJpeg: async (...a: unknown[]) => { drawn.push(a); return new Blob(['x'], { type: 'image/jpeg' }); } };
});

const ROW = { id: 'rowX', studentId: 'recMOCK', studentName: 'Mock Kid', firstName: 'Mock', photos: [] };
const uploads: unknown[] = [];
vi.mock('../src/state/store', async (orig) => {
  const real = (await orig()) as typeof import('../src/state/store');
  return { ...real, rowById: (id: string) => (id === 'rowX' ? ROW : undefined), addPhoto: async (...a: unknown[]) => { uploads.push(a); return true; } };
});

const FRAME = 500;

function touchEv(type: string, pts: [number, number][]) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  const list = pts.map(([x, y], i) => ({ identifier: i + 1, clientX: x, clientY: y }));
  Object.defineProperty(ev, 'touches', { value: list });
  Object.defineProperty(ev, 'changedTouches', { value: list });
  return ev;
}

describe('v1.11.2 crop step, touch only (old iPad)', () => {
  let root: HTMLElement;
  let store: typeof import('../src/state/store');
  const savedPE = (window as unknown as { PointerEvent?: unknown }).PointerEvent;
  beforeEach(async () => {
    (window as unknown as { PointerEvent?: unknown }).PointerEvent = undefined;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get() { return (this as HTMLElement).dataset?.testid === 'crop-frame' ? FRAME : 0; } });
    store = await import('../src/state/store');
    root = document.createElement('div');
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
    (window as unknown as { PointerEvent?: unknown }).PointerEvent = savedPE;
    delete (HTMLElement.prototype as unknown as { clientWidth?: number }).clientWidth;
  });

  it('drags with one finger, pinches with two, blocks page scroll, and saves the square on screen', async () => {
    const { PhotoCrop } = await import('../src/ui/PhotoCrop');
    await act(async () => {
      store.photoCrop.value = { rowId: 'rowX', url: 'blob:orig', file: new Blob(['jpeg']) };
      render(<PhotoCrop />, root);
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    window.dispatchEvent(new Event('resize'));
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    const frame = root.querySelector('[data-testid=crop-frame]') as HTMLElement;
    const img = () => root.querySelector('.crop-stage__img') as HTMLImageElement;
    expect(img()).toBeTruthy();
    // t269u: the preview is placed in % of the frame (no measured px), so it can't go stale when the frame resizes.
    const tx = () => [parseFloat(img().style.left) / 100 * FRAME, parseFloat(img().style.top) / 100 * FRAME];
    const w = () => parseFloat(img().style.width) / 100 * FRAME;
    expect(img().style.width).toMatch(/%$/);
    // zoom 1: 1600×1200 in a 500 frame -> 666.67 wide, centred
    expect(w()).toBeCloseTo(666.667, 2);
    expect(tx()[0]).toBeCloseTo(-83.333, 2);

    const down = touchEv('touchstart', [[250, 250]]);
    await act(async () => { frame.dispatchEvent(down); });
    const mv = touchEv('touchmove', [[290, 250]]);
    await act(async () => { frame.dispatchEvent(mv); frame.dispatchEvent(touchEv('touchend', [])); });
    expect(down.defaultPrevented && mv.defaultPrevented).toBe(true); // page doesn't scroll / zoom
    expect(tx()[0]).toBeCloseTo(-43.333, 2); // moved right 40 px with the finger

    await act(async () => {
      frame.dispatchEvent(touchEv('touchstart', [[200, 250], [300, 250]]));
      frame.dispatchEvent(touchEv('touchmove', [[150, 250], [350, 250]]));
      frame.dispatchEvent(touchEv('touchend', []));
    });
    expect(w()).toBeCloseTo(1333.33, 1); // pinch 100 -> 200 px = 2x
    expect((root.querySelector('.crop-zoom input') as HTMLInputElement).value).toBe('2');

    // what is drawn into the 800×800 JPEG is the region the frame shows
    const [left, top] = tx();
    const scale = w() / 1600;
    const btn = [...root.querySelectorAll('button')].find((b) => /Use photo/.test(b.textContent || ''))!;
    expect(btn.disabled).toBe(false);
    await act(async () => { btn.click(); await new Promise((r) => setTimeout(r, 20)); });
    expect(drawn.length).toBe(1);
    expect(uploads.length).toBe(1); // mocked upload; never a real student
    expect(store.photoCrop.value).toBe(null); // closes after a good save
    const [src, rect] = drawn[0] as [unknown, { x: number; y: number; size: number }];
    expect(src).toEqual({ tag: 'working' });
    expect(rect.x).toBeCloseTo(-left / scale, 3);
    expect(rect.y).toBeCloseTo(-top / scale, 3);
    expect(rect.size).toBeCloseTo(FRAME / scale, 3);
  });
});
