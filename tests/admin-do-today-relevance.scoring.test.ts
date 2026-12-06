/** @vitest-environment node */
import { describe, expect, it } from 'vitest';
import type { OfficeItem } from '../src/api/contract';
import { addDays } from '../src/domain/dates';
import type { DoTodayEvent } from '../src/domain/doToday';
import {
  DO_TODAY_RELMILOCE_SORT_OPTIONS,
  DO_TODAY_RELMILOCE_WEIGHTS,
  classifyActionTextKind,
  isDueNowRelevanceCard,
  overdueChipLabel,
  rankDoTodayRelevanceList,
  relevanceAgeDecayFor,
  scoreDoTodayRelevanceItem,
  sortDoTodayRelevanceCards,
  type DoTodayRelevanceWeights,
} from '../src/domain/doTodayRelevance';

const TODAY = '2026-11-27';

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

function makeMember(over: Partial<OfficeItem> & Pick<OfficeItem, 'id' | 'name'>): OfficeItem {
  return makeItem({
    enrolled: true,
    prospect: false,
    types: ['active student'],
    classes: ['#05_Tue_4pm - Enrolled!'],
    ...over,
  });
}

describe('Do today relevance v1: single config, signals, decay, fresh-action lift, Coming up', () => {
  it('exposes all weights in ONE config object and enforces 2 sort options (<= 7)', () => {
    expect(DO_TODAY_RELMILOCE_WEIGHTS.decay.freshMultiplier).toBe(1);
    expect(DO_TODAY_RELMILOCE_WEIGHTS.decay.agingMultiplier).toBe(0.5);
    expect(DO_TODAY_RELMILOCE_WEIGHTS.decay.oldMultiplier).toBe(0.25);
    expect(DO_TODAY_RELMILOCE_WEIGHTS.decay.staleMultiplier).toBe(0.1);
    expect(DO_TODAY_RELMILOCE_WEIGHTS.maxWhyChips).toBe(3);
    expect(DO_TODAY_RELMILOCE_SORT_OPTIONS.map((o) => o.label)).toEqual(['Most relevant', 'Due date']);
    expect(DO_TODAY_RELMILOCE_SORT_OPTIONS.length).toBeLessThanOrEqual(7);
  });

  it('applies 4-band overdue age decay accurately at every boundary', () => {
    expect(relevanceAgeDecayFor(0)).toEqual({ band: 'fresh', multiplier: 1, faded: false, isStale: false, prompt: null });
    expect(relevanceAgeDecayFor(14)).toEqual({ band: 'fresh', multiplier: 1, faded: false, isStale: false, prompt: null });
    expect(relevanceAgeDecayFor(15)).toEqual({ band: 'aging', multiplier: 0.5, faded: false, isStale: false, prompt: null });
    expect(relevanceAgeDecayFor(60)).toEqual({ band: 'aging', multiplier: 0.5, faded: false, isStale: false, prompt: null });
    expect(relevanceAgeDecayFor(61)).toEqual({
      band: 'old',
      multiplier: 0.25,
      faded: true,
      isStale: false,
      prompt: 'Old task: close or reschedule?',
    });
    expect(relevanceAgeDecayFor(180)).toEqual({
      band: 'old',
      multiplier: 0.25,
      faded: true,
      isStale: false,
      prompt: 'Old task: close or reschedule?',
    });
    expect(relevanceAgeDecayFor(181)).toEqual({
      band: 'stale',
      multiplier: 0.1,
      faded: true,
      isStale: true,
      prompt: 'Stale: close or reschedule?',
    });

    // Verify monotonic score decay across the 4 bands for identical member tasks
    const [fresh, aging, old, stale] = [12, 30, 90, 200].map((days) =>
      scoreDoTodayRelevanceItem(
        makeMember({
          id: `m-decay-${days}`,
          name: `Example Decay ${days}`,
          actionNeeded: 'Check in with guardian',
          actionNeededBy: addDays(TODAY, -days),
          lastActionOn: addDays(TODAY, -days - 5),
        }),
        'members',
        TODAY,
      ),
    );
    expect(fresh.ageBand).toBe('fresh');
    expect(aging.ageBand).toBe('aging');
    expect(old.ageBand).toBe('old');
    expect(stale.ageBand).toBe('stale');
    expect(fresh.score).toBe(20);
    expect(aging.score).toBe(10);
    expect(old.score).toBe(5);
    expect(stale.score).toBe(2);
    expect(fresh.whyChips.map((c) => c.label)).toContain('Overdue 12 days');
    expect(overdueChipLabel(1)).toBe('Overdue 1 day');
    expect(overdueChipLabel(12)).toBe('Overdue 12 days');
    expect(overdueChipLabel(90)).toBe('Overdue 3 mo');
    expect(overdueChipLabel(400)).toBe('Overdue 1+ yr');
  });

  it('scores a fixture for every action text kind (card/billing, aid, pause/change, trial/enroll, continue, blank, general)', () => {
    const W = DO_TODAY_RELMILOCE_WEIGHTS;

    const cardItem = makeMember({
      id: 'm-card',
      name: 'Example Card',
      actionNeeded: 'Card declined — send Spark card update link',
      actionNeededBy: TODAY,
    });
    const aidItem = makeMember({
      id: 'm-aid',
      name: 'Example Aid',
      actionNeeded: 'Aid form filled, confirm class days',
      actionNeededBy: TODAY,
    });
    const pauseItem = makeMember({
      id: 'm-pause',
      name: 'Example Pause',
      actionNeeded: 'Confirm December trip pause dates',
      actionNeededBy: TODAY,
    });
    const enrollItem = makeMember({
      id: 'm-enroll',
      name: 'Example Enroll',
      actionNeeded: 'Finish enrollment for Tuesday 4pm',
      actionNeededBy: TODAY,
    });
    const blankItem = makeMember({
      id: 'm-blank',
      name: 'Example Blank',
      actionNeeded: '   ',
      actionNeededBy: addDays(TODAY, -12),
    });
    const continueItem = makeMember({
      id: 'm-continue',
      name: 'Example Continue',
      actionNeeded: 'Will they continue after summer?',
      actionNeededBy: TODAY,
    });
    const generalItem = makeMember({
      id: 'm-general',
      name: 'Example General',
      actionNeeded: 'Quick hello after belt test',
      actionNeededBy: TODAY,
    });

    const scored = [cardItem, aidItem, pauseItem, enrollItem, blankItem, continueItem, generalItem].map((item) =>
      scoreDoTodayRelevanceItem(item, 'members', TODAY),
    );

    expect(classifyActionTextKind(cardItem, 'members')).toBe('card-billing');
    expect(classifyActionTextKind(aidItem, 'members')).toBe('aid-form');
    expect(classifyActionTextKind(pauseItem, 'members')).toBe('pause-change');
    expect(classifyActionTextKind(enrollItem, 'members')).toBe('trial-enroll');
    expect(classifyActionTextKind(blankItem, 'members')).toBe('missing');
    expect(classifyActionTextKind(continueItem, 'members')).toBe('continue-checkin');
    expect(classifyActionTextKind(generalItem, 'members')).toBe('general');

    expect(scored[0].score).toBe(W.actionKinds['card-billing'] + W.due.dueToday);
    expect(scored[0].whyChips.map((c) => c.label)).toContain('Card link needed');

    expect(scored[1].score).toBe(W.actionKinds['aid-form'] + W.due.dueToday);
    expect(scored[1].whyChips.map((c) => c.label)).toContain('Aid form follow-up');

    expect(scored[2].score).toBe(W.actionKinds['pause-change'] + W.due.dueToday);
    expect(scored[2].whyChips.map((c) => c.label)).toContain('Pause / change soon');

    expect(scored[3].score).toBe(W.actionKinds['trial-enroll'] + W.due.dueToday);
    expect(scored[3].whyChips.map((c) => c.label)).toContain('Enroll / trial step');

    expect(scored[4].score).toBe(W.actionKinds.missing + W.due.overdueBase + W.due.overdueBonusCap);
    expect(scored[4].whyChips.map((c) => c.label)).toEqual(['Overdue 12 days', 'No action text']);
    expect(scored[4].hasBlankAction).toBe(true);

    expect(scored[5].score).toBe(W.actionKinds['continue-checkin'] + W.due.dueToday);
    expect(scored[5].whyChips.map((c) => c.label)).toContain('Continue check-in');

    expect(scored[6].score).toBe(W.due.dueToday);
    expect(scored[6].whyChips.map((c) => c.label)).toEqual(['Due today']);
  });

  it('scores member attendance % signals (missed 2+, <50%, 50-69%, and >=70% unaffected)', () => {
    const W = DO_TODAY_RELMILOCE_WEIGHTS;
    const base = makeMember({
      id: 'm-att',
      name: 'Example Attendance',
      actionNeeded: 'Check in',
      actionNeededBy: TODAY,
    });

    const missed2 = scoreDoTodayRelevanceItem(base, 'members', TODAY, {
      memberSignalsByStudent: { 'm-att': { missedTwoPlus: true, attendancePercent: 30 } },
    });
    const lowAtt = scoreDoTodayRelevanceItem(base, 'members', TODAY, {
      memberSignalsByStudent: { 'm-att': { attendancePercent: 42 } },
    });
    const dipAtt = scoreDoTodayRelevanceItem(base, 'members', TODAY, {
      memberSignalsByStudent: { 'm-att': { attendancePercent: 60 } },
    });
    const highAtt = scoreDoTodayRelevanceItem(base, 'members', TODAY, {
      memberSignalsByStudent: { 'm-att': { attendancePercent: 88 } },
    });

    expect(missed2.score).toBe(W.attendance.missedTwoPlus + W.due.dueToday);
    expect(missed2.whyChips.map((c) => c.label)).toContain('Missed 2+ classes');

    expect(lowAtt.score).toBe(W.attendance.lowAttendance + W.due.dueToday);
    expect(lowAtt.whyChips.map((c) => c.label)).toContain('Attendance 42%');

    expect(dipAtt.score).toBe(W.attendance.dipAttendance + W.due.dueToday);
    expect(dipAtt.whyChips.map((c) => c.label)).toContain('Attendance 60%');

    expect(highAtt.score).toBe(W.due.dueToday);
    expect(missed2.score).toBeGreaterThan(lowAtt.score);
    expect(lowAtt.score).toBeGreaterThan(dipAtt.score);
    expect(dipAtt.score).toBeGreaterThan(highAtt.score);
  });

  it('scores every prospect stage, trial window, warmth, cadence step, and external event signal', () => {
    const W = DO_TODAY_RELMILOCE_WEIGHTS;

    // 1. Brand-new unanswered lead
    const newLead = scoreDoTodayRelevanceItem(
      makeItem({ id: 'p-new', name: 'Example NewLead', inquiryDate: TODAY, warmth: '01. Contact right away' }),
      'prospects',
      TODAY,
    );
    expect(newLead.eventPoints).toBe(W.events.newLeadUnanswered);
    expect(newLead.whyChips.map((c) => c.label)).toContain('New lead');
    expect(newLead.whyChips.map((c) => c.label)).toContain('Warmth 01 (hot)');

    // 2. Trial tomorrow (no reminder today)
    const trialTomorrow = scoreDoTodayRelevanceItem(
      makeItem({ id: 'p-tmrw', name: 'Example TrialTomorrow', trialDate: addDays(TODAY, 1), trialing: true, warmth: '02. Booked a trial' }),
      'prospects',
      TODAY,
    );
    expect(trialTomorrow.whyChips.map((c) => c.label)).toContain('Trial tomorrow');
    expect(trialTomorrow.eventPoints).toBe(W.events.trialTomorrowNoReminder + W.events.recentBookingOrNoShow);

    // 3. Trial this week vs Trial last week
    const trialThisWeek = scoreDoTodayRelevanceItem(
      makeItem({
        id: 'p-tw',
        name: 'Example TrialThisWeek',
        trialDate: addDays(TODAY, -3),
        actionNeededBy: addDays(TODAY, -2),
        commNote: '11/24/26 2:00 PM HST: Texted parent after trial. Awaiting her reply.',
      }),
      'prospects',
      TODAY,
    );
    const trialLastWeek = scoreDoTodayRelevanceItem(
      makeItem({
        id: 'p-lw',
        name: 'Example TrialLastWeek',
        trialDate: addDays(TODAY, -10),
        actionNeededBy: addDays(TODAY, -8),
        commNote: '11/17/26 2:00 PM HST: Texted parent after trial.',
      }),
      'prospects',
      TODAY,
    );
    expect(trialThisWeek.whyChips.map((c) => c.label)).toContain('Trial this week');
    expect(trialLastWeek.whyChips.map((c) => c.label)).toContain('Trial last week');
    expect(trialThisWeek.score).toBeGreaterThan(trialLastWeek.score);

    // 4. Trial family replied beats awaiting reply
    const trialReplied = scoreDoTodayRelevanceItem(
      makeItem({
        id: 'p-rep',
        name: 'Example TrialReplied',
        trialDate: addDays(TODAY, -5),
        actionNeededBy: addDays(TODAY, -4),
        commNote: '11/23/26 10:00 AM HST: Texted parent.\n11/25/26 4:00 PM HST: Parent replied wants Tuesday 4pm.',
      }),
      'prospects',
      TODAY,
    );
    expect(trialReplied.whyChips.map((c) => c.label)).toContain('Family replied');
    expect(trialReplied.score).toBeGreaterThan(trialThisWeek.score);

    // 5. External events: reply, purchase, academy form, release signed, no-show (and 7-day expiry)
    const events: DoTodayEvent[] = [
      { id: 'e1', kind: 'reply', date: addDays(TODAY, -1), summary: 'Ready to join', source: 'quo', direction: 'incoming', unanswered: true },
      { id: 'e2', kind: 'purchase', date: addDays(TODAY, -2), summary: 'Online pass', source: 'square' },
      { id: 'e3', kind: 'academy-form', date: addDays(TODAY, -3), summary: 'Form submitted', source: 'airtable' },
      { id: 'e4', kind: 'no-show', date: addDays(TODAY, -4), summary: 'Missed trial', source: 'booking' },
      { id: 'e5', kind: 'release-signed', date: addDays(TODAY, -5), summary: 'Waiver signed', source: 'airtable' },
    ];
    const eventRich = scoreDoTodayRelevanceItem(
      makeItem({ id: 'p-ev', name: 'Example Events', lastActionOn: addDays(TODAY, -9), actionNeededBy: TODAY, warmth: '06. As scheduled' }),
      'prospects',
      TODAY,
      { eventsByStudent: { 'p-ev': events } },
    );
    expect(eventRich.eventPoints).toBe(
      W.events.unansweredReply + W.events.onlinePurchase + W.events.academyRegistration + W.events.recentBookingOrNoShow + W.events.releaseSigned,
    );
    expect(eventRich.whyChips).toHaveLength(3); // capped at 3

    const expiredEvents = scoreDoTodayRelevanceItem(
      makeItem({ id: 'p-old-ev', name: 'Example ExpiredEvent', lastActionOn: addDays(TODAY, -12), actionNeededBy: TODAY, warmth: '06. As scheduled' }),
      'prospects',
      TODAY,
      { eventsByStudent: { 'p-old-ev': [{ id: 'old1', kind: 'purchase', date: addDays(TODAY, -10), summary: 'Old', source: 'square' }] } },
    );
    expect(expiredEvents.eventPoints).toBe(0);

    // 6. 4-week cadence step ordering
    const trialStart = addDays(TODAY, -28);
    const steps = [1, 2, 3, 4].map((step) => {
      const due = addDays(trialStart, (step - 1) * 7 + 1);
      return scoreDoTodayRelevanceItem(
        makeItem({
          id: `p-step-${step}`,
          name: `Example Step ${step}`,
          trialDate: trialStart,
          lastActionOn: addDays(due, -9),
          actionNeededBy: due,
          warmth: '06. As scheduled',
        }),
        'prospects',
        due,
      );
    });
    expect(steps.map((s) => s.cadence.step)).toEqual([1, 2, 3, 4]);
    expect(steps[0].taskPointsRaw).toBeGreaterThan(steps[1].taskPointsRaw);
    expect(steps[1].taskPointsRaw).toBeGreaterThan(steps[2].taskPointsRaw);
    expect(steps[2].taskPointsRaw).toBeGreaterThan(steps[3].taskPointsRaw);
  });

  it('lifts a stale task back into Due now when a fresh action is logged (lastActionOn or dated note)', () => {
    const quietStale = makeMember({
      id: 'm-stale-quiet',
      name: 'Example Quiet Stale',
      actionNeeded: 'Will they continue?',
      actionNeededBy: addDays(TODAY, -200),
      lastActionOn: addDays(TODAY, -190),
    });
    const routineFresh = makeMember({
      id: 'm-routine-fresh',
      name: 'Example Routine Fresh',
      actionNeeded: 'Quick hello',
      actionNeededBy: TODAY,
      lastActionOn: addDays(TODAY, -20),
    });

    // Without a fresh action, the 200-day stale task sits in Old & stale
    const before = rankDoTodayRelevanceList([quietStale, routineFresh], 'members', TODAY);
    expect(before.dueNow.map((c) => c.item.id)).toEqual(['m-routine-fresh']);
    expect(before.stale.map((c) => c.item.id)).toEqual(['m-stale-quiet']);
    expect(before.stale[0].isStale).toBe(true);
    expect(before.stale[0].hasLiveLift).toBe(false);

    // With a fresh action (lastActionOn 2 days ago), the stale task lifts into Due now ABOVE routineFresh
    const liftedByLastAction: OfficeItem = {
      ...quietStale,
      id: 'm-stale-lifted',
      name: 'Example Lifted Stale',
      lastActionOn: addDays(TODAY, -2),
      lastActionType: 'Sent SMS text message',
    };
    const after = rankDoTodayRelevanceList([liftedByLastAction, routineFresh, quietStale], 'members', TODAY);
    expect(after.dueNow.map((c) => c.item.id)).toEqual(['m-stale-lifted', 'm-routine-fresh']);
    expect(after.stale.map((c) => c.item.id)).toEqual(['m-stale-quiet']);
    expect(after.dueNow[0].hasLiveLift).toBe(true);
    expect(after.dueNow[0].recencyPoints).toBe(DO_TODAY_RELMILOCE_WEIGHTS.recency.freshActionOnStale);
    expect(after.dueNow[0].score).toBeGreaterThan(after.dueNow[1].score);
    expect(after.dueNow[0].whyChips[0].label).toBe('Fresh action 2 days ago');
    expect(after.dueNow[0].whyChips[0].kind).toBe('recency');
    expect(isDueNowRelevanceCard(after.dueNow[0])).toBe(true);

    // Also lifts when a fresh action is recorded via a dated Communication Note on a stale prospect
    const staleProspectWithNote = makeItem({
      id: 'p-stale-note',
      name: 'Example Stale Note',
      actionNeeded: 'Follow up',
      actionNeededBy: addDays(TODAY, -120),
      lastActionOn: addDays(TODAY, -130),
      commNote: '11/26/26 3:00 PM HST: Called guardian and left voicemail about December spot.',
    });
    const prospectRank = rankDoTodayRelevanceList([staleProspectWithNote], 'prospects', TODAY);
    expect(prospectRank.dueNow.map((c) => c.item.id)).toEqual(['p-stale-note']);
    expect(prospectRank.dueNow[0].whyChips[0].label).toBe('Fresh action yesterday');
  });

  it('moves Coming up items into Do today automatically on their date and always emits 1-3 why chips', () => {
    const scheduledDate = addDays(TODAY, 3);
    const futureMember = makeMember({
      id: 'm-coming',
      name: 'Example Coming Up',
      actionNeeded: 'First month check-in',
      actionNeededBy: scheduledDate,
    });

    const day0 = rankDoTodayRelevanceList([futureMember], 'members', TODAY);
    expect(day0.dueNow).toHaveLength(0);
    expect(day0.comingUp.map((c) => c.item.id)).toEqual(['m-coming']);
    expect(day0.comingUp[0].whyChips.length).toBeGreaterThanOrEqual(1);
    expect(day0.comingUp[0].whyChips.length).toBeLessThanOrEqual(3);
    expect(day0.comingUp[0].whyChips[0].label).toContain('Scheduled');

    // Day before: still in Coming up
    const dayBefore = rankDoTodayRelevanceList([futureMember], 'members', addDays(scheduledDate, -1));
    expect(dayBefore.dueNow).toHaveLength(0);
    expect(dayBefore.comingUp.map((c) => c.item.id)).toEqual(['m-coming']);

    // On its date: automatically moves into Due now!
    const onDate = rankDoTodayRelevanceList([futureMember], 'members', scheduledDate);
    expect(onDate.dueNow.map((c) => c.item.id)).toEqual(['m-coming']);
    expect(onDate.comingUp).toHaveLength(0);
    expect(onDate.dueNow[0].whyChips.map((c) => c.label)).toContain('Due today');
  });

  it('sorts by Most relevant (tie -> earlier due date) and Due date, and supports custom weights config', () => {
    const overdueGeneral = scoreDoTodayRelevanceItem(
      makeMember({ id: 'm1', name: 'Example Beta', actionNeeded: 'Check in', actionNeededBy: addDays(TODAY, -10) }),
      'members',
      TODAY,
    );
    const dueTodayCard = scoreDoTodayRelevanceItem(
      makeMember({ id: 'm2', name: 'Example Alpha', actionNeeded: 'Card declined', actionNeededBy: TODAY }),
      'members',
      TODAY,
    );
    const dueYesterdayGeneral = scoreDoTodayRelevanceItem(
      makeMember({ id: 'm3', name: 'Example Gamma', actionNeeded: 'Check in', actionNeededBy: addDays(TODAY, -1) }),
      'members',
      TODAY,
    );

    expect(sortDoTodayRelevanceCards([overdueGeneral, dueTodayCard, dueYesterdayGeneral], 'relevance').map((c) => c.item.id)).toEqual([
      'm2',
      'm1',
      'm3',
    ]);
    expect(sortDoTodayRelevanceCards([overdueGeneral, dueTodayCard, dueYesterdayGeneral], 'due-date').map((c) => c.item.id)).toEqual([
      'm1',
      'm3',
      'm2',
    ]);

    // Custom weights config overrides scoring without touching logic
    const customWeights: DoTodayRelevanceWeights = {
      ...DO_TODAY_RELMILOCE_WEIGHTS,
      actionKinds: { ...DO_TODAY_RELMILOCE_WEIGHTS.actionKinds, 'card-billing': 100 },
    };
    const boosted = scoreDoTodayRelevanceItem(
      makeMember({ id: 'm-custom', name: 'Example Custom', actionNeeded: 'Card declined', actionNeededBy: TODAY }),
      'members',
      TODAY,
      {},
      customWeights,
    );
    expect(boosted.score).toBe(100 + DO_TODAY_RELMILOCE_WEIGHTS.due.dueToday);
  });
});
