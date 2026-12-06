/** @vitest-environment happy-dom */
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearAdminResourceCache } from '../src/admin/useAdminResource';
import { adminDestinations, type AdminDestination } from '../src/admin/AdminMenu';
import { AdminDeclutterHome, AdminHome } from '../src/admin/AdminHome';
import { groupAdminDestinations } from '../src/admin/adminMenuGroups';
import { AdminRequestError, requestAdmin } from '../src/admin/api';

vi.mock('../src/admin/api', () => ({
  requestAdmin: vi.fn(),
  AdminRequestError: class extends Error {
    constructor(readonly status: number) {
      super('Request failed');
    }
  },
}));

let root: HTMLDivElement;
const onSelect = vi.fn();
const onUnauthorized = vi.fn();
const session = { coachToken: 'fixture-coach', personalToken: 'fixture-personal' };

function buttonByText(label: string): HTMLButtonElement | undefined {
  return [...root.querySelectorAll('button')].find((el) => el.textContent?.includes(label));
}

function tile(id: string): HTMLElement | null {
  return root.querySelector(`[data-admin-home-tile="${id}"]`);
}

beforeEach(() => {
    clearAdminResourceCache(); // v1.14.47: Office reads are cached for the session
  root = document.createElement('div');
  document.body.append(root);
  vi.clearAllMocks();
  vi.mocked(requestAdmin).mockResolvedValue({ enabled: true });
});

afterEach(() => {
  act(() => render(null, root));
  root.remove();
});

