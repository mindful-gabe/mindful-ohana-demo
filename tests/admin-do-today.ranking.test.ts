/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { OfficeItem, OfficeNote } from '../src/api/contract';
import { demoOffice } from '../src/api/mock/officeFixtures';
import { addDays } from '../src/domain/dates';
import {
  DO_TODAY_DATE_CHIPS,
  DO_TODAY_EVENT_BADGE,
  DO_TODAY_SORT_OPTIONS,
  DO_TODAY_WEIGHTS,
  MAX_DO_TODAY_OPTIONS,
  ageDecayFor,
  buildDoTodayHistory,
  classifyDoTodayAudience,
  countDoTodayDue,
  isFormerProspect,
  rankDoTodayList,
  scoreDoTodayItem,
  sortDoTodayCards,
  type DoTodayEvent,
} from '../src/domain/doToday';

const TODAY = '2026-11-23';

function makeItem(over: Partial<OfficeItem> & Pick<OfficeItem, 'id' | 'name'>): OfficeItem {
  const parts = over.name.split(' ');
  return {
    firstName: parts[0] ?? null,
    lastName: parts.slice(1).join(' ') || null,
    age: '8yrs',
    enrolled: false,
    types: ['active prospect'],
    prospect: true,
    warmth: null,
    temp: null,
    leadSource: 'website-free-trial-booking',
    inquiryDate: null,
    trialDate: null,
    trialing: false,
    actionNeeded: null,
    actionNeededBy: null,
    lastActionAt: null,
    lastActionOn: null,
    lastActionType: null,
    commNote: null,
    createdOn: null,
    interest: null,
    classes: [],
    gender: null,
    ...over,
  };
}

