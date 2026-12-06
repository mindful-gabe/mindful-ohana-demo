/** @vitest-environment happy-dom */
import 'fake-indexeddb/auto';
import { randomInt, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { h, render, type ComponentChild } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeGuardianRelease, guardianApprovalState } from '../server/guardianShare.mjs';
import { createContactShareService, handleContactShare, type ContactShareDeps, type ContactShareGuardian } from '../server/contactShare.mjs';
import type { ProposedMessage } from '../src/state/messages';
import { createContactShareClient } from '../src/api/contactShare';
import type { ContactShareRequest } from '../src/api/contactShare';
import { GuardianSharePicker } from '../src/ui/GuardianSharePicker';
import { ShareDirectory } from '../src/ui/ShareDirectory';
import { guardianShareCommand } from '../src/state/guardianShare';
import { officeStatus } from '../src/state/office';
import type { RosterRow } from '../src/api';
import { openShareSheet, shareSheet, serverRows } from '../src/state/store';

const NOW = Date.parse('2026-11-23T12:00:00Z');
const coach = { r: 'reviewer' as const, s: 'fixture_coach' };
const command = { requestId: 'fixture_request', requesterStudentId: 'offering', friendStudentIds: ['friend'], selectedGuardianIds: ['mother', 'father'] };
const request = (): ContactShareRequest => ({ ...command, guardianApprovals: guardianApprovalState(command.selectedGuardianIds, []),
  createdAt: new Date(NOW).toISOString(), expiresAt: new Date(NOW + 10000).toISOString(), status: 'pending' });
const contact = (guardianId: string): ContactShareGuardian => ({ guardianId, name: `Fixture ${randomUUID()}`,
  phone: `+1${randomInt(2000000000, 9999999999)}`, email: `${randomUUID()}@example.invalid` });
function fixture() {
  // Different households: separate identities and separate numbers. No shared household consent.
  const mother = contact('mother'); const father = contact('father'); const recipient = { ...contact('recipient'), studentId: 'friend' };
  const offering = [mother, father];
  const r = request();
  const input = { request: r, offeringGuardians: offering, recipients: [recipient], now: NOW };
  const data = new Map<string, unknown>();
  const enqueue = vi.fn(async (_requestId: string, _drafts: ProposedMessage[]) => {});
  const deps: ContactShareDeps = {
    env: { AIRTABLE_PROFILE: 'test' }, baseId: 'appDemoQQnVtsJJwI', now: () => NOW,
    store: { async get(k) { return structuredClone(data.get(k) ?? null); }, async set(k, v) { data.set(k, structuredClone(v)); } },
    async withLock(_k, run) { return run(); },
    async listStudents() { return { complete: true, students: ['offering', 'friend'].map((studentId) => ({ studentId, firstName: 'Fixture', currentlyEnrolled: true, placeholder: false })) }; },
    async guardiansForStudent(sid) { return sid === 'offering' ? offering : [recipient]; },
    enqueueDrafts: enqueue, async readGuardianDecision() { return null; },
  };
  return { input, r, mother, father, recipient, deps, enqueue, data, service: createContactShareService(deps) };
}

let host: HTMLDivElement | null = null;
async function draw(node: ComponentChild) {
  host = document.createElement('div'); document.body.appendChild(host);
  await act(async () => { render(node, host!); });
  return host;
}
afterEach(async () => {
  if (host) await act(async () => { render(null, host!); });
  host?.remove(); host = null; officeStatus.value = null; shareSheet.value = null;
  vi.unstubAllGlobals();
});

