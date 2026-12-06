/** @vitest-environment happy-dom */
// v1.9.8 Office class sign-in sheets: paper backup built from the roster already on the iPad. Read only; no phones.
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { buildSignInSheets } from '../src/domain/signInSheet';
import { officeData, officeStatus } from '../src/state/office';
import { classes, elevation, selectedDate, serverRows } from '../src/state/store';
import { OfficePrintSheet, officePrintMode, officePrintOpen } from '../src/ui/OfficePrint';
// @ts-expect-error plain .mjs server module
import { officeSigninEnabled } from '../server/officeHome.mjs';
// @ts-expect-error plain .mjs server module
import { hashPin, loadSecureConfig, createSecureHandler, memoryStore, signSession } from '../server/secure.mjs';

const until = async (fn: () => boolean, ms = 3000) => {
  const end = performance.now() + ms;
  while (!fn()) {
    if (performance.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};
const R = (id: string, classId: string, name: string, over: Record<string, unknown> = {}) =>
  ({ id, classId, studentId: `s-${id}`, studentName: name, role: 'student', rank: 'White Belt', age: '8', attendanceDetail: null, present: false, absent: false, ...over }) as never;
const CLASSES = [{ id: 'c1', label: 'Mon 4:00 PM Kids' }, { id: 'c2', label: 'Mon 5:00 PM Teens' }] as never;
const ROWS = [
  R('1', 'c1', 'Zoe Test'),
  R('2', 'c1', 'Ava Test'),
  R('3', 'c1', 'Max Trial', { attendanceDetail: 'Trial' }),
  R('4', 'c1', 'Mia Makeup', { attendanceDetail: 'Make Up' }),
  R('5', 'c1', 'Coach Kai', { role: 'coach' }),
  R('6', 'c1', 'Ava Test', { id: '6', studentId: 's-2' }),
  R('7', 'c2', 'Teen Test'),
];

describe('v1.9.8 sign-in sheet builder', () => {
  it('students only, one line per student, regulars A-Z then make-ups then trials', () => {
    const [a, b] = buildSignInSheets(ROWS, CLASSES);
    expect(a.lines.map((l) => `${l.name}|${l.tag}`)).toEqual(['Ava Test|', 'Zoe Test|', 'Mia Makeup|Make-up', 'Max Trial|Trial']);
    expect(b.lines.map((l) => l.name)).toEqual(['Teen Test']);
  });
});

describe('v1.9.8 sign-in sheets (UI)', () => {
  beforeEach(() => {
    officeStatus.value = { enabled: true, admin: true, adminPinSet: true, print: true, signin: true };
    elevation.value = { role: 'admin', token: 'tok', expiresAt: Date.now() + 60_000 } as never;
    officeData.value = { today: '2026-11-18', items: [], notes: [], complete: true, notesOk: true, writes: false } as never;
    serverRows.value = ROWS;
    classes.value = CLASSES;
    selectedDate.value = '2026-11-18';
  });

  it('button prints one page per class per weekday (Mon-Sat) with a blank Date line; no phones; only roster reads', async () => {
    const got = vi.spyOn(api, 'getRoster').mockImplementation((async (d: string) => ({ date: d, classes: CLASSES, rows: ROWS })) as never);
    const calls = (['patchAttendance', 'officeAction', 'sendSms', 'reviewSend', 'getOfficeToday'] as const).map((k) => vi.spyOn(api, k as never));
    const root = document.createElement('div');
    document.body.appendChild(root);
    officePrintOpen.value = true;
    render(h(OfficePrintSheet, {}), root);
    await until(() => document.documentElement.classList.contains('oprint-on'));
    const btn = () => [...document.querySelectorAll('.oprint__bar button')].find((b) => b.textContent === 'Class sign-in sheets') as HTMLButtonElement;
    expect(btn()).toBeTruthy();
    btn().click();
    await until(() => document.querySelectorAll('.oprint__signin').length === 12);
    expect(got.mock.calls.map((c) => c[0])).toEqual(['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']);
    const text = document.querySelector('.oprint')!.textContent ?? '';
    expect(text).toContain('Mon 4:00 PM Kids · sign-in sheet');
    expect(text).toContain('Date: ______');
    expect(text).toContain('Saturdays');
    expect(text).not.toContain('Max Trial');
    expect(text).not.toContain('Mia Makeup');
    expect(text).toContain('Added at the door');
    expect(text).not.toContain('Coach Kai');
    expect(text).not.toMatch(/\(?\d{3}\)?[ -]\d{3}-\d{4}/);
    expect(document.querySelector('.oprint__bar')!.textContent).toContain('Print sign-in sheets');
    for (const c of calls) expect(c).not.toHaveBeenCalled();
    got.mockRestore();
    officePrintOpen.value = false;
    officePrintMode.value = 'day';
    render(null, root);
  });

  it('no button when the flag is off', async () => {
    officeStatus.value = { ...officeStatus.value!, signin: false };
    const root = document.createElement('div');
    document.body.appendChild(root);
    officePrintOpen.value = true;
    render(h(OfficePrintSheet, {}), root);
    await until(() => !!document.querySelector('.oprint'));
    expect([...document.querySelectorAll('.oprint__bar button')].some((b) => /sign-in/.test(b.textContent ?? ''))).toBe(false);
    officePrintOpen.value = false;
    render(null, root);
  });
});

describe('v1.9.8 server flag', () => {
  it('TEST on unless MIMA_OFFICE_SIGNIN=0; production only with =1; shown as signin in /api/office/status', async () => {
    expect(officeSigninEnabled({}, 'test')).toBe(true);
    expect(officeSigninEnabled({ MIMA_OFFICE_SIGNIN: '0' }, 'test')).toBe(false);
    expect(officeSigninEnabled({}, 'production')).toBe(true); // v1.14.18: on in LIVE too
    expect(officeSigninEnabled({ MIMA_OFFICE_SIGNIN: '0' }, 'production')).toBe(false);
    expect(officeSigninEnabled({ MIMA_OFFICE_SIGNIN: '1' }, 'production')).toBe(true);
    const NOW = Date.parse('2026-11-18T20:00:00Z');
    const mk = (extra: Record<string, string>) => {
      const e = { AIRTABLE_PAT: 'patFAKEunitTest198s.' + 'a'.repeat(64), SESSION_SECRET: 's'.repeat(48), MIMA_STUDIO_PIN_HASH: hashPin('4321'), MIMA_COACH_PIN_HASH: hashPin('5555'), MIMA_ADMIN_PIN_HASH: hashPin('7777'), MIMA_LOCAL_HARNESS: '1', AIRTABLE_PROFILE: 'test', ...extra };
      const cfg = loadSecureConfig(e);
      const hnd = createSecureHandler(cfg, { client: {}, store: memoryStore(), now: () => NOW, log: () => {} });
      const tok = signSession({ role: 'device', gymId: cfg.gymId, now: NOW }, e.SESSION_SECRET).token;
      return hnd(new Request('http://x.test/api/office/status', { headers: { Origin: 'http://x.test', Authorization: `Bearer ${tok}` } }), { ip: '4.4.4.4' }).then((r: Response) => r.json());
    };
    expect((await mk({})).signin).toBe(true);
    expect((await mk({ MIMA_OFFICE_SIGNIN: '0' })).signin).toBe(false);
    expect((await mk({ MIMA_OFFICE: '0' })).signin).toBe(false);
  });
});
