export const ADMIN_LIMITED_TEXT: string;
export function adminPeopleList(env?: Record<string, string | undefined>): string[] | null;
export function canOpenAdmin(coach: { key: string; first?: string } | null | undefined, env?: Record<string, string | undefined>): boolean;
export function adminOfficeEnabled(env?: Record<string, string | undefined>, profile?: string): boolean;
export function adminHubEnabled(env?: Record<string, string | undefined>, profile?: string): boolean;
