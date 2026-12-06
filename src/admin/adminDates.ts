const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

export function formatAdminDate(date: string | null | undefined, missing = '—'): string {
  if (!date) return missing;
  const timestamp = Date.parse(date);
  return Number.isFinite(timestamp) ? dateFormat.format(timestamp) : missing;
}
