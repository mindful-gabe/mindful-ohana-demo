// v1.9.0: made-up Office data for the demo build and tests (no real families). Dates are relative to today.
import { addDays } from '../../domain/dates';
import type { OfficeItem, OfficeNote, OfficeToday } from '../contract';

const base = (over: Partial<OfficeItem> & Pick<OfficeItem, 'id' | 'name'>): OfficeItem => ({
  firstName: over.name.split(' ')[0],
  lastName: over.name.split(' ').slice(1).join(' ') || null,
  age: null,
  enrolled: false,
  types: ['active prospect'],
  prospect: true,
  warmth: null,
  temp: null,
  leadSource: null,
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
});

export function demoOffice(today: string): OfficeToday {
  const d = (n: number) => addDays(today, n);
  const items: OfficeItem[] = [
    base({ id: 'recDemoQOgidocddG', name: 'Hana Stonebridge', age: '6yrs', warmth: '01. Contact right away (very hot)', temp: 'Hot', leadSource: 'website-free-trial-booking', inquiryDate: today, createdOn: today, interest: 'Confidence, she is shy at school', commNote: 'Mom submitted free trial form on website', gender: 'Female' }),
    base({ id: 'recDemoyQAgdYNCbL', name: 'Otis Pali', age: '9yrs', warmth: '02. follow up closely (booked a trial)', leadSource: 'Facebook-Ad', inquiryDate: d(-4), trialDate: d(1), trialing: true, lastActionOn: d(-3), lastActionType: 'Sent SMS text message', commNote: 'Dad asked about Samurai Squad vs Mini Ninjas', types: ['scheduled prospect - contact as scheduled'], gender: 'Male' }),
    base({ id: 'recDemoynWyecesJU', name: 'Ella Kauwila', age: '7yrs', leadSource: 'website-home-page-wix-inbox', inquiryDate: d(-12), trialDate: d(-7), lastActionOn: d(-7), lastActionType: 'Talked To In Person', warmth: '03. Follow up in one week (very warm)', commNote: 'Loved Tue 4pm trial; mom asked about sibling rate', gender: 'Female', classes: ['#05_Tue_4pm - Trial'] }),
    base({ id: 'recDemoJPvAWnLSQC', name: 'Bodhi Cedar', age: '5yrs', leadSource: 'Direct text', inquiryDate: d(-24), trialDate: d(-21), lastActionOn: d(-14), lastActionType: 'Sent SMS text message', warmth: '03. Follow up in one week (very warm)', gender: 'Male' }),
    base({ id: 'recDemotHrFnOVWWt', name: 'Malia Ortiz-Kahananui', age: '11yrs', leadSource: 'Kula-School-OpenHouse', inquiryDate: d(-30), trialDate: d(-28), lastActionOn: d(-21), lastActionType: 'Left Voice Message', warmth: '04. Follow up in two weeks (warm)', gender: 'Female' }),
    base({ id: 'recDemohxUMPNXfME', name: 'Theo Nakoa', age: '8yrs', leadSource: 'website-contact-page-wix-inbox', inquiryDate: d(-3), lastActionOn: d(-3), lastActionType: 'Sent SMS text message', warmth: '03. Follow up in one week (very warm)', gender: 'Male' }),
    base({ id: 'recDemoUdHzDmyyOQ', name: 'Sky Delacruz', age: '10yrs', types: ['active student'], prospect: false, enrolled: true, actionNeeded: 'Mom asked to pause for December (family trip). Confirm dates and set the pause on the enrollment.', actionNeededBy: today, commNote: 'Mom texted about December travel dates', classes: ['#06_Tue_5pm - Enrolled!'], gender: 'Male' }),
    base({ id: 'recDemoOIwMBNmiaR', name: 'Noelani Brooks', age: '12yrs', types: ['active student'], prospect: false, enrolled: true, actionNeeded: 'Card declined on the 15th. Send the Spark card update link.', actionNeededBy: d(-2), commNote: 'Spark autopay failed on the 15th', classes: ['#08_Wed_5pm - Enrolled!'], gender: 'Female' }),
    base({ id: 'recDemomVytISNhKn', name: 'Luka Meadow', age: '8yrs', warmth: '03. Follow up in one week (very warm)', leadSource: 'Direct text', inquiryDate: d(-220), actionNeeded: 'Check if still interested for spring', actionNeededBy: d(-205), lastActionOn: d(-210), lastActionType: 'Left Voice Message', gender: 'Male' }),
    base({ id: 'recDemoZZBwcMHefg', name: 'Koa Former', age: '7yrs', warmth: 'former prospect - no need to follow up', leadSource: 'Facebook-Ad', inquiryDate: d(-90), actionNeeded: 'Old inquiry', actionNeededBy: d(-10), gender: 'Male' }),
    base({ id: 'recDemoBBDUpdkboy', name: 'Mina Tavares', age: '9yrs', types: ['active student'], prospect: false, enrolled: true, actionNeeded: 'Will they continue after summer?', actionNeededBy: d(-195), classes: ['#05_Tue_4pm - Enrolled!'], gender: 'Female' }),
    base({ id: 'recDemodvxenpesTt', name: 'Kai Aloha', age: '6yrs', types: ['active student'], prospect: false, enrolled: true, actionNeeded: 'Check in after first month in Mini Ninjas', actionNeededBy: d(4), classes: ['#01_Mon_3pm - Enrolled!'], gender: 'Male' }),
  ];
  const notes: OfficeNote[] = [
    { id: 'recDemoeWoenXUBoq', title: 'Otis Pali - trial Thu', regarding: 'Otis Pali', byGabe: 'Dad asked if Otis can try Samurai Squad instead of Mini Ninjas. He is tall for 9. OK with me.', byRenee: null, status: null, open: true, modifiedOn: d(-1) },
  ];
  return { today, items, notes, complete: true, notesOk: true, writes: false };
}

export const DEMO_OFFICE_GUARDIANS: Record<string, { name: string; phone: string }> = {
  recDemoQOgidocddG: { name: 'Leah Stonebridge', phone: '(808) 555-0181' },
  recDemoyQAgdYNCbL: { name: 'Kai Pali', phone: '(808) 555-0182' },
  recDemoynWyecesJU: { name: 'Mele Kauwila', phone: '(808) 555-0183' },
  recDemoJPvAWnLSQC: { name: 'Jen Cedar', phone: '(808) 555-0184' },
  recDemotHrFnOVWWt: { name: 'Rosa Ortiz-Kahananui', phone: '(808) 555-0185' },
  recDemohxUMPNXfME: { name: 'Dana Nakoa', phone: '(808) 555-0186' },
  recDemoUdHzDmyyOQ: { name: 'Erin Delacruz', phone: '(808) 555-0187' },
  recDemoOIwMBNmiaR: { name: 'Tom Brooks', phone: '(808) 555-0188' },
  recDemomVytISNhKn: { name: 'Mona Meadow', phone: '(808) 555-0189' },
  recDemoZZBwcMHefg: { name: 'Sam Former', phone: '(808) 555-0190' },
  recDemoBBDUpdkboy: { name: 'Nani Tavares', phone: '(808) 555-0191' },
  recDemodvxenpesTt: { name: 'Ben Aloha', phone: '(808) 555-0192' },
};
