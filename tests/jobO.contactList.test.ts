import { describe, expect, it, vi } from 'vitest';
import * as contactList from '../src/shared/contactList';
import {
  approveContactPlan, buildStaffCc, contactOptions, createContactPlan, isContactEnrolled,
  isContactPlanSendable, markContactPlanPreviewed, normalizePhone, previewMessage, resolveRecipients,
  validateSelection, type ContactSelection, type RecipientInput, type StaffContact,
} from '../src/shared/contactList';
import { PLACEHOLDER_STUDENT_ID } from '../src/domain/placeholder';
import { ENROLL_STATUS } from '../src/shared/enrollmentRules.mjs';
import moduleSource from '../src/shared/contactList.ts?raw';

// Entirely synthetic contacts: reserved fictional NANP numbers and example.invalid emails.
const TODAY = '2026-11-23';
const weekly: ContactSelection = { mode: 'enrollment', classIds: ['wed', 'thu'], weekdays: ['wed', 'thu'], dates: [] };
const dated: ContactSelection = { mode: 'dated', classIds: ['wed'], weekdays: ['wed'], dates: ['2026-11-25'], bookingKinds: ['trial', 'makeup', 'drop-in'] };
const message = { template: 'Aloha {guardian}! Wednesday 2026-11-25 is ON; Thursday 2026-11-26 is OFF.' };
function fixture(): RecipientInput {
  return {
    today: TODAY, selections: [weekly, dated],
    classes: [{ id: 'wed', weekday: 'wed' }, { id: 'thu', weekday: 'thu' }, { id: 'mon', weekday: 'mon' }],
    students: [
      { id: 's1', name: 'Example Sibling One', guardianIds: ['g1'] },
      { id: 's2', name: 'Example Sibling Two', guardianIds: ['g2'] },
      { id: 's3', name: 'Example Trial', guardianIds: ['g3'] },
      { id: 's4', name: 'Example Makeup', guardianIds: ['g4'] },
      { id: 's5', name: 'Example Drop In', guardianIds: ['g5'] },
      { id: 'outside', name: 'Example Monday', guardianIds: ['outside-g'] },
      { id: PLACEHOLDER_STUDENT_ID, name: 'Placeholder', guardianIds: ['placeholder-g'] },
    ],
    guardians: [
      { id: 'g1', name: 'Example Guardian One', phone: '(202) 555-0101' },
      { id: 'g2', name: 'Example Guardian Two', phone: '+1 202 555 0101' },
      { id: 'g3', name: 'Example Trial Guardian', phone: '2025550103' },
      { id: 'g4', name: 'Example Makeup Guardian', phone: '2025550104' },
      { id: 'g5', name: 'Example Drop In Guardian', phone: '2025550105' },
      { id: 'outside-g', name: 'Example Outside Guardian', phone: '2025550106' },
      { id: 'placeholder-g', name: 'Example Placeholder Guardian', phone: '2025550107' },
    ],
    enrollments: [
      { id: 'e1', studentId: 's1', classId: 'wed', status: 'Enrolled!' },
      { id: 'e2', studentId: 's2', classId: 'thu', status: ENROLL_STATUS.cancelling },
      { id: 'e3', studentId: 's3', classId: 'wed', status: 'Onboarding/Trial' },
      { id: 'e-outside', studentId: 'outside', classId: 'mon', status: 'Enrolled!' },
    ],
    attendances: [
      { id: 'a-trial', studentId: 's3', classId: 'wed', date: '2026-11-25', kind: 'trial' },
      { id: 'a-makeup', studentId: 's4', classId: 'wed', date: '2026-11-25', kind: 'makeup' },
      { id: 'a-dropin', studentId: 's5', classId: 'wed', date: '2026-11-25', kind: 'drop-in' },
      { id: 'a-next-week', studentId: 'outside', classId: 'wed', date: '2026-12-02', kind: 'trial' },
      { id: 'a-regular', studentId: 'outside', classId: 'wed', date: '2026-11-25', kind: 'regular' },
    ],
    staff: [
      { id: 'staff-gabe', name: 'Example Gabe Copy', phone: '2025550171', role: 'gabe', active: true },
      { id: 'staff-coach', name: 'Example Coach Copy', phone: '2025550111', role: 'coach', active: true },
      { id: 'staff-office', name: 'Example Office Copy', phone: '2025550112', role: 'staff', active: true },
      { id: 'staff-inactive', name: 'Example Inactive', phone: '2025550113', role: 'coach', active: false },
    ],
  };
}

