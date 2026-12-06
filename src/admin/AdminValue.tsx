export function AdminValue({ value }: { value?: string | number | null }) {
  return value == null || value === '—'
    ? <span class="mima-admin-empty-value">—</span>
    : <>{value}</>;
}
