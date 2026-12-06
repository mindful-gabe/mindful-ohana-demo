// v1.9.0: who can do what. Today the server enforces: coach PIN -> Coach mode; ADMIN PIN -> Admin (internal key 'office');
// a PERSONAL reviewer PIN -> approve + send texts. This table is the plan the UI and docs follow.
export type StaffRole = 'head-coach' | 'coach' | 'assistant' | 'admin';
export type Capability = 'attendance' | 'coach-mode' | 'review-send' | 'office' | 'office-writes';

export const ROLE_LABEL: Record<StaffRole, string> = { 'head-coach': 'Head Coach', coach: 'Coach', assistant: 'Assistant', admin: 'Admin' }; // v1.14.66: "Admin" everywhere on screen

export const CAN: Record<Capability, StaffRole[]> = {
  attendance: ['head-coach', 'coach', 'assistant', 'admin'],
  'coach-mode': ['head-coach', 'coach', 'assistant', 'admin'],
  // Assistants can review only when Gabe gives them a reviewer PIN (MIMA_REVIEWERS + their hash).
  'review-send': ['head-coach', 'coach'],
  office: ['head-coach', 'admin'],
  // Off until Gabe approves proposal P2 (Students action fields). Then admin + head coach.
  'office-writes': [],
};

export function can(role: StaffRole | null | undefined, cap: Capability): boolean {
  return !!role && CAN[cap].includes(role);
}
