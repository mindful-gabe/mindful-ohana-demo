// Family photos P1 UI (FAMILY_FLAG_PHOTOS, off by default).
// No feed and no infinite scroll: a family lands on its own child's profile, with child chips to switch. Under a small header
// (scrolls away, never sticky) come three blocks in this order: Photos of <child>, Photos you uploaded, All academy photos.
// Each block pages 24 at a time with Older / Newer buttons. Photo URLs come from the server per request and expire in minutes;
// they are never stored. The bell (top right) lists the family's own notifications; "Mark all read".
import { useEffect, useState } from 'preact/hooks';
import { ApiError, photos, type BellItem, type PhotoBlock, type PhotoSettings, type PhotoTile, type PhotoView } from './api';
import { attendanceSummary, tenure } from './domain';
import { Icon } from './icons';
import { me, screen, showToast } from './store';

const BLOCKS: { id: PhotoBlock; title: (name: string) => string }[] = [
  { id: 'tagged', title: (n) => `Photos of ${n}` },
  { id: 'uploads', title: () => 'Photos you uploaded' },
  { id: 'academy', title: () => 'All academy photos' },
];

const fmtDay = (d: string) => {
  const t = new Date(`${d}T12:00:00Z`);
  return Number.isFinite(t.getTime()) ? t.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : d;
};

