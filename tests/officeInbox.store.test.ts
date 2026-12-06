import { describe, expect, it } from 'vitest';
import { createOfficeInboxStore, inboxId, OFFICE_INBOX_STORE_OPTIONS } from '../server/officeInboxStore.mjs';
import { officeInboxFakeStore } from './officeInbox.fake';

const start = Date.parse('2026-11-23T20:00:00Z');
describe('Office Inbox repository', () => {
  it('uses strong consistency, ULIDs, one pinned team and paginated canonical rows', async () => {
    const { store } = officeInboxFakeStore({ pageSize: 2 });
    const repo = createOfficeInboxStore(store, { now: () => start });
    expect(OFFICE_INBOX_STORE_OPTIONS).toEqual({ name: 'mima-office-inbox', consistency: 'strong' });
    expect(inboxId(start)).toMatch(/^[0-9A-HJKMNP-TV-Z]{26}$/);
    await Promise.all(Array.from({ length: 4 }, (_, i) => repo.threadsInsert({ title: `Item ${i}`, urgency: 'critical' }, 'gabe')));
    await Promise.all([repo.threadsEnsureTeam(), repo.threadsEnsureTeam()]);
    const threads = await repo.threadsList('gabe');
    expect(threads).toHaveLength(5); expect(threads[0].id).toBe('team');
    expect(threads.filter((t) => t.kind === 'team')).toHaveLength(1);
    await expect(repo.threadsUpdate('team', { hidden: true }, 'gabe')).rejects.toMatchObject({ code: 'team_is_pinned' });
  });
  it('keeps every original blob when approving and hiding a revision', async () => {
    const { store, blobs } = officeInboxFakeStore();
    let tick = start;
    const repo = createOfficeInboxStore(store, { now: () => tick++ });
    const entry = await repo.entriesInsert('team', { kind: 'draft', body: 'Sample draft', idempotencyKey: 'draft' }, 'bot:sample');
    const original = structuredClone(blobs.get(`entry:team:${entry.id}`));
    const approved = await repo.entriesRevise('team', entry.id, { approvedBy: 'renee', approvedAt: new Date(tick).toISOString() }, 'renee', 'approval');
    expect(blobs.get(`entry:team:${entry.id}`)).toEqual(original);
    expect(approved.supersedesId).toBe(entry.id);
    await repo.entriesRevise('team', approved.id, { hidden: true }, 'renee', 'hide');
    expect((await repo.entriesList('team')).some((e) => e.kind === 'draft')).toBe(false);
    expect([...blobs.keys()].filter((key) => key.startsWith('entry:team:'))).toHaveLength(4);
    expect([...blobs.keys()].some((key) => key.startsWith('audit:'))).toBe(true);
    expect(Object.keys(repo).some((key) => /delete|remove/i.test(key))).toBe(false);
  });
  it('separates per-person read state and counts unread plus assigned', async () => {
    let time = start;
    const repo = createOfficeInboxStore(officeInboxFakeStore().store, { now: () => time });
    await repo.entriesInsert('team', { kind: 'note', body: 'Sample message', idempotencyKey: 'one' }, 'gabe');
    time += 1000;
    const item = await repo.threadsInsert({ title: 'Action', actionBy: 'renee' }, 'gabe');
    expect(await repo.badgeCount('renee')).toEqual({ unread: 1, assigned: 1, total: 2 });
    await repo.readsUpsert('team', 'renee');
    expect((await repo.badgeCount('renee')).unread).toBe(0);
    time += 1000;
    await repo.entriesInsert('team', { kind: 'note', body: 'Reply', idempotencyKey: 'two' }, 'renee');
    expect((await repo.badgeCount('gabe')).unread).toBe(1);
    await repo.threadsUpdate(item.id, { status: 'done' }, 'gabe');
    expect((await repo.badgeCount('renee')).assigned).toBe(0);
  });
  it('replays the original idempotent result, including simultaneous same-instance calls', async () => {
    const repo = createOfficeInboxStore(officeInboxFakeStore().store);
    let writes = 0;
    const work = async () => ({ value: ++writes });
    const results = await Promise.all([repo.idempotencyRun('bot:sample', 'page-one', 'create', work), repo.idempotencyRun('bot:sample', 'page-one', 'create', work)]);
    expect(writes).toBe(1); expect(results).toEqual([{ value: 1, duplicate: false }, { value: 1, duplicate: true }]);
    await expect(repo.idempotencyRun('bot:sample', 'page-one', 'other', work)).rejects.toMatchObject({ status: 409 });
  });
  it('retries CAS conflicts across repositories and retains parallel entries', async () => {
    const { store } = officeInboxFakeStore();
    let time = start;
    const a = createOfficeInboxStore(store, { now: () => ++time }), b = createOfficeInboxStore(store, { now: () => ++time });
    await a.threadsEnsureTeam();
    await Promise.all([a.entriesInsert('team', { kind: 'note', body: 'One' }, 'gabe'), b.entriesInsert('team', { kind: 'note', body: 'Two' }, 'renee')]);
    expect((await a.entriesList('team')).filter((e) => e.kind === 'note')).toHaveLength(2);
    await Promise.all([a.threadsUpdate('team', { urgency: 'today' }, 'gabe'), b.threadsUpdate('team', { actionBy: 'renee' }, 'gabe')]);
    expect(await a.threadsGet('team')).toMatchObject({ urgency: 'today', actionBy: 'renee', pinned: true });
  });
  it('works with the JSON-string set fallback when etags are unavailable', async () => {
    const base = officeInboxFakeStore({ conditional: false }).store;
    const fallback = { get: base.get, list: base.list, set: async (key: string, value: string) => base.setJSON!(key, JSON.parse(value)) };
    const repo = createOfficeInboxStore(fallback);
    await repo.entriesInsert('team', { kind: 'note', body: 'Fallback' }, 'gabe');
    expect((await repo.entriesList('team')).slice(-1)[0]?.body).toBe('Fallback');
  });
});
