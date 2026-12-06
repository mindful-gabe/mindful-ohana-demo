/** @vitest-environment happy-dom */
// v1.12.x (Gabe t266u / t267u, 18 Nov 2026): coach notes save, Call / Text a parent, checkout with a discount,
// personal coach PINs and the Feedback button (app side; the server side is tests/v1120server.test.ts).
import 'fake-indexeddb/auto';
import { h, render } from 'preact';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type RosterRow } from '../src/api';
import { itemsIn } from '../src/domain/purchaseCatalog';
import { elevation } from '../src/state/store';
import { reviewerSession } from '../src/state/review';
import { KIND_TITLE, messages, smsStatus, templateFor } from '../src/state/messages';
import { CoachNotesPanel, noteEntries } from '../src/ui/CoachNotesPanel';
import { GuardianContactCards, mergeGuardians, parentText, ParentTextSheet } from '../src/ui/ParentContact';
import { StoreCheckout } from '../src/ui/StoreCheckout';
import { feedbackOpen, FeedbackSheet } from '../src/ui/FeedbackSheet';
import { setTestTool } from '../src/testTools';

const row: RosterRow = {
  id: 'recROW0000000001', gymId: 'mima', isTest: true, date: '2026-11-18', classId: 'recCLASS00000001', studentId: 'recSTU0000000001', studentName: 'Finn Rowan',
  firstName: 'Finn', soundsLike: null, prefers: null, photos: [], rank: null, role: 'student', enrollmentId: null,
  presents60ThisEnrollment: null, presents60AnyClass: 3, attendanceDetail: null, present: false, absent: false, age: null, className: 'Mon 3:10pm Mini Ninjas',
} as RosterRow;
let host: HTMLElement;
const draw = (v: preact.VNode<any>) => (render(null, host), render(v, host), host); // eslint-disable-line @typescript-eslint/no-explicit-any
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 5));
};
const button = (re: RegExp) => [...host.querySelectorAll('button')].find((b) => re.test(b.textContent || '')) as HTMLButtonElement;
const gabe = { key: 'gabe', label: 'Head Coach Gabe', title: 'Head Coach', first: 'Gabe', head: true };

beforeEach(() => {
  setTestTool('latencyMs', 0);
  host = document.createElement('div');
  document.body.appendChild(host);
  elevation.value = { token: 'coach-token', role: 'coach', gymId: 'mima', expiresAt: Date.now() + 600_000 } as never;
  reviewerSession.value = { token: 'personal-token', expiresAt: Date.now() + 600_000, reviewer: gabe };
});
afterEach(() => {
  render(null, host);
  host.remove();
  vi.restoreAllMocks();
  elevation.value = null;
  reviewerSession.value = null;
  smsStatus.value = null;
  parentText.value = null;
  feedbackOpen.value = false;
});

