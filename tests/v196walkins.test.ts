/** @vitest-environment happy-dom */
// v1.9.6 Office › Added by hand: cards, history lines, suggestions; marks stay on the iPad; no Airtable writes.
import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import { h, render } from 'preact';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/api';
import { demoWalkIns } from '../src/api/mock/walkInFixtures';
import { buildWalkInCards, historyLine, requestDetailsFor } from '../src/domain/walkIns';
import { followupWalkIns, markWalkIn, openWalkIns, unmarkWalkIn, walkInCards, walkInMarks, walkInsData } from '../src/state/walkIns';
import { memberRequests, officeStatus, officeTab } from '../src/state/office';
import { elevation } from '../src/state/store';
import { OfficeWalkIns } from '../src/ui/WalkIns';
import { OfficeHome } from '../src/ui/OfficeHome';

const TODAY = '2026-11-18';

describe('v1.9.6 Added by hand (domain)', () => {
  it('one card per student per day, most urgent first, with the right suggestion', () => {
    const cards = buildWalkInCards(demoWalkIns(TODAY));
    expect(cards.map((c) => [c.name, c.suggestion.kind])).toEqual([
      ['Nalu Meadow', 'enroll'],
      ['Marlo Hale', 'trial'],
      ['Kai (sister of Lani)', 'no-student'],
      ['Mele Marsh', 'link'],
      ['Lani Moana', 'absent'],
      ['Ivo Pai', 'makeup'],
    ]);
    const twice = demoWalkIns(TODAY);
    twice.rows.push({ ...twice.rows[0], id: 'recDemoBpnjHXmRho', classId: 'recDemoUOjRyILfqd' });
    const c2 = buildWalkInCards(twice);
    expect(c2.length).toBe(6);
    expect(c2[0].rows.length).toBe(2);
    expect(c2[0].classLabel).toBe('Mon 3:10pm Mini Ninjas + Tue 4:15pm Kids Jiu-Jitsu');
  });

  it('history reads like the June example', () => {
    const [nalu] = buildWalkInCards(demoWalkIns(TODAY));
    expect(nalu.history).toBe('Booked drop-in Nov 4 – missed; booked trial Nov 11 – missed; showed up today.');
    expect(historyLine([], { date: '2026-11-16', rows: [{ present: false, absent: true } as never] }, TODAY)).toBe('No other visits or bookings in the last 90 days; marked absent Nov 16.');
  });

  it('link suggestion names the existing enrollment; nothing suggests creating a membership or billing', () => {
    const cards = buildWalkInCards(demoWalkIns(TODAY));
    const mele = cards.find((c) => c.name === 'Mele Marsh')!;
    expect(mele.suggestion.airtable).toEqual(['Current_Attendances › Mele Marsh, Nov 18 Tue 4:15pm Kids Jiu-Jitsu › enrollment_linked = Mele Marsh – Tue 4:15pm Kids Jiu-Jitsu (Enrolled!)']);
    const all = cards.flatMap((c) => c.suggestion.airtable).join('\n');
    expect(all).not.toMatch(/membership|billing|attendance_code|(?<!never )delete/i);
    expect(all).toMatch(/never delete the row/);
    expect(requestDetailsFor(cards[0])).toContain('Suggested: Needs an enrollment or a follow-up.');
  });
});

describe('v1.9.6 Added by hand (state + UI)', () => {
  beforeEach(() => {
    localStorage.clear();
    walkInMarks.value = {};
    memberRequests.value = [];
    walkInsData.value = demoWalkIns(TODAY);
    officeStatus.value = { enabled: true, admin: true, adminPinSet: true, walkIns: true, home: true };
    elevation.value = { role: 'admin', token: 'tok', expiresAt: Date.now() + 60_000 } as never;
  });

  it('marks stay on this iPad; Follow up adds ONE Request; undo works', () => {
    const [nalu] = walkInCards.value;
    markWalkIn(nalu, 'followup');
    markWalkIn(nalu, 'followup');
    expect(memberRequests.value.length).toBe(1);
    expect(memberRequests.value[0]).toMatchObject({ type: 'other', studentName: 'Nalu Meadow', studentId: 'recDemouDKkLQxqPf' });
    expect(followupWalkIns.value.map((c) => c.name)).toEqual(['Nalu Meadow']);
    expect(openWalkIns.value.length).toBe(5);
    expect(JSON.parse(localStorage.getItem('mima.v196.office.walkins')!)[nalu.key].status).toBe('followup');
    unmarkWalkIn(nalu.key);
    expect(openWalkIns.value.length).toBe(6);
  });

  it('renders cards with Reviewed / Follow up / Dismiss and makes no API write calls', async () => {
    const spy = vi.spyOn(api, 'getOfficeWalkIns');
    const writes = (['patchAttendance', 'hideAttendance', 'changeStudent', 'addWalkIn', 'officeAction', 'sendSms', 'reviewSend'] as const).map((k) => vi.spyOn(api, k as never));
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(OfficeWalkIns, {}), root);
    await Promise.resolve();
    expect(spy).not.toHaveBeenCalled(); // already loaded
    expect(root.textContent).toContain('Added by hand');
    expect(root.textContent).toContain('To review (6)');
    expect(root.textContent).toContain('Booked drop-in Nov 4 – missed; booked trial Nov 11 – missed; showed up today.');
    const btns = [...root.querySelectorAll('button')].map((b) => b.textContent);
    expect(btns.filter((t) => t === 'Reviewed').length).toBe(6);
    expect(btns.some((t) => /link|enroll|send|text/i.test(t ?? ''))).toBe(false);
    ([...root.querySelectorAll('button')].find((b) => b.textContent === 'Reviewed') as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 0));
    expect(root.textContent).toContain('To review (5)');
    for (const w of writes) expect(w).not.toHaveBeenCalled();
    render(null, root);
  });

  it('Today home shows the Added by hand card and opens the tab', async () => {
    const root = document.createElement('div');
    document.body.appendChild(root);
    render(h(OfficeHome, {}), root);
    await Promise.resolve();
    const card = root.querySelector('[aria-label="Added by hand"]')!;
    expect(card.textContent).toContain('6 to review');
    (card.querySelector('button') as HTMLButtonElement).click();
    expect(officeTab.value).toBe('walkins');
    render(null, root);
  });

  it('server flag is wired and the production build keeps it off unless MIMA_OFFICE_WALKINS=1', () => {
    const src = readFileSync('server/secure.mjs', 'utf8');
    expect(src).toContain('officeWalkIns: officeEnabled(env, profile) && officeWalkInsEnabled(env, profile)');
    expect(readFileSync('src/api/impl.production.ts', 'utf8')).toContain("'getOfficeWalkIns'");
  });
});

describe('v1.9.6 Added by hand (no Students record)', () => {
  it('says there is no history to check when no student is linked', () => {
    const kai = buildWalkInCards(demoWalkIns(TODAY)).find((c) => c.studentId === null)!;
    expect(kai.history).toBe('No Students record linked, so no history to check; showed up Nov 17.');
  });
});
