import { useEffect, useState } from 'preact/hooks';
import { status, retryErrors, retryInfo, sending, wakeAll } from '../sync/syncEngine';

export function SyncChip() {
  const s = status.value;
  const info = retryInfo.value;
  const isRetrying = s.kind === 'waiting' && info.retryingCount > 0;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!isRetrying) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isRetrying]);

  switch (s.kind) {
    case 'synced':
      return (
        <span class="sync-chip sync-chip--synced" role="status">
          <i class="sync-chip__dot" /> Synced
        </span>
      );
    case 'waiting': {
      if (isRetrying) {
        const secs = info.nextRetryAt != null ? Math.max(0, Math.ceil((info.nextRetryAt - now) / 1000)) : 0;
        const label = sending.value || secs === 0 ? `Retrying (${s.count})…` : `Retrying (${s.count}) · ${secs}s`;
        const hint = `Saving ${s.count} ${s.count === 1 ? 'change' : 'changes'}. Retrying automatically — tap to try now.`;
        return (
          <button class="sync-chip sync-chip--waiting" role="status" title={hint} aria-label={hint} onClick={() => wakeAll()}>
            <i class="sync-chip__dot" /> {label}
          </button>
        );
      }
      return (
        <button class="sync-chip sync-chip--waiting" role="status" onClick={() => wakeAll()}>
          <i class="sync-chip__dot" /> Waiting to sync ({s.count})
        </button>
      );
    }
    case 'offline':
      return (
        <span class="sync-chip sync-chip--offline" role="status" title="Changes are saved on this iPad and will sync when wifi is back">
          <i class="sync-chip__dot" /> Offline{s.count ? ` · ${s.count} waiting` : ''}
        </span>
      );
    case 'error':
      return (
        <button class="sync-chip sync-chip--error" role="status" onClick={() => retryErrors()}>
          <i class="sync-chip__dot" /> Error (tap to retry)
        </button>
      );
  }
}