describe('Admin declutter home', () => {
  it('shows at most 5 top-level tiles on first view with Setup & health collapsed by default', () => {
    act(() => render(<AdminHome onSelect={onSelect} trendsEnabled />, root));
    const topLevelTiles = root.querySelectorAll('[data-admin-home-tile]');
    expect(topLevelTiles.length).toBeLessThanOrEqual(5);
    expect(topLevelTiles.length).toBe(5);
    const setupDetails = root.querySelector<HTMLDetailsElement>('[data-admin-home-group="setup-health"]');
    expect(setupDetails).not.toBeNull();
    expect(setupDetails!.open).toBe(false);
  });

  it('makes every adminDestinations key reachable and invokes onSelect with the exact key', () => {
    const groups = groupAdminDestinations(adminDestinations, { trendsEnabled: true });
    const seen = new Set<AdminDestination>();

    for (const group of groups) {
      act(() => render(null, root));
      act(() => render(<AdminHome onSelect={onSelect} trendsEnabled />, root));
      if (group.collapsedByDefault) {
        const details = root.querySelector<HTMLDetailsElement>(`[data-admin-home-group="${group.id}"]`);
        expect(details).not.toBeNull();
        act(() => {
          details!.open = true;
        });
      } else {
        const groupTile = tile(group.id) as HTMLButtonElement | null;
        expect(groupTile).not.toBeNull();
        act(() => groupTile!.click());
      }

      for (const item of group.items) {
        const btn = [...root.querySelectorAll('button.mima-admin-home-item')].find(
          (el) => el.querySelector('strong')?.textContent === item.label,
        ) as HTMLButtonElement | undefined;
        expect(btn, `Expected destination button for ${item.key} (${item.label})`).toBeTruthy();
        act(() => btn!.click());
        expect(onSelect).toHaveBeenCalledWith(item.key);
        seen.add(item.key as AdminDestination);
      }
    }

    expect([...seen].sort()).toEqual(adminDestinations.map((d) => d.key).sort());
  });

  it('hides attendance-trends when trendsEnabled is false', () => {
    act(() => render(<AdminHome onSelect={onSelect} trendsEnabled={false} />, root));
    act(() => (tile('classes-attendance') as HTMLButtonElement).click());
    expect(buttonByText('Attendance trends')).toBeUndefined();
    expect(buttonByText('Attendance report')).toBeTruthy();
  });

  it('places unknown destination keys into More and maps upcoming contacts into Students & families', () => {
    const extended = [
      ...adminDestinations,
      { key: 'future-experimental', label: 'Future experimental view', detail: 'Unmapped new destination' },
    ];
    act(() => render(<AdminHome onSelect={onSelect} trendsEnabled destinations={extended} />, root));

    const moreGroup = root.querySelector<HTMLDetailsElement>('[data-admin-home-group="more"]');
    expect(moreGroup).not.toBeNull();
    expect(moreGroup!.open).toBe(false);
    act(() => {
      moreGroup!.open = true;
    });
    const unknownBtn = [...moreGroup!.querySelectorAll('button.mima-admin-home-item')].find(
      (el) => el.querySelector('strong')?.textContent === 'Future experimental view',
    ) as HTMLButtonElement | undefined;
    expect(unknownBtn).toBeTruthy();
    act(() => unknownBtn!.click());
    expect(onSelect).toHaveBeenCalledWith('future-experimental');

    act(() => (tile('students-families') as HTMLButtonElement).click());
    const contactsBtn = [...root.querySelectorAll('button.mima-admin-home-item')].find(
      (el) => el.querySelector('strong')?.textContent === 'Contacts directory',
    ) as HTMLButtonElement | undefined;
    expect(contactsBtn).toBeTruthy();
    act(() => contactsBtn!.click());
    expect(onSelect).toHaveBeenCalledWith('contacts');
  });

  it('supports jumping to any screen across all groups via the search box', () => {
    const onStudentSearch = vi.fn();
    act(() => render(<AdminHome onSelect={onSelect} trendsEnabled onStudentSearch={onStudentSearch} />, root));
    const input = root.querySelector<HTMLInputElement>('input[type="search"]')!;
    act(() => {
      input.value = 'data health';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(root.textContent).toContain('1 matching screen');
    const healthBtn = [...root.querySelectorAll('button.mima-admin-home-item')].find(
      (el) => el.querySelector('strong')?.textContent === 'Data Health',
    ) as HTMLButtonElement;
    expect(healthBtn).toBeTruthy();
    act(() => healthBtn.click());
    expect(onSelect).toHaveBeenCalledWith('data-health');

    act(() => {
      input.value = 'zzzz-no-match';
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(root.textContent).toContain('No screens match');

    act(() => buttonByText('Clear')!.click());
    expect(root.querySelectorAll('[data-admin-home-tile]').length).toBe(5);

    act(() => buttonByText('Find a student')!.click());
    expect(onStudentSearch).toHaveBeenCalledTimes(1);
  });

  it('renders nothing new when flag is off (both direct prop and status hook)', async () => {
    act(() => render(<AdminHome onSelect={onSelect} enabled={false} />, root));
    expect(root.textContent).toBe('');

    vi.mocked(requestAdmin).mockResolvedValueOnce({ enabled: false });
    act(() => render(<AdminDeclutterHome session={session} onUnauthorized={onUnauthorized} onSelect={onSelect} />, root));
    await vi.waitFor(() => expect(requestAdmin).toHaveBeenCalledTimes(1));
    expect(vi.mocked(requestAdmin).mock.calls[0][0]).toBe('admin-declutter/status');
    expect(root.textContent).toBe('');
  });

  it('renders AdminHome when status returns enabled and notifies onUnauthorized on 403', async () => {
    act(() => render(<AdminDeclutterHome session={session} onUnauthorized={onUnauthorized} onSelect={onSelect} trendsEnabled />, root));
    await vi.waitFor(() => expect(root.querySelectorAll('[data-admin-home-tile]').length).toBe(5));

    act(() => render(null, root));
    vi.mocked(requestAdmin).mockRejectedValueOnce(new AdminRequestError(403));
    act(() => render(<AdminDeclutterHome session={session} onUnauthorized={onUnauthorized} onSelect={onSelect} />, root));
    await vi.waitFor(() => expect(onUnauthorized).toHaveBeenCalledTimes(1));
    expect(root.textContent).toBe('');
  });
});
