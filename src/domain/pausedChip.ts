// Nov 27, 2026: Item 1 (MIMA_PAUSED_CHIP) — pure chip label helper.
// Formats "Paused until Mon, Dec 8" (or "Paused" when no current/future end date is known).
// Never includes reason text, pause start date, or any other dates.
import { isCurrentlyPaused, type DateRange } from './attendanceRate';
import { formatShortDay, isIsoDate } from './dates';

export interface PausedChipInput {
  paused?: boolean;
  pausedUntil?: string | null;
  pauses?: DateRange[];
  pauseEndDate?: string | null;
  status?: string | null;
  attendanceDetail?: string | null;
}

export function pausedChipText(today: string, input: PausedChipInput): string | null {
  const status = input.status ?? input.attendanceDetail ?? null;
  const paused =
    input.paused === true
    || isCurrentlyPaused(today, {
      pauses: input.pauses,
      pauseEndDate: input.pauseEndDate,
      status,
    });
  if (!paused) return null;

  let end: string | null = null;
  if (isIsoDate(input.pausedUntil) && input.pausedUntil >= today) {
    end = input.pausedUntil;
  } else if (input.pauses?.length) {
    const active = input.pauses.find((p) => isIsoDate(p.start) && isIsoDate(p.end) && p.start <= today && today <= p.end);
    if (active && active.end >= today) end = active.end;
  }
  if (!end && isIsoDate(input.pauseEndDate) && input.pauseEndDate >= today) {
    end = input.pauseEndDate;
  }

  return end ? `Paused until ${formatShortDay(end)}` : 'Paused';
}
