// v1.9.3 (Gabe, 18 Nov 2026): Lost & Found. Coach mode: "Left-behind items" (end of day) -> photos + note -> one text per
// guardian of today's Present students into the coach review queue. Office: the list with Unclaimed / Claimed by X /
// Donated and parents' "This might be ours" requests from the public /lost page.
import { SoonTile } from './Disabled';
import { officeStatus } from '../state/office';
import { useEffect, useRef, useState } from 'preact/hooks';
import { formatMonthDay } from '../domain/dates';
import { coachModeOn } from '../state/rosterMode';
import {
  LF_MAX_PHOTOS,
  addLostPhotos,
  closeLostFound,
  loadLostItems,
  lostBusy,
  lostDone,
  lostFoundOn,
  lostItems,
  lostItemsError,
  lostNote,
  lostOpen,
  lostPhotos,
  openLostFound,
  removeLostPhoto,
  setLostItemStatus,
  submitLostFound,
} from '../state/lostFound';
import { messagesOpen } from '../state/messages';
import type { LostFoundItem } from '../api';

const BagIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path d="M6 8h12l-1 12H7L6 8z" />
    <path d="M9 8V6a3 3 0 0 1 6 0v2" />
  </svg>
);

/** Footer button in Coach mode (only where the server has Lost & Found on). */
export function LeftBehindButton() {
  if (!coachModeOn.value || !officeStatus.value) return null;
  if (!lostFoundOn()) return <SoonTile class="lf-btn" label="Left-behind items" icon={<BagIcon size={18} />} testId="soon-lostfound" />; // v1.11.0
  return (
    <button class="lf-btn" onClick={openLostFound} aria-label="Left-behind items: photos for Lost & Found">
      <BagIcon size={18} />
      <span class="lf-btn__label">Left-behind items</span>
      {/* v1.14.21 (design review item 7): phones show a short label instead of the bare icon */}
      <span class="lf-btn__short" aria-hidden="true">Left-behind</span>
    </button>
  );
}

