// v1.6.0 (Gabe, 16 Nov 2026): a coach can hide a row from the roster (Coach view, behind the
// gear + coach PIN). Hiding sets Current_Attendances.attendance_detail to this value, which the
// roster filters out (attendanceDetail.ts treatment 'hide'). v1.6.1 (Gabe approved, 16 Nov 2026):
// a dedicated "Hidden by Coach" option on attendance_detail, instead of reusing "Zapier Misfire"
// (which stays hidden too). Nothing is deleted; to bring a row back, change attendance_detail in Airtable.
export const COACH_HIDE_DETAIL = 'Hidden by Coach';
