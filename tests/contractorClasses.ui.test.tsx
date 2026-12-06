/** @vitest-environment happy-dom */
// Contractor app part 4 (MIMA_CONTRACTOR_APP: TEST on, LIVE off): My classes tab in My hours.
// Verifies coach photo, belt bar, "Coach since …" tenure, next class spotlight, summary tiles,
// upcoming vs regular week toggle, "Note time off" prefill into Time off (and refresh back),
// CSS photo-positioning & 44px tap-target guardrails, unmatched state, Print button, and flag-off hiding.
// Synthetic mock data only.
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reviewerSession } from '../src/state/review';
import { closePayroll, openPayroll, payrollData, payrollOpen } from '../src/state/payrollClock';
import { contractorClasses, resetContractorClasses } from '../src/state/contractorClasses';
import { resetPaperwork } from '../src/state/contractorPaperwork';
import { PayrollSheet } from '../src/ui/PayrollClock';
import { coachSinceLine } from '../src/ui/ContractorClasses';
import { setTestTool } from '../src/testTools';

let host: HTMLElement;
const settle = async () => {
  for (let i = 0; i < 12; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 5));
    });
  }
};

beforeEach(() => {
  setTestTool('latencyMs', 0);
  resetContractorClasses();
  resetPaperwork();
  host = document.createElement('div');
  document.body.appendChild(host);
  reviewerSession.value = {
    token: 'demo-reviewer-sam',
    expiresAt: Date.now() + 600_000,
    reviewer: { key: 'sam', label: 'Coach Sam', title: 'Coach', first: 'Sam', head: false },
  };
});

afterEach(() => {
  closePayroll();
  render(null, host);
  host.remove();
  reviewerSession.value = null;
});

describe('coachSinceLine', () => {
  it('formats multi-year, under-a-year, first-week, assistant, and unknown tenure', () => {
    expect(coachSinceLine('2023-06-01', '2026-11-28', 'Coach')).toBe('Coach since 2023 (3 yrs, 5 mos)');
    expect(coachSinceLine('2026-08-01', '2026-11-28', 'Assistant')).toBe('Assistant since Aug 2026 (3 mos)');
    expect(coachSinceLine('2026-11-25', '2026-11-28', 'Coach')).toBe('New coach');
    expect(coachSinceLine('2026-11-25', '2026-11-28', 'Junior Assistant')).toBe('New assistant');
    expect(coachSinceLine(null, '2026-11-28', 'Coach')).toBeNull();
  });
});

