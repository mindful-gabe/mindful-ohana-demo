// Nov 27, 2026: Item 1 (MIMA_PAUSED_CHIP) — neutral "Paused until Mon, Dec 8" (or "Paused") chip.
// Shown in both Student and Coach mode when MIMA_PAUSED_CHIP is on and this class's enrollment is currently paused.
import '../styles/attendance-leftovers.css';
import { computed } from '@preact/signals';
import type { CoachDetail, RosterRow } from '../api';
import { pausedChipText } from '../domain/pausedChip';
import { officeStatus } from '../state/office';
import { today } from '../state/store';

/** Server flag MIMA_PAUSED_CHIP (TEST on by default; LIVE off unless explicitly enabled). Missing = off. */
export const pausedChipOn = computed(() => officeStatus.value?.pausedChip === true);

export function PausedChip({
  row,
  data,
  compact = false,
}: {
  row: RosterRow;
  data?: Partial<CoachDetail> | null;
  compact?: boolean;
}) {
  if (!pausedChipOn.value) return null;
  const text = pausedChipText(today.value, {
    paused: row.paused,
    pausedUntil: row.pausedUntil,
    pauses: data?.pauses,
    pauseEndDate: data?.pauseEndDate,
    status: data?.enrollment?.status,
    attendanceDetail: row.attendanceDetail,
  });
  if (!text) return null;
  return (
    <span class={`paused-chip ${compact ? 'paused-chip--card' : ''}`} data-testid="paused-chip">
      {text}
    </span>
  );
}
