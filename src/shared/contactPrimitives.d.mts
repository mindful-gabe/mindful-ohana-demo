export interface NormalizedPhone { phone: string; email: string; status: 'Valid' | 'No Number' | 'Bad Number'; emailMoved: boolean }
export function normalizePhone(raw?: string | null, existingEmail?: string | null): NormalizedPhone;
export function dedupe<T>(values: readonly T[]): T[];
