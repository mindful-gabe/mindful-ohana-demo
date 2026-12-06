// v1.7.7 (Gabe, 16 Nov 2026): the Coach-mode line on every roster card: "92% / 100%" (this class / all
// classes, last 60 days). Under 50% is red; no possible classes, or not loaded yet, is a greyed "—".
import type { CardRate } from '../api';
import { isLowAttendance } from '../domain/attendanceRate';

export function cardPercentText(r: CardRate | null | undefined): string {
  if (!r || r.possible === 0) return '—';
  return `${r.percent}%`;
}

function Part({ rate, label }: { rate: CardRate | null | undefined; label: string }) {
  const low = !!rate && isLowAttendance(rate.percent, rate.possible);
  const none = !rate || rate.possible === 0;
  return (
    <span class={`card-rates__pct ${low ? 'card-rates__pct--low' : ''} ${none ? 'card-rates__pct--none' : ''}`} aria-label={`${label}: ${none ? 'no data' : `${rate!.percent}%`}`}>
      {cardPercentText(rate)}
    </span>
  );
}

export function CardRates({ rates }: { rates: { thisClass: CardRate; allClasses: CardRate } | null }) {
  // v1.14.21 (design review item 9): nothing to show (no classes yet, or still loading) = no "— / —" at all
  const none = (r: CardRate | null | undefined) => !r || r.possible === 0;
  if (none(rates?.thisClass) && none(rates?.allClasses)) return null;
  return (
    <div class="card-rates" title="Last 60 days: this class / all classes">
      <Part rate={rates?.thisClass} label="This class" />
      <span class="card-rates__slash" aria-hidden="true">
        /
      </span>
      <Part rate={rates?.allClasses} label="All classes" />
    </div>
  );
}
