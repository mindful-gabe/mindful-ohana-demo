/** @vitest-environment happy-dom */
// BeltBar's accessible name comes from the drawn belt, not the raw rank spelling (third-pass Low).
import { render } from 'preact';
import { afterEach, describe, expect, it } from 'vitest';
import { gymConfig } from '../src/config/gymConfig';
import { beltShapes, beltSpokenName, resolveBelt } from '../src/domain/belt';
import { BeltBar } from '../src/ui/BeltBar';

let host: HTMLDivElement | null = null;
afterEach(() => {
  if (host) render(null, host);
  host?.remove();
  host = null;
});
function labelOf(rank: string | null): string | null {
  host?.remove();
  host = document.createElement('div');
  document.body.append(host);
  render(<BeltBar rank={rank} />, host);
  return host.querySelector('.belt')!.getAttribute('aria-label');
}
const drawn = (rank: string) => JSON.stringify(beltShapes(resolveBelt(rank, gymConfig.beltSystem)!, gymConfig.beltSystem.geometry));

describe('BeltBar aria-label', () => {
  it('Grey Belt and Gray Belt draw the same belt and read the same name, which is not the no-rank label', () => {
    expect(drawn('Grey Belt')).toBe(drawn('Gray Belt'));
    expect(labelOf('Grey Belt')).toBe('Gray Belt');
    expect(labelOf('Gray Belt')).toBe('Gray Belt');
    expect(labelOf('Grey Belt')).not.toBe('No rank on file');
    expect(labelOf('grey belt')).toBe('Gray Belt');
    expect(labelOf('Grey Belt, 1 White Stripe')).toBe(labelOf('Gray Belt, 1 White Stripe'));
  });

  it('a really different drawn belt reads differently', () => {
    expect(labelOf('White Belt')).toBe('White Belt');
    expect(labelOf('White Belt')).not.toBe(labelOf('Gray Belt'));
    expect(labelOf('Gray Belt, 1 White Stripe')).toBe('Gray Belt, 1 White Stripe');
    expect(labelOf('Gray Belt, 1 White Stripe')).not.toBe(labelOf('Gray Belt'));
    expect(labelOf('White Belt, 4 Gray Stripes')).toBe('White Belt, 4 Gray Stripes');
    expect(labelOf('Gray-White Belt')).toBe('Gray-White Belt');
  });

  it('null, empty and unknown ranks draw the empty band and read "No rank on file"', () => {
    for (const rank of [null, '', '   ', 'Nonsense rank']) {
      expect(labelOf(rank), String(rank)).toBe('No rank on file');
      expect(host!.querySelector('.belt--none')).not.toBeNull();
      expect(host!.querySelector('svg')).toBeNull();
    }
    expect(beltSpokenName(null, gymConfig.beltSystem)).toBeNull();
    expect(beltSpokenName('Nonsense rank', gymConfig.beltSystem)).toBeNull();
  });
});
