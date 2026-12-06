/** @vitest-environment node */
// Gabe 23 Nov 2026 (7:56 AM): "the comms with Owen's mom should be at the very top of the do today for prospects list
// as she was a recent trial who hasn't responded; so relevance scoring should put her at the top".
// Fixtures are made up; the shape mirrors the real record (trial named only in the Communication Notes, a logged text
// that never reached last_action_on, "Awaiting her reply").
import { describe, expect, it } from 'vitest';
import type { OfficeItem } from '../src/api/contract';
import { commNoteFacts, rankDoTodayList, scoreDoTodayItem } from '../src/domain/doToday';

const TODAY = '2026-11-23';
function item(over: Partial<OfficeItem> & Pick<OfficeItem, 'id' | 'name'>): OfficeItem {
  return {
    firstName: over.name.split(' ')[0], lastName: null, age: '8yrs', enrolled: false, types: ['active prospect'], prospect: true,
    warmth: 'As soon as possible', temp: null, leadSource: 'website_homepage_inquiry_form', inquiryDate: null, trialDate: null,
    trialing: false, actionNeeded: null, actionNeededBy: null, lastActionAt: null, lastActionOn: null, lastActionType: null,
    commNote: null, createdOn: '2026-11-11', interest: null, classes: [], gender: null, ...over,
  };
}

const recentTrialNoReply = item({
  id: 'recDemoYMiQJuwJNG', name: 'Kai Meadow', actionNeededBy: '2026-11-11',
  commNote: "11/11/26 1:42 PM HST: Texted Mom from the studio line about Kai's Mini Ninjas trial Mon 11/16 3:10 PM. Awaiting her reply.",
});
// Brand-new leads nobody has answered: they used to tie with (or beat) the recent trial.
const newLeads = [1, 2, 3, 4, 5].map((n) => item({ id: `recDemoYyAQbirjif${n}`, name: `New Lead ${n}`, actionNeededBy: `2026-11-1${n}`, createdOn: `2026-11-1${n}` }));

describe('commNoteFacts reads the dated notes', () => {
  it('finds the trial date, our last text and "awaiting her reply"', () => {
    expect(commNoteFacts(recentTrialNoReply, TODAY)).toEqual({ trialDate: '2026-11-16', lastOutgoingOn: '2026-11-11', lastIncomingOn: null, awaitingReply: true });
  });
  it('a later family reply clears "awaiting"', () => {
    const f = commNoteFacts({ commNote: '11/17/26 9:00 AM HST: Texted Mom after the trial.\n11/18/26 6:10 PM HST: Mom replied she wants Tuesdays.', actionNeeded: null }, TODAY);
    expect(f).toMatchObject({ lastOutgoingOn: '2026-11-17', lastIncomingOn: '2026-11-18', awaitingReply: false });
  });
  it('no notes, no facts', () => {
    expect(commNoteFacts({ commNote: null, actionNeeded: null }, TODAY)).toEqual({ trialDate: null, lastOutgoingOn: null, lastIncomingOn: null, awaitingReply: false });
  });
});

describe('a recent trial waiting on a reply ranks at the top', () => {
  it('beats brand-new unanswered leads (it used to tie at 70 and win only on the due date)', () => {
    const { dueNow } = rankDoTodayList([...newLeads, recentTrialNoReply], 'prospects', TODAY);
    expect(dueNow[0].item.id).toBe(recentTrialNoReply.id);
    expect(dueNow[0].score).toBeGreaterThan(dueNow[1].score + 20);
    expect(dueNow[0].whyLine).toMatch(/Recent trial \(7 days ago\).*No reply since our text/);
  });

  it('a logged text in the notes means it is not "New lead, not answered yet"', () => {
    const card = scoreDoTodayItem(recentTrialNoReply, 'prospects', TODAY);
    expect(card.allReasons.map((r) => r.label)).not.toContain('New lead, not answered yet');
    expect(card.allReasons.map((r) => r.label)).toContain('No follow-up since the trial');
  });

  it('weights how recent the trial was: this week > last week > older (not boosted)', () => {
    const at = (d: string) => scoreDoTodayItem({ ...recentTrialNoReply, trialDate: d }, 'prospects', TODAY).score;
    expect(at('2026-11-20')).toBeGreaterThan(at('2026-11-12'));
    expect(at('2026-11-12')).toBeGreaterThan(at('2026-11-01'));
    const old = scoreDoTodayItem({ ...recentTrialNoReply, trialDate: '2026-11-01' }, 'prospects', TODAY);
    expect(old.allReasons.some((r) => r.label.startsWith('Recent trial'))).toBe(false);
  });

  it('a family that replied after our last text is waiting on us and ranks above one that did not reply', () => {
    const replied = item({
      id: 'recDemoeiHHXNQCcD', name: 'Lani Marsh', trialDate: '2026-11-18', actionNeededBy: '2026-11-19',
      commNote: '11/19/26 10:00 AM HST: Texted Dad after the trial.\n11/20/26 4:00 PM HST: Dad replied asking about prices.',
    });
    const quiet = item({
      id: 'recDemoKcQukxLuVy', name: 'Noa Marsh', trialDate: '2026-11-18', actionNeededBy: '2026-11-19',
      commNote: '11/19/26 10:00 AM HST: Texted Dad after the trial.',
    });
    const r = scoreDoTodayItem(replied, 'prospects', TODAY);
    const q = scoreDoTodayItem(quiet, 'prospects', TODAY);
    expect(r.allReasons.map((x) => x.label)).toContain('Family replied 3 days ago: waiting on us');
    expect(q.allReasons.map((x) => x.label)).toContain('No reply since our text 4 days ago');
    expect(r.score).toBeGreaterThan(q.score);
    // Both followed up after the trial: no "No follow-up since the trial".
    expect(q.allReasons.map((x) => x.label)).not.toContain('No follow-up since the trial');
  });

  it('Quo reply events count as a family reply too', () => {
    const quiet = item({ id: 'recDemoaQfRIczOTq', name: 'Ika Mahoe', trialDate: '2026-11-18', commNote: '11/19/26 10:00 AM HST: Texted Mom.' });
    const card = scoreDoTodayItem(quiet, 'prospects', TODAY, {
      eventsByStudent: { [quiet.id]: [{ id: 'q1', kind: 'reply', date: '2026-11-21', summary: 'Sounds good', source: 'quo', direction: 'incoming' }] },
    });
    expect(card.allReasons.some((x) => x.label.startsWith('Family replied'))).toBe(true);
  });

  it('enrolled students and future trials are not boosted as recent trials', () => {
    expect(scoreDoTodayItem({ ...recentTrialNoReply, enrolled: true }, 'prospects', TODAY).allReasons.some((r) => r.label.startsWith('Recent trial'))).toBe(false);
    expect(scoreDoTodayItem({ ...recentTrialNoReply, trialDate: '2026-11-25' }, 'prospects', TODAY).allReasons.some((r) => r.label.startsWith('Recent trial ('))).toBe(false);
  });
});