describe('Do today pure ranking rules (Addendum A6)', () => {
  it('applies exact age decay multipliers and stale prompt across every band', () => {
    expect(ageDecayFor(0)).toEqual({ band: 'fresh', multiplier: 1, faded: false, isStale: false, prompt: null });
    expect(ageDecayFor(14)).toEqual({ band: 'fresh', multiplier: 1, faded: false, isStale: false, prompt: null });
    expect(ageDecayFor(15)).toEqual({ band: 'aging', multiplier: 0.5, faded: false, isStale: false, prompt: null });
    expect(ageDecayFor(60)).toEqual({ band: 'aging', multiplier: 0.5, faded: false, isStale: false, prompt: null });
    expect(ageDecayFor(61)).toEqual({
      band: 'old',
      multiplier: 0.25,
      faded: true,
      isStale: false,
      prompt: 'Old task: close or reschedule?',
    });
    expect(ageDecayFor(180)).toEqual({
      band: 'old',
      multiplier: 0.25,
      faded: true,
      isStale: false,
      prompt: 'Old task: close or reschedule?',
    });
    expect(ageDecayFor(181)).toEqual({
      band: 'stale',
      multiplier: 0.1,
      faded: true,
      isStale: true,
      prompt: 'Stale: close or reschedule?',
    });
  });

  it('scores every prospect event and task signal according to DO_TODAY_WEIGHTS', () => {
    // New lead unanswered (+40) + warmth 01 (+15) + due today (+15) = 70
    const newLead = scoreDoTodayItem(
      makeItem({
        id: 'p-new',
        name: 'Hana New',
        inquiryDate: TODAY,
        warmth: '01. Contact right away (very hot)',
      }),
      'prospects',
      TODAY,
    );
    expect(newLead.eventPoints).toBe(DO_TODAY_WEIGHTS.events.newLeadUnanswered);
    expect(newLead.taskPointsRaw).toBe(DO_TODAY_WEIGHTS.tasks.warmth['01'] + DO_TODAY_WEIGHTS.tasks.dueTodayOrOverdue);
    expect(newLead.score).toBe(70);
    expect(newLead.topReasons.length).toBeLessThanOrEqual(3);
    expect(newLead.whyLine).toContain('Why here:');
    expect(newLead.whyLine).toContain('New lead');

    // Trial tomorrow without reminder (+35) + trial booked (+20) + warmth 02 (+12) + due today (+15) = 82
    const trialTomorrow = scoreDoTodayItem(
      makeItem({
        id: 'p-trial',
        name: 'Otis Trial',
        trialDate: addDays(TODAY, 1),
        trialing: true,
        warmth: '02. follow up closely (booked a trial)',
      }),
      'prospects',
      TODAY,
    );
    expect(trialTomorrow.eventPoints).toBe(
      DO_TODAY_WEIGHTS.events.trialTomorrowNoReminder + DO_TODAY_WEIGHTS.events.recentBookingOrNoShow,
    );
    expect(trialTomorrow.score).toBe(82);

    // Purchase (+25) + Academy form (+25) + release signed (+10) + unanswered reply (+40) within 7d
    const richEvents: DoTodayEvent[] = [
      { id: 'e1', kind: 'reply', date: addDays(TODAY, -1), summary: 'Can we join Tuesday?', source: 'quo', direction: 'incoming', unanswered: true },
      { id: 'e2', kind: 'purchase', date: addDays(TODAY, -2), summary: 'Bought Mini Ninjas pass', source: 'square' },
      { id: 'e3', kind: 'academy-form', date: addDays(TODAY, -3), summary: 'Submitted registration', source: 'airtable' },
      { id: 'e4', kind: 'release-signed', date: addDays(TODAY, -4), summary: 'Signed waiver', source: 'airtable' },
    ];
    const hotEventsCard = scoreDoTodayItem(
      makeItem({
        id: 'p-events',
        name: 'Kai Events',
        lastActionOn: addDays(TODAY, -5),
        actionNeededBy: TODAY,
        warmth: '06. Follow up as scheduled',
      }),
      'prospects',
      TODAY,
      { eventsByStudent: { 'p-events': richEvents } },
    );
    expect(hotEventsCard.eventPoints).toBe(40 + 25 + 25 + 10);
    expect(hotEventsCard.topReasons).toHaveLength(3);

    // Events older than 7 days no longer award event points
    const oldEventCard = scoreDoTodayItem(
      makeItem({
        id: 'p-old-ev',
        name: 'Mila OldEvent',
        lastActionOn: addDays(TODAY, -10),
        actionNeededBy: TODAY,
        warmth: '06. Follow up as scheduled',
      }),
      'prospects',
      TODAY,
      {
        eventsByStudent: {
          'p-old-ev': [{ id: 'old1', kind: 'purchase', date: addDays(TODAY, -10), summary: 'Old purchase', source: 'square' }],
        },
      },
    );
    expect(oldEventCard.eventPoints).toBe(0);

    // 4-week cadence steps decay in weight: week 1 (+20) > week 2 (+15) > week 3 (+10) > week 4 (+5)
    const trialStart = addDays(TODAY, -28);
    const stepScores = [1, 2, 3, 4].map((step) => {
      const due = addDays(trialStart, (step - 1) * 7 + 1);
      return scoreDoTodayItem(
        makeItem({
          id: `p-w${step}`,
          name: `Step ${step}`,
          trialDate: trialStart,
          lastActionOn: addDays(due, -7),
          actionNeededBy: due,
          warmth: '06. Follow up as scheduled',
        }),
        'prospects',
        due,
      );
    });
    expect(stepScores.map((c) => c.cadence.step)).toEqual([1, 2, 3, 4]);
    expect(stepScores[0].taskPointsRaw).toBeGreaterThan(stepScores[1].taskPointsRaw);
    expect(stepScores[1].taskPointsRaw).toBeGreaterThan(stepScores[2].taskPointsRaw);
    expect(stepScores[2].taskPointsRaw).toBeGreaterThan(stepScores[3].taskPointsRaw);
  });

  it('scores member-only signals (card link, missed 2+ / <50%, pause/last day soon)', () => {
    const cardMember = scoreDoTodayItem(
      makeItem({
        id: 'm-card',
        name: 'Noelani Brooks',
        enrolled: true,
        prospect: false,
        types: ['active student'],
        actionNeeded: 'Card declined on the 15th. Send Spark card update link.',
        actionNeededBy: addDays(TODAY, -2),
        classes: ['Wed 5pm Samurai Squad'],
      }),
      'members',
      TODAY,
    );
    expect(cardMember.isCardLinkTask).toBe(true);
    expect(cardMember.taskPointsRaw).toBe(
      DO_TODAY_WEIGHTS.tasks.memberCardIssue + DO_TODAY_WEIGHTS.tasks.dueTodayOrOverdue,
    );
    expect(cardMember.score).toBe(35);
    expect(cardMember.suggestedReply).toContain('card update link');

    const attendanceMember = scoreDoTodayItem(
      makeItem({
        id: 'm-att',
        name: 'Sky Delacruz',
        enrolled: true,
        prospect: false,
        types: ['active student'],
        actionNeeded: 'Pause for December family trip',
        actionNeededBy: TODAY,
      }),
      'members',
      TODAY,
      { memberSignalsByStudent: { 'm-att': { missedTwoPlus: true, attendancePercent: 42 } } },
    );
    expect(attendanceMember.taskPointsRaw).toBe(
      DO_TODAY_WEIGHTS.tasks.memberMissedOrLowRate +
        DO_TODAY_WEIGHTS.tasks.memberPauseOrLastDaySoon +
        DO_TODAY_WEIGHTS.tasks.dueTodayOrOverdue,
    );
    expect(attendanceMember.score).toBe(40);
  });

  it('sinks stale tasks via decay, but a fresh reply lifts a stale task back up', () => {
    const staleTask = makeItem({
      id: 'p-stale',
      name: 'Stale Student',
      inquiryDate: addDays(TODAY, -230),
      lastActionOn: addDays(TODAY, -210),
      actionNeededBy: addDays(TODAY, -200),
      warmth: '01. Contact right away (very hot)',
    });
    const freshTask = makeItem({
      id: 'p-fresh',
      name: 'Fresh Student',
      inquiryDate: addDays(TODAY, -10),
      lastActionOn: addDays(TODAY, -7),
      actionNeededBy: addDays(TODAY, -2),
      warmth: '03. Follow up in one week (very warm)',
    });

    const withoutReply = rankDoTodayList([staleTask, freshTask], 'prospects', TODAY);
    // CALAHR E: 200 days overdue is not "Due now"; it waits under Old & stale and is not counted.
    expect(withoutReply.dueNow.map((c) => c.item.id)).toEqual(['p-fresh']);
    expect(withoutReply.stale.map((c) => c.item.id)).toEqual(['p-stale']);
    const staleScored = withoutReply.stale[0];
    expect(staleScored.isStale).toBe(true);
    expect(staleScored.faded).toBe(true);
    expect(staleScored.decayMultiplier).toBe(0.1);
    expect(staleScored.stalePrompt).toBe('Stale: close or reschedule?');

    // Now the stale student's family replies today (+40 un-decayed event points) -> back in Due now, at #1!
    const withFreshReply = rankDoTodayList([staleTask, freshTask], 'prospects', TODAY, {
      extras: {
        eventsByStudent: {
          'p-stale': [
            { id: 'r1', kind: 'reply', date: TODAY, summary: 'Hi! Ready to start now', source: 'quo', direction: 'incoming', unanswered: true },
          ],
        },
      },
    });
    expect(withFreshReply.dueNow.map((c) => c.item.id)).toEqual(['p-stale', 'p-fresh']);
    expect(withFreshReply.dueNow[0].score).toBeGreaterThan(withFreshReply.dueNow[1].score);
    expect(withFreshReply.dueNow[0].topReasons[0].label).toContain('Replied');
  });

  it('breaks relevance ties by earlier due date and supports due-asc / due-desc sort toggles', () => {
    const earlier = scoreDoTodayItem(
      makeItem({ id: 'm1', name: 'Beta Member', enrolled: true, prospect: false, types: ['active student'], actionNeeded: 'Check in', actionNeededBy: addDays(TODAY, -5) }),
      'members',
      TODAY,
    );
    const later = scoreDoTodayItem(
      makeItem({ id: 'm2', name: 'Alpha Member', enrolled: true, prospect: false, types: ['active student'], actionNeeded: 'Check in', actionNeededBy: addDays(TODAY, -1) }),
      'members',
      TODAY,
    );
    const cardUrgent = scoreDoTodayItem(
      makeItem({ id: 'm3', name: 'Card Member', enrolled: true, prospect: false, types: ['active student'], actionNeeded: 'Card declined', actionNeededBy: TODAY }),
      'members',
      TODAY,
    );

    // Relevance: highest score first (m3), then tie between m1 & m2 goes to earlier due date (m1)
    expect(sortDoTodayCards([later, earlier, cardUrgent], 'relevance').map((c) => c.item.id)).toEqual(['m3', 'm1', 'm2']);
    // Due date ascending (oldest / earliest due first): m1 (-5d), m2 (-1d), m3 (today)
    expect(sortDoTodayCards([later, earlier, cardUrgent], 'due-asc').map((c) => c.item.id)).toEqual(['m1', 'm2', 'm3']);
    // Due date descending (newest / latest due first): m3 (today), m2 (-1d), m1 (-5d)
    expect(sortDoTodayCards([later, earlier, cardUrgent], 'due-desc').map((c) => c.item.id)).toEqual(['m3', 'm2', 'm1']);
  });

  it('hides former, inactive, never-contact, and test-record prospects and cleanly splits Prospects vs Members', () => {
    const formerWarmth = makeItem({ id: 'x1', name: 'Former Warmth', warmth: 'former prospect - no need to follow up', actionNeededBy: TODAY });
    const inactiveType = makeItem({ id: 'x2', name: 'Inactive Type', types: ['inactive prospect - (no need to contact)'], prospect: false, actionNeededBy: TODAY });
    const neverContact = makeItem({ id: 'x3', name: 'Never Contact', types: ['NEVER CONTACT', 'active prospect'], actionNeededBy: TODAY });
    const testRecord = makeItem({ id: 'x4', name: 'Test Rec', warmth: 'active or former student or test record', actionNeededBy: TODAY });
    const activeProspect = makeItem({ id: 'p1', name: 'Active Prospect', inquiryDate: TODAY });
    const activeMember = makeItem({ id: 'm1', name: 'Active Member', enrolled: true, prospect: false, types: ['active student'], actionNeeded: 'Check in', actionNeededBy: TODAY });

    expect(isFormerProspect(formerWarmth)).toBe(true);
    expect(isFormerProspect(inactiveType)).toBe(true);
    expect(isFormerProspect(neverContact)).toBe(true);
    expect(isFormerProspect(testRecord)).toBe(true);
    expect(classifyDoTodayAudience(formerWarmth)).toBeNull();
    expect(classifyDoTodayAudience(inactiveType)).toBeNull();
    expect(classifyDoTodayAudience(neverContact)).toBeNull();
    expect(classifyDoTodayAudience(testRecord)).toBeNull();
    expect(classifyDoTodayAudience(activeProspect)).toBe('prospects');
    expect(classifyDoTodayAudience(activeMember)).toBe('members');

    const all = [formerWarmth, inactiveType, neverContact, testRecord, activeProspect, activeMember];
    const prospects = rankDoTodayList(all, 'prospects', TODAY);
    const members = rankDoTodayList(all, 'members', TODAY);
    expect(prospects.dueNow.map((c) => c.item.id)).toEqual(['p1']);
    expect(members.dueNow.map((c) => c.item.id)).toEqual(['m1']);
  });

  it('moves Coming up items into Due now automatically when their due date arrives', () => {
    const futureMember = makeItem({
      id: 'm-future',
      name: 'Future Checkin',
      enrolled: true,
      prospect: false,
      types: ['active student'],
      actionNeeded: 'First month check-in',
      actionNeededBy: addDays(TODAY, 3),
    });

    const todayView = rankDoTodayList([futureMember], 'members', TODAY);
    expect(todayView.dueNow).toHaveLength(0);
    expect(todayView.comingUp.map((c) => c.item.id)).toEqual(['m-future']);

    const threeDaysLater = rankDoTodayList([futureMember], 'members', addDays(TODAY, 3));
    expect(threeDaysLater.dueNow.map((c) => c.item.id)).toEqual(['m-future']);
    expect(threeDaysLater.comingUp).toHaveLength(0);
  });

  it('builds newest-first conversation history with inline event badges and Notes_To_Renee', () => {
    const notes: OfficeNote[] = [
      { id: 'n1', title: 'Ella Kauwila', regarding: 'Ella Kauwila', byGabe: 'Great energy in class', byRenee: null, status: 'Open', open: true, modifiedOn: addDays(TODAY, -1) },
    ];
    const item = makeItem({
      id: 'p-hist',
      name: 'Ella Kauwila',
      inquiryDate: addDays(TODAY, -12),
      trialDate: addDays(TODAY, -7),
      lastActionOn: addDays(TODAY, -6),
      lastActionType: 'Sent SMS text message',
      commNote: '2026-11-18 Mom asked about Tuesday 4pm availability',
    });
    const external: DoTodayEvent[] = [
      { id: 'ev-buy', kind: 'purchase', date: TODAY, summary: 'Online gi purchase', source: 'square' },
    ];
    const history = buildDoTodayHistory(item, TODAY, { events: external, notes });
    expect(history[0].kind).toBe('purchase');
    expect(DO_TODAY_EVENT_BADGE[history[0].kind].icon).toBe('🛒');
    expect(history.some((e) => e.source === 'notes-to-renee' && e.summary.includes('Great energy'))).toBe(true);
    // Verify strictly descending date order
    for (let i = 1; i < history.length; i++) {
      expect(history[i - 1].date >= history[i].date).toBe(true);
    }
  });

  it('enforces max 7 options on sort choices and date chips and counts demoOffice fixtures cleanly', () => {
    expect(DO_TODAY_SORT_OPTIONS.length).toBeLessThanOrEqual(MAX_DO_TODAY_OPTIONS);
    expect(DO_TODAY_DATE_CHIPS.length).toBeLessThanOrEqual(MAX_DO_TODAY_OPTIONS);

    const demo = demoOffice(TODAY);
    const counts = countDoTodayDue(demo);
    expect(counts.prospects).toBeGreaterThan(0);
    expect(counts.members).toBeGreaterThan(0);
    // Former prospect in demoOffice must be excluded from prospects list
    const prospectIds = rankDoTodayList(demo.items, 'prospects', TODAY).all.map((c) => c.item.id);
    expect(prospectIds).not.toContain('recDemoZZBwcMHefg');
  });
});
