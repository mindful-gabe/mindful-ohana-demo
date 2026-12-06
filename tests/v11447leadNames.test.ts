import { describe, expect, it } from 'vitest';
import { displayLeadName } from '../src/domain/names';

describe('v1.14.47 CALAHR round 2 item 5: lead names cleaned for display', () => {
  it.each([
    ['Kai unknown_last_name_4821', 'Kai'],
    ['Back_To_School_Meta_Lead', 'Lead (no name)'],
    ['B2S mia LOPEZ', 'Mia Lopez'],
    ['child_of_Jane_Doe', 'Lead (no name)'],
    ['noelani kahale (created 3/2/21)', 'Noelani Kahale'],
    ['unknown_first_name unknown_last_name', 'Lead (no name)'],
    ['', 'Lead (no name)'],
    [null, 'Lead (no name)'],
    ['Owen Field-Clover', 'Owen Field-Clover'],
    ['Sean McKay', 'Sean McKay'],
    ["o'neil MEADOW", "O'Neil Meadow"],
  ])('%s -> %s', (raw, want) => {
    expect(displayLeadName(raw as string)).toBe(want);
  });
});

describe('v1.14.49 follow-up: more raw lead names cleaned for display', () => {
  it.each([
    ['unknownFirstName Holmes', 'Holmes'],
    ['FB-Lead Child Unknown', 'Lead (no name)'],
    ['Daughter 12 Year Old McIntyre Banks', 'McIntyre Banks'],
    ['son of Mele Arden', 'Mele Arden'],
    ['7yo keanu', 'Keanu'],
    ['child_of_Jane 8 year old Lani', 'Lani'],
    ['Zephyr, Aurora Walsh', 'Zephyr, Aurora Walsh'],
    ['Unknown Lead', 'Lead (no name)'],
  ])('%s -> %s', (raw, want) => {
    expect(displayLeadName(raw)).toBe(want);
  });
  it('an empty name shows the parent when there is one', () => {
    expect(displayLeadName('FB-Lead Child Unknown', 'jane HOLMES')).toBe('Lead (no name) · parent Jane Holmes');
    expect(displayLeadName('', null)).toBe('Lead (no name)');
    expect(displayLeadName('Kai Holmes', 'Jane Holmes')).toBe('Kai Holmes');
  });
});
