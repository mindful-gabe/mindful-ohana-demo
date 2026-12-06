// record_coach_note (fldDemokDapCdIMte) canned options.
// Tapping a chip writes the option to record_coach_note; the existing automation
// (when_record_coach_note_updated, wflDemoZceliMRCoQ) prepends it to
// in_class_coach_notes, clears the select, and flags Admin To Review.
// The app never adds new options to this singleSelect.

export interface CoachNoteOption {
  name: string;
  id: string | null;
  /** Proposed option that does not exist yet (needs Gabe's approval). */
  proposed?: boolean;
}

export const CHECK_IN_OPTION: CoachNoteOption = {
  name: 'Check in on student',
  id: null,
  proposed: true,
};

export const CANNED_COACH_NOTES: CoachNoteOption[] = [
  { name: 'Why Absent?', id: 'selDemoPOVXTYRWys' },
  { name: 'Why Present?', id: 'selDemogzrySRmhEl' },
  { name: 'They Say This is Their Regular', id: 'selDemokNcRAgSRZP' },
  { name: 'Something Weird About This Record', id: 'selDemoXiiKhVGAOg' },
  { name: 'Gave Water Bottle', id: 'selDemoMkSxQFnnxP' },
  { name: 'We Need to update their preferred name', id: 'selDemoyDbqYMHnPG' },
  { name: 'dob?', id: 'selDemoKZSsuCtodW' },
  { name: 'Should be marked as paused', id: 'selDemoqcoANFpmKi' },
  { name: 'Poor Effort - Talk With Parent', id: 'selDemoeMXOYlaMDm' },
  { name: 'Poor Effort - Watch Carefully', id: 'selDemoQUjgbcRivz' },
  { name: "Great Effort - They're Doing Great", id: 'selDemomKdQKPqxFE' },
  { name: 'They Had a Good Trial Class - Ready to Sign Up', id: 'selDemoUFYmcHXYUV' },
  { name: 'They Need Another Trial Class', id: 'selDemoOaWoIhPAAF' },
  { name: 'They Left Early - Shy/Similar', id: 'selDemoXVExpHfuVR' },
  { name: 'They Observed Only', id: 'selDemoTTUoMkRhEM' },
  { name: 'Clear Admin Notes To Coach', id: 'selDemoiRLafriMfW' },
  { name: 'Belt Size Needed: C00, Elite, 78"', id: 'selDemocSYVbqAlee' },
  { name: 'Belt Size Needed: C0, Elite, 83"', id: 'selDemoCaLygmeZsK' },
  { name: 'Belt Size Needed: C1, Elite, 86"', id: 'selDemoOoTBdYgGjK' },
  { name: 'Belt Size Needed: C2, Elite, 91"', id: 'selDemoZsHNYmZKZR' },
  { name: 'Belt Size Needed: C3, Elite, 98"', id: 'selDemoFvyBiQJjlk' },
  { name: 'Belt Size Needed: C4 Elite Equivalent, 103"', id: 'selDemouIVQyJZWOc' },
  { name: 'Belt Size Needed: M3 FLKKY, 92"', id: 'selDemoqkXvjjdmQf' },
  { name: 'Belt Size Needed: M4 FLKKY, 100"', id: 'selDemonlxIDPMfof' },
  { name: 'Belt Size Needed: M5 FLKKY Equivalent, 108"', id: 'selDemoCJsCqODgMF' },
  { name: 'Belt Size Needed: Other', id: 'selDemoKrhjNieuqa' },
  { name: 'Was Listed as "Trial"', id: 'selDemokijFKMbrpj' },
  { name: 'should be marked as withdrawn', id: 'selDemohacGTmZNMu' },
];

/** First chip row, in mockup order. "Check in on student" is appended as a proposal chip. */
export const FREQUENT_COACH_NOTES = [
  'Why Present?',
  'Why Absent?',
  "Great Effort - They're Doing Great",
  'Poor Effort - Talk With Parent',
  'They Say This is Their Regular',
];

export const MORE_COACH_NOTES = CANNED_COACH_NOTES.map((c) => c.name).filter(
  (n) => !FREQUENT_COACH_NOTES.includes(n),
);

export function isCannedCoachNote(name: string): boolean {
  return CANNED_COACH_NOTES.some((c) => c.name === name);
}

/**
 * v1.12.0 (Gabe t266u, 18 Nov 2026): the quick note "Poor Effort - Talk With Parent" is SHOWN as
 * "Need to send a message to parent". The Airtable option keeps its old name and id (selDemoeMXOYlaMDm) until Gabe
 * renames the option in Airtable (a schema change: needs his OK), so a write of this chip still matches the option.
 * Choosing it also files a "message to parent" card in Messages that asks the coach what to tell the parent.
 */
export const PARENT_MESSAGE_NOTE = 'Poor Effort - Talk With Parent';
export const PARENT_MESSAGE_LABEL = 'Need to send a message to parent';
const NOTE_LABELS: Record<string, string> = { [PARENT_MESSAGE_NOTE]: PARENT_MESSAGE_LABEL };

/** What the iPad shows for a canned note (the Airtable option name is unchanged). */
export function coachNoteLabel(name: string): string {
  return NOTE_LABELS[name] ?? name;
}

/** True for the note that should file a "what do you want to tell the parent?" card in Messages. */
export function isParentMessageNote(name: string): boolean {
  return name === PARENT_MESSAGE_NOTE || name === PARENT_MESSAGE_LABEL;
}
