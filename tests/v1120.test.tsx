/** @vitest-environment happy-dom */
// v1.12.0 (Gabe t266u, 18 Nov 2026): coach menu, tidy stack, Head Coach, alphabetical roster, one eye, Students' View
// parents + camera + Go to Coach's View, "Need to send a message to parent", PIN pad as real buttons.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { render } from 'preact';
import { act } from 'preact/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow, type OfficeStatus } from '../src/api';
import { cardBadge, sortedRoster } from '../src/domain/roster';
import { coachNoteLabel, FREQUENT_COACH_NOTES, isParentMessageNote, PARENT_MESSAGE_NOTE, CANNED_COACH_NOTES } from '../src/domain/coachNotes';
import { messages, parentPromptFor, proposeParentMessage, canApprove } from '../src/state/messages';
import { elevation, route, today } from '../src/state/store';
import { coachSessionUntil } from '../src/state/rosterMode';
import { matchPhones, parentContactHref, StudentParents } from '../src/ui/StudentParents';
import { PinPad } from '../src/ui/PinPad';

const read = (p: string) => readFileSync(p, 'utf8');
const row = (studentName: string, over: Partial<RosterRow> = {}): RosterRow => ({
  id: 'rec' + studentName.replace(/\W/g, '').padEnd(14, 'x').slice(0, 14), gymId: 'mima', isTest: true, date: today.value, classId: 'samu', studentId: 'recSTU' + studentName.replace(/\W/g, '').padEnd(11, 'x').slice(0, 11),
  studentName, firstName: studentName.split(' ')[0], soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
  presents60ThisEnrollment: null, presents60AnyClass: null, attendanceDetail: 'Regular', present: false, absent: false, ...over,
});

let host: HTMLElement;
beforeEach(() => {
  host = document.createElement('div');
  document.body.appendChild(host);
  messages.value = [];
});
afterEach(() => {
  render(null, host);
  host.remove();
  elevation.value = null as never;
  coachSessionUntil.value = 0;
  vi.restoreAllMocks();
});

describe('roster order + Head Coach (items 3, 4)', () => {
  it('coaches and assistants first, then trials (v1.12.8 t289u), then everyone else alphabetical, not by rank', () => {
    const rows = [
      row('Zoe Adams', { rank: 'Black Belt, 0 Stripes' }),
      row('Kai Trial', { attendanceDetail: 'Trial' }),
      row('Ana Brown', { rank: 'White Belt, 0 Stripes' }),
      row('Milo Hartwell', { role: 'coach', attendanceDetail: 'Coach' }),
      row('Milo Carter', { rank: 'Blue Belt, 0 Stripes' }),
      row('Kyle Kano Piper', { role: 'assistant', attendanceDetail: 'Assisting' }),
      row('Gabe', { role: 'coach', attendanceDetail: 'Coach' }),
    ];
    expect(sortedRoster(rows).map((r) => r.studentName)).toEqual(['Gabe', 'Milo Hartwell', 'Kyle Kano Piper', 'Kai Trial', 'Ana Brown', 'Milo Carter', 'Zoe Adams']);
  });
  it('Gabe is labelled HEAD COACH even when today\'s row only says Coach', () => {
    expect(cardBadge(row('Gabe', { role: 'coach', attendanceDetail: 'Coach' }))?.label).toBe('HEAD COACH');
    expect(cardBadge(row('Milo Hartwell', { role: 'coach', attendanceDetail: 'Coach' }))?.label).not.toBe('HEAD COACH');
  });
});

