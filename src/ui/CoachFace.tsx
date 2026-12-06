// v1.14.137 (Gabe's priority; CALAHR on TEST 1.14.135 item 2: "Who are you?" showed only initials and names): one coach tile for
// every coach picker (the lock screen's "Who's coaching?", "Who are you?", "Who is reviewing?"). The photo is, in order: the
// roster's own staff photo for that coach (the same picture the roster card shows), the server's coach photo (trusted devices
// only, v1.14.133), then a coloured initials tile.
import { useState } from 'preact/hooks';
import { displayTitle } from '../config/studio';
import { loginCoachPhotos } from '../state/coachLogin';
import { serverRows } from '../state/store';

type Coach = { key: string; first: string; title: string };
const plain = (s: string) => s.replace(/^\s*coach\s+/i, '').trim().toLowerCase();

/** The roster's photo URL for this coach: a staff row (not a student) whose first name is the coach's. */
export function rosterCoachPhoto(first: string): string | null {
  const f = plain(first);
  if (!f) return null;
  for (const r of serverRows.value) {
    if (r.role === 'student' || !r.photos?.length) continue;
    if (plain(r.studentName).split(/\s+/)[0] !== f) continue;
    const url = r.photos[r.photos.length - 1]?.url;
    if (url) return url;
  }
  return null;
}

export function coachPhotoUrl(c: Coach): string | null {
  return rosterCoachPhoto(c.first) ?? loginCoachPhotos.value[c.key] ?? null;
}

const TILE_COLORS = ['#3d6b94', '#8a5a44', '#4f7a55', '#7a4f7a', '#5a6f8a', '#94703d'];
/** The coach's photo, or a styled initials tile (also when the photo fails to load). */
export function CoachFace({ coach }: { coach: Coach }) {
  const url = coachPhotoUrl(coach);
  const [broken, setBroken] = useState<string | null>(null);
  if (url && broken !== url) return <img class="coach-tile__photo" src={url} alt="" draggable={false} onError={() => setBroken(url)} data-testid="coach-photo" />;
  const hue = TILE_COLORS[[...coach.key].reduce((n, ch) => n + ch.charCodeAt(0), 0) % TILE_COLORS.length];
  return <span class="coach-tile__photo coach-tile__initials" style={{ background: hue }} aria-hidden="true">{coach.first.slice(0, 1).toUpperCase()}</span>;
}

/** A photo tile with the name and title underneath (big iPad targets). */
export function CoachTile({ coach, onPick }: { coach: Coach; onPick: () => void }) {
  return (
    <button type="button" class="coach-tile" onClick={onPick} aria-label={`${coach.first}, ${displayTitle(coach.title)}`} data-testid="coach-tile">
      <CoachFace coach={coach} />
      <b class="coach-tile__name">{coach.first}</b>
      <small class="coach-tile__title">{displayTitle(coach.title)}</small>
    </button>
  );
}
