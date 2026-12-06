/** @vitest-environment happy-dom */
// t282u: the "Find the booked student" sheet: ranked list (closest first, why it matched), New student last,
// confirm screen with the duplicate warning (Cancel first), and Link greyed when the server flag is off.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlaceholderResolveInfo } from '../src/api';

const info = (enabled: boolean): PlaceholderResolveInfo => ({
  enabled,
  booked: 'Juniper Lucas',
  bookedNames: ['juniper lucas'],
  guardianPhoneEnds: ['0101'],
  hasEmail: false,
  candidates: [
    { id: 'recDemoWdxCzLCrds', name: 'June Field', belt: 'Yellow Belt, 1 Stripe', className: 'Tue 4pm', guardianFirst: 'Anthony', active: true, strength: 'strong', reasons: ['Guardian phone matches the booking (…0101)', '“June” is the start of “Juniper”, same last name'], alreadyOnClassRowId: 'recDemoNleOvfKLfN' },
    { id: 'recDemouNgQaAqaKf', name: 'Robin Lucas', belt: null, className: 'Wed 3pm', guardianFirst: 'Anthony', active: true, strength: 'strong', reasons: ['Guardian phone matches the booking (…0101)'], alreadyOnClassRowId: null },
  ],
});

describe('t282u resolve sheet', () => {
  let root: HTMLElement;
  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });
  afterEach(() => {
    render(null, root);
    root.remove();
  });
  it('list: ranked, with belt/class/guardian/why; New student from this booking is the last option', async () => {
    const st = await import('../src/state/placeholderResolve');
    const { PlaceholderResolveSheet } = await import('../src/ui/PlaceholderResolveSheet');
    st.resolveSheet.value = { rowId: 'recBOOK', loading: false, info: info(true), picked: null, saving: false, error: null, duplicate: false };
    await act(async () => render(<PlaceholderResolveSheet />, root));
    const items = [...root.querySelectorAll('.pr__item')];
    expect(items.map((i) => i.querySelector('.sp__name')?.textContent)).toEqual(['June Field', 'Robin Lucas']);
    expect(items[0].textContent).toMatch(/Yellow Belt, 1 Stripe · Tue 4pm · Guardian: Anthony/);
    expect(items[0].textContent).toMatch(/Guardian phone matches the booking/);
    expect(items[0].textContent).toMatch(/Already in this class today/);
    const list = root.querySelector('.pr__list')!;
    expect(list.lastElementChild?.textContent).toMatch(/New student from this booking/);
    expect(root.textContent).toMatch(/Booked as: Juniper Lucas/);
  });
  it('confirm: duplicate is a hard stop: Duplicate. Tell Renee (Admin)., no Link anyway', async () => {
    const st = await import('../src/state/placeholderResolve');
    const { PlaceholderResolveSheet } = await import('../src/ui/PlaceholderResolveSheet');
    st.resolveSheet.value = { rowId: 'recBOOK', loading: false, info: info(false), picked: null, saving: false, error: null, duplicate: false };
    await act(async () => render(<PlaceholderResolveSheet />, root));
    await act(async () => (root.querySelector('.pr__item') as HTMLButtonElement).click());
    expect(root.textContent).toMatch(/Duplicate\. Tell Renee \(Admin\)\./);
    expect(root.textContent).toMatch(/June already has a row for this class on this date/);
    const btns = [...root.querySelectorAll('.sp__buttons button')] as HTMLButtonElement[];
    expect(btns.map((b) => b.textContent)).toEqual(["Close, don't link", 'Back']);
    expect(root.textContent).not.toMatch(/Link anyway/);
  });
  it('the button sits on placeholder cards only (Coach view Details)', () => {
    const v = readFileSync('src/ui/AttendanceViews.tsx', 'utf8');
    expect(v).toMatch(/isPlaceholderRow\(row\) && \(\s*<button type="button" class="ess-btn ess-btn--resolve" onClick=\{\(\) => void openResolve\(row.id\)\}>/);
  });
});
