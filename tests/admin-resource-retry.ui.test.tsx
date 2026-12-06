/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { expect, it, vi } from 'vitest';
import { requestAdmin } from '../src/admin/api';
import { useAdminResource } from '../src/admin/useAdminResource';

vi.mock('../src/admin/api', () => ({ requestAdmin: vi.fn(), AdminRequestError: Error }));

function Resource({ path, revision }: { path: string; revision: number }) {
  const { data, failed } = useAdminResource<string>(path, { coachToken: '' }, revision, () => {}, true);
  return <p>{data ?? 'Empty'}{failed ? ' · Failed' : ''}</p>;
}

it('keeps the previous successful read after a failed refresh and clears it on route change', async () => {
  const root = document.createElement('div');
  vi.mocked(requestAdmin).mockResolvedValueOnce('Loaded roster').mockRejectedValueOnce(new TypeError('Unavailable'))
    .mockResolvedValueOnce('Different screen');
  const show = (path: string, revision: number) => act(() => render(<Resource path={path} revision={revision} />, root));
  try {
    show('classes', 0);
    await vi.waitFor(() => expect(root.textContent).toBe('Loaded roster'));
    show('classes', 1);
    await vi.waitFor(() => expect(root.textContent).toBe('Loaded roster · Failed'));
    show('students', 1);
    expect(root.textContent).toBe('Empty');
    await vi.waitFor(() => expect(root.textContent).toBe('Different screen'));
  } finally {
    act(() => render(null, root));
  }
});
