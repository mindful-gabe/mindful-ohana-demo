// In-app update prompt, shown next to the TEST MODE strip so it never covers
// the date header. Only renders when a genuinely newer version is available.
// v1.14: "Tap to update" sits right next to the LIVE / TEST badge on every screen (iPad and phone);
// tapping sends any waiting changes first, then applies the update (tapToUpdate).
import { updateStatus } from '../state/appUpdate';
import { tapToUpdate } from './NewVersionBanner';

export function UpdatePrompt({ variant }: { variant: 'footer' | 'lock' }) {
  const s = updateStatus.value;
  if (s.kind !== 'available' && s.kind !== 'applying') return null;
  const label = s.kind === 'applying' ? 'Updating…' : variant === 'footer' ? 'Tap to update' : `New version (v${s.publishedVersion}) — tap to update`;
  return (
    <button
      type="button"
      class={`update-prompt update-prompt--${variant}`}
      onClick={() => void tapToUpdate()}
      disabled={s.kind === 'applying'}
      title={s.kind === 'available' ? `New version v${s.publishedVersion}` : undefined}
      aria-label={s.kind === 'available' ? `New version v${s.publishedVersion}. Tap to update.` : 'Updating'}
    >
      {/* v1.14.25: on a phone the footer pill says just "Update" so the footer row still fits (Gabe: never cover anything) */}
      {variant === 'footer' && s.kind === 'available' ? (
        <>
          <span class="update-prompt__long">{label}</span>
          <span class="update-prompt__short">Update</span>
        </>
      ) : (
        label
      )}
    </button>
  );
}
