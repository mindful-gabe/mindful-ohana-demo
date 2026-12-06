// v1.11.3: the Ω.PLACEHOLDER STUDENT the Zapier booking zap links trial / drop-in bookings to when it cannot match a student.
export const PLACEHOLDER_STUDENT_ID = 'recDemoADzdQshCgM';
export const isPlaceholderRow = (r: { studentId: string | null } | null | undefined) => !!r && r.studentId === PLACEHOLDER_STUDENT_ID;