export function LostFoundSheet() {
  const open = lostOpen.value;
  const fileRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !lostBusy.value) closeLostFound();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open]);
  if (!open) return null;
  const photos = lostPhotos.value;
  const busy = lostBusy.value;
  const done = lostDone.value;
  return (
    <div class="modal-wrap lf-wrap" role="dialog" aria-label="Left-behind items">
      <div class="lf-sheet">
        <div class="lf-sheet__bar">
          <h2>
            <BagIcon size={22} /> Left-behind items
          </h2>
          <button class="msg-btn" onClick={closeLostFound} disabled={!!busy}>
            {done ? 'Done' : 'Cancel'}
          </button>
        </div>
        {done ? (
          <div class="lf-done">
            <p>
              <b>Saved.</b> It is on the Lost &amp; Found page now (photos and date only, no names).
            </p>
            <p>
              {/* GDB-25 (Gabe): no text per guardian from here any more. The ONE Lost & Found card in Messages picks the classes and
                  the day, shows who gets it, and sends each guardian a personal copy. */}
              Next: in Messages, the <b>Lost &amp; Found</b> card picks the classes (3, 4, 5 PM) and the day, shows who gets the text, and sends it with one tap. Nothing was sent yet.
            </p>
            <div class="lf-actions">
              <button class="msg-btn msg-btn--primary" onClick={() => ((messagesOpen.value = true), closeLostFound())}>
                Open Messages
              </button>
              <button class="msg-btn" onClick={() => (lostDone.value = null)}>
                Add another item
              </button>
            </div>
          </div>
        ) : (
          <>
            <p class="lf-lede">Take a photo of each item left at the studio. Then the Lost &amp; Found card in Messages texts the families of the classes you pick, with a link to the Lost &amp; Found page.</p>
            <div class="lf-photos">
              {photos.map((p, i) => (
                <div class="lf-photo" key={p.url || i}>
                  {p.url ? <img src={p.url} alt={`Photo ${i + 1}`} /> : <span>Photo {i + 1}</span>}
                  <button class="lf-photo__x" aria-label={`Remove photo ${i + 1}`} onClick={() => removeLostPhoto(i)} disabled={!!busy}>
                    ×
                  </button>
                </div>
              ))}
              {photos.length < LF_MAX_PHOTOS && (
                <button class="lf-add" onClick={() => fileRef.current?.click()} disabled={!!busy}>
                  <span class="lf-add__plus">+</span>
                  {photos.length ? 'Another photo' : 'Take photo'}
                </button>
              )}
            </div>
            <input
              ref={fileRef}
              class="lf-file"
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              onChange={(e) => {
                const t = e.target as HTMLInputElement;
                void addLostPhotos(t.files).finally(() => (t.value = ''));
              }}
            />
            <label class="lf-note">
              Note (optional, shown on the public page: no names)
              <input value={lostNote.value} maxLength={200} placeholder="e.g. blue water bottle, size 2 gi top" onInput={(e) => (lostNote.value = (e.target as HTMLInputElement).value)} disabled={!!busy} />
            </label>
            <div class="lf-actions">
              <button class="msg-btn msg-btn--primary" disabled={!photos.length || !!busy} onClick={() => void submitLostFound()}>
                {busy ?? 'Save + draft texts for review'}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

const STATUS_LABEL = (it: LostFoundItem) => (it.status === 'claimed' ? `Claimed by ${it.claimedBy ?? '?'}` : it.status === 'donated' ? 'Donated' : 'Unclaimed');

/** Office tab. */
export function OfficeLostFound() {
  useEffect(() => {
    void loadLostItems();
  }, []);
  const items = lostItems.value;
  if (lostItemsError.value) return <div class="office__error">{lostItemsError.value}</div>;
  if (!items) return <div class="office__empty">Loading Lost &amp; Found…</div>;
  return (
    <div class="lf-office">
      <p class="office__hint">
        Public page: <b>{typeof location !== 'undefined' ? `${location.host}/lost` : '/lost'}</b> (unclaimed items, photos + date + note, no names). Items drop off after 60 days, or when marked claimed or donated.
      </p>
      {!items.length && <div class="office__empty">No left-behind items yet. Coaches add them from Coach mode (Left-behind items).</div>}
      <div class="lf-list">
        {items.map((it) => (
          <LostRow key={it.id} it={it} />
        ))}
      </div>
    </div>
  );
}

function LostRow({ it }: { it: LostFoundItem }) {
  const [name, setName] = useState('');
  const claims = it.claims ?? [];
  return (
    <article class={`lf-item lf-item--${it.status}`}>
      <div class="lf-item__photos">
        {(it.photoUrls ?? []).slice(0, 4).map((u, i) => (
          <img key={u} src={u} alt={`Item photo ${i + 1}`} loading="lazy" />
        ))}
      </div>
      <div class="lf-item__body">
        <div class="lf-item__head">
          <b>{it.note || 'Item'}</b>
          <span class={`stage lf-status lf-status--${it.status}`}>{STATUS_LABEL(it)}</span>
        </div>
        <div class="lf-item__meta">Found {formatMonthDay(it.foundOn)}</div>
        {claims.length > 0 && (
          <ul class="lf-claims">
            {claims.map((c) => (
              <li key={c.id}>
                <b>{c.name}</b> · {c.phone}
                {c.message ? ` · ${c.message}` : ''} <small>says it might be theirs</small>
                {it.status === 'unclaimed' && (
                  <button class="msg-btn lf-mini" onClick={() => void setLostItemStatus(it.id, 'claimed', c.name)}>
                    Claimed by {c.name.split(' ')[0]}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div class="lf-item__actions">
          {it.status === 'unclaimed' ? (
            <>
              <input class="lf-claimed-input" placeholder="Claimed by (name)" value={name} maxLength={60} onInput={(e) => setName((e.target as HTMLInputElement).value)} />
              <button class="msg-btn" disabled={name.trim().length < 2} onClick={() => void setLostItemStatus(it.id, 'claimed', name.trim())}>
                Claimed
              </button>
              <button class="msg-btn msg-btn--ghost" onClick={() => void setLostItemStatus(it.id, 'donated')}>
                Donated
              </button>
            </>
          ) : (
            <button class="msg-btn msg-btn--ghost" onClick={() => void setLostItemStatus(it.id, 'unclaimed')}>
              Back to unclaimed
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
