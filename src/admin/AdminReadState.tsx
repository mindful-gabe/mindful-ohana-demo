import './admin-read-state.css';

export function AdminLoading({ label }: { label: string }) {
  return (
    <div class="mima-admin-loading" role="status" aria-label={`Loading ${label}`}>
      {[0, 1, 2].map((row) => <div key={row} class="mima-admin-panel mima-admin-skeleton" aria-hidden="true"><span /><span /></div>)}
    </div>
  );
}

export function AdminReadError({ label, status, onRetry }: { label: string; status?: number; onRetry: () => void }) {
  return (
    <div class="mima-admin-panel mima-admin-read-error">
      <p role="alert">{status === 503 ? `Still loading ${label}. Try again.` : `Could not load ${label}.`}</p>
      <button type="button" aria-label={`Retry ${label}`} onClick={onRetry}>Retry</button>
    </div>
  );
}