describe('coach notes', () => {
  it('splits a notes field into entries, newest first', () => {
    expect(noteEntries('[a] new\n---\n[b] old\n---\n')).toEqual(['[a] new', '[b] old']);
    expect(noteEntries(null)).toEqual([]);
  });

  it('loads, adds a chip, saves to this class with the coach and personal tokens', async () => {
    vi.spyOn(api, 'getCoachNotes').mockResolvedValue({ rowNotes: '[11/17/26 · Coach] old note', adminNotes: 'Bring belt', studentId: 'recSTU0000000001', studentNotes: '', writable: true } as never);
    const add = vi.spyOn(api, 'addCoachNote').mockResolvedValue({ ok: true, scope: 'row', notes: '[11/18/26 · Head Coach Gabe] Why Present?\n---\n[11/17/26 · Coach] old note' } as never);
    draw(h(CoachNotesPanel, { row }));
    await settle();
    expect(host.textContent).toContain('Bring belt');
    expect(host.textContent).toContain('old note');
    expect(host.textContent).toContain('Signed as Head Coach Gabe');
    button(/^Why Present\?$/).click();
    await settle();
    expect((host.querySelector('textarea') as HTMLTextAreaElement).value).toBe('Why Present?');
    button(/Save note/).click();
    await settle();
    expect(add).toHaveBeenCalledTimes(1);
    const [rowId, body, coachTok, personalTok] = add.mock.calls[0];
    expect(rowId).toBe(row.id);
    expect(body).toMatchObject({ scope: 'row', text: 'Why Present?' });
    expect(coachTok).toBe('coach-token');
    expect(personalTok).toBe('personal-token');
    expect(host.querySelectorAll('.cv-notes__list li')).toHaveLength(2);
  });

  it("student's file scope is off when the row has no student", async () => {
    vi.spyOn(api, 'getCoachNotes').mockResolvedValue({ rowNotes: '', adminNotes: null, studentId: null, studentNotes: null, writable: true } as never);
    draw(h(CoachNotesPanel, { row }));
    await settle();
    expect(button(/Student's file/).disabled).toBe(true);
  });
});

describe('call and text a parent', () => {
  it('merges phones by name and adds phone-only guardians', () => {
    const m = mergeGuardians([{ id: 'g1', name: 'Erin Rowan', relationship: 'Mom', phone: null }], [{ name: 'Erin Rowan', phone: '8085550101' }, { name: 'Sam Rowan', phone: '8085550102' }]);
    expect(m.map((g) => [g.name, g.phone])).toEqual([['Erin Rowan', '8085550101'], ['Sam Rowan', '8085550102']]);
  });

  it('Call is a tel: link; Text is greyed while sending is off, live when on', async () => {
    vi.spyOn(api, 'getGuardians').mockResolvedValue({ guardians: [{ name: 'Andrea', phone: '8085550101' }], pronoun: null });
    vi.spyOn(api, 'getSmsStatus').mockResolvedValue({ enabled: false, testOnly: false });
    draw(h(GuardianContactCards, { row, data: null, loading: false, classLabel: 'Mon' }));
    await settle();
    expect(host.querySelector('a.cv-guardian__btn--call')!.getAttribute('href')).toBe('tel:+18085550101');
    expect(host.querySelector('.cv-guardian__btn--text')!.getAttribute('aria-disabled')).toBe('true');
    smsStatus.value = { enabled: true, testOnly: true, dryRun: true };
    vi.spyOn(api, 'getSmsStatus').mockResolvedValue({ enabled: true, testOnly: true, dryRun: true });
    draw(h(GuardianContactCards, { row, data: null, loading: false, classLabel: 'Mon' }));
    await settle();
    const text = host.querySelector('.cv-guardian__btn--text') as HTMLButtonElement;
    expect(text.getAttribute('aria-disabled')).toBeNull();
    text.click();
    expect(parentText.value?.guardian.phone).toBe('8085550101');
  });

  it('Send asks for the personal PIN session and sends a parent-message through the review route', async () => {
    smsStatus.value = { enabled: true, testOnly: true, dryRun: true };
    const send = vi.spyOn(api, 'reviewSend').mockResolvedValue({ ok: true, dryRun: true, finalText: 'x', reviewer: 'Head Coach Gabe' } as never);
    parentText.value = { row, guardian: { name: 'Andrea', phone: '8085550101' }, classLabel: 'Mon' };
    draw(h(ParentTextSheet, {}));
    const ta = host.querySelector('textarea') as HTMLTextAreaElement;
    ta.value = 'Finn did great today!';
    ta.dispatchEvent(new Event('input'));
    await settle();
    button(/Send with my PIN/).click();
    await settle();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toMatchObject({ to: '8085550101', text: 'Finn did great today!', kind: 'parent-note', student: 'Finn Rowan' });
    expect(send.mock.calls[0][1]).toBe('personal-token');
    expect(parentText.value).toBeNull();
  });

  it('"Add to Messages" queues a parent-note draft (never sends)', async () => {
    smsStatus.value = { enabled: false, testOnly: false };
    const send = vi.spyOn(api, 'reviewSend');
    parentText.value = { row, guardian: { name: 'Andrea', phone: '8085550101' }, classLabel: 'Mon' };
    draw(h(ParentTextSheet, {}));
    const ta = host.querySelector('textarea') as HTMLTextAreaElement;
    ta.value = 'Please bring a water bottle';
    ta.dispatchEvent(new Event('input'));
    await settle();
    expect(button(/Send with my PIN/).disabled).toBe(true);
    button(/Add to Messages/).click();
    expect(send).not.toHaveBeenCalled();
    expect(messages.value[0]).toMatchObject({ kind: 'parent-note', text: 'Please bring a water bottle', guardianPhone: '8085550101' });
  });

  it('the message-to-parent kind has a title and no template (the coach writes it)', () => {
    expect(KIND_TITLE['parent-note']).toBe('Message to parent');
    expect(templateFor('parent-note', 'Andrea', row)).toBe('');
  });
});

describe('checkout', () => {
  const rental = itemsIn('rentals').find((i) => i.key === 'rental-1day')!;
  const job = { studentName: 'Finn Rowan', studentId: 'recSTU0000000001', rowId: row.id };

  const saleBase = { id: 's1', at: '2026-11-19T03:30:00Z', byLabel: 'Head Coach Gabe', studentName: 'Finn Rowan', item: 'One-day uniform rental', listCents: 1000, discountCents: 300, totalCents: 700, test: true };
  it("one-day rental $10, $3 off, already paid in cash: confirm shows $7.00, recorded only, no Square anywhere", async () => {
    vi.spyOn(api, 'getStoreConfig').mockResolvedValue({ enabled: true, mode: 'on', methods: { paid: true, venmo: true, charge: true }, maxCents: 30000, items: [] });
    vi.spyOn(api, 'getGuardians').mockResolvedValue({ guardians: [{ name: 'Andrea', phone: '8085550101' }], pronoun: null });
    const sale = vi.spyOn(api, 'recordSale').mockResolvedValue({ ok: true, sale: { ...saleBase, method: 'paid', paidKind: 'cash', billing: 'paid', consent: { status: 'none' } } } as never);
    draw(h(StoreCheckout, { job, item: rental, prices: {}, onBack: () => {}, onDone: () => {} }));
    await settle();
    expect(host.textContent).toContain('$10.00');
    expect(host.textContent).not.toMatch(/Payment link|Card on file|Square/);
    for (let i = 0; i < 3; i++) button(/^\+\$1$/).click();
    await settle();
    expect(host.querySelector('.checkout__total')!.textContent).toBe('$7.00');
    button(/^Already paid/).click();
    await settle();
    button(/^Cash$/).click();
    await settle();
    button(/Review \$7\.00/).click();
    await settle();
    expect(host.textContent).toContain('−$3.00');
    expect(host.textContent).toContain('Andrea');
    button(/Record \$7\.00 with my PIN/).click();
    await settle();
    expect(sale.mock.calls[0][0]).toMatchObject({ itemKey: 'rental-1day', discountCents: 300, expectCents: 700, method: 'paid', paidKind: 'cash', payerName: 'Andrea' });
    expect(sale.mock.calls[0][1]).toBe('coach-token');
    expect(sale.mock.calls[0][2]).toBe('personal-token');
    expect(host.textContent).toContain('Recorded $7.00');
    expect(host.textContent).toContain('Nothing was charged');
  });

  it("charge via Spark: Gabe's wording pre-filled, the coach edits it, confirm shows the text, sends with the PIN; result says pending", async () => {
    vi.spyOn(api, 'getStoreConfig').mockResolvedValue({ enabled: true, mode: 'on', methods: { paid: true, venmo: true, charge: true }, maxCents: 30000, items: [] });
    vi.spyOn(api, 'getGuardians').mockResolvedValue({ guardians: [{ name: 'Andrea Mock', phone: '(808) 555-0101' }], pronoun: null });
    const tpl = vi.spyOn(api, 'getConsentTemplate').mockImplementation(async (r) => ({ text: `Hi ${r.parentFirst}, ${r.studentFirst} did an in-class rental today for a uniform that's normally $10, and we're offering it to you for the discounted price of $${(1000 - r.discountCents) / 100}. Is that fine with you? Reply yes and we'll go ahead and charge your card.` }));
    const sale = vi.spyOn(api, 'recordSale').mockResolvedValue({ ok: true, sale: { ...saleBase, method: 'charge', paidKind: null, payerName: 'Andrea Mock', payerPhoneLast4: '0101', billing: 'awaiting-consent', consent: { status: 'pending', dryRun: true } } } as never);
    draw(h(StoreCheckout, { job, item: rental, prices: {}, onBack: () => {}, onDone: () => {} }));
    await settle();
    for (let i = 0; i < 3; i++) button(/^\+\$1$/).click();
    button(/^Charge via Spark/).click();
    await settle();
    await settle();
    const ta = host.querySelector('textarea') as HTMLTextAreaElement;
    expect(ta.value).toContain('Hi Andrea, Finn did an in-class rental today');
    expect(ta.value).toContain('discounted price of $7');
    expect(tpl.mock.calls.at(-1)![0]).toMatchObject({ itemKey: 'rental-1day', discountCents: 300, studentFirst: 'Finn', parentFirst: 'Andrea' });
    ta.value = ta.value.replace('Hi Andrea', 'Aloha Andrea');
    ta.dispatchEvent(new Event('input'));
    await settle();
    expect(button(/Reset to default wording/)).toBeTruthy();
    button(/Review \$7\.00/).click();
    await settle();
    expect(host.textContent).toContain('(808) 555-0101');
    expect(host.textContent).toContain('Aloha Andrea');
    button(/Send consent text with my PIN/).click();
    await settle();
    expect(sale.mock.calls[0][0]).toMatchObject({ method: 'charge', payerPhone: '(808) 555-0101', expectCents: 700 });
    expect(sale.mock.calls[0][0].consentText).toMatch(/^Aloha Andrea/);
    expect(host.textContent).toContain('Pending reply');
    expect(host.textContent).toContain('Nothing was charged');
  });

  it('LIVE with purchases off: greyed, nothing to confirm', async () => {
    vi.spyOn(api, 'getStoreConfig').mockResolvedValue({ enabled: false, mode: 'off', methods: { paid: false, venmo: false, charge: false }, maxCents: 0, items: [] });
    vi.spyOn(api, 'getGuardians').mockResolvedValue({ guardians: [], pronoun: null });
    draw(h(StoreCheckout, { job, item: rental, prices: {}, onBack: () => {}, onDone: () => {} }));
    await settle();
    expect(host.textContent).toContain('not turned on yet');
    expect(button(/^Review/)).toBeUndefined();
  });
});

describe('feedback', () => {
  it('sends text with screen and version using the personal PIN session', async () => {
    const send = vi.spyOn(api, 'sendFeedback').mockResolvedValue({ ok: true, id: 'f1' });
    feedbackOpen.value = true;
    draw(h(FeedbackSheet, {}));
    const ta = host.querySelector('textarea') as HTMLTextAreaElement;
    ta.value = 'The Save button is hard to see';
    ta.dispatchEvent(new Event('input'));
    await settle();
    button(/Send with my PIN/).click();
    await settle();
    expect(send.mock.calls[0][0]).toMatchObject({ text: 'The Save button is hard to see', kind: 'bug' });
    expect(send.mock.calls[0][0].appVersion).toBeTruthy();
    expect(send.mock.calls[0][1]).toBe('personal-token');
    expect(feedbackOpen.value).toBe(false);
  });
});

describe('production build', () => {
  it('lets the new calls through the production allowlist', async () => {
    const { ALLOWED_CALLS } = await import('../src/api/impl.production');
    for (const c of ['getCoachNotes', 'addCoachNote', 'getCoachPins', 'changeCoachPin', 'sendFeedback', 'myFeedback', 'getStoreConfig', 'getConsentTemplate', 'getOpenSales', 'checkConsents', 'resolveConsent', 'simulateConsent', 'recordSale', 'getSales']) expect(ALLOWED_CALLS).toContain(c);
    expect(ALLOWED_CALLS).not.toContain('getCardsOnFile');
  });
});

describe('v1.14.16 Charge replies: Gabe approves by text (t372u)', () => {
  const s0 = { id: 's9', at: '2026-11-19T03:30:00Z', byLabel: 'Head Coach Gabe', studentName: 'Finn Rowan', item: 'One-day uniform rental', listCents: 1000, discountCents: 300, totalCents: 700, test: true, method: 'charge', paidKind: null, payerName: 'Andrea Mock', payerPhoneLast4: '0101' };
  it('a YES shows "waiting for Gabe", no They-said buttons, and TEST buttons that pretend his YES <code>', async () => {
    const { SalesConsentList } = await import('../src/ui/SalesConsentList');
    const waiting = { ...s0, billing: 'awaiting-owner-approval', consent: { status: 'yes', replyText: 'Yes!' }, ownerApproval: { status: 'waiting', code: 'K7QX', dryRun: true } };
    vi.spyOn(api, 'checkConsents').mockResolvedValue({ checked: 0, changed: [], quo: 'no_key', sales: [] } as never);
    const open = vi.spyOn(api, 'getOpenSales').mockResolvedValue([waiting] as never);
    const sim = vi.spyOn(api, 'simulateOwnerReply').mockResolvedValue({ ok: true, approved: ['s9'], held: [], sales: [{ ...waiting, billing: 'awaiting-spark-charge', ownerApproval: { status: 'approved', code: 'K7QX' } }] } as never);
    draw(h(SalesConsentList, {}));
    await settle();
    await settle();
    expect(host.textContent).toContain("Consented — waiting for Gabe's OK by text");
    expect(host.textContent).not.toContain('They said yes');
    expect(host.textContent).toContain('only his reply “YES + code” sends it to Spark Bot');
    open.mockResolvedValue([] as never);
    button(/pretend Gabe replied “YES K7QX”/).click();
    await settle();
    await settle();
    expect(sim.mock.calls[0][0]).toBe('YES K7QX');
    expect(host.textContent).toContain('Gabe approved — awaiting Spark charge');
  });
  it('held and charged states have their own badges; the production allowlist has the TEST simulator call', async () => {
    const { ConsentBadge } = await import('../src/ui/SalesConsentList');
    draw(h(ConsentBadge, { sale: { ...s0, billing: 'held-needs-person', consent: { status: 'yes' } } as never }));
    expect(host.textContent).toBe('Held — needs a person');
    draw(h(ConsentBadge, { sale: { ...s0, billing: 'charged', consent: { status: 'yes' } } as never }));
    expect(host.textContent).toBe('Charged · receipt texted');
    const { ALLOWED_CALLS } = await import('../src/api/impl.production');
    expect(ALLOWED_CALLS).toContain('simulateOwnerReply');
  });
});
