import type { AdminClass } from './types';

export function ClassSquareSync({ entry }: { entry: Pick<AdminClass, 'available' | 'square'> }) {
  const check = entry.square;
  if (check === undefined) return <small>Checking Square…</small>;
  if (check?.status === 'checked' && entry.available !== null) {
    const matches = check.available === Math.max(0, entry.available);
    if (matches) return <span class="mima-admin-chip mima-admin-match"><b>In sync</b> · Square has {check.available}</span>;
    return (
      <span class="mima-admin-square-banner">
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 3 2 21h20L12 3ZM12 9v5m0 3h.01" />
        </svg>
        <span>
          <b>Out of sync</b>
          <span class="mima-admin-square-counts"> Square has {check.available} · Airtable has {entry.available}</span>
          <small>Adjust inventory in Square to match Airtable’s sellable spots.</small>
        </span>
      </span>
    );
  }

  if (check?.status === 'unconfigured') return <small>Square check off</small>;
  const reason = check?.status === 'unavailable' ? 'Could not read Square'
    : check?.status === 'checked' ? 'Airtable availability is missing'
    : check?.status === 'untracked' ? 'Square not tracking stock'
    : 'No Square product';
  return <small>Unknown · {reason}</small>;
}
