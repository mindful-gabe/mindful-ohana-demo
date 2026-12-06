/** @vitest-environment happy-dom */
// v1.14.71: Share My Contact Info, wired. Picking makes no request; Send request (own PIN session) saves the ID-only request, then
// the consent-ask draft is taken into THIS iPad's review queue as "proposed" for a coach to send by hand. Nothing calls a send route.
// Made-up people; fetch is a stub (no network).
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RosterRow } from '../src/api';
import { ShareDirectory } from '../src/ui/ShareDirectory';
import { officeStatus } from '../src/state/office';
import { reviewerSession } from '../src/state/review';
import { deviceSession, openShareSheet, serverRows, shareSheet } from '../src/state/store';
import { messages } from '../src/state/messages';

const DRAFT = { id: 'csask_cs_x_recDemoSoXHaWJnwf', kind: 'parent-note', rowId: 'recDemospKZmImFJh', studentName: 'Kai', classLabel: '', date: '2026-11-27',
  guardianName: 'Pat Offer', guardianPhone: '+18085550101', text: 'Aloha Pat ... reply SHARE 1234 ...', prevText: null, status: 'proposed', createdAt: 1, note: 'Contact share' };
let host: HTMLDivElement | null = null;
const tick = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); };
afterEach(async () => {
  if (host) { await act(async () => render(null, host!)); host.remove(); host = null; }
  vi.unstubAllGlobals(); officeStatus.value = null; reviewerSession.value = null; deviceSession.value = null; shareSheet.value = null; messages.value = [];
});

describe('Share My Contact Info (v1.14.71)', () => {
  it('Send request -> request saved -> the consent ask joins the review queue as a draft; no send route is ever called', async () => {
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, contactShare: true } as never;
    const expiresAt = Date.now() + 60_000;
    deviceSession.value = { token: 'device-fixture', role: 'device', gymId: 'mima', expiresAt } as never;
    reviewerSession.value = { token: 'personal-fixture', expiresAt, reviewer: { key: 'gabe', label: 'Head Coach Gabe', first: 'Gabe', title: 'Head Coach', head: true } };
    serverRows.value = [{ id: 'row_friend', studentId: 'recDemoSSvlATpGLX', firstName: 'Lani', studentName: 'Lani Friend', role: 'student' } as RosterRow];
    const calls: { url: string; method: string; headers: Record<string, string> }[] = [];
    const fetchStub = vi.fn(async (url: string, init: RequestInit = {}) => {
      calls.push({ url: String(url), method: init.method || 'GET', headers: init.headers as Record<string, string> });
      const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
      if (url.startsWith('/api/contact-share/requests?')) return json({ requests: [] });
      if (url === '/api/contact-share/requests') return json({ request: { requestId: 'cs_x', requesterStudentId: 'recDemospKZmImFJh', friendStudentIds: ['recDemoSSvlATpGLX'], selectedGuardianIds: ['recDemoSoXHaWJnwf'], guardianApprovals: [{ guardianId: 'recDemoSoXHaWJnwf', status: 'pending' }], status: 'pending', createdAt: '2026-11-27T20:00:00Z', expiresAt: '2026-11-30T20:00:00Z' } });
      if (url === '/api/contact-share/drafts') return json({ drafts: [DRAFT] });
      if (url.endsWith('/claim')) return json({ draft: DRAFT });
      return json({ error: 'route' }, 404);
    });
    vi.stubGlobal('fetch', fetchStub);
    openShareSheet({ studentId: 'recDemospKZmImFJh', studentName: 'Kai Offer', classId: 'cls', date: '2026-11-27', guardians: [{ id: 'guardian-1', name: 'Pat Offer', relationship: 'Mom' }] });
    host = document.createElement('div'); document.body.appendChild(host);
    await act(async () => render(h(ShareDirectory, {}), host!));
    await tick();
    const before = calls.length; // only the read of earlier requests
    await act(async () => { (host!.querySelector('input[type=checkbox]') as HTMLInputElement).click(); });
    await act(async () => { [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Choose friends')!.click(); });
    await act(async () => { (host!.querySelector('input[type=checkbox]') as HTMLInputElement).click(); });
    await act(async () => { [...host!.querySelectorAll('button')].find((b) => b.textContent === 'Review selection')!.click(); });
    expect(calls.length).toBe(before); // picking makes no request
    await act(async () => { (host!.querySelector('[data-testid=share-send]') as HTMLButtonElement).click(); });
    await tick();
    expect(host!.querySelector('[data-testid=share-sent]')).toBeTruthy();
    const post = calls.find((c) => c.url === '/api/contact-share/requests' && c.method === 'POST')!;
    expect(post.headers['X-Reviewer-Token']).toBe('personal-fixture');
    expect(post.headers.Authorization).toBe('Bearer device-fixture');
    expect(messages.value.map((m) => [m.id, m.status])).toEqual([[DRAFT.id, 'proposed']]);
    expect(calls.some((c) => /\/api\/(sms|review)\/send|openphone/.test(c.url))).toBe(false);
    expect(host!.textContent).not.toMatch(/555|\+1808/); // the sheet never shows a phone number
  });
});
