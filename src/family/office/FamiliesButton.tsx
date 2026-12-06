// Isolated Office-mode entry point for the iPad app on `test`. Drop it into the Office screen
// (already behind the Admin PIN): <FamiliesButton staffName={adminName} />. It asks the iPad server for a 2-minute
// handoff link (server/family/officeHook.mjs) and opens the Families staff area in a new tab.
import { useState } from 'preact/hooks';

export function FamiliesButton({ staffName, endpoint = '/api/office/family-handoff', className = '' }: { staffName: string; endpoint?: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function open() {
    setBusy(true);
    setError(null);
    const win = window.open('about:blank', '_blank'); // open synchronously so Safari doesn't block the popup
    try {
      const res = await fetch(endpoint, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ staffName }) });
      const d = (await res.json().catch(() => ({}))) as { url?: string; message?: string };
      if (!res.ok || !d.url) throw new Error(d.message || 'Could not open Families.');
      if (win) win.location.href = d.url;
      else location.href = d.url;
    } catch (e) {
      win?.close();
      setError(e instanceof Error ? e.message : 'Could not open Families.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <span>
      <button type="button" class={className} disabled={busy} onClick={open} aria-label="Open Families (family requests, consent desk, kid-chat safety)">
        {busy ? 'Opening…' : 'Open Mindful Ohana'}
      </button>
      {error && <small role="alert">{error}</small>}
    </span>
  );
}