export function PhotoBell() {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<{ unread: boolean; items: BellItem[] } | null>(null);
  const load = () =>
    photos
      .bell()
      .then(setData)
      .catch(() => undefined);
  useEffect(() => {
    void load();
    const t = setInterval(() => document.visibilityState === 'visible' && void load(), 60_000);
    return () => clearInterval(t);
  }, []);
  const unread = !!data?.unread; // Mindful Ohana D2.9: a dot, never a number
  return (
    <div class="ph-bell">
      <button type="button" class="ph-bell__btn" aria-expanded={open} aria-label={unread ? 'Notifications, something new' : 'Notifications'} onClick={() => setOpen(!open)}>
        <Icon name="bell" />
        {unread && <em class="f-dot" aria-hidden="true" />}
      </button>
      {open && (
        <div class="ph-bell__panel" role="dialog" aria-label="Notifications">
          {!data?.items.length ? (
            <p class="ph-muted">Nothing new yet.</p>
          ) : (
            <ul>
              {data.items.map((n) => (
                <li key={n.id} class={n.read ? 'is-read' : ''}>
                  <button
                    type="button"
                    class="ph-bell__item"
                    onClick={async () => {
                      await photos.read({ ids: [n.id] }).catch(() => undefined);
                      setOpen(false);
                      screen.value = { name: 'photos', id: n.childId };
                      void load();
                    }}
                  >
                    {n.text}
                    <small>{fmtDay(n.createdAt.slice(0, 10))}</small>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {unread && (
            <button
              type="button"
              class="f-link"
              onClick={async () => {
                await photos.read({ all: true }).catch(() => undefined);
                void load();
              }}
            >
              Mark all read
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function Tile({ p, onOpen, onLike }: { p: PhotoTile; onOpen: () => void; onLike: () => void }) {
  return (
    <figure class="ph-tile">
      <button type="button" class="ph-tile__img" onClick={onOpen} aria-label={`Photo from ${fmtDay(p.takenOn)} by ${p.uploader}`}>
        <img src={p.thumb} alt="" loading="lazy" />
      </button>
      <figcaption>
        <span>{fmtDay(p.takenOn)}</span>
        <span class="ph-muted">{p.uploader}</span>
        <button type="button" class={`ph-like ${p.liked ? 'is-on' : ''}`} aria-pressed={p.liked} aria-label={p.liked ? 'Unlike' : 'Like'} onClick={onLike}>
          ♥{p.likes != null ? ` ${p.likes}` : ''}
        </button>
      </figcaption>
    </figure>
  );
}

function Block({ childId, block, title }: { childId: string; block: PhotoBlock; title: string }) {
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ items: PhotoTile[]; older: boolean; newer: boolean } | null>(null);
  useEffect(() => {
    setData(null);
    photos
      .profile(childId, block, page)
      .then((r) => setData({ items: r.items, older: r.older, newer: r.newer }))
      .catch(() => setData({ items: [], older: false, newer: false }));
  }, [childId, block, page]);
  if (!data) return <section class="f-card ph-block" aria-busy="true"><h2>{title}</h2><p class="ph-muted">Loading…</p></section>;
  // "Photos of" hides itself when there are none; the others say so.
  if (!data.items.length && page === 0 && block === 'tagged') return null;
  const like = async (p: PhotoTile) => {
    try {
      const r = await photos.like(p.id, !p.liked);
      setData({ ...data, items: data.items.map((x) => (x.id === p.id ? { ...x, likes: r.likes, liked: r.liked } : x)) });
    } catch {
      showToast('Could not save that. Try again.');
    }
  };
  return (
    <section class="f-card ph-block">
      <h2>{title}</h2>
      {!data.items.length ? (
        <p class="ph-muted">No photos yet.</p>
      ) : (
        <div class="ph-grid">
          {data.items.map((p) => (
            <Tile key={p.id} p={p} onOpen={() => (screen.value = { name: 'photo', id: p.id, back: childId })} onLike={() => void like(p)} />
          ))}
        </div>
      )}
      {(data.newer || data.older) && (
        <div class="f-row-btns ph-pager">
          <button type="button" class="f-btn f-btn--ghost" disabled={!data.newer} onClick={() => setPage(page - 1)}>
            Newer
          </button>
          <button type="button" class="f-btn f-btn--ghost" disabled={!data.older} onClick={() => setPage(page + 1)}>
            Older
          </button>
        </div>
      )}
    </section>
  );
}

function SettingsCard({ childId, name }: { childId: string; name: string }) {
  const [s, setS] = useState<PhotoSettings | null>(null);
  useEffect(() => {
    photos
      .settings(childId)
      .then((r) => setS(r.settings))
      .catch(() => setS(null));
  }, [childId]);
  if (!s) return null;
  const rows: [keyof PhotoSettings, string, string][] = [
    ['profileVisible', `Share ${name}'s photos`, "Other signed-in families can open this profile and see photos you uploaded."],
    ['academyPhotoOptOut', `Keep ${name} out of academy photos for other families`, 'Staff still see them. Your family always does.'],
    ['allowParentUploadsOfMyChild', 'Let other families add photos of us', 'Staff add the tag; it shows on this profile.'],
  ];
  const save = async (k: keyof PhotoSettings, v: boolean) => {
    try {
      const r = await photos.saveSettings(childId, { [k]: v });
      setS(r.settings);
      showToast('Saved.');
    } catch {
      showToast('Could not save that. Try again.');
    }
  };
  return (
    <section class="f-card ph-settings">
      <h2>Photo settings</h2>
      {rows.map(([k, label, hint]) => (
        <label key={k} class="ph-toggle">
          <input type="checkbox" checked={s[k]} onChange={(e) => void save(k, (e.target as HTMLInputElement).checked)} />
          <span>
            <b>{label}</b>
            <small>{hint}</small>
          </span>
        </label>
      ))}
    </section>
  );
}

/** The landing page: your own child's profile (P1). */
export function PhotosScreen({ id }: { id?: string }) {
  const m = me.value;
  const kids = m?.children ?? [];
  const child = kids.find((c) => c.id === id) ?? kids[0];
  if (!m || !child) return <div class="f-page"><p class="ph-muted">No children on this account.</p></div>;
  const t = tenure(child.firstDay, m.today);
  const sum = attendanceSummary(child.history, m.today);
  return (
    <div class="f-page ph-page">
      <div class="ph-top">
        {kids.length > 1 && (
          <div class="ph-chips" role="tablist" aria-label="Your children">
            {kids.map((c) => (
              <button key={c.id} type="button" role="tab" aria-selected={c.id === child.id} class={`f-chip ${c.id === child.id ? 'is-on' : ''}`} onClick={() => (screen.value = { name: 'photos', id: c.id })}>
                {c.firstName}
              </button>
            ))}
          </div>
        )}
        <PhotoBell />
      </div>
      {/* The header card scrolls away with the page (never sticky) so the photos get the screen. Own family only. */}
      <header class="f-card ph-header">
        {child.photoUrl ? <img class="ph-header__portrait" src={child.photoUrl} alt="" /> : <span class="ph-header__portrait ph-header__initial">{child.firstName.slice(0, 1)}</span>}
        <div>
          <h1>
            {child.firstName} {child.lastName}
          </h1>
          {t && <p>{t.long === 'New this month' ? 'New this month' : `Attending ${t.long}`}</p>}
          {sum.rate !== null && <p>{sum.rate}% of classes in the last 60 days</p>}
        </div>
      </header>
      {BLOCKS.map((b) => (
        <Block key={`${child.id}:${b.id}`} childId={child.id} block={b.id} title={b.title(child.firstName)} />
      ))}
      <Classmates back={child.id} />
      <SettingsCard childId={child.id} name={child.firstName} />
    </div>
  );
}

/**
 * P1 "Classmates": a name list of children in the same classes whose families turned "Share my photos" on.
 * Hidden when the photo-profiles flag is off (the server answers 404) or nobody shares. No search, no whole-studio directory.
 */
function Classmates({ back }: { back: string }) {
  const [list, setList] = useState<{ id: string; label: string }[] | null>(null);
  useEffect(() => {
    photos.classmates().then((r) => setList(r.classmates)).catch(() => setList([]));
  }, []);
  if (!list || !list.length) return null;
  return (
    <section class="f-card ph-block ph-classmates" aria-label="Classmates">
      <h2>Classmates</h2>
      <p class="ph-muted">Families who chose to share their photos.</p>
      <div class="ph-chips">
        {list.map((c) => (
          <button key={c.id} type="button" class="f-chip" onClick={() => (screen.value = { name: 'classmate', id: c.id, back })}>
            {c.label}
          </button>
        ))}
      </div>
    </section>
  );
}

/** Another child's profile: first name + last initial and the photos that family uploaded. Nothing else. */
export function ClassmateScreen({ id, back }: { id: string; back?: string }) {
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ label: string; items: PhotoTile[]; older: boolean; newer: boolean } | null | 'gone'>(null);
  useEffect(() => {
    photos
      .classmate(id, page)
      .then((r) => setData({ label: r.child.label, items: r.items, older: r.older, newer: r.newer }))
      .catch(() => setData('gone'));
  }, [id, page]);
  const goBack = () => (screen.value = { name: 'photos', id: back });
  const likeIt = async (p: PhotoTile) => {
    if (!data || data === 'gone') return;
    try {
      const r = await photos.like(p.id, !p.liked);
      setData({ ...data, items: data.items.map((x) => (x.id === p.id ? { ...x, likes: r.likes, liked: r.liked } : x)) });
    } catch {
      showToast('Could not save that. Try again.');
    }
  };
  return (
    <div class="f-page ph-page">
      <button type="button" class="f-btn f-btn--ghost" onClick={goBack}>
        Back
      </button>
      {data === 'gone' ? (
        <p class="ph-muted">This profile isn't shared right now.</p>
      ) : !data ? (
        <p class="ph-muted">Loading…</p>
      ) : (
        <section class="f-card ph-block">
          <h1>{data.label}</h1>
          {!data.items.length ? (
            <p class="ph-muted">No shared photos yet.</p>
          ) : (
            <div class="ph-grid">
              {data.items.map((p) => (
                <Tile key={p.id} p={p} onOpen={() => (screen.value = { name: 'photo', id: p.id, back })} onLike={() => void likeIt(p)} />
              ))}
            </div>
          )}
          {(data.newer || data.older) && (
            <div class="f-row-btns ph-pager">
              <button type="button" class="f-btn f-btn--ghost" disabled={!data.newer} onClick={() => setPage(page - 1)}>
                Newer
              </button>
              <button type="button" class="f-btn f-btn--ghost" disabled={!data.older} onClick={() => setPage(page + 1)}>
                Older
              </button>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

export function PhotoScreen({ id, back }: { id: string; back?: string }) {
  const [p, setP] = useState<PhotoView | null | 'gone'>(null);
  useEffect(() => {
    photos
      .photo(id)
      .then(setP)
      .catch((e) => setP(e instanceof ApiError && e.status === 404 ? 'gone' : 'gone'));
  }, [id]);
  const goBack = () => (screen.value = { name: 'photos', ...(back ? { id: back } : {}) });
  return (
    <div class="f-page ph-view">
      <button class="f-back" onClick={goBack}>
        <Icon name="back" /> Photos
      </button>
      {p === null && <p class="ph-muted">Loading…</p>}
      {p === 'gone' && <p class="ph-muted">This photo isn't available.</p>}
      {p && p !== 'gone' && (
        <figure class="ph-full">
          <img src={p.display} alt={p.tags.length ? `Photo with ${p.tags.join(', ')}` : 'Academy photo'} />
          <figcaption>
            {fmtDay(p.takenOn)} · {p.uploader}
            {p.tags.length > 0 && <span> · {p.tags.join(', ')}</span>}
          </figcaption>
          <div class="f-row-btns">
            <button
              type="button"
              class={`ph-like ${p.liked ? 'is-on' : ''}`}
              aria-pressed={p.liked}
              onClick={async () => {
                const r = await photos.like(p.id, !p.liked).catch(() => null);
                if (r) setP({ ...p, likes: r.likes, liked: r.liked });
              }}
            >
              ♥{p.likes != null ? ` ${p.likes}` : ''}
            </button>
            {p.canDownload && (
              <a class="f-btn f-btn--ghost" href={p.display} download={`photo-${p.takenOn}.jpg`}>
                Download
              </a>
            )}
          </div>
        </figure>
      )}
    </div>
  );
}
