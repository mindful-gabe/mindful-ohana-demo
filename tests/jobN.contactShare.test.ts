/** @vitest-environment node */
import { randomUUID, randomInt } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { CONTACT_SHARE_KEY, CONTACT_SHARE_TTL_MS, contactShareEnabled, createContactShareService, handleContactShare,
  type ContactShareDeps, type ContactShareReply, type ContactShareStudent } from '../server/contactShare.mjs';
import type { ProposedMessage } from '../src/state/messages';
import { createContactShareClient } from '../src/api/contactShare';

const session = { r: 'reviewer' as const, s: 'coach_fixture' };
const command = { requestId: 'request_fixture', requesterStudentId: 'offering', friendStudentIds: ['friendA', 'friendB'], selectedGuardianIds: ['guardian_offering'] };
function fixture() {
  let time = Date.parse('2026-11-23T03:00:00Z');
  const copy = <T,>(v: T): T => structuredClone(v);
  const data = new Map<string, unknown>();
  const writes: { key: string; value: unknown }[] = [];
  const queue = new Map<string, ProposedMessage>();
  const log = vi.fn();
  const sender = vi.fn(() => { throw new Error('sender_must_never_run'); });
  // Synthetic contacts generated per run, never actual family details or literal contact fixtures.
  const contact = () => ({ name: `Fixture ${randomUUID()}`, phone: `+1${randomInt(2000000000, 9999999999)}`,
    email: `${randomUUID()}@example.invalid` });
  const offering = { guardianId: 'guardian_offering', ...contact() };
  const otherOffering = { guardianId: 'guardian_other', ...contact() };
  const recipient = { guardianId: 'guardian_recipient', ...contact() };
  const second = { guardianId: 'guardian_second', ...contact() };
  const students: ContactShareStudent[] = ['offering', 'friendA', 'friendB', 'inactive', 'placeholder'].map((studentId) => ({
    studentId, firstName: 'First HiddenSurname', photoRef: `attachment_${studentId}`, currentlyEnrolled: studentId !== 'inactive', placeholder: studentId === 'placeholder',
  }));
  let tail: Promise<unknown> = Promise.resolve();
  const deps: ContactShareDeps & { log: typeof log; sender: typeof sender } = {
    env: { AIRTABLE_PROFILE: 'test' }, baseId: 'appDemoQQnVtsJJwI', now: () => time, log, sender,
    store: { async get(key) { return data.has(key) ? copy(data.get(key)) : null; }, async set(key, value) {
      writes.push({ key, value: copy(value) }); data.set(key, copy(value));
    } },
    withLock: async <T,>(_key: string, run: () => Promise<T>): Promise<T> => {
      const result = tail.then(run); tail = result.catch(() => {}); return result;
    },
    listStudents: vi.fn(async () => ({ students, complete: true })),
    guardiansForStudent: vi.fn(async (studentId: string) => studentId === 'offering' ? [offering, otherOffering] : studentId === 'friendA' ? [recipient] : [second]),
    enqueueDrafts: vi.fn(async (_requestId: string, drafts: ProposedMessage[]) => { for (const draft of drafts) if (!queue.has(draft.id)) queue.set(draft.id, copy(draft)); }),
    readGuardianDecision: vi.fn(async () => null),
  };
  const service = createContactShareService(deps);
  const reply = (decision: 'approved' | 'declined' = 'approved'): ContactShareReply => ({ requestId: command.requestId, guardianId: offering.guardianId, decision });
  const call = (path: string, method = 'GET', body?: unknown) => handleContactShare({ path, method, body, coachSession: session }, deps);
  return { deps, service, data, queue, writes, offering, otherOffering, recipient, reply, call, students, advance: (ms: number) => { time += ms; } };
}