describe('Job P per-guardian release rule', () => {
  it('starts every selected guardian pending and releases nothing without their own approval', () => {
    const f = fixture();
    expect(computeGuardianRelease(f.input)).toMatchObject({ deliveries: [], guardianApprovals: [
      { guardianId: 'mother', status: 'pending' }, { guardianId: 'father', status: 'pending' }],
      exclusions: [{ guardianId: 'mother', reason: 'missing-approval' }, { guardianId: 'father', reason: 'missing-approval' }] });
  });
  it('divorce: mother approves, father remains pending or declines; only mother is released', () => {
    for (const status of ['pending', 'declined'] as const) {
      const f = fixture(); f.r.guardianApprovals = [{ guardianId: 'mother', status: 'approved' }, { guardianId: 'father', status }];
      const result = computeGuardianRelease(f.input);
      expect(result.deliveries).toHaveLength(1);
      expect(result.deliveries[0].contacts).toEqual([f.mother]);
      expect(JSON.stringify(result)).not.toContain(f.father.email);
      expect(JSON.stringify(result)).not.toContain(f.father.phone);
      expect(result.deliveries[0].phone).toBe(f.recipient.phone);
    }
  });
  it("a shared phone number does not transfer one guardian's approval to another", () => {
    const f = fixture(); f.father.phone = f.mother.phone;
    f.r.guardianApprovals = [{ guardianId: 'mother', status: 'approved' }];
    const release = computeGuardianRelease(f.input);
    expect(release.deliveries[0].contacts).toEqual([f.mother]);
    expect(JSON.stringify(release)).not.toContain(f.father.email);
  });
  it('both approve independently, recipient families never need to approve, and phone formats dedupe', () => {
    const f = fixture(); f.r.guardianApprovals = f.r.guardianApprovals.map((a) => ({ ...a, status: 'approved' as const }));
    f.input.recipients.push({ ...f.recipient, guardianId: 'duplicate', phone: f.recipient.phone!.slice(2) });
    const result = computeGuardianRelease(f.input);
    expect(result.deliveries).toHaveLength(1);
    expect(result.deliveries[0].contacts).toEqual([f.mother, f.father]);
    expect(result.deliveries[0].recipientGuardianIds).toEqual(['duplicate', 'recipient']);
    f.r.selectedGuardianIds = ['mother'];
    expect(computeGuardianRelease(f.input).deliveries[0].contacts).toEqual([f.mother]);
  });
  it.each([
    ['opted-out', { optedOut: true }], ['bad-phone', { phone: 'invalid' }], ['no-phone', { phone: null }],
    ['incomplete-contact', { email: null }],
  ] as const)('excludes an approved guardian with named reason %s', (reason, change) => {
    const f = fixture(); f.r.selectedGuardianIds = ['mother']; f.r.guardianApprovals = [{ guardianId: 'mother', status: 'approved' }];
    Object.assign(f.mother, change);
    expect(computeGuardianRelease(f.input)).toMatchObject({ deliveries: [], exclusions: [{ guardianId: 'mother', reason }] });
  });
  it('fails closed on ambiguous evidence, unknown guardians, expired requests and opted-out recipient aliases', () => {
    const f = fixture();
    f.r.guardianApprovals = [{ guardianId: 'mother', status: 'approved' }, { guardianId: 'mother', status: 'approved' }];
    expect(computeGuardianRelease(f.input).deliveries).toEqual([]);
    f.r.selectedGuardianIds = ['missing'];
    expect(computeGuardianRelease(f.input).exclusions).toContainEqual({ guardianId: 'missing', reason: 'unknown-guardian' });
    f.r.selectedGuardianIds = ['mother']; f.r.guardianApprovals = [{ guardianId: 'mother', status: 'approved' }];
    expect(computeGuardianRelease({ ...f.input, now: NOW + 10000 }).deliveries).toEqual([]);
    f.input.recipients.push({ ...f.recipient, guardianId: 'stop', optedOut: true, phone: f.recipient.phone!.slice(2) });
    expect(computeGuardianRelease(f.input).deliveries).toEqual([]);
    f.input.recipients = [{ ...f.recipient, studentId: 'unselected' }];
    expect(computeGuardianRelease(f.input).exclusions).toContainEqual({ guardianId: 'recipient', reason: 'unselected-recipient' });
  });
  it('student fields never survive extra runtime input, in commands or releasable records', async () => {
    const f = fixture(); f.r.guardianApprovals = [{ guardianId: 'mother', status: 'approved' }];
    const extras = { studentPhone: 'student-phone-marker', studentEmail: 'student-email-marker', student: { phone: 'student-phone-marker', email: 'student-email-marker' } };
    Object.assign(f.r, extras); Object.assign(f.mother, extras); Object.assign(f.recipient, extras); Object.assign(f.input, extras);
    const outputs = [computeGuardianRelease(f.input), guardianShareCommand({ ...command, ...extras })];
    expect(JSON.stringify(outputs)).not.toMatch(/studentPhone|studentEmail|student-phone-marker|student-email-marker/);
    const response = await handleContactShare({ method: 'POST', path: '/api/contact-share/requests', coachSession: coach, body: { ...command, ...extras } }, f.deps);
    expect(response.status).toBe(400); expect(f.data.size).toBe(0);
    const fetcher = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => new Response('{}', { status: 200 }));
    await createContactShareClient(() => ({}), fetcher as typeof fetch).createRequest({ ...command, ...extras });
    expect(fetcher.mock.calls[0][1]?.body).toBe(JSON.stringify(command));
  });
});