describe('Job O recipient groups', () => {
  it('weekly slots exclude trial statuses and ignore dated bookings', () => {
    const f = fixture(); f.selections = [weekly];
    const result = resolveRecipients(f);
    expect(result.counts.guardianPhones).toBe(1);
    expect(result.counts.staffOnlyPhones).toBe(3);
    expect(result.counts.byReason['not-enrolled']).toBe(1);
    expect(result.recipients.flatMap((r) => r.studentIds)).toEqual(['s1', 's2']);
  });
  it('dated selection includes trials, makeups and drop-ins without requiring enrollment', () => {
    const f = fixture(); f.selections = [dated];
    const result = resolveRecipients(f);
    expect(result.counts.guardianPhones).toBe(3);
    expect(result.recipients.flatMap((r) => r.studentIds)).toEqual(['s3', 's4', 's5']);
    expect(result.recipients.some((r) => r.studentIds.includes('outside'))).toBe(false);
    expect(result.counts.byReason['not-enrolled']).toBe(0);
  });
  it('Thanksgiving union combines Wed/Thu enrollments with that Wednesday bookings and staff', () => {
    const result = resolveRecipients(fixture());
    expect(result.counts).toMatchObject({ recipients: 7, guardianPhones: 4, staffOnlyPhones: 3, staffCopyPhones: 3 });
    expect(result.counts.candidates).toBe(9);
    expect(result.counts.excluded).toBe(2);
    expect(result.recipients.flatMap((r) => r.studentIds)).toEqual(['s1', 's2', 's3', 's4', 's5']);
    const siblings = result.recipients.find((r) => r.studentIds.includes('s1'))!;
    expect(siblings.studentNames).toEqual(['Example Sibling One', 'Example Sibling Two']);
    expect(siblings.contactIds).toEqual(['g1', 'g2']);
    expect(siblings.reasons.map((r) => r.recordId)).toEqual(['e1', 'e2']);
    expect(result.exclusions.find((e) => e.code === 'duplicate')?.name).toBe('Example Guardian Two');
    const preview = previewMessage(message, result.recipients, TODAY);
    expect(preview.messages).toHaveLength(7);
    expect(preview.messages[0].text).toContain('Wednesday 2026-11-25 is ON; Thursday 2026-11-26 is OFF');
    expect(preview.warnings).toEqual([]);
  });
  it('coalesces overlapping groups and retains both enrollment and dated reasons', () => {
    const f = fixture();
    f.attendances = [...f.attendances, { id: 'a1', studentId: 's1', classId: 'wed', date: '2026-11-25', kind: 'trial' }];
    const base = resolveRecipients(f);
    f.selections = [weekly, dated, weekly, dated];
    const result = resolveRecipients(f);
    expect(result).toEqual(base);
    expect(result.recipients[0].reasons.map((r) => r.source).sort()).toEqual(['dated', 'enrollment', 'enrollment']);
  });
  it('excludes the placeholder by ID even if a guardian was linked', () => {
    const f = fixture();
    f.enrollments = [...f.enrollments, { id: 'e-placeholder', studentId: PLACEHOLDER_STUDENT_ID, classId: 'wed', status: 'Enrolled!' }];
    f.attendances = [...f.attendances, { id: 'a-placeholder', studentId: PLACEHOLDER_STUDENT_ID, classId: 'wed', date: '2026-11-25', kind: 'trial' }];
    const result = resolveRecipients(f);
    expect(result.counts.byReason.placeholder).toBe(2);
    expect(result.exclusions.filter((e) => e.code === 'placeholder').map((e) => e.name)).toEqual(['Placeholder', 'Placeholder']);
    expect(result.recipients.flatMap((r) => r.studentIds)).not.toContain(PLACEHOLDER_STUDENT_ID);
    expect(result.recipients.flatMap((r) => r.contactIds)).not.toContain('placeholder-g');
  });
  it.each(['Enrolled!', 'Enrolled', 'Enrolled-B2S', 'B2S', 'BTS_26', 'Temporarily', 'Paused For Summer',
    'Enrolled! - Paused', 'Enrolled! - Paused For Summer', 'Enrolled! BTS_26', 'Enrolled! - B2SC',
    'Enrolled! - Temporarily', 'Enrolled! - For Summer', ENROLL_STATUS.cancelling, ENROLL_STATUS.switching, ENROLL_STATUS.reducing])('keeps enrolled notice status %s', (status) => {
    expect(isContactEnrolled(status)).toBe(true);
    const f = fixture(); f.selections = [weekly]; f.enrollments = [{ id: 'e', classId: 'wed', studentId: 's1', status }];
    expect(resolveRecipients(f).counts.guardianPhones).toBe(1);
  });
  it.each(['', 'Unknown', 'Waitlisted', 'Onboarding/Trial', 'Previously Enrolled', 'Paused - Spot Not Held',
    'Coaching Staff', 'Assistant', 'Parent Enrollment', 'Enrolled! - Low/No Attendance (Spot Not Held)', ENROLL_STATUS.remove])('fails closed on non-enrolled status %s', (status) => {
    expect(isContactEnrolled(status)).toBe(false);
  });
  it('checks effective dates against explicit studio today, inclusive on the last day', () => {
    const f = fixture(); f.selections = [weekly];
    f.enrollments = [
      { id: 'ended', classId: 'wed', studentId: 's1', status: 'Enrolled!', lastDay: '2026-11-22' },
      { id: 'future', classId: 'wed', studentId: 's3', status: 'Enrolled!', firstDay: '2026-11-24' },
      { id: 'today', classId: 'thu', studentId: 's2', status: ENROLL_STATUS.switching, lastDay: TODAY },
    ];
    const result = resolveRecipients(f);
    expect(result.counts.byReason['not-enrolled']).toBe(2);
    expect(result.recipients.flatMap((r) => r.studentIds)).toEqual(['s2']);
  });
  it('filters classes and weekdays together; dated default covers all four booking kinds', () => {
    const f = fixture(); f.selections = [{ ...dated, bookingKinds: undefined }];
    expect(resolveRecipients(f).counts.guardianPhones).toBe(4);
    f.selections = [{ ...weekly, weekdays: ['thu'] }];
    expect(resolveRecipients(f).recipients.flatMap((r) => r.studentIds)).toEqual(['s2']);
  });
});

