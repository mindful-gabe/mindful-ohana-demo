/** @vitest-environment happy-dom */
// v1.11.3: "New student from this booking" sheet and state (mock API). The greyed/real choice follows the server flag.
import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { ApiError } from '../src/api';

const INFO = {
  enabled: true,
  prefill: { firstName: 'Nico', lastName: 'Ashby', guardianName: 'Carla Fernandez', guardianPhoneEnds: '4104', guardianEmail: true, booked: 'Nico Ashby (Mom is Carla Fernandez)' },
  studentMatches: [{ id: 'recDemoBugzYQCGIz', name: 'Julian de Rosewood', photo: null, active: true }],
  guardianMatches: [{ id: 'recDemoWFFUWCGzBC', name: 'Carla Fernandez', phoneEnds: '4104', hasEmail: true, match: 'phone' as const }],
};

describe('placeholder convert sheet', () => {
  let root: HTMLElement;
  let st: typeof import('../src/state/placeholderConvert');
  let store: typeof import('../src/state/store');
  let api: typeof import('../src/api').api;
  beforeEach(async () => {
    st = await import('../src/state/placeholderConvert');
    store = await import('../src/state/store');
    api = (await import('../src/api')).api;
    root = document.createElement('div');
    document.body.appendChild(root);
    store.elevation.value = { token: 'coachtok', role: 'coach', expiresAt: Date.now() + 600000 } as never;
  });
  afterEach(() => {
    render(null, root);
    root.remove();
    st.convertSheet.value = null;
    st.convertEnabled.value = null;
    store.elevation.value = null;
    vi.restoreAllMocks();
  });

  it('shows pre-filled names, the possible duplicate with a Relink button, and the guardian chosen by phone', async () => {
    const { PlaceholderConvertSheet } = await import('../src/ui/PlaceholderConvertSheet');
    st.convertSheet.value = { rowId: 'recDemoqCRNpGnipb', loading: false, info: INFO, firstName: 'Nico', lastName: 'Ashby', guardianId: 'recDemoWFFUWCGzBC', saving: false, error: null, confirmNew: false };
    await act(async () => render(<PlaceholderConvertSheet />, root));
    expect((root.querySelector('input[aria-label="First name"]') as HTMLInputElement).value).toBe('Nico');
    expect((root.querySelector('input[aria-label="Last name"]') as HTMLInputElement).value).toBe('Ashby');
    expect(root.textContent).toContain('Julian de Rosewood');
    expect(root.textContent).toContain('Relink to Julian');
    expect(root.textContent).toContain('Create student and move this card');
    expect(root.querySelector('[aria-checked="true"]')?.textContent).toContain('Carla Fernandez');
    expect(root.textContent).not.toMatch(/743|@/);
  });

  it('Create sends exactly rowId, names and guardianId to convertPlaceholder, then closes', async () => {
    const spy = vi.spyOn(api, 'convertPlaceholder').mockResolvedValue({ row: { id: 'recDemoqCRNpGnipb', studentId: 'recNEW', studentName: 'Nico Ashby', date: '2026-11-18', classId: 'c1' } as never, studentId: 'recNEW' });
    st.convertSheet.value = { rowId: 'recDemoqCRNpGnipb', loading: false, info: INFO, firstName: ' Nico ', lastName: 'Ashby', guardianId: 'recDemoWFFUWCGzBC', saving: false, error: null, confirmNew: false };
    await act(async () => void (await st.confirmConvert()));
    expect(spy).toHaveBeenCalledWith({ rowId: 'recDemoqCRNpGnipb', firstName: 'Nico', lastName: 'Ashby', guardianId: 'recDemoWFFUWCGzBC' }, 'coachtok');
    expect(st.convertSheet.value).toBeNull();
  });

  it('a possible_match 409 keeps the sheet open and asks the coach to confirm a different person', async () => {
    vi.spyOn(api, 'convertPlaceholder').mockRejectedValue(new ApiError(409, 'possible_match', 'A student with that name is already in the database.'));
    st.convertSheet.value = { rowId: 'recDemoqCRNpGnipb', loading: false, info: INFO, firstName: 'Nico', lastName: 'Ashby', guardianId: null, saving: false, error: null, confirmNew: false };
    await act(async () => void (await st.confirmConvert()));
    expect(st.convertSheet.value?.confirmNew).toBe(true);
    expect(st.convertSheet.value?.error).toContain('already');
  });

  it('Relink uses Change student (changeStudent), never convertPlaceholder', async () => {
    const conv = vi.spyOn(api, 'convertPlaceholder');
    const ch = vi.spyOn(api, 'changeStudent').mockResolvedValue({ id: 'recDemoqCRNpGnipb', studentId: 'recDemoBugzYQCGIz', studentName: 'Julian de Rosewood', date: '2026-11-18', classId: 'c1' } as never);
    st.convertSheet.value = { rowId: 'recDemoqCRNpGnipb', loading: false, info: INFO, firstName: 'Nico', lastName: 'Ashby', guardianId: null, saving: false, error: null, confirmNew: false };
    await act(async () => void (await st.relinkConvert('recDemoBugzYQCGIz', 'Julian de Rosewood')));
    expect(ch).toHaveBeenCalledWith('recDemoqCRNpGnipb', 'recDemoBugzYQCGIz', 'coachtok');
    expect(conv).not.toHaveBeenCalled();
  });

  it('while the flag is off or unknown the action cannot open', async () => {
    const get = vi.spyOn(api, 'getPlaceholderConvert');
    expect(st.convertEnabled.value).toBeNull();
    expect(await st.openConvert('recDemoqCRNpGnipb')).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(st.convertSheet.value).toBeNull();
  });
});
