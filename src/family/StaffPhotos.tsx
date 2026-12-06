// Family photos P1 (§7 P1): the staff uploader at /family-staff > Photos.
// Behind FAMILY_FLAG_PHOTOS. Uploads need the PERSONAL coach PIN handoff (the server answers 403 for the shared PIN).
//   1. Pick the date, the class, and who is in the photos (roster tagging; leave empty for an academy photo).
//   2. Pick photos. Each one is redrawn on a canvas twice (thumb 400 px, display 1600 px, JPEG): that drops EXIF/GPS. The
//      browser PUTs straight to the private store with 5-minute presigned URLs (no image bytes pass through our server), then
//      asks the server to finalize (it re-checks the first 64 KB: JPEG, no EXIF/XMP/GPS, size limits).
//   3. "Needs tags": live photos with nobody tagged; tag them from a class roster, or delete them.
import { useEffect, useState } from 'preact/hooks';
import { ApiError, staffPhotos } from './api';

const msg = (e: unknown) => (e instanceof ApiError ? e.message : 'Please try again.');
export const BATCH_MAX = 200;
const SIZES = { thumb: { side: 400, max: 300_000 }, display: { side: 1600, max: 2_500_000 } } as const;

/** Swappable in tests (happy-dom has no canvas encoder). */
export const photoPrep = {
  async toJpeg(file: Blob, side: number, maxBytes: number): Promise<Blob> {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((ok, bad) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = () => bad(new Error('image'));
        i.src = url;
      });
      const k = Math.min(1, side / Math.max(img.naturalWidth || img.width, img.naturalHeight || img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round((img.naturalWidth || img.width) * k));
      c.height = Math.max(1, Math.round((img.naturalHeight || img.height) * k));
      c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
      for (let q = 0.85; q > 0.3; q -= 0.15) {
        const b = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/jpeg', q));
        if (b && b.size <= maxBytes) return b;
      }
      throw new Error('too_big');
    } finally {
      URL.revokeObjectURL(url);
    }
  },
  put: (url: string, headers: Record<string, string>, body: Blob) => fetch(url, { method: 'PUT', headers, body }),
};

const todayHst = () => new Date(Date.now() - 10 * 3600e3).toISOString().slice(0, 10);