describe('phone cleanup and exclusion accounting', () => {
  it.each([
    [undefined, 'No Number', ''], [null, 'No Number', ''], ['', 'No Number', ''], ['  ', 'No Number', ''],
    ['2025550101', 'Valid', '+12025550101'], ['(202) 555-0101', 'Valid', '+12025550101'],
    ['1-202-555-0101', 'Valid', '+12025550101'], ['+1 202.555.0101', 'Valid', '+12025550101'],
    ['22025550101', 'Bad Number', ''], ['202555010', 'Bad Number', ''], ['120255501011', 'Bad Number', ''],
    ['invalid', 'Bad Number', ''], ['2025550101 ext', 'Bad Number', ''], ['person@example.invalid', 'No Number', ''],
  ])('normalizes %s to %s', (raw, status, phone) => {
    expect(normalizePhone(raw)).toMatchObject({ status, phone });
  });
  it('moves email out of phone without overwriting an existing email or mutating inputs', () => {
    expect(normalizePhone('person@example.invalid')).toEqual({ phone: '', email: 'person@example.invalid', status: 'No Number', emailMoved: true });
    expect(normalizePhone('other@example.invalid', 'existing@example.invalid')).toEqual({ phone: '', email: 'existing@example.invalid', status: 'No Number', emailMoved: false });
    const f = fixture(); f.guardians = f.guardians.map((g) => g.id === 'g3' ? { ...g, phone: 'person@example.invalid' } : g);
    const before = JSON.stringify(f);
    const result = resolveRecipients(f);
    expect(result.corrections).toEqual([{ contactId: 'g3', name: 'Example Trial Guardian', phone: '', email: 'person@example.invalid', emailMoved: true }]);
    expect(result.exclusions.some((e) => e.code === 'no-phone' && e.name === 'Example Trial Guardian')).toBe(true);
    expect(JSON.stringify(f)).toBe(before);
  });
  it('lists missing/bad phones, absent guardians and inactive enrollments with reconciled counts', () => {
    const f = fixture();
    f.guardians = f.guardians.map((g) => g.id === 'g3' ? { ...g, phone: '' } : g.id === 'g4' ? { ...g, phone: 'bad' } : g);
    f.students = [...f.students, { id: 'orphan', name: 'Example No Guardian', guardianIds: [] }, { id: 'broken', name: 'Example Missing Link', guardianIds: ['missing'] }];
    f.enrollments = [...f.enrollments, ...['orphan', 'broken'].map((studentId) => ({ id: `e-${studentId}`, studentId, classId: 'wed', status: 'Enrolled!' }))];
    const result = resolveRecipients(f);
    expect(result.counts.byReason).toEqual({ placeholder: 0, 'no-phone': 1, 'bad-phone': 1, duplicate: 1, 'no-guardian': 2, 'not-enrolled': 1, 'opted-out': 0 });
    expect(result.counts.candidates).toBe(11);
    expect(result.counts.recipients).toBe(5);
    expect(result.counts.excluded).toBe(result.exclusions.length);
    expect(Object.values(result.counts.byReason).reduce((a, b) => a + b, 0)).toBe(result.exclusions.length);
    expect(result.counts.candidates).toBe(result.counts.recipients + result.counts.excluded);
    expect(result.counts.guardianPhones + result.counts.staffOnlyPhones).toBe(result.counts.recipients);
    expect(result.exclusions.every((e) => !!e.name)).toBe(true);
  });
  it('adds Gabe, active coaches and staff once and merges staff/family overlap', () => {
    const f = fixture();
    f.staff = [...f.staff, f.staff[0], { id: 'overlap', name: 'Example Family Coach', phone: '2025550101', role: 'coach', active: true }];
    const result = resolveRecipients(f);
    expect(result.counts.recipients).toBe(7);
    expect(result.counts.staffCopyPhones).toBe(4);
    expect(result.recipients[0].staffCopy).toBe(true);
    expect(result.recipients[0].reasons.some((r) => r.source === 'staff')).toBe(true);
    expect(buildStaffCc(f.staff).counts.recipients).toBe(4);
    expect(buildStaffCc(f.staff).recipients.flatMap((r) => r.names)).not.toContain('Example Inactive');
  });
  it('reports staff without phones and opted-out contacts instead of silently adding them', () => {
    const staff: StaffContact[] = [
      { id: 'office', name: 'Example Office', role: 'staff', active: true },
      { id: 'coach', name: 'Example Coach', role: 'coach', active: true, phone: '2025550111', optedOut: true },
    ];
    expect(buildStaffCc(staff).counts.byReason).toMatchObject({ 'no-phone': 1, 'opted-out': 1 });
    expect(buildStaffCc(staff).recipients).toEqual([]);
  });
  it('honors a phone opt-out across sibling and staff records, even outside the selected groups', () => {
    const f = fixture();
    f.guardians = [...f.guardians, { id: 'unselected-opt-out', name: 'Example STOP', phone: '2025550101', optedOut: true }];
    f.staff = [...f.staff, { id: 'overlap', name: 'Example Coach', role: 'coach', active: true, phone: '+12025550101' }];
    const result = resolveRecipients(f);
    expect(result.recipients.some((r) => r.phone === '+12025550101')).toBe(false);
    expect(result.counts.byReason['opted-out']).toBe(3);
  });
});