describe('My classes tab in My hours', () => {
  it('shows coach photo, belt, Coach since, next class, upcoming/weekly views, Print, Note time off flow, and hides when flag is off', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();

    expect(payrollData.value?.contractorApp).toBe(true);
    const tabBtn = host.querySelector<HTMLButtonElement>('[data-testid=tab-classes]');
    expect(tabBtn).not.toBeNull();

    await act(async () => {
      tabBtn!.click();
    });
    await settle();

    const panel = host.querySelector('[data-testid=contractor-classes]')!;
    expect(panel).not.toBeNull();
    // Strictly read-only: no inputs or textareas inside My classes
    expect(panel.querySelectorAll('input, textarea')).toHaveLength(0);

    // Coach profile card: photo, name, role pill, belt bar, and "Coach since …"
    const profile = host.querySelector('[data-testid=cclasses-profile]')!;
    expect(profile.querySelector('img.cclasses__photo')).not.toBeNull();
    expect(profile.textContent).toMatch(/Sam Rivera/);
    expect(profile.textContent).toMatch(/Coach/);
    expect(profile.querySelector('svg.cclasses__belt')).not.toBeNull();
    expect(host.querySelector('[data-testid=cclasses-since]')!.textContent).toMatch(/^Coach since 2024/);

    // Next class spotlight, summary tiles, closures callout, and Print button
    expect(host.querySelector('[data-testid=cclasses-next]')!.textContent).toMatch(/Next class/);
    expect(host.querySelector('[data-testid=cclasses-summary]')!.textContent).toMatch(/This week/);
    expect(host.querySelector('[data-testid=cclasses-summary]')!.textContent).toMatch(/Next 4 weeks/);
    expect(host.querySelector('[data-testid=cclasses-summary]')!.textContent).toMatch(/Regular week/);
    expect(host.querySelector('[data-testid=cclasses-closures]')!.textContent).toMatch(/Studio Holiday Break/);
    expect(host.querySelector('[data-testid=classes-print]')).not.toBeNull();
    expect(host.querySelector('.payroll--statement')).not.toBeNull();

    // First 6 class days shown initially; Show all expands the full 4-week list
    const initialDays = host.querySelectorAll('[data-testid^=cclasses-day-]').length;
    expect(initialDays).toBe(6);
    const showAllBtn = host.querySelector<HTMLButtonElement>('[data-testid=cclasses-show-all]')!;
    expect(showAllBtn).not.toBeNull();
    await act(async () => {
      showAllBtn.click();
    });
    await settle();
    expect(host.querySelectorAll('[data-testid^=cclasses-day-]').length).toBeGreaterThan(initialDays);

    // Switch to Regular week view
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=cclasses-view-weekly]')!.click();
    });
    await settle();
    const weekly = host.querySelector('[data-testid=cclasses-weekly]')!;
    expect(weekly).not.toBeNull();
    expect(weekly.textContent).toMatch(/Mon 4:00pm Samurai Squad/);
    expect(weekly.textContent).toMatch(/Fri 4:00pm Samurai Squad/);

    // Switch back to Upcoming and tap "Note time off" on the first scheduled day
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=cclasses-view-upcoming]')!.click();
    });
    await settle();
    const firstTimeOffBtn = host.querySelector<HTMLButtonElement>('[data-testid^=cclasses-timeoff-]')!;
    expect(firstTimeOffBtn).not.toBeNull();
    const pickedDate = firstTimeOffBtn.getAttribute('data-testid')!.replace('cclasses-timeoff-', '');

    await act(async () => {
      firstTimeOffBtn.click();
    });
    await settle();

    // Jumped to Time off tab with First day & Last day prefilled to that exact class date
    expect(payrollOpen.value).toBe('timeoff');
    const dateInputs = [...host.querySelectorAll<HTMLInputElement>('.timeoff__form input[type=date]')];
    expect(dateInputs).toHaveLength(2);
    expect(dateInputs[0].value).toBe(pickedDate);
    expect(dateInputs[1].value).toBe(pickedDate);

    // Save the time-off note and jump back to My classes -> that day now shows "Time off"
    const noteInput = host.querySelector<HTMLInputElement>('.timeoff__note input')!;
    await act(async () => {
      noteInput.value = 'dentist visit';
      noteInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=timeoff-save]')!.click();
    });
    await settle();

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid=tab-classes]')!.click();
    });
    await settle();
    const updatedDay = host.querySelector(`[data-testid="cclasses-day-${pickedDate}"]`)!;
    expect(updatedDay.textContent).toMatch(/Time off/);
    expect(updatedDay.textContent).toMatch(/dentist visit/);

    // Flag off: My classes tab and panel disappear completely
    await act(async () => {
      payrollOpen.value = 'classes';
      payrollData.value = { ...payrollData.value!, contractorApp: false };
    });
    await settle();
    expect(host.querySelector('[data-testid=tab-classes]')).toBeNull();
    expect(host.querySelector('[data-testid=contractor-classes]')).toBeNull();
  });

  it('shows a calm guidance notice when a coach profile is not linked to coaching enrollments yet', async () => {
    render(<PayrollSheet />, host);
    await openPayroll('hours');
    await settle();
    await act(async () => {
      payrollOpen.value = 'classes';
    });
    await settle();

    const cur = contractorClasses.value!;
    await act(async () => {
      contractorClasses.value = {
        ...cur,
        matched: false,
        nextClass: null,
        weekly: [],
        upcoming: [],
      };
    });
    await settle();
    expect(host.querySelector('[data-testid=cclasses-unmatched]')!.textContent).toMatch(/isn't linked yet/);
  });

  it('guards CSS photo positioning and 44px iPad tap targets in v1130.css', () => {
    const css = fs.readFileSync('src/styles/v1130.css', 'utf8');
    // Must override app.css .photo-img { position: absolute; inset: 0; }
    expect(css).toMatch(/\.cclasses__photo\.photo-img[^{]*\{[^}]*position:\s*static[^}]*inset:\s*auto/s);
    // Tab chips and My classes buttons must meet 44px iPad tap target minimum
    expect(css).toMatch(/\.payroll__tabs\s+\.chip\s*\{[^}]*min-height:\s*44px/s);
    expect(css).toMatch(/\.cclasses__chip[^{]*\{[^}]*min-height:\s*44px/s);
  });
});