function RosterPicker({ classes, classId, setClassId, picked, setPicked, label }: { classes: { id: string; name: string }[]; classId: string; setClassId: (v: string) => void; picked: Set<string>; setPicked: (s: Set<string>) => void; label: string }) {
  const [roster, setRoster] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    setRoster(null);
    if (classId) staffPhotos.roster(classId).then((r) => setRoster(r.students)).catch(() => setRoster([]));
  }, [classId]);
  return (
    <div class="s-photos__roster">
      <label class="f-field">
        <span>Class</span>
        <select value={classId} onChange={(e) => (setClassId((e.target as HTMLSelectElement).value), setPicked(new Set()))}>
          <option value="">Pick a class…</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {classId && roster === null && <p class="s-empty">Loading the roster…</p>}
      {roster && roster.length === 0 && <p class="s-empty">Nobody is enrolled in this class.</p>}
      {roster && roster.length > 0 && (
        <fieldset class="s-photos__kids">
          <legend>{label}</legend>
          {roster.map((k) => (
            <label key={k.id} class="s-check">
              <input
                type="checkbox"
                checked={picked.has(k.id)}
                onChange={(e) => {
                  const n = new Set(picked);
                  if ((e.target as HTMLInputElement).checked) n.add(k.id);
                  else n.delete(k.id);
                  setPicked(n);
                }}
              />{' '}
              {k.name}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

export function PhotosDesk({ say }: { say: (t: string) => void }) {
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [date, setDate] = useState(todayHst());
  const [classId, setClassId] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [result, setResult] = useState<{ ok: number; failed: string[] } | null>(null);
  const [needs, setNeeds] = useState<{ id: string; takenOn: string; thumb: string }[] | null>(null);
  const [tagFor, setTagFor] = useState<string | null>(null);
  const [tagClass, setTagClass] = useState('');
  const [tagPicked, setTagPicked] = useState<Set<string>>(new Set());
  const loadNeeds = () => staffPhotos.needsTags().then((r) => setNeeds(r.items)).catch(() => setNeeds([]));
  useEffect(() => {
    staffPhotos.classes().then((r) => setClasses(r.classes)).catch((e) => say(msg(e)));
    loadNeeds();
  }, []);

  const upload = async () => {
    if (!files.length || busy) return;
    setResult(null);
    const failed: string[] = [];
    let ok = 0;
    try {
      for (let i = 0; i < files.length; i += BATCH_MAX) {
        const part = files.slice(i, i + BATCH_MAX);
        const slots = await staffPhotos.uploads({ count: part.length, takenOn: date, childIds: [...picked], ...(classId ? { classId } : {}) });
        for (let j = 0; j < part.length; j++) {
          const f = part[j];
          const slot = slots.photos[j];
          setBusy(`Uploading ${i + j + 1} of ${files.length}…`);
          try {
            const thumb = await photoPrep.toJpeg(f, SIZES.thumb.side, SIZES.thumb.max);
            const display = await photoPrep.toJpeg(f, SIZES.display.side, SIZES.display.max);
            const a = await photoPrep.put(slot.put.thumb.url, slot.put.thumb.headers, thumb);
            const b = await photoPrep.put(slot.put.display.url, slot.put.display.headers, display);
            if (!a.ok || !b.ok) throw new Error('put');
            await staffPhotos.finalize(slot.id);
            ok++;
          } catch (e) {
            failed.push(`${f.name}: ${e instanceof ApiError ? e.message : 'could not be uploaded'}`);
          }
        }
      }
    } catch (e) {
      say(msg(e));
    }
    setBusy(null);
    setResult({ ok, failed });
    if (ok) {
      setFiles([]);
      say(`${ok} photo${ok === 1 ? '' : 's'} added${picked.size ? '' : ' (no one tagged: see Needs tags)'}.`);
    }
    loadNeeds();
  };

  return (
    <>
      <div class="s-head">
        <h1>Photos</h1>
        <p>Add class photos. Families see a photo of their child only when the child is tagged and a photo release is on file; untagged photos wait in Needs tags.</p>
      </div>
      <section class="s-card s-photos" aria-label="Add photos">
        <h2>Add photos</h2>
        <label class="f-field">
          <span>Date taken</span>
          <input type="date" value={date} max={todayHst()} onInput={(e) => setDate((e.target as HTMLInputElement).value)} />
        </label>
        <RosterPicker classes={classes} classId={classId} setClassId={setClassId} picked={picked} setPicked={setPicked} label="Who is in these photos? (leave empty for a studio photo)" />
        <label class="f-btn f-btn--ghost s-photos__pick">
          {files.length ? `${files.length} photo${files.length === 1 ? '' : 's'} picked` : 'Pick photos'}
          <input type="file" accept="image/*" multiple style={{ display: 'none' }} onChange={(e) => setFiles([...((e.target as HTMLInputElement).files || [])])} />
        </label>
        <button class="f-btn f-btn--primary" disabled={!files.length || !!busy || !date} onClick={() => void upload()}>
          {busy || `Upload${files.length ? ` ${files.length}` : ''}`}
        </button>
        <p class="s-note">Photos are resized on this device first; location and camera data are removed before anything is sent.</p>
        {result && (
          <div class="s-photos__result" role="status">
            {result.ok > 0 && <p>{result.ok} added.</p>}
            {result.failed.map((f) => (
              <p key={f} class="s-photos__fail">
                {f}
              </p>
            ))}
          </div>
        )}
      </section>
      <section class="s-card s-photos" aria-label="Needs tags">
        <h2>Needs tags {needs && needs.length > 0 ? `(${needs.length})` : ''}</h2>
        {needs && needs.length === 0 && <p class="s-empty">Every photo has someone tagged.</p>}
        <ul class="s-photos__grid">
          {(needs || []).map((p) => (
            <li key={p.id} class="s-photos__tile">
              <img src={p.thumb} alt={`Untagged photo from ${p.takenOn}`} loading="lazy" />
              <small>{p.takenOn}</small>
              {tagFor === p.id ? (
                <div class="s-photos__tagger">
                  <RosterPicker classes={classes} classId={tagClass} setClassId={setTagClass} picked={tagPicked} setPicked={setTagPicked} label="Who is in this photo?" />
                  <button
                    class="f-btn f-btn--primary f-btn--small"
                    disabled={!tagPicked.size}
                    onClick={async () => {
                      try {
                        await staffPhotos.tag(p.id, [...tagPicked]);
                        say('Tagged.');
                        setTagFor(null);
                        setTagPicked(new Set());
                        loadNeeds();
                      } catch (e) {
                        say(msg(e));
                      }
                    }}
                  >
                    Save tags
                  </button>
                  <button class="f-btn f-btn--ghost f-btn--small" onClick={() => setTagFor(null)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <div class="s-photos__actions">
                  <button class="f-btn f-btn--small" onClick={() => (setTagFor(p.id), setTagPicked(new Set()))}>
                    Tag
                  </button>
                  <button
                    class="f-btn f-btn--ghost f-btn--small"
                    onClick={async () => {
                      if (!confirm('Delete this photo for everyone?')) return;
                      try {
                        await staffPhotos.remove(p.id);
                        say('Deleted.');
                        loadNeeds();
                      } catch (e) {
                        say(msg(e));
                      }
                    }}
                  >
                    Delete
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
