import { clockV2On } from '../state/payrollClock';
// v1.5.3 attendance-only launch: "Coach Clock In Suggested" after sign-in, as a reminder only.
// The iPad time clock is off in this version, so there is nothing to tap here except Continue.
// The coaches shown are today's staff cards from the live roster (no mock data).
import { computed } from '@preact/signals';
import { ROLE_BADGES, displayName, isStaffRole } from '../domain/roles';
import { rows, today } from '../state/store';
import { signInGatePending } from '../state/timeClock';
import { LogoMark, BrandWordmark } from './BrandMark';
import { ArrowRightIcon } from './icons';
import { PhotoImg } from './Photo';
import type { RosterRow } from '../api';
import { studio } from '../config/studio';

const todaysStaff = computed(() => {
  const seen = new Set<string>();
  const out: RosterRow[] = [];
  for (const r of rows.value) {
    if (r.date !== today.value || !isStaffRole(r.role)) continue;
    const key = r.studentId || r.studentName;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(r);
  }
  return out;
});

export function ClockInReminder() {
  if (clockV2On() || !signInGatePending.value) return null;
  const close = () => (signInGatePending.value = false);
  const staff = todaysStaff.value;
  return (
    <div class="gate gate--enter" role="alertdialog" aria-modal="true" aria-labelledby="gate-title">
      <button class="gate__close" onClick={close} aria-label="Close" title="Close">
        <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
      <div class="gate__brand">
        <LogoMark className="gate__logo" title={studio.name} />
        <BrandWordmark compact />
      </div>
      <h1 class="gate__title" id="gate-title">Coach Clock In Suggested</h1>
      {staff.length > 0 && (
        <div class="gate__coaches">
          {staff.map((s, i) => {
            const badge = s.role !== 'student' ? ROLE_BADGES[s.role] : null;
            const name = displayName(s.studentName, s.role);
            return (
              <div key={s.id} class="gate-coach gate-coach--out gate-coach--static" style={{ '--gate-stagger': `${0.08 * i}s` } as never}>
                <span class="gate-coach__photo">
                  <PhotoImg photos={s.photos} name={name} />
                </span>
                <span class="gate-coach__name">{name.split(' ')[0]}</span>
                <span class="gate-coach__full">{name}</span>
                {badge && (
                  <span class="gate-coach__role" style={{ color: badge.fg, background: badge.bg }}>
                    {badge.label}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      )}
      <button type="button" class="gate__skip btn-brand" onClick={close}>
        Continue to Student Check-in <ArrowRightIcon size={20} />
      </button>
    </div>
  );
}
