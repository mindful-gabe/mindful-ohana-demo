// Nov 27, 2026: Item 3 (MIMA_CONTACT_SHARE_VIEW, also requires MIMA_CONTACT_SHARE) —
// Read-only "Shared with you" section in Student details (Student mode and Coach mode).
// Shows only fully approved shares for this student. Before coach PIN unlock, shows offering
// family names only with "Unlock with coach PIN to see details". Never renders call, text, or send controls.
import '../styles/attendance-leftovers.css';
import { useEffect, useState } from 'preact/hooks';
import type { SharedWithStudentItem } from '../api/contactShareView';
import {
  contactShareViewOn,
  fetchSharedWithYou,
  sharedViewCoachToken,
  sharedViewUnlock,
  unlockSharedWithYou,
} from '../state/contactShareView';
import { elevation } from '../state/store';

export function SharedWithYou({ studentId }: { studentId: string | null | undefined }) {
  const enabled = contactShareViewOn.value;
  // Subscribe to elevation and sharedViewUnlock signals so Coach Mode / unlock updates trigger reload.
  const activeToken = studentId ? sharedViewCoachToken(studentId) : null;
  void elevation.value;
  void sharedViewUnlock.value;

  const [shares, setShares] = useState<SharedWithStudentItem[]>([]);
  const [unlocked, setUnlocked] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setError(null);
    if (!enabled || !studentId) {
      setShares([]);
      setUnlocked(false);
      return;
    }
    void (async () => {
      try {
        const res = await fetchSharedWithYou(studentId, activeToken);
        if (!live) return;
        if (res.status === 200) {
          setShares(res.body.shares ?? []);
          setUnlocked(res.body.detailsUnlocked === true);
        } else if (res.status === 403 && activeToken) {
          // Unlock expired on server; fall back to names-only view.
          const fallback = await fetchSharedWithYou(studentId, null);
          if (!live) return;
          setShares(fallback.status === 200 ? (fallback.body.shares ?? []) : []);
          setUnlocked(false);
        } else {
          setShares([]);
          setUnlocked(false);
        }
      } catch {
        if (!live) return;
        setShares([]);
        setUnlocked(false);
      }
    })();
    return () => {
      live = false;
    };
  }, [enabled, studentId, activeToken]);

  if (!enabled || !studentId || !shares.length) return null;

  const onUnlock = async () => {
    if (unlocking) return;
    setError(null);
    setUnlocking(true);
    try {
      const token = await unlockSharedWithYou(studentId);
      if (!token) return;
      const res = await fetchSharedWithYou(studentId, token);
      if (res.status === 200) {
        setShares(res.body.shares ?? []);
        setUnlocked(res.body.detailsUnlocked === true);
      } else {
        setError('Could not load shared contact details. Try again.');
      }
    } catch {
      setError('Could not load shared contact details. Check wifi and try again.');
    } finally {
      setUnlocking(false);
    }
  };

  return (
    <section class="swy" aria-label="Shared with you" data-testid="shared-with-you">
      <div class="section-label">Shared with you</div>
      <ul class="swy__list">
        {shares.map((item) => (
          <li class="swy__item" key={item.requestId} data-testid="swy-item">
            <div class="swy__family">{item.offeringStudentFirst}'s family</div>
            {unlocked && item.contacts?.length ? (
              <div class="swy__contacts">
                {item.contacts.map((c, idx) => (
                  <div class="swy__contact" key={`${item.requestId}-${idx}`} data-testid="swy-contact">
                    <div class="swy__cname">{c.name}</div>
                    {c.phone && <div class="swy__cfield">Phone: {c.phone}</div>}
                    {c.email && <div class="swy__cfield">Email: {c.email}</div>}
                  </div>
                ))}
              </div>
            ) : (
              <div class="swy__names">{item.offeringGuardianNames.join(', ')}</div>
            )}
          </li>
        ))}
      </ul>
      {!unlocked && (
        <button
          type="button"
          class="swy__unlock"
          disabled={unlocking}
          onClick={() => void onUnlock()}
          data-testid="swy-unlock"
        >
          {unlocking ? 'Unlocking…' : 'Unlock with coach PIN to see details'}
        </button>
      )}
      {error && (
        <div class="swy__error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
}
