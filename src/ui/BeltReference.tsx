// Belt reference sheet (Test tools): every belt in the gym's belt config drawn
// with the same BeltBar the roster uses, so Gabe can check colors, stripe
// cycles and tip-first replacement at a glance. A belt whose cycle is still
// our choice and still to confirm (config `toConfirm`; none at the moment) is flagged "To confirm".
import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { gymConfig, type BeltDef } from '../config/gymConfig';
import { BeltBar } from './BeltBar';

export const beltReferenceOpen = signal(false);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Readable label text on a swatch. */
function inkFor(hex: string): string {
  const n = parseInt(hex.replace('#', ''), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#111' : '#fff';
}

/** Belt-first rank text, the way Students.current_rank reads ("Yellow-Black Belt, 3 Red Stripes"). */
function rankText(b: BeltDef, n: number, color: string | null): string {
  const belt = `${b.label} Belt`;
  if (n === 0) return `${belt}, 0 Stripes`;
  const c = color && !(b.group === 'adult') ? `${cap(color)} ` : '';
  return `${belt}, ${n} ${c}Stripe${n === 1 ? '' : 's'}`;
}

/** 0 stripes, then 2 and 4 of each color in the cycle (shows tip-first replacement). */
function samples(b: BeltDef): { label: string; rank: string }[] {
  const out = [{ label: '0', rank: rankText(b, 0, null) }];
  const cycle = b.stripeCycle ?? [];
  if (b.group === 'adult' || cycle.length <= 1) {
    for (let n = 1; n <= 4; n++) out.push({ label: `${n}`, rank: rankText(b, n, cycle[0] ?? null) });
    return out;
  }
  for (const c of cycle) for (const n of [2, 4]) out.push({ label: `${n} ${c}`, rank: rankText(b, n, c) });
  return out;
}

type Filter = 'new' | 'kids' | 'adult';
const NEW_FROM = 'gray-black';
const NEW_TO = 'green-black';

export function BeltReferenceSheet() {
  const [filter, setFilter] = useState<Filter>('new');
  if (!beltReferenceOpen.value) return null;
  const all = gymConfig.beltSystem.belts;
  const i0 = all.findIndex((b) => b.key === NEW_FROM);
  const i1 = all.findIndex((b) => b.key === NEW_TO);
  const belts = filter === 'new' ? all.slice(i0, i1 + 1) : all.filter((b) => b.group === (filter === 'kids' ? 'kids' : 'adult'));
  const close = () => (beltReferenceOpen.value = false);
  return (
    <div class="modal-wrap scrim--dim" onClick={close}>
      <div class="sheet beltref" role="dialog" aria-label="Belt reference" onClick={(e) => e.stopPropagation()}>
        <div class="beltref__head">
          <div>
            <h2>Belt reference</h2>
            <p>
              Drawn from the belt config (data, not code) with IBJJF proportions: rank bar 59.3%, stripes 9.8% of the rank bar,
              stripes fill from the tip and each new color replaces the previous one from the tip. Colored labels are the
              stripe cycle in order.
            </p>
          </div>
          <button class="btn btn--dark" onClick={close}>
            Done
          </button>
        </div>
        <div class="chips beltref__filters" role="group" aria-label="Belts">
          {(
            [
              ['new', 'Gray-Black → Green-Black'],
              ['kids', 'All kids belts'],
              ['adult', 'Adult belts'],
            ] as [Filter, string][]
          ).map(([k, label]) => (
            <button key={k} class={`chip ${filter === k ? 'chip--on' : ''}`} onClick={() => setFilter(k)}>
              {label}
            </button>
          ))}
        </div>
        <div class="beltref__list">
          {belts.map((b) => (
            <div class={`beltref__row ${b.toConfirm ? 'beltref__row--confirm' : ''}`} key={b.key}>
              <div class="beltref__name">
                <b>{b.label}</b>
                <div class="beltref__cycle">
                  {(b.stripeCycle ?? []).map((c) => (
                    <span
                      key={c}
                      class="beltref__swatch"
                      style={{ background: gymConfig.beltSystem.stripeColors[c], color: inkFor(gymConfig.beltSystem.stripeColors[c]) }}
                    >
                      {c}
                    </span>
                  ))}
                </div>
                {b.toConfirm ? (
                  <>
                    <span class="te-pill te-pill--confirm">To confirm</span>
                    <small>{b.toConfirm}</small>
                  </>
                ) : (
                  <small title={b.source ?? ''}>{b.source ?? ''}</small>
                )}
              </div>
              <div class="beltref__samples">
                {samples(b).map((s) => (
                  <figure key={s.label} class="beltref__sample">
                    <BeltBar rank={s.rank} />
                    <figcaption>{s.label}</figcaption>
                  </figure>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