describe('Job N Contact share Phase A', () => {
  it('defaults only on TEST, explicit 0/1 wins, unknown values fail closed', () => {
    expect(contactShareEnabled()).toBe(false);
    expect(contactShareEnabled({ AIRTABLE_PROFILE: 'test' })).toBe(true);
    for (const AIRTABLE_PROFILE of ['production', 'live', '', undefined]) expect(contactShareEnabled({ AIRTABLE_PROFILE })).toBe(false);
    expect(contactShareEnabled({ AIRTABLE_PROFILE: 'test', MIMA_CONTACT_SHARE: '0' })).toBe(false);
    expect(contactShareEnabled({ AIRTABLE_PROFILE: 'production', MIMA_CONTACT_SHARE: '1' })).toBe(true);
    // v1.14.72: the usual spellings are explicit values; anything else still fails closed
    expect(contactShareEnabled({ AIRTABLE_PROFILE: 'production', MIMA_CONTACT_SHARE: 'true' })).toBe(true);
    expect(contactShareEnabled({ AIRTABLE_PROFILE: 'test', MIMA_CONTACT_SHARE: 'OFF' })).toBe(false);
    expect(contactShareEnabled({ AIRTABLE_PROFILE: 'test', MIMA_CONTACT_SHARE: 'maybe' })).toBe(false);
    expect(contactShareEnabled({ AIRTABLE_PROFILE: 'production', MIMA_CONTACT_SHARE: 'maybe' })).toBe(false);
  });
  it('directory exposes only first name, photo reference and selection id; hides self/inactive/placeholders', async () => {
    const f = fixture();
    expect(await f.service.directory('offering', session)).toEqual(['friendA', 'friendB'].map((studentId) => ({ studentId, firstName: 'First', photoRef: `attachment_${studentId}` })));
    await expect(f.service.directory('inactive', session)).rejects.toThrow('requester');
    await expect(f.service.directory('offering', null)).rejects.toThrow('personal_coach_required');
    f.deps.listStudents = async () => ({ students: f.students, complete: false });
    await expect(createContactShareService(f.deps).directory('offering', session)).rejects.toThrow('incomplete_directory');
  });
  it('validates ids, enrollment, allowed keys, one to five distinct friends and personal session', async () => {
    const f = fixture();
    for (const friendStudentIds of [[], ['offering'], ['friendA', 'friendA'], ['inactive'], ['placeholder'], ['unknown'], ['bad/id'], Array.from({ length: 6 }, (_, i) => `friend${i}`)]) {
      const out = await f.call('/api/contact-share/requests', 'POST', { ...command, friendStudentIds });
      expect(out.status).toBe(400);
    }
    expect((await f.call('/api/contact-share/requests', 'POST', { ...command, unexpected: true })).status).toBe(400);
    expect((await f.call('/api/contact-share/requests', 'POST', { ...command, requestId: '' })).status).toBe(400);
    expect((await handleContactShare({ path: '/api/contact-share/requests', method: 'POST', body: command }, f.deps)).status).toBe(403);
    expect(f.writes).toHaveLength(0);
    f.students.push(...['c', 'd', 'e'].map((studentId) => ({ studentId, firstName: 'Fixture', currentlyEnrolled: true, placeholder: false })));
    expect((await f.service.createRequest({ ...command, friendStudentIds: ['friendA', 'friendB', 'c', 'd', 'e'] }, session)).status).toBe('pending');
    expect(f.queue.size).toBe(0);
  });
  it('only the offering guardian approves; recipients never need to approve', async () => {
    const f = fixture(); await f.service.createRequest(command, session);
    await expect(f.service.decide(command.requestId, { ...f.reply(), guardianId: f.recipient.guardianId })).rejects.toThrow('offering_guardian_required');
    expect((await f.service.decide(command.requestId, f.reply())).status).toBe('approved');
    expect(f.queue.size).toBe(2);
    for (const draft of f.queue.values()) {
      expect(draft.date).toBe('2026-11-22'); expect(draft.status).toBe('proposed'); expect(draft.kind).toBe('parent-note');
      expect(draft.text).toContain(f.offering.name); expect(draft.text).toContain(f.offering.phone); expect(draft.text).toContain(f.offering.email);
      expect(draft.text).not.toContain(f.otherOffering.email);
    }
    expect(f.deps.sender).not.toHaveBeenCalled();
    expect(f.deps.log).not.toHaveBeenCalled();
    expect(JSON.stringify(f.data.get(CONTACT_SHARE_KEY))).not.toContain(f.offering.email);
    expect(JSON.stringify(f.data.get(CONTACT_SHARE_KEY))).not.toContain(f.offering.phone);
  });
  it('expires at 72h and never prepares drafts after expiry', async () => {
    const f = fixture(); await f.service.createRequest(command, session);
    f.advance(CONTACT_SHARE_TTL_MS - 1);
    expect((await f.service.getRequest(command.requestId, session)).status).toBe('pending');
    f.advance(1);
    expect((await f.service.decide(command.requestId, f.reply())).status).toBe('expired');
    expect((await f.service.getRequest(command.requestId, session)).status).toBe('expired');
    expect(f.queue.size).toBe(0);
    expect((f.data.get(CONTACT_SHARE_KEY) as unknown[])).toHaveLength(2);
  });
  it('decline is terminal; create and decision retries do not add events or drafts', async () => {
    const f = fixture(); await f.service.createRequest(command, session);
    await f.service.createRequest(command, session);
    expect((await f.service.decide(command.requestId, f.reply('declined'))).status).toBe('declined');
    expect((await f.service.decide(command.requestId, f.reply())).status).toBe('declined');
    expect(f.queue.size).toBe(0); expect((f.data.get(CONTACT_SHARE_KEY) as unknown[])).toHaveLength(2);
    await expect(f.service.createRequest({ ...command, friendStudentIds: ['friendB'] }, session)).rejects.toThrow('request_id_conflict');
  });
  it('serializes competing decisions, appends audit history intact and retries approval once', async () => {
    const f = fixture(); await f.service.createRequest(command, session);
    await Promise.all([f.service.decide(command.requestId, f.reply()), f.service.decide(command.requestId, f.reply('declined')), f.service.decide(command.requestId, f.reply())]);
    expect((await f.service.getRequest(command.requestId, session)).status).toBe('approved');
    expect(f.queue.size).toBe(2); expect(f.deps.enqueueDrafts).toHaveBeenCalledTimes(1);
    const histories = f.writes.filter((w) => w.key === CONTACT_SHARE_KEY).map((w) => w.value as unknown[]);
    expect(histories).toHaveLength(3);
    histories.slice(1).forEach((events, index) => expect(events.slice(0, -1)).toEqual(histories[index]));
  });
  it('refuses changed staged contacts after a queue failure without another decision', async () => {
    const f = fixture(); await f.service.createRequest(command, session);
    const writer = f.deps.enqueueDrafts;
    f.deps.enqueueDrafts = vi.fn(async () => { throw new Error(f.offering.email); });
    const failing = createContactShareService(f.deps);
    await expect(failing.decide(command.requestId, f.reply())).rejects.toThrow();
    f.deps.enqueueDrafts = writer;
    f.offering.email = `${randomUUID()}@example.invalid`;
    await expect(createContactShareService(f.deps).decide(command.requestId, f.reply())).rejects.toThrow('release_changed');
    expect(f.queue.size).toBe(0);
    expect((f.data.get(CONTACT_SHARE_KEY) as { type: string }[]).filter((e) => e.type === 'approved')).toHaveLength(1);
  });
  it('HTTP uses only trusted reader output, rejects forged replies and sanitizes dependency errors', async () => {
    const f = fixture(); await f.service.createRequest(command, session);
    const path = `/api/contact-share/requests/${command.requestId}/reply`;
    expect((await f.call(path, 'POST', f.reply())).status).toBe(400);
    expect(f.deps.readGuardianDecision).not.toHaveBeenCalled();
    f.deps.readGuardianDecision = vi.fn(async () => ({ ...f.reply(), requestId: 'another_request' }));
    expect((await f.call(path, 'POST', {})).status).toBe(400);
    f.deps.readGuardianDecision = vi.fn(async () => f.reply());
    const result = await f.call(path, 'POST', {});
    expect(result.body.request?.status).toBe('approved');
    expect(JSON.stringify(result)).not.toContain(f.offering.email);
    f.deps.store.get = async () => { throw new Error(f.offering.email); };
    expect(await f.call(`/api/contact-share/requests/${command.requestId}`)).toEqual({ status: 503, body: { error: 'contact_share_unavailable' } });
    expect(f.deps.log).not.toHaveBeenCalled(); expect(f.deps.sender).not.toHaveBeenCalled();
  });
  it('LIVE, wrong base and disabled flag refuse before all readers/writers', async () => {
    for (const override of [{ env: { AIRTABLE_PROFILE: 'production', MIMA_CONTACT_SHARE: '1' } }, { baseId: 'wrong_base' }, { env: { AIRTABLE_PROFILE: 'test', MIMA_CONTACT_SHARE: '0' } }]) {
      const f = fixture(); Object.assign(f.deps, override);
      expect((await f.call('/api/contact-share/requests', 'POST', command)).status).toBe(404);
      expect((await handleContactShare({ method: 'GET', path: '/api/contact-share/directory', query: new URLSearchParams({ requesterStudentId: 'offering' }), coachSession: session }, f.deps)).status).toBe(404);
      expect(f.deps.listStudents).not.toHaveBeenCalled(); expect(f.writes).toHaveLength(0); expect(f.deps.sender).not.toHaveBeenCalled();
    }
  });
  it('fails closed on audit storage failures and never calls the queue without durable approval', async () => {
    const f = fixture(); await f.service.createRequest(command, session);
    f.deps.store.set = async () => { throw new Error(f.offering.phone); };
    f.deps.readGuardianDecision = async () => f.reply();
    expect((await f.call(`/api/contact-share/requests/${command.requestId}/reply`, 'POST', {})).status).toBe(503);
    expect(f.queue.size).toBe(0); expect(f.deps.enqueueDrafts).not.toHaveBeenCalled();
    expect(f.deps.sender).not.toHaveBeenCalled(); expect(f.deps.log).not.toHaveBeenCalled();
    f.data.set(CONTACT_SHARE_KEY, { invalid: true });
    expect((await f.call(`/api/contact-share/requests/${command.requestId}`)).status).toBe(503);
  });
  it('client supplies no guardian decision or contacts and uses existing session headers', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ request: { status: 'pending' } }), { status: 200 }));
    const client = createContactShareClient(() => ({}), fetcher as typeof fetch);
    await client.checkReply(command.requestId);
    expect(fetcher.mock.calls[0]).toEqual([`/api/contact-share/requests/${command.requestId}/reply`, expect.objectContaining({ method: 'POST', body: '{}' })]);
  });
});