describe('preview checks and approval state machine', () => {
  it('personalizes messages and checks missing variables, links and past ISO/prose date references', () => {
    const recipients = resolveRecipients(fixture()).recipients;
    const preview = previewMessage({ template: 'Hello {guardian first name}: {unknown}; {link}; 2026-11-22', requiresLink: true }, recipients, TODAY);
    expect(preview.messages[0].text).toContain('Hello Example');
    expect(preview.warnings).toContainEqual({ code: 'past-date', value: '2026-11-22' });
    expect(preview.warnings).toContainEqual({ code: 'missing-variable', value: 'unknown' });
    expect(preview.warnings).toContainEqual({ code: 'missing-link', value: 'link' });
    expect(previewMessage({ template: 'Sunday, Nov 22', referencedDates: ['2026-11-22'] }, recipients, TODAY).warnings)
      .toContainEqual({ code: 'past-date', value: '2026-11-22' });
    expect(previewMessage({ template: 'Sunday, November 22, 2026' }, recipients, TODAY).warnings)
      .toContainEqual({ code: 'past-date', value: '2026-11-22' });
    expect(previewMessage({ template: 'Sunday, Nov 22' }, recipients, TODAY).warnings)
      .toContainEqual({ code: 'past-date', value: '2026-11-22' });
    expect(previewMessage({ template: 'Jan 2', referencedDates: ['2027-01-02'] }, recipients, TODAY).warnings).toEqual([]);
    expect(previewMessage({ template: 'February 30, 2026' }, recipients, TODAY).warnings)
      .toContainEqual({ code: 'invalid-date', value: '2026-02-30' });
    expect(previewMessage({ template: '{link}', variables: { link: 'https://example.invalid/notice' }, requiresLink: true }, recipients, TODAY).warnings).toEqual([]);
    expect(previewMessage({ template: '2026-02-30' }, recipients, TODAY).warnings).toContainEqual({ code: 'invalid-date', value: '2026-02-30' });
    expect(previewMessage({ template: TODAY }, recipients, TODAY).warnings).toEqual([]);
  });
  it.each(['renee', 'gabe'])('requires preview then explicit approval by verified %s', (role) => {
    const draft = createContactPlan(fixture(), message);
    expect(draft.state).toBe('draft'); expect(isContactPlanSendable(draft)).toBe(false);
    expect(() => approveContactPlan(draft, role, true)).toThrow('Preview required');
    const previewed = markContactPlanPreviewed(draft);
    expect(previewed.state).toBe('previewed'); expect(isContactPlanSendable(previewed)).toBe(false);
    expect(() => approveContactPlan(previewed, role, false)).toThrow('Explicit');
    const approved = approveContactPlan(previewed, role, true);
    expect(isContactPlanSendable(approved)).toBe(true);
    expect(approved.id).toBe(draft.id);
    expect(approved.approval).toEqual({ role, explicit: true });
    expect(() => markContactPlanPreviewed(approved)).toThrow();
    expect(() => approveContactPlan(approved, role, true)).toThrow();
    expect(draft.state).toBe('draft'); expect(previewed.state).toBe('previewed');
  });
  it.each(['coach', 'staff', 'admin', 'Renee', 'renee_v', 'renee-anything', '', 'gabe,coach'])('rejects unapproved role %s', (role) => {
    const previewed = markContactPlanPreviewed(createContactPlan(fixture(), message));
    expect(() => approveContactPlan(previewed, role, true)).toThrow('Explicit');
  });
  it('blocks approval with warnings, empty messages or an empty recipient list', () => {
    for (const template of ['', '2026-11-22', 'See {link}', '{unknown}']) {
      const previewed = markContactPlanPreviewed(createContactPlan(fixture(), { template }));
      expect(() => approveContactPlan(previewed, 'renee', true)).toThrow('Resolve preview');
    }
    const f = fixture(); f.enrollments = []; f.attendances = []; f.staff = [];
    expect(() => approveContactPlan(markContactPlanPreviewed(createContactPlan(f, message)), 'gabe', true)).toThrow('Resolve preview');
  });
  it('freezes approved content deeply, owns its snapshot, and detects changed content', () => {
    const f = fixture();
    const approved = approveContactPlan(markContactPlanPreviewed(createContactPlan(f, message)), 'renee', true);
    const before = JSON.stringify(approved);
    expect(Object.isFrozen(approved.content.resolution.recipients[0].reasons[0])).toBe(true);
    expect(() => { (approved as unknown as { state: string }).state = 'draft'; }).toThrow();
    expect(() => { (approved.content.preview.messages[0] as { text: string }).text = 'Changed'; }).toThrow();
    f.guardians[0].name = 'Changed source';
    expect(JSON.stringify(approved)).toBe(before);
    const changed = JSON.parse(before) as typeof approved;
    (changed.content.preview.messages[0] as { text: string }).text = 'Changed';
    expect(() => isContactPlanSendable(changed)).toThrow('Changed plan');
  });
  it('has no sent transition or send export', () => {
    expect(Object.keys(contactList).filter((k) => /^(send|sent)/i.test(k))).toEqual([]);
    const p = createContactPlan(fixture(), message);
    expect(() => isContactPlanSendable({ ...p, state: 'sent' } as unknown as typeof p)).toThrow();
  });
  it('has idempotent content IDs, independent of group/record order; changed messages/recipients need a new plan', () => {
    const f = fixture();
    const id = createContactPlan(f, message).id;
    expect(createContactPlan(fixture(), message).id).toBe(id);
    f.selections = [...f.selections].reverse(); f.enrollments = [...f.enrollments].reverse();
    f.attendances = [...f.attendances].reverse(); f.students = [...f.students].reverse();
    f.guardians = [...f.guardians].reverse(); f.staff = [...f.staff].reverse();
    expect(createContactPlan(f, message).id).toBe(id);
    expect(createContactPlan(f, { template: 'Different notice' }).id).not.toBe(id);
    f.attendances = [...f.attendances, { id: 'late-booking', studentId: 'outside', classId: 'wed', date: '2026-11-25', kind: 'trial' }];
    expect(createContactPlan(f, message).id).not.toBe(id);
    expect(createContactPlan(f, message).state).toBe('draft');
  });
  it('keeps IDs stable with multiple records per student even when no guardian is linked', () => {
    const f = fixture();
    f.students = f.students.map((s) => s.id === 's1' ? { ...s, guardianIds: [] } : s);
    f.enrollments = [...f.enrollments, { id: 'e-extra', studentId: 's1', classId: 'thu', status: 'Enrolled!' }];
    const id = createContactPlan(f, message).id;
    f.enrollments = [...f.enrollments].reverse();
    expect(createContactPlan(f, message).id).toBe(id);
  });
});

