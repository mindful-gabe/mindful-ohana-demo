/** @vitest-environment happy-dom */
// Family photos P1: the staff uploader UI (/family-staff > Photos). API calls are spied; made-up names only; no network.
import { h, render } from 'preact';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, staffPhotos } from '../../src/family/api';
import { PhotosDesk, photoPrep } from '../../src/family/StaffPhotos';

const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + document.body.textContent?.slice(0, 300));
    await tick();
  }
}
const btn = (t: string) => [...document.querySelectorAll('button')].find((b) => b.textContent?.trim().startsWith(t)) as HTMLButtonElement;
const CLS = 'recDemorqqVQtBXko';
const MIA = 'recDemoSTUmiaXXXX';
const KAI = 'recDemoSTUkaiXXXX';
const slot = (id: string) => ({ id, put: { thumb: { url: `memory://photos/mima/${id}/thumb.jpg`, headers: { 'content-type': 'image/jpeg' } }, display: { url: `memory://photos/mima/${id}/display.jpg`, headers: { 'content-type': 'image/jpeg' } } } });

function mount() {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const said: string[] = [];
  render(h(PhotosDesk, { say: (t: string) => said.push(t) }), host);
  return { host, said };
}
afterEach(() => {
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('staff Photos desk', () => {
  it('tags from the class roster, resizes on the device, PUTs straight to the store, then finalizes each photo', async () => {
    vi.spyOn(staffPhotos, 'classes').mockResolvedValue({ classes: [{ id: CLS, name: 'Tue 4pm Samurai Squad' }] });
    vi.spyOn(staffPhotos, 'roster').mockResolvedValue({ classId: CLS, students: [{ id: MIA, name: 'Mia Meadow' }, { id: KAI, name: 'Kai Meadow' }] });
    vi.spyOn(staffPhotos, 'needsTags').mockResolvedValue({ items: [] });
    const uploads = vi.spyOn(staffPhotos, 'uploads').mockResolvedValue({ batch: 'bt_1', photos: [slot('ph_aaaaaaaaaaaa'), slot('ph_bbbbbbbbbbbb')] });
    const fin = vi.spyOn(staffPhotos, 'finalize').mockResolvedValue({ ok: true, id: 'x', status: 'live' });
    const jpeg = vi.spyOn(photoPrep, 'toJpeg').mockImplementation(async (_f, side) => new Blob([new Uint8Array(side === 400 ? 2000 : 40000)], { type: 'image/jpeg' }));
    const put = vi.spyOn(photoPrep, 'put').mockResolvedValue(new Response(null, { status: 200 }));
    const { said } = mount();
    await until(() => !!document.querySelector('select option[value="' + CLS + '"]'));
    const sel = document.querySelector('select') as HTMLSelectElement;
    sel.value = CLS;
    sel.dispatchEvent(new Event('change'));
    await until(() => document.querySelectorAll('.s-photos__kids input').length === 2);
    const mia = document.querySelectorAll<HTMLInputElement>('.s-photos__kids input')[0];
    mia.checked = true;
    mia.dispatchEvent(new Event('change'));
    const file = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(file, 'files', { value: [new File(['a'], 'one.heic'), new File(['b'], 'two.jpg')] });
    file.dispatchEvent(new Event('change'));
    await until(() => btn('Upload 2') !== undefined);
    btn('Upload 2').click();
    await until(() => fin.mock.calls.length === 2);
    await until(() => said.length > 0);
    expect(uploads).toHaveBeenCalledWith(expect.objectContaining({ count: 2, childIds: [MIA], classId: CLS }));
    expect(jpeg.mock.calls.map((c) => c[1])).toEqual([400, 1600, 400, 1600]);
    expect(put.mock.calls.map((c) => c[0])).toEqual([
      'memory://photos/mima/ph_aaaaaaaaaaaa/thumb.jpg',
      'memory://photos/mima/ph_aaaaaaaaaaaa/display.jpg',
      'memory://photos/mima/ph_bbbbbbbbbbbb/thumb.jpg',
      'memory://photos/mima/ph_bbbbbbbbbbbb/display.jpg',
    ]);
    expect(said[0]).toBe('2 photos added.');
  });

  it('a shared-PIN session sees the server message (personal coach PIN needed); nothing is PUT', async () => {
    vi.spyOn(staffPhotos, 'classes').mockResolvedValue({ classes: [] });
    vi.spyOn(staffPhotos, 'needsTags').mockResolvedValue({ items: [] });
    vi.spyOn(staffPhotos, 'uploads').mockRejectedValue(new ApiError(403, 'personal_pin_required', 'Photo uploads need your personal coach PIN (open Families from the iPad again).'));
    const put = vi.spyOn(photoPrep, 'put');
    const { said } = mount();
    await tick(30);
    const file = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(file, 'files', { value: [new File(['a'], 'one.jpg')] });
    file.dispatchEvent(new Event('change'));
    await until(() => btn('Upload 1') !== undefined);
    btn('Upload 1').click();
    await until(() => said.length > 0);
    expect(said[0]).toMatch(/personal coach PIN/);
    expect(put).not.toHaveBeenCalled();
  });

  it('a photo the server refuses on finalize is listed by name; the others still count', async () => {
    vi.spyOn(staffPhotos, 'classes').mockResolvedValue({ classes: [] });
    vi.spyOn(staffPhotos, 'needsTags').mockResolvedValue({ items: [] });
    vi.spyOn(staffPhotos, 'uploads').mockResolvedValue({ batch: 'bt_1', photos: [slot('ph_aaaaaaaaaaaa'), slot('ph_bbbbbbbbbbbb')] });
    vi.spyOn(staffPhotos, 'finalize').mockResolvedValueOnce({ ok: true, id: 'a', status: 'live' }).mockRejectedValueOnce(new ApiError(422, 'rejected', 'That photo could not be used (exif). Nothing was kept.'));
    vi.spyOn(photoPrep, 'toJpeg').mockResolvedValue(new Blob([new Uint8Array(3000)], { type: 'image/jpeg' }));
    vi.spyOn(photoPrep, 'put').mockResolvedValue(new Response(null, { status: 200 }));
    mount();
    await tick(30);
    const file = document.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(file, 'files', { value: [new File(['a'], 'good.jpg'), new File(['b'], 'bad.jpg')] });
    file.dispatchEvent(new Event('change'));
    await until(() => btn('Upload 2') !== undefined);
    btn('Upload 2').click();
    await until(() => !!document.querySelector('.s-photos__result'));
    const r = document.querySelector('.s-photos__result')!.textContent!;
    expect(r).toContain('1 added.');
    expect(r).toContain('bad.jpg: That photo could not be used (exif). Nothing was kept.');
  });

  it('Needs tags: tag an untagged photo from a class roster', async () => {
    vi.spyOn(staffPhotos, 'classes').mockResolvedValue({ classes: [{ id: CLS, name: 'Tue 4pm Samurai Squad' }] });
    vi.spyOn(staffPhotos, 'roster').mockResolvedValue({ classId: CLS, students: [{ id: KAI, name: 'Kai Meadow' }] });
    const needs = vi.spyOn(staffPhotos, 'needsTags').mockResolvedValueOnce({ items: [{ id: 'ph_cccccccccccc', takenOn: '2026-11-19', thumb: 'memory://x' }] }).mockResolvedValue({ items: [] });
    const tag = vi.spyOn(staffPhotos, 'tag').mockResolvedValue({ ok: true, tags: 1 });
    mount();
    await until(() => !!document.querySelector('.s-photos__tile'));
    btn('Tag').click();
    await until(() => document.querySelectorAll('.s-photos__tagger select').length === 1);
    const sel = document.querySelector('.s-photos__tagger select') as HTMLSelectElement;
    sel.value = CLS;
    sel.dispatchEvent(new Event('change'));
    await until(() => document.querySelectorAll('.s-photos__tagger .s-photos__kids input').length === 1);
    const kai = document.querySelector<HTMLInputElement>('.s-photos__tagger .s-photos__kids input')!;
    kai.checked = true;
    kai.dispatchEvent(new Event('change'));
    await tick();
    btn('Save tags').click();
    await until(() => tag.mock.calls.length === 1);
    expect(tag).toHaveBeenCalledWith('ph_cccccccccccc', [KAI]);
    await until(() => needs.mock.calls.length >= 2 && !document.querySelector('.s-photos__tile'));
  });
});