describe('header (items 1, 2)', () => {
  it('the six tools live in CoachMenu; the Header renders the menu only in Coach mode, same stack both modes', () => {
    const header = read('src/ui/Header.tsx');
    expect(header).toMatch(/\{coach && <CoachMenu \/>\}/);
    expect(header).not.toMatch(/<OfficeButton|<CheckinsButton|<PromotionsButton|<LinksButton/);
    expect(header).toMatch(/count-stack--tidy/);
    const menu = read('src/ui/CoachMenu.tsx');
    for (const t of ['<OfficeButton />', '<LinksButton />', '<CheckinsButton />', 'label="Clock in"', '<PromotionsButton />', 'label="My hours"']) expect(menu).toContain(t);
  });
  it('menu opens on tap, shows the greyed tiles greyed, closes on Escape', async () => {
    const office = await import('../src/state/office');
    office.officeStatus.value = { enabled: false, pinsOnly: false, retention: false, promotions: false } as unknown as OfficeStatus;
    const { CoachMenu } = await import('../src/ui/CoachMenu');
    await act(async () => render(<CoachMenu />, host));
    const btn = host.querySelector<HTMLButtonElement>('.coach-menu__btn')!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(host.querySelector('.coach-menu__list')).toBeNull();
    await act(async () => btn.click());
    const list = host.querySelector('.coach-menu__list')!;
    expect(list).not.toBeNull();
    const soon = [...list.querySelectorAll<HTMLButtonElement>('[data-soon="1"]')];
    expect(soon.length).toBe(3); // Office, Check-ins, Promotions stay greyed (flags off)
    expect(soon.every((b) => b.disabled)).toBe(true);
    // v1.13.0 (t278u): Clock in and My hours are live tiles, not greyed
    for (const id of ['tile-clockin', 'tile-myhours']) {
      const t = list.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`)!;
      expect(t).not.toBeNull();
      expect(t.disabled).toBe(false);
      expect(t.hasAttribute('data-soon')).toBe(false);
    }
    expect(list.textContent).not.toMatch(/Clock in[^]*Coming soon[^]*Promotions/);
    expect(list.querySelector('a.links-btn')).not.toBeNull();
    await act(async () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    expect(host.querySelector('.coach-menu__list')).toBeNull();
    office.officeStatus.value = null;
  });
});

describe('cards: one larger eye (item 5)', () => {
  it('no gear and no small i: one eye; Student mode -> Students\' View, Coach mode -> Coach view', () => {
    const card = read('src/ui/StudentCard.tsx');
    expect(card).not.toMatch(/GearIcon|InfoIcon|gear--info/);
    expect(card).toMatch(/class="card__eye card__eye--photo"/); // v1.14 (spec C4): on the photo's bottom-right corner
    expect(card).toMatch(/if \(coach \|\| coachModeOn\.value\) void openCoachView\(row\);\s*else openInfoView\(row\);/);
  });
});

describe("Students' View (items 5, 6, 7)", () => {
  it('camera over the photo + parents + Go to Coach\'s View (coach PIN via openCoachView)', () => {
    const v = read('src/ui/AttendanceViews.tsx');
    expect(v).toMatch(/<StudentsViewBody row=\{row\} data=\{data\} loading=\{status === 'loading'\} camera=\{!\(rosterMode\.value === 'locked' && selectedMode\.value === 'past' && !coachModeOn\.value\)[^}]*\} parents purchase=\{purchaseButtonOn\.value\}/); // v1.14.68 MED-6: Coach Mode only; v1.14.137: no camera in Student Mode on a locked past date
    // t268u: the "Go to Coach's View" button is replaced by the same mode pill as the cards screen, titled "Student Details".
    expect(v).not.toMatch(/cv__gocoach/);
    expect(v.match(/title="Student details"/g)?.length).toBe(2); // v1.13.0 (t291u): 'Student details'
    expect(v).toMatch(/extra=\{<DetailsModePill coach=\{false\} row=\{row\} \/>\}/);
    expect(v).toMatch(/extra=\{<DetailsModePill coach row=\{row\} \/>\}/);
    expect(v).toMatch(/exitCoachMode\(\);\s*openInfoView\(row\);\s*\} else void openCoachView\(row\);/);
    expect(v).toMatch(/<small>\{coach \? 'Tap for student mode' : 'tap for Coach Mode'\}<\/small>/); expect(v).not.toContain("'tap to exit'"); // v1.14.66 (CALAHR 1.14.64): Student Mode says what the tap does
    expect(v).not.toMatch(/tap to enter Student mode/);
    expect(v).toMatch(/<PhotoMenu row=\{row\} name=\{name\} pinFirst=\{!coachModeOn\.value\} \/>/); // t269u: the photo menu (Crop / Take a new photo)
  });
  it('parents show names + relationship at once; numbers masked until the coach PIN, then a tel: link (Text = compose sheet)', async () => {
    const spy = vi.spyOn(api, 'getGuardians').mockResolvedValue({ guardians: [{ name: 'Pat Dunn', phone: '(808) 555-0142' }, { name: 'Sam Dunn', phone: null }], pronoun: null });
    const r = row('Bea Dunn');
    await act(async () => render(<StudentParents row={r} guardians={[{ id: 'guardian-1', name: 'Pat Dunn', relationship: 'Mom', phone: null }, { id: 'guardian-2', name: 'Sam Dunn', relationship: 'Dad', phone: null }]} loading={false} />, host));
    expect(host.textContent).toContain('Pat Dunn');
    expect(host.textContent).toContain('Mom');
    expect(host.textContent).not.toMatch(/555/);
    expect(host.querySelector('a[href^="tel:"]')).toBeNull();
    expect(spy).not.toHaveBeenCalled();
    // A coach session (the PIN was entered) -> Show number reads the coach-only route.
    elevation.value = { token: 'tok', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
    await act(async () => host.querySelector<HTMLButtonElement>('.sv-parent__btn--reveal')!.click());
    await act(async () => new Promise((res) => setTimeout(res, 5)));
    expect(spy).toHaveBeenCalledWith(r.id, 'tok');
    expect(host.textContent).toContain('(808) 555-0142');
    expect(host.querySelector('a[href="tel:+18085550142"]')).not.toBeNull();
    // Text is the studio-line compose sheet (greyed while texting is off), never an sms: link to the iPad's own Messages.
    expect(host.querySelector('a[href^="sms:"]')).toBeNull();
    expect(host.querySelector<HTMLButtonElement>('button.sv-parent__btn--text')!.disabled).toBe(true);
    expect(host.textContent).toContain('No number on file');
  });
  it('helpers', () => {
    expect(parentContactHref('call', '808-555-0142')).toBe('tel:+18085550142');
    expect(parentContactHref('text', 'nope')).toBeNull();
    expect(matchPhones([{ id: '1', name: 'Sam', relationship: null, phone: null }, { id: '2', name: 'Pat Lee', relationship: null, phone: null }], [{ name: 'Pat Lee', phone: '1' }, { name: 'Sam Lee', phone: '2' }])).toEqual(['2', '1']);
  });
  it('server: the Students\' View returns guardian names + relationship, never a phone', () => {
    const s = read('server/studentView.mjs');
    expect(s).toMatch(/for \(const g of GUARDIAN_FIELDS\) fieldIds\.push\(g\.name, g\.relationship\);/);
  });
});

describe('quick note "Need to send a message to parent" (item 8)', () => {
  it('shown under the new name; the Airtable option keeps its name/id until Gabe renames it', () => {
    expect(FREQUENT_COACH_NOTES).toContain(PARENT_MESSAGE_NOTE);
    expect(coachNoteLabel(PARENT_MESSAGE_NOTE)).toBe('Need to send a message to parent');
    expect(CANNED_COACH_NOTES.find((c) => c.name === PARENT_MESSAGE_NOTE)?.id).toBe('selDemoeMXOYlaMDm');
    expect(isParentMessageNote('Need to send a message to parent')).toBe(true);
    expect(coachNoteLabel('Why Absent?')).toBe('Why Absent?');
  });
  it('files one EMPTY draft per guardian that asks what to tell the parent; cannot be approved until written; never sends', async () => {
    vi.spyOn(api, 'getGuardians').mockResolvedValue({ guardians: [{ name: 'Pat Dunn', phone: '(808) 555-0142' }], pronoun: null });
    const send = vi.spyOn(api, 'sendSms' as never).mockImplementation((() => { throw new Error('must not send'); }) as never);
    const n = await proposeParentMessage(row('Bea Dunn'), 'Wed 3pm', { coachToken: 'tok' });
    expect(n).toBe(1);
    const m = messages.value[0];
    expect(m).toMatchObject({ kind: 'parent-note', status: 'proposed', text: '', guardianName: 'Pat Dunn' });
    expect(parentPromptFor(m)).toBe('What was the message you wanted to tell Pat?');
    expect(canApprove(m)).toBe(false);
    expect(await proposeParentMessage(row('Bea Dunn'), 'Wed 3pm', { coachToken: 'tok' })).toBe(0); // no duplicate
    expect(send).not.toHaveBeenCalled();
    const ui = read('src/ui/Messages.tsx');
    expect(ui).toMatch(/m\.kind === 'parent-note' && !done && <div class="msg-card__prompt">\{parentPromptFor\(m\)\}<\/div>/);
  });
});

describe('PIN pad behaves like real buttons (item 9)', () => {
  it('digits are non-selectable spans inside <button>s; mousedown and the long-press menu are cancelled', async () => {
    await act(async () => render(<PinPad title="Coach PIN" onSubmit={async () => ({ ok: true })} onCancel={() => {}} />, host));
    const keys = [...host.querySelectorAll<HTMLButtonElement>('button.pin-key')];
    expect(keys.length).toBe(12);
    for (const k of keys) expect(k.querySelector('.pin-key__digit')).not.toBeNull();
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    keys[0].dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    const cm = new Event('contextmenu', { bubbles: true, cancelable: true });
    keys[0].dispatchEvent(cm);
    expect(cm.defaultPrevented).toBe(true);
  });
  it('CSS: user-select none (with -webkit- for Safari 12), no callout, no tap flash, touch-action manipulation', () => {
    const css = read('src/styles/v1120.css');
    const block = css.slice(css.indexOf('---- 9.'));
    for (const p of ['-webkit-user-select: none', 'user-select: none', '-webkit-touch-callout: none', '-webkit-tap-highlight-color', 'touch-action: manipulation']) expect(block).toContain(p);
    expect(read('src/main.tsx')).toMatch(/import '\.\/styles\/v1120\.css';/);
    expect(css).not.toMatch(/\binset:/); // Safari 12 has no `inset`
  });
});
void route;

describe('Move of the Day (Gabe t268u)', () => {
  it('star on the card for everyone, one-tap toggle in Coach mode and Coach details; pending store, coach PIN', () => {
    const card = read('src/ui/StudentCard.tsx');
    expect(card).toMatch(/class="motd-badge"/);
    // v1.14: Move of the Day is in the coach-marks star menu (Coach mode, students, not on a planned roster)
    expect(card).toMatch(/const canMark = coach && row\.role === 'student' && !planned/);
    // v1.14.70: the star menu (and its toggle) moved to StarMenu.tsx, which the card renders
    expect(card).toMatch(/<StarMenu row=\{row\} name=\{name\} where="card" \/>/);
    expect(read('src/ui/StarMenu.tsx')).toMatch(/void toggleMoveOfDay\(row\)/);
    const v = read('src/ui/AttendanceViews.tsx');
    expect(v).toMatch(/\{row\.role === 'student' && <MotdButton row=\{row\} \/>\}/);
    const st = read('src/state/moveOfDay.ts');
    expect(st).toMatch(/requestPin\('coach'/);
    expect(st).toMatch(/api\.setMoveOfDay\(row\.id, row\.date, on, s\.token\)/);
  });
});
