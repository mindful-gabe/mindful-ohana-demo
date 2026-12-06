/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { AttendanceReportScreen } from '../src/admin/AttendanceReportScreen';
import { requestAdmin } from '../src/admin/api';

vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(), AdminRequestError: Error }));

it('limits initial attendance cards and keeps filters applied to the entire report', async () => {
  const rows = Array.from({ length: 61 }, (_, index) => ({
    studentId: String(index), studentName: index === 60 ? 'Sample Last Student' : `Sample Kid ${index}`,
    classId: 'sample', className: 'Sample Class', present: 1, absent: 0, unmarked: 0, sessions: [],
  }));
  vi.mocked(requestAdmin).mockResolvedValueOnce({ from: '2026-11-01', to: '2026-11-19', rows });
  const host = document.createElement('div');
  document.body.append(host);
  try {
    act(() => render(<AttendanceReportScreen session={{ coachToken: '' }} onUnauthorized={() => {}} />, host));
    await act(async () => {
      host.querySelector('form')?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => expect(host.querySelectorAll('article')).toHaveLength(50));
    act(() => host.querySelector<HTMLButtonElement>('.mima-admin-report-more')?.click());
    expect(host.querySelectorAll('article')).toHaveLength(61);
    const select = host.querySelector<HTMLSelectElement>('select')!;
    act(() => {
      select.value = '60';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(host.querySelectorAll('article')).toHaveLength(1);
    expect(host.querySelector('article h4')?.textContent).toBe('Sample Last Student');
    expect(requestAdmin).toHaveBeenCalledTimes(1);
  } finally {
    act(() => render(null, host));
    host.remove();
  }
});
