/** @vitest-environment happy-dom */
// Staff "Families" area UI against the REAL family handler, plus the isolated Office-mode hook.
import { render } from 'preact';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs server module
import { loadFamilyConfig } from '../../server/family/config.mjs';
// @ts-expect-error plain .mjs server module
import { createFamilyHandler } from '../../server/family/handler.mjs';
// @ts-expect-error plain .mjs server module
import { memoryDirectory } from '../../server/family/directory.mjs';
// @ts-expect-error plain .mjs server module
import { familyFixture } from '../../server/family/fixtures.mjs';
// @ts-expect-error plain .mjs server module
import { createFakeOtp } from '../../server/family/otp.mjs';
// @ts-expect-error plain .mjs server module
import { memoryRequestStore } from '../../server/family/requests.mjs';
// @ts-expect-error plain .mjs server module
import { memoryKidsStore } from '../../server/family/kids.mjs';
// @ts-expect-error plain .mjs server module
import { officeFamilyHandoff } from '../../server/family/officeHook.mjs';
import { StaffApp } from '../../src/family/Staff';

const NOW = Date.parse('2026-11-18T18:30:00Z');
const HANDOFF = 'h'.repeat(40);
const STAFF = 's'.repeat(40);
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
async function until(fn: () => boolean, ms = 2000) {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout: ' + document.body.textContent?.slice(0, 300));
    await tick(15);
  }
}
const byText = (sel: string, text: string) => [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.includes(text))!;

describe('office hook', () => {
  it('mints a fragment URL only when configured, never in a query string', () => {
    expect(officeFamilyHandoff({ staffName: 'Renee', env: {} }).status).toBe(503);
    const r = officeFamilyHandoff({ staffName: 'Renee', env: { FAMILY_STAFF_HANDOFF_SECRET: HANDOFF, FAMILY_SITE_URL: 'https://fam.test/' } });
    expect(r.status).toBe(200);
    expect(r.body.url).toMatch(/^https:\/\/fam\.test\/family-staff#h=fsh\./);
    expect(r.body.url).not.toContain('?');
  });
});

describe('staff Families area UI', () => {
  it('opens from an Office handoff, clears the fragment, shows billing first and queues a reply draft', async () => {
    const cfg = loadFamilyConfig({ FAMILY_ENABLED: '1', FAMILY_SESSION_SECRET: 'u'.repeat(40), FAMILY_STAFF_TOKEN: STAFF, FAMILY_STAFF_HANDOFF_SECRET: HANDOFF, FAMILY_FLAG_KIDS: '1' });
    const requests = memoryRequestStore();
    const at = new Date(NOW - 3600_000).toISOString();
    const base = { schema: 1, gym: cfg.gym, status: 'new', familyId: 'fam_x', guardianIds: ['recDemoqGUjXcakGg'], studentId: 'recDemoSTUDENTXXX', submittedBy: { via: 'phone', display: 'Noa' }, familyNote: '', createdAt: at, updatedAt: at, history: [] };
    await requests.put({ ...base, id: 'frq_' + 'a'.repeat(20), type: 'question', risk: 'info', studentName: 'Kai Meadow', payload: { question: 'Belt test date?' }, summary: 'Question' });
    await requests.put({ ...base, id: 'frq_' + 'b'.repeat(20), type: 'pause', risk: 'billing', studentName: 'Mia Meadow', payload: { from: '2026-12-01' }, summary: 'Pause from Dec 1', createdAt: new Date(NOW - 60_000).toISOString() });
    let signedIn = false;
    const h = createFamilyHandler(cfg, { directory: memoryDirectory(familyFixture('2026-11-18')), otp: createFakeOtp(), requests, kids: memoryKidsStore(), now: () => NOW, onSetCookie: (c: string) => (signedIn = signedIn || c.startsWith('mima_staff=s1.')) });
    globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
      const headers = new Headers(init.headers);
      if (signedIn && !headers.has('authorization')) headers.set('authorization', `Bearer ${STAFF}`); // happy-dom forbids Cookie headers
      return h(new Request('https://family.test' + url, { ...init, headers }), { ip: '1.1.1.1' });
    }) as typeof fetch;
    const { body } = officeFamilyHandoff({ staffName: 'Renee', env: { FAMILY_STAFF_HANDOFF_SECRET: HANDOFF, FAMILY_SITE_URL: 'https://family.test' }, now: NOW });
    history.replaceState(null, '', '/family-staff' + new URL(body.url).hash);
    document.body.innerHTML = '<div id="family"></div>';
    render(<StaffApp />, document.getElementById('family')!);
    await until(() => document.querySelectorAll('.s-item').length === 2);
    expect(signedIn).toBe(true);
    expect(location.hash).toBe(''); // token wiped from the address bar
    const titles = [...document.querySelectorAll('.s-item__title strong')].map((e) => e.textContent);
    expect(titles).toEqual(['Pause: Mia Meadow', 'Question: Kai Meadow']); // billing first
    expect(byText('.s-nav', 'Consent desk')).toBeTruthy();
    expect(byText('.s-nav', 'Prospect access')).toBeUndefined(); // community flag off
    (document.querySelector('.s-item__head') as HTMLElement).click();
    await until(() => !!document.querySelector('.s-warn'));
    expect(document.body.textContent).toContain('Make this change in Spark Membership first');
    const ta = document.querySelectorAll('textarea')[1] as HTMLTextAreaElement;
    ta.value = 'Aloha Noa! Mia is paused from Dec 1. Mahalo!';
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
    byText('button', 'Queue reply for review').click();
    await until(() => document.body.textContent!.includes('Update draft'));
    const r = (await requests.listAll()).find((x: { risk: string }) => x.risk === 'billing');
    expect(r.replyDraft).toContain('Mia is paused');
    expect(r.reply ?? null).toBeNull(); // nothing is sent from here; the coach queue sends via Quo
  });
});
