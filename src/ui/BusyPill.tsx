// v1.14.52 (CALAHR round 4, item 1): a quiet "Busy, retrying" pill while a read waits to retry after a busy answer
// (429 / 503), instead of an error. It never blocks a tap and goes away on its own.
import { busyRetrying } from '../api/http/requestGate';

export function BusyPill() {
  if (busyRetrying.value <= 0) return null;
  return (
    <div class="busy-pill" role="status" aria-live="polite">
      <span class="pin-spinner" aria-hidden="true" /> Busy, retrying…
    </div>
  );
}