describe('Job P composed Job N service', () => {
  it('requires explicit offering guardian IDs, rejects recipient consent, records both decisions independently', async () => {
    const f = fixture();
    await expect(f.service.createRequest({ ...command, selectedGuardianIds: [] }, coach)).rejects.toThrow('invalid_request');
    await expect(f.service.createRequest({ ...command, selectedGuardianIds: ['recipient'] }, coach)).rejects.toThrow('selected_offering_guardian_required');
    const created = await f.service.createRequest(command, coach);
    expect(created.guardianApprovals.every((g) => g.status === 'pending')).toBe(true);
    await expect(f.service.decide(command.requestId, { requestId: command.requestId, guardianId: 'recipient', decision: 'approved' })).rejects.toThrow('offering_guardian_required');
    const partial = await f.service.decide(command.requestId, { requestId: command.requestId, guardianId: 'mother', decision: 'approved' });
    expect(partial.status).toBe('pending'); expect(f.enqueue).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(f.enqueue.mock.calls)).toContain(f.mother.email);
    expect(JSON.stringify(f.enqueue.mock.calls)).not.toContain(f.father.email);
    const final = await f.service.decide(command.requestId, { requestId: command.requestId, guardianId: 'father', decision: 'declined' });
    expect(final.guardianApprovals).toEqual([{ guardianId: 'mother', status: 'approved' }, { guardianId: 'father', status: 'declined' }]);
    expect(f.enqueue).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(await f.service.getRequest(command.requestId, coach))).not.toContain(f.mother.email);
  });
  it('retries unchanged staged drafts once, but rechecks opt-outs before queuing', async () => {
    const f = fixture(); await f.service.createRequest(command, coach);
    const reply = { requestId: command.requestId, guardianId: 'mother', decision: 'approved' as const };
    f.enqueue.mockRejectedValueOnce(new Error('fixture queue unavailable'));
    await expect(f.service.decide(command.requestId, reply)).rejects.toThrow('fixture queue unavailable');
    f.mother.optedOut = true;
    await expect(f.service.decide(command.requestId, reply)).rejects.toThrow('release_changed');
    expect(f.enqueue).toHaveBeenCalledTimes(1);
    f.mother.optedOut = false;
    await f.service.decide(command.requestId, reply);
    await f.service.decide(command.requestId, reply);
    expect(f.enqueue).toHaveBeenCalledTimes(2);
  });
  it('declining one guardian never blocks the other; both approvals produce distinct idempotent batches', async () => {
    for (const first of ['approved', 'declined'] as const) {
      const f = fixture(); await f.service.createRequest(command, coach);
      await f.service.decide(command.requestId, { requestId: command.requestId, guardianId: 'mother', decision: first });
      const fatherReply = { requestId: command.requestId, guardianId: 'father', decision: 'approved' as const };
      await f.service.decide(command.requestId, fatherReply); await f.service.decide(command.requestId, fatherReply);
      expect(f.enqueue).toHaveBeenCalledTimes(first === 'approved' ? 2 : 1);
    }
  });
});

