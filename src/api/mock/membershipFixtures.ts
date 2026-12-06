// v1.9.4 demo: made-up Billing_Memberships for Office > Memberships. No real families.
import type { OfficeMembership, OfficeMemberships } from '../contract';

const base: Omit<OfficeMembership, 'id' | 'name'> = {
  plan: null,
  status: 'Active',
  active: true,
  monthlyRate: null,
  listRate: null,
  scholarshipPercent: null,
  scholarshipAmount: null,
  discounts: [],
  billingSystem: 'Spark',
  weekType: null,
  startDate: null,
  endDate: null,
  studentIds: [],
  enrollmentCount: 1,
  memberCount: 1,
  membersCheck: 'OK',
  membersLevel: 'ok',
  payerId: null,
  payerName: null,
  billableCount: 1,
  expectedRate: null,
  rateDifference: null,
  rateCheck: 'OK',
  rateLevel: 'ok',
};
const m = (id: string, name: string, x: Partial<OfficeMembership>): OfficeMembership => ({ ...base, id, name, ...x });

export function demoMemberships(): OfficeMemberships {
  const memberships: OfficeMembership[] = [
    m('recDemomJpWNxtgIg', 'Kahale — Kai — Minis Jiu-Jitsu, 1x/week', { plan: 'Minis Jiu-Jitsu, 1x/week', monthlyRate: 142, listRate: 142, studentIds: ['recDemopPkZcOSjMI'], payerId: 'recDemoJCBfruAuul', payerName: 'Malia Kahale', expectedRate: 142, rateDifference: 0, startDate: '2026-02-01' }),
    m('recDemoDUsePyQdhJ', 'Kahale — Lani — Kids Jiu-Jitsu, 2x/week', { plan: 'Kids Jiu-Jitsu, 2x/week', monthlyRate: 213, listRate: 237, discounts: ['Sibling'], studentIds: ['recDemonNqgtpJBEy'], payerId: 'recDemoJCBfruAuul', payerName: 'Malia Kahale', expectedRate: 213, rateDifference: 0, rateCheck: 'OK', startDate: '2026-03-01' }),
    m('recDemoDhtBtlxMXP', 'Nakamura — Noa — Kids Jiu-Jitsu, 1x/week', { plan: 'Kids Jiu-Jitsu, 1x/week', monthlyRate: 0, scholarshipPercent: 1, discounts: ['Scholarship'], billingSystem: 'Other', studentIds: ['recDemogBQRYDJnhF'], payerId: 'recDemohWnwEkLYem', payerName: 'Ken Nakamura', rateCheck: 'OK – 100% scholarship' }),
    m('recDemozoAgfBOBnz', 'Silva — Ana — Kids Jiu-Jitsu, 1x/week', { plan: 'Kids Jiu-Jitsu, 1x/week', monthlyRate: 71, listRate: 142, scholarshipPercent: 0.5, discounts: ['Scholarship'], studentIds: ['recDemoxKLfjBsOXk'], payerId: 'recDemoZgsxUWDDeC', payerName: 'Rosa Silva', expectedRate: 71, rateDifference: 0 }),
    m('recDemoBXAklCYvos', 'Park — Jun — Teens Jiu-Jitsu, unlimited', { plan: 'Teens Jiu-Jitsu, unlimited', monthlyRate: 108, studentIds: ['recDemoFgVfJZiEKd'], payerId: 'recDemolCszsXvaWg', payerName: 'Grace Park', rateCheck: 'n/a – teen/adult (prices not confirmed)', rateLevel: 'info' }),
    m('recDemooDUycUUNyb', 'Okafor — Ade & Bisi — Kids Jiu-Jitsu, 1x/week', { plan: 'Kids Jiu-Jitsu, 1x/week', monthlyRate: 95.14, studentIds: ['recDemowYcATgOiJj', 'recDemoxBdnDLMsJL'], memberCount: 2, payerId: 'recDemodvsZYKkder', payerName: 'Chidi Okafor', expectedRate: 0, rateDifference: 95.14, rateCheck: '⚠ enrollment rates missing', rateLevel: 'warn' }),
    m('recDemoxANRWpQPuO', 'Lee — Mina — Minis Jiu-Jitsu, 2x/week', { plan: 'Minis Jiu-Jitsu, 2x/week', monthlyRate: 129, studentIds: ['recDemoFlUwWQrOGZ'], payerId: 'recDemobKwVcoiRlQ', payerName: 'Sam Lee', expectedRate: 142, rateDifference: -13, rateCheck: '⚠ rate differs by -13', rateLevel: 'warn', billingSystem: 'Square' }),
    m('recDemojNuASsXFvn', 'Brown — Eli — Kids Jiu-Jitsu, 1x/week', { plan: 'Kids Jiu-Jitsu, 1x/week', monthlyRate: 142, studentIds: [], memberCount: 0, payerId: 'recDemojdqDuwGmTp', payerName: 'Jo Brown', membersCheck: '⚠ no students linked', membersLevel: 'warn', rateCheck: '⚠ enrollment rates missing', rateLevel: 'warn' }),
    m('recDemoSzbnILQXHi', 'Kim — Ari — Kids Jiu-Jitsu, 1x/week', { plan: 'Kids Jiu-Jitsu, 1x/week', status: 'Cancelled', active: false, monthlyRate: 142, studentIds: ['recDemouCHkJhKbji'], payerId: 'recDemoxpJLoVLVjc', payerName: 'Dana Kim', endDate: '2026-10-31' }),
  ];
  return {
    memberships,
    unbilledEnrollments: [
      { id: 'recDemokNdFfabEsH', studentId: 'recDemoJYSSLLfRxD', classId: 'recDemoAqNOdiNRNQ', className: 'Kids Jiu-Jitsu (Tue 4pm)', status: 'Enrolled!', membershipCheck: '⚠ no membership', activeMembershipCount: 0 },
      { id: 'recDemoNEPkSkIUPi', studentId: 'recDemonNqgtpJBEy', classId: 'recDemodAznvAITgQ', className: 'Kids Striking (Thu 4pm)', status: 'Enrolled!', membershipCheck: '⚠ no membership', activeMembershipCount: 0 },
    ],
    students: [
      ['recDemopPkZcOSjMI', 'Kai', 'Kahale'], ['recDemonNqgtpJBEy', 'Lani', 'Kahale'], ['recDemogBQRYDJnhF', 'Noa', 'Nakamura'], ['recDemoxKLfjBsOXk', 'Ana', 'Silva'],
      ['recDemoFgVfJZiEKd', 'Jun', 'Park'], ['recDemowYcATgOiJj', 'Ade', 'Okafor'], ['recDemoxBdnDLMsJL', 'Bisi', 'Okafor'], ['recDemoFlUwWQrOGZ', 'Mina', 'Lee'],
      ['recDemouCHkJhKbji', 'Ari', 'Kim'], ['recDemoJYSSLLfRxD', 'Rin', 'Tanaka'],
    ].map(([id, first, last]) => ({ id, first, last, name: `${first} ${last}` })),
    payers: [
      ['recDemoJCBfruAuul', 'Malia', 'Kahale'], ['recDemohWnwEkLYem', 'Ken', 'Nakamura'], ['recDemoZgsxUWDDeC', 'Rosa', 'Silva'], ['recDemolCszsXvaWg', 'Grace', 'Park'],
      ['recDemodvsZYKkder', 'Chidi', 'Okafor'], ['recDemobKwVcoiRlQ', 'Sam', 'Lee'], ['recDemojdqDuwGmTp', 'Jo', 'Brown'], ['recDemoxpJLoVLVjc', 'Dana', 'Kim'],
    ].map(([id, first, last]) => ({ id, first, last, name: `${first} ${last}` })),
    complete: true,
    readAt: new Date().toISOString(),
  };
}
