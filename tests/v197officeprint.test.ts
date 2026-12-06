/** @vitest-environment happy-dom */
// v1.9.7 Office Print / export: CSVs and the day sheet are built from data Office already loaded. Read only; no phones.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { attentionCsv, csvCell, csvName, followupsCsv, membershipsCsv, toCsv, walkInsCsv } from '../src/domain/officePrint';
import { attentionOf, buildViews } from '../src/domain/memberships';
import { buildWalkInCards } from '../src/domain/walkIns';
import { demoMemberships } from '../src/api/mock/membershipFixtures';
import { demoWalkIns } from '../src/api/mock/walkInFixtures';
import { membershipsData } from '../src/state/memberships';
import { walkInsData } from '../src/state/walkIns';
import { officeData, officeStatus } from '../src/state/office';
import { elevation } from '../src/state/store';
import { OfficePrintButton, OfficePrintSheet, officePrintOpen } from '../src/ui/OfficePrint';
// @ts-expect-error plain .mjs server module
import { officePrintEnabled } from '../server/officeHome.mjs';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';

const TODAY = '2026-11-18';
/** Poll (bounded) instead of a fixed sleep: Preact runs effects after paint, later on a busy box. */
const until = async (fn: () => boolean, ms = 3000) => {
  const end = performance.now() + ms;
  while (!fn()) {
    if (performance.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};
const PHONE = /\(?\d{3}\)?[ .-]?\d{3}-\d{4}/;

describe('v1.9.7 CSV helpers', () => {
  it('quotes, escapes and neutralises spreadsheet formulas', () => {
    expect(csvCell('plain')).toBe('plain');
    expect(csvCell('a, b')).toBe('"a, b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-5')).toBe("'-5");
    expect(csvCell('@cmd')).toBe("'@cmd");
    expect(csvCell(null)).toBe('');
    expect(toCsv([['a', 'b'], [1, 'x\ny']])).toBe('\uFEFFa,b\r\n1,"x\ny"\r\n');
    expect(csvName('needs attention', '2026-11-18')).toBe('mima-office-needs-attention-2026-11-18.csv');
  });

  it('memberships + needs attention CSVs: one line per membership, no billing IDs, no phones', () => {
    const d = demoMemberships();
    const views = buildViews(d);
    const csv = membershipsCsv(views);
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toContain('Family,Students,Membership,Plan,Status,Monthly rate');
    expect(lines.length).toBe(views.length + 1);
    expect(csv).not.toMatch(PHONE);
    const att = attentionCsv(attentionOf(views, d));
    expect(att.split('\r\n')[0]).toBe('\uFEFFGroup,Issue,Family,Students,Plan,Monthly rate');
    expect(att).not.toMatch(PHONE);
  });

  it('added-by-hand CSV carries the suggestion, history and Renee status', () => {
    const cards = buildWalkInCards(demoWalkIns(TODAY));
    const csv = walkInsCsv(cards, (k) => (k === cards[0].key ? 'followup' : 'to review'));
    expect(csv).toContain('Needs enrollment / follow-up');
    expect(csv).toContain('followup');
    expect(csv.trim().split('\r\n').length).toBe(cards.length + 1);
  });

  it('follow-ups CSV', () => {
    const csv = followupsCsv([{ item: { name: 'Hana Test', warmth: '01. Hot', leadSource: 'web', lastActionType: 'Sent SMS text message', lastActionOn: '2026-11-17', actionNeeded: null, actionNeededBy: null, trialDate: null }, stage: 'contacted', cadence: { due: '2026-11-18', why: 'Weekly' }, bucket: 'today' }]);
    expect(csv.split('\r\n')[1]).toBe('Hana Test,Due today,2026-11-18,Contacted,01. Hot,web,,Sent SMS text message,2026-11-17,,,Weekly');
  });
});

describe('v1.9.7 day sheet (UI)', () => {
  beforeEach(() => {
    officeStatus.value = { enabled: true, admin: true, adminPinSet: true, memberships: true, walkIns: true, print: true, signin: true };
    elevation.value = { role: 'admin', token: 'tok', expiresAt: Date.now() + 60_000 } as never;
    membershipsData.value = demoMemberships();
    walkInsData.value = demoWalkIns(TODAY);
    officeData.value = { today: TODAY, items: [], notes: [], complete: true, notesOk: true, writes: false } as never;
  });

  it('button only with the flag; sheet renders sections, offers CSVs, makes no API calls', async () => {
    const calls = (['getOfficeMemberships', 'getOfficeWalkIns', 'getOfficeToday', 'patchAttendance', 'officeAction', 'sendSms', 'reviewSend'] as const).map((k) => vi.spyOn(api, k as never));
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(OfficePrintButton, {}), root);
    expect(root.textContent).toBe('Print / export');
    officeStatus.value = { ...officeStatus.value!, print: false };
    render(h(OfficePrintButton, {}), root);
    expect(root.textContent).toBe('');
    officeStatus.value = { ...officeStatus.value!, print: true };
    officePrintOpen.value = true;
    render(h(OfficePrintSheet, {}), root);
    await until(() => document.documentElement.classList.contains('oprint-on'));
    const sheet = document.querySelector('.oprint')!;
    expect(sheet.parentElement).toBe(document.body); // a direct child of body, so print CSS can hide the rest
    expect(document.documentElement.classList.contains('oprint-on')).toBe(true);
    const text = sheet.textContent ?? '';
    for (const s of ['Admin day sheet', 'Follow-ups due', 'Added by hand, to review (6)', 'Memberships: needs attention', 'Coach review queue']) expect(text).toContain(s);
    expect(text).not.toMatch(PHONE);
    const btns = [...sheet.querySelectorAll('button')].map((b) => b.textContent);
    expect(btns).toEqual(['Print day sheet', 'Class sign-in sheets', 'Follow-ups CSV', 'Memberships CSV', 'Needs attention CSV', 'Added by hand CSV', 'Close']);
    (URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => 'blob:x');
    (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
    ([...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Memberships CSV') as HTMLButtonElement).click();
    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    for (const c of calls) expect(c).not.toHaveBeenCalled();
    officePrintOpen.value = false;
    await until(() => !document.documentElement.classList.contains('oprint-on'));
    expect(document.querySelector('.oprint')).toBeNull();
    expect(document.documentElement.classList.contains('oprint-on')).toBe(false);
    render(null, root);
  });

  it('print CSS shows only the sheet', () => {
    const css = readFileSync('src/styles/office.css', 'utf8');
    expect(css).toMatch(/@media print \{\s*html\.oprint-on body > \*:not\(\.oprint\) \{ display: none !important; \}/);
    expect(css).toMatch(/\.oprint__bar \{ display: none; \}/);
  });
});

describe('v1.9.7 server flag', () => {
  it('TEST on unless MIMA_OFFICE_PRINT=0; production only with =1; shown as print in /api/office/status', async () => {
    expect(officePrintEnabled({}, 'test')).toBe(true);
    expect(officePrintEnabled({ MIMA_OFFICE_PRINT: '0' }, 'test')).toBe(false);
    expect(officePrintEnabled({}, 'production')).toBe(true); // v1.14.18: on in LIVE too
    expect(officePrintEnabled({ MIMA_OFFICE_PRINT: '0' }, 'production')).toBe(false);
    expect(officePrintEnabled({ MIMA_OFFICE_PRINT: '1' }, 'production')).toBe(true);
    const NOW = Date.parse('2026-11-18T20:00:00Z');
    const mk = (extra: Record<string, string>) => {
      const e = { AIRTABLE_PAT: 'patFAKEunitTest197p.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
      const cfg = loadSecureConfig(e);
      const hnd = createSecureHandler(cfg, { client: {}, store: memoryStore(), now: () => NOW, log: () => {} });
      const tok = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
      return hnd(new Request('http://x.test/api/office/status', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok}` } }), { ip: '4.4.4.4' }).then((r: Response) => r.json());
    };
    expect((await mk({})).print).toBe(true);
    expect((await mk({ MIMA_OFFICE_PRINT: '0' })).print).toBe(false);
    expect((await mk({ MIMA_OFFICE: '0' })).print).toBe(false);
  });
});