describe('Job P guardian picker and inert existing share flow', () => {
  const options = Array.from({ length: 9 }, (_, i) => ({ id: `g${i}`, name: `Guardian ${i}`, relationship: i === 0 ? 'Mother' : 'Father' }));
  it('has no default selection, needs at least one, lists names/relationships and pages at seven', async () => {
    const next = vi.fn(); const el = await draw(h(GuardianSharePicker, { enabled: true, guardians: options, onContinue: next }));
    expect(el.querySelectorAll('input[type=checkbox]')).toHaveLength(7);
    expect(el.textContent).toContain('Guardian 0 (Mother)');
    expect(el.querySelectorAll('input:checked')).toHaveLength(0);
    const button = () => [...el.querySelectorAll('button')].find((b) => b.textContent === 'Choose friends')!;
    expect(button().disabled).toBe(true);
    await act(async () => { (el.querySelector('input[type=checkbox]') as HTMLInputElement).click(); });
    expect(button().disabled).toBe(false);
    await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Next')!.click(); });
    expect(el.querySelectorAll('input[type=checkbox]')).toHaveLength(2);
    await act(async () => { button().click(); });
    expect(next).toHaveBeenCalledWith(['g0']);
  });
  it('supports search and hides the picker and entire share sheet when the flag is off or missing', async () => {
    const el = await draw(h(GuardianSharePicker, { enabled: true, guardians: options, onContinue: vi.fn() }));
    await act(async () => {
      const search = el.querySelector('input[type=search]') as HTMLInputElement;
      search.value = 'Guardian 8'; search.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(el.querySelectorAll('input[type=checkbox]')).toHaveLength(1);
    await act(async () => { render(h(GuardianSharePicker, { enabled: false, guardians: options, onContinue: vi.fn() }), el); });
    expect(el.textContent).toBe('');
    openShareSheet({ studentId: 'offering', studentName: 'Fixture', classId: 'class', date: '2026-11-23', guardians: options });
    for (const contactShare of [undefined, false]) {
      officeStatus.value = { enabled: true, admin: false, adminPinSet: true, contactShare };
      await act(async () => { render(h(ShareDirectory, {}), el); });
      expect(el.querySelector('[role=dialog]')).toBeNull();
    }
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, contactShare: true };
    const network = vi.fn(() => { throw new Error('network forbidden'); }); vi.stubGlobal('fetch', network);
    await act(async () => { render(h(ShareDirectory, {}), el); });
    expect(el.querySelectorAll('input[type=checkbox]')).toHaveLength(7);
    expect(el.textContent).toContain('Nothing is sent or saved'); expect(network).not.toHaveBeenCalled();
  });
  it('completes a local guardian/friend selection without making a request or displaying contacts', async () => {
    officeStatus.value = { enabled: true, admin: false, adminPinSet: true, contactShare: true };
    // Synthetic in-memory roster only; this test never marks or writes attendance.
    const previousRows = serverRows.value;
    serverRows.value = [{ id: 'fixture_row', studentId: 'friend', firstName: 'Friend', studentName: 'Friend', role: 'student' } as RosterRow];
    const network = vi.fn(() => { throw new Error('network forbidden'); }); vi.stubGlobal('fetch', network);
    openShareSheet({ studentId: 'offering', studentName: 'Fixture', classId: 'class', date: '2026-11-23', guardians: options });
    try {
      const el = await draw(h(ShareDirectory, {}));
      await act(async () => { (el.querySelector('input[type=checkbox]') as HTMLInputElement).click(); });
      await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Choose friends')!.click(); });
      expect(el.textContent).toContain('Students on the loaded roster');
      await act(async () => { (el.querySelector('input[type=checkbox]') as HTMLInputElement).click(); });
      await act(async () => { [...el.querySelectorAll('button')].find((b) => b.textContent === 'Review selection')!.click(); });
      expect(el.textContent).toContain('Selection ready for coach review');
      expect(el.textContent).toContain('No approval has been requested or recorded');
      expect(network).not.toHaveBeenCalled();
    } finally { serverRows.value = previousRows; }
  });
  it('new UI and rule have no outbound transport, writes, recipient YES controls or phone reveal', () => {
    for (const file of ['src/ui/GuardianSharePicker.tsx', 'src/ui/ShareDirectory.tsx', 'server/guardianShare.mjs']) {
      const source = readFileSync(file, 'utf8');
      expect(source).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|sendSms|mockGuardianShareReply|approveContactShare)\s*\(/);
      expect(source).not.toMatch(/sharedPhone|formatPhone|localStorage|sessionStorage/);
    }
  });
});
