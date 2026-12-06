// v1.14.72 (CALAHR follow-up A): read the site's feature switches again each time Coach Mode turns on, so a flag changed on the
// server (for example MIMA_CONTACT_SHARE) shows without a reload. Status only (booleans); no PIN, no write.
import { effect } from '@preact/signals';
import { coachModeOn } from './rosterMode';
import { loadOfficeStatus } from './office';

let started = false;
export function startOfficeStatusRefresh(): void {
  if (started) return;
  started = true;
  let was = coachModeOn.peek();
  effect(() => {
    const on = coachModeOn.value;
    if (on && !was) void loadOfficeStatus();
    was = on;
  });
}
