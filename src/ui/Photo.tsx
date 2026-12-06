import { useEffect, useState } from 'preact/hooks';
import type { Attachment } from '../api';
import { initials } from '../domain/names';
import { cachedUrlSync, photoUrl } from '../photos/photoCache';

/** Newest attachment wins (uploadAttachment appends). A photo just taken on this iPad wins over both. */
export function pickPhoto(photos: Attachment[]): Attachment | null {
  return photos.length ? photos[photos.length - 1] : null;
}

export function PhotoImg({
  photos,
  localUrl,
  name,
  class: cls,
  mark,
}: {
  photos: Attachment[];
  localUrl?: string | null;
  name: string;
  class?: string;
  /** v1.14.87 (CALAHR item 9): the attendance mark, carried on the picture itself, so every view greys it the same way. */
  mark?: 'present' | 'absent' | 'blank';
}) {
  const state = mark ? ` photo-state--${mark}` : '';
  const att = pickPhoto(photos);
  // v1.14.83 (CALAHR item 5: Clay's card showed "CH" while his details showed the photo): the card and every details view draw
  // the SAME way: this iPad's saved copy if it has one, otherwise the photo's own address AT ONCE (it used to wait for the saved
  // copy, and a slow or stuck save left initials). Initials only when there is no photo or it really fails to load.
  const first = (): string | null => localUrl ?? (att ? cachedUrlSync(att) ?? att.url : null);
  const [url, setUrl] = useState<string | null>(first);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    let alive = true;
    setBroken(false);
    if (localUrl) {
      setUrl(localUrl);
      return;
    }
    if (!att) {
      setUrl(null);
      return;
    }
    const sync = cachedUrlSync(att);
    if (sync) setUrl(sync);
    else {
      setUrl(att.url);
      photoUrl(att).then((u) => alive && setUrl(u));
    }
    return () => {
      alive = false;
    };
  }, [att?.id, att?.url, localUrl]);

  const onError = () => {
    // the address failed (an expired Airtable link, no wifi): try this iPad's saved copy once, then initials
    if (att && url === att.url) {
      void photoUrl(att).then((u) => (u && u !== att.url ? setUrl(u) : setBroken(true)));
    } else setBroken(true);
  };

  if (!url || broken) {
    return (
      <div class={`photo-initials ${cls ?? ''}${state}`} aria-label={name}>
        <span>{initials(name)}</span>
      </div>
    );
  }
  return <img class={`photo-img ${cls ?? ''}${state}`} src={url} alt={name} draggable={false} referrerPolicy="no-referrer" onError={onError} />;
}
