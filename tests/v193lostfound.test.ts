/** @vitest-environment happy-dom */
// v1.9.3 Lost & Found on the iPad: Coach mode only; one text per guardian of today's Present students (siblings share
// one), into the review queue (never sent from here); a second item the same day does not text the family again.
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow } from '../src/api';
import { messages } from '../src/state/messages';
import { elevation, pinPrompt, selectedDate, serverRows } from '../src/state/store';
import * as lf from '../src/state/lostFound';

const row = (id: string, studentId: string, name: string, present: boolean | null, role = 'student') => ({ id, studentId, studentName: name, firstName: name.split(' ')[0], present, role, date: selectedDate.value }) as unknown as RosterRow;

describe('v1.9.3 Lost & Found (iPad)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    messages.value = [];
    lf.closeLostFound();
    elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
  });
  it('present students only (no staff, no absent, one row per student across classes)', () => {
    const rows = [row('a1', 's1', 'Kai Test', true), row('a2', 's1', 'Kai Test', true), row('a3', 's2', 'Noa Test', false), row('a4', 's3', 'Coach Milo', true, 'staff'), row('a5', 's4', 'Lani Test', true)];
    expect(lf.presentStudents(rows, selectedDate.value).map((r) => r.id)).toEqual(['a1', 'a5']);
  });
  it('one text per guardian phone: siblings share one; no phone = not queued', () => {
    const t = lf.guardianTexts([
      { row: row('a1', 's1', 'Kai Test', true), guardians: [{ name: 'Leah Test', phone: '(808) 555-0181' }, { name: 'Tom Test', phone: null }] },
      { row: row('a5', 's4', 'Lani Test', true), guardians: [{ name: 'Leah Test', phone: '+1 808-555-0181' }] },
      { row: row('a6', 's5', 'Ana Test', true), guardians: [{ name: 'Joy Lee', phone: '808-555-0189' }] },
    ]);
    expect(t).toEqual([
      { phone: '(808) 555-0181', name: 'Leah Test', students: ['Kai Test', 'Lani Test'] },
      { phone: '808-555-0189', name: 'Joy Lee', students: ['Ana Test'] },
    ]);
  });
  it('saves item + photos; GDB-25: no per-guardian drafts any more (the ONE Lost & Found card in Messages sends them)', async () => {
    serverRows.value = [row('a1', 's1', 'Kai Test', true), row('a5', 's4', 'Lani Test', true), row('a7', 's7', 'Absent Kid', false)];
    const create = vi.spyOn(api, 'createLostItem').mockResolvedValue({ item: { id: 'lf_demo000001', foundOn: selectedDate.value, createdAt: '', note: 'Blue bottle', photos: 0, status: 'unclaimed', claimedBy: null, statusAt: null } });
    const up = vi.spyOn(api, 'uploadLostPhoto').mockResolvedValue({ item: { id: 'lf_demo000001', foundOn: selectedDate.value, createdAt: '', note: 'Blue bottle', photos: 1, status: 'unclaimed', claimedBy: null, statusAt: null } });
    const g = vi.spyOn(api, 'getGuardians').mockImplementation(async (id: string) => ({ guardians: id === 'a1' ? [{ name: 'Leah Test', phone: '808-555-0181' }] : [{ name: 'Joy Lee', phone: '808-555-0189' }], pronoun: null }));
    const send = vi.spyOn(api, 'sendSms');
    const review = vi.spyOn(api, 'reviewSend');
    lf.lostPhotos.value = [{ blob: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0])], { type: 'image/jpeg' }), url: '' }];
    lf.lostNote.value = 'Blue bottle';
    expect(await lf.submitLostFound('https://x.test')).toBe(true);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ note: 'Blue bottle', foundOn: selectedDate.value }), 'coach-tok');
    expect(up).toHaveBeenCalledTimes(1);
    expect(g).not.toHaveBeenCalled();
    expect(messages.value.filter((m) => m.kind === 'lost-found')).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
    expect(lf.lostDone.value).toMatchObject({ texts: 0, noPhone: 0, skipped: 0 });
  });
  it('needs the coach PIN (v1.14.6: asked for, not refused) and at least one photo', async () => {
    elevation.value = null as never;
    lf.lostPhotos.value = [{ blob: new Blob(['x'], { type: 'image/jpeg' }), url: '' }];
    const create = vi.spyOn(api, 'createLostItem');
    const p = lf.submitLostFound('https://x.test');
    await Promise.resolve();
    expect(pinPrompt.value?.role).toBe('coach'); // the coach PIN pad opens
    pinPrompt.value!.resolve(null); // Cancel
    expect(await p).toBe(false);
    elevation.value = { token: 'coach-tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    lf.lostPhotos.value = [];
    expect(await lf.submitLostFound('https://x.test')).toBe(false);
    expect(create).not.toHaveBeenCalled();
  });
});