describe('bounded choices and pure data boundary', () => {
  it('shows at most seven options, supports search and pages without capping selected classes', () => {
    const options = Array.from({ length: 20 }, (_, i) => ({ id: `c-${i}`, label: `Class ${i}` }));
    expect(contactOptions(options).options).toHaveLength(7);
    expect(contactOptions(options)).toMatchObject({ total: 20, hasMore: true, searchRequired: true });
    expect(contactOptions(options, '', 1).options).toEqual(options.slice(7, 14));
    expect(contactOptions(options, '', 2).options).toHaveLength(6);
    expect(contactOptions(options, 'Class 19').options).toEqual([options[19]]);
    expect(contactOptions(options, '', 3).options).toEqual([]);
    expect(() => contactOptions(options, '', -1)).toThrow();
    expect(() => validateSelection({ ...weekly, classIds: options.map((o) => o.id) })).not.toThrow();
  });
  it('rejects incomplete or inconsistent selections rather than accidentally targeting everyone', () => {
    for (const selection of [{ ...weekly, classIds: [] }, { ...weekly, weekdays: [] }, { ...dated, dates: [] },
      { ...dated, dates: ['2026-11-26'] }, { ...dated, dates: ['2026-02-30'] }, { ...weekly, dates: [TODAY] }]) {
      expect(() => validateSelection(selection)).toThrow();
    }
    const f = fixture(); f.selections = [];
    expect(() => resolveRecipients(f)).toThrow();
    f.selections = [{ ...weekly, classIds: ['unknown'] }];
    expect(() => resolveRecipients(f)).toThrow('Unknown class');
  });
  it('projects records without retaining credential fields or arbitrary input properties', () => {
    const f = fixture();
    const forbidden = ['pin', 'token', 'passcode', 'secret'];
    // Deliberately non-sensitive markers; this module does not need any credential values.
    const extra = Object.fromEntries(forbidden.map((key) => [key, 'must-be-omitted']));
    f.guardians = f.guardians.map((g) => ({ ...g, ...extra }));
    f.staff = f.staff.map((s) => ({ ...s, ...extra }));
    f.students = f.students.map((s) => ({ ...s, ...extra }));
    const outputs = [resolveRecipients(f), buildStaffCc(f.staff), createContactPlan(f, message)];
    const check = (value: unknown) => {
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) { expect(forbidden).not.toContain(key); check(child); }
    };
    outputs.forEach(check);
    expect(JSON.stringify(outputs)).not.toContain('must-be-omitted');
  });
  it('uses only pure local imports and performs no network, filesystem or wall-clock calls', () => {
    const imports = [...moduleSource.matchAll(/from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect([...new Set(imports)]).toEqual(['../domain/placeholder', './enrollmentRules.mjs', './contactPrimitives.mjs', '../lib/sha256']);
    expect(moduleSource).not.toMatch(/\b(fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|Date\.now|Math\.random)\s*[.(]/);
    expect(moduleSource).not.toMatch(/node:|readFile|writeFile|require\s*\(|import\s*\(/);
    const network = vi.fn(() => { throw new Error('Network forbidden'); });
    vi.stubGlobal('fetch', network);
    try { expect(createContactPlan(fixture(), message).state).toBe('draft'); expect(network).not.toHaveBeenCalled(); }
    finally { vi.unstubAllGlobals(); }
  });
});
