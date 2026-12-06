import { ENROLL_STATUS } from '../server/enrollmentRules.mjs';
// Every canonical write status, plus every legacy label/alias documented in this snapshot.
// Offline repo has no export of the 31 Airtable select choices: do not invent those names.
export const enrollmentStatusFixture = [
  ...Object.values(ENROLL_STATUS).map((status) => ({ status, counts: status === ENROLL_STATUS.enrolled || status === ENROLL_STATUS.held })),
  ...['Enrolled', 'Enrolled-B2S', 'Enrolled! - For Summer', 'Enrolled! - Temporarily', 'Enrolled! - B2SC', 'Enrolled! BTS_26',
    'Enrolled! - Paused For Summer', 'Paused For Summer', 'B2S', 'BTS_26', 'Temporarily'].map((status) => ({ status, counts: true })),
  ...['Paused - Spot Not Held', 'Enrolled! - Low/No Attendance (Spot Not Held)', 'Coaching Staff', 'Assisting', 'Assisting - Paused',
    'Assistant', 'Junior Assistant', 'Parent Enrollment', 'Hidden by Coach', 'Coach', 'Head Coach', 'On break',
    'Enrolled! - Cancelling Soon', 'Enrolled! - Switching Soon', 'Enrolled! - Switching Soon (moving to another class)',
    'Enrolled! - Reducing Soon', 'Cancelling Soon', 'Switching Soon', 'Reducing Soon', 'Tue 5pm Mini Ninjas', '',
    'DEPRECATED', 'Unrecognized status'].map((status) => ({ status, counts: false })),
];
