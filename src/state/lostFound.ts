// v1.9.3 (Gabe, 18 Nov 2026): Lost & Found. End of day in Coach mode: photos of left-behind items + an optional note.
// Then ONE proposed text per guardian of the students marked Present on that day, into the coach review queue
// (Messages). Nothing is sent from here: each text needs a reviewer's approval and then goes out via Quo (the TEST
// allowlist still applies). Every text links to the same permanent public page, <site>/lost (photos, date, note; no names).
import { adminToken } from './adminSession';
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type GuardianContact, type LostFoundItem, type RosterRow } from '../api';
import { messages, queueProposal, reviewApprove, reviewSend } from './messages';
import { elevation, requestPin, rows as liveRows, classes as liveClasses, selectedDate, showToast } from './store';
import { activeReviewer, reviewersInfo, reviewSignInOpen } from './review';
import { classTimeMinutes } from '../domain/roster';
import { addDays, todayInStudioTz } from '../domain/dates';
import { dayWord } from '../domain/absenceTexts';
import { officeStatus } from './office';
import { randomId } from '../lib/sha256';
import { studio } from '../config/studio';

export const LF_MAX_PHOTOS = 4;
export const lostOpen = signal(false);
export const lostPhotos = signal<{ blob: Blob; url: string }[]>([]);
export const lostNote = signal('');
export const lostBusy = signal<string | null>(null);
export const lostDone = signal<{ item: LostFoundItem; texts: number; noPhone: number; skipped: number } | null>(null);
/** Office list. */
export const lostItems = signal<LostFoundItem[] | null>(null);
export const lostItemsError = signal<string | null>(null);

export const lostFoundOn = () => !!officeStatus.value?.lostFound;

/**
 * The text (the reviewer's signature is added at send: "Aloha, Coach Milo (drafted with some AI help)").
 * GDB-25 (Gabe 30 Nov 2026): personal: "Aloha <guardian first name>, …" ({guardian}); {dayword} = today / yesterday / on Monday;
 * and the pickup note ("The item is available for pickup in the storage shed outside the studio entrance.") is ALWAYS in it,
 * even if the studio wording leaves it out. Same rule as server/lostFound.mjs lostFoundText.
 */
export function lostFoundText(origin: string, opts: { guardianFirst?: string | null; dayword?: string } = {}): string {
  // Platform phase 4: the wording is the studio's (voice.lostFound.text, "{url}" = this site's /lost page).
  const v = studio.voice.lostFound;
  const link = `${origin.replace(/\/+$/, '')}/lost`;
  let t = v.text.split('{url}').join(link).split('{guardian}').join(opts.guardianFirst?.trim() || 'there').split('{dayword}').join(opts.dayword || 'today');
  if (v.pickupNote && !t.includes(v.pickupNote)) {
    const at = t.indexOf(`${link}.`); // right after the photos link sentence, else at the end
    t = at >= 0 ? `${t.slice(0, at + link.length + 1)} ${v.pickupNote}${t.slice(at + link.length + 1)}` : `${t} ${v.pickupNote}`;
  }
  return t;
}

/** "Leah Test" -> "Leah". */
export const firstNameOf = (name: string | null | undefined) => String(name ?? '').trim().split(/\s+/)[0] || '';

const coachToken = () => {
  // v1.14.38 (review): inside Admin, Office's own Admin session (claims and status changes need Admin); else Coach mode's
  const a = adminToken();
  if (a) return a;
  const e = elevation.value;
  return e && e.expiresAt > Date.now() && (e.role === 'coach' || e.role === 'admin') ? e.token : null;
};

/** Students who came that day (Present, any class). Staff rows are not families. */
export function presentStudents(rows: RosterRow[], date: string): RosterRow[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (r.role !== 'student' || !r.present || r.date !== date) return false;
    const k = r.studentId || r.id;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const phoneKey = (p: string | null | undefined) => String(p ?? '').replace(/\D/g, '').slice(-10);

/** One entry per guardian phone (siblings share one text; a family in two classes that day too). Guardians with no phone are counted, not queued. */
export function guardianTexts(pairs: { row: RosterRow; guardians: GuardianContact[] }[]): { phone: string; name: string; students: string[] }[] {
  const by = new Map<string, { phone: string; name: string; students: string[] }>();
  for (const { row, guardians } of pairs)
    for (const g of guardians) {
      const k = phoneKey(g.phone);
      if (k.length !== 10) continue;
      const e = by.get(k) ?? { phone: g.phone!, name: g.name, students: [] };
      if (!e.students.includes(row.studentName)) e.students.push(row.studentName);
      by.set(k, e);
    }
  return [...by.values()];
}

/** Shrink a camera photo to <= 1280 px JPEG (iPad photos are 3-6 MB; the server takes <= 1.5 MB). */
export async function shrinkPhoto(file: Blob, max = 1280, quality = 0.75): Promise<Blob> {
  try {
    if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') return file;
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k);
    c.height = Math.round(bmp.height * k);
    const ctx = c.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const out = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', quality));
    return out && out.size > 0 ? out : file;
  } catch {
    return file;
  }
}

export async function addLostPhotos(files: FileList | File[] | null) {
  const list = files ? Array.from(files) : [];
  const room = LF_MAX_PHOTOS - lostPhotos.value.length;
  if (list.length > room) showToast(`Up to ${LF_MAX_PHOTOS} photos per item.`, 'warn');
  const add: { blob: Blob; url: string }[] = [];
  for (const f of list.slice(0, Math.max(0, room))) {
    if (!/^image\//.test(f.type)) continue;
    const blob = await shrinkPhoto(f);
    add.push({ blob, url: typeof URL !== 'undefined' && URL.createObjectURL ? URL.createObjectURL(blob) : '' });
  }
  lostPhotos.value = [...lostPhotos.value, ...add];
}

export function removeLostPhoto(i: number) {
  const p = lostPhotos.value[i];
  if (p?.url && typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(p.url);
  lostPhotos.value = lostPhotos.value.filter((_, j) => j !== i);
}

export function openLostFound() {
  lostDone.value = null;
  lostOpen.value = true;
}
export function closeLostFound() {
  lostOpen.value = false;
  for (const p of lostPhotos.value) if (p.url && typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(p.url);
  lostPhotos.value = [];
  lostNote.value = '';
  lostBusy.value = null;
}

const errText = (e: unknown, what: string) => (e instanceof NetworkError ? `${what} needs wifi. Nothing was lost: try again.` : e instanceof ApiError && e.status === 413 ? 'That photo is too big. Try again.' : `${what} did not work. Try again.`);

/** Save the item + photos, then draft one text per guardian of today's Present students. */
export async function submitLostFound(_origin = typeof location !== 'undefined' ? location.origin : ''): Promise<boolean> {
  if (!lostPhotos.value.length) {
    showToast('Take at least one photo first.', 'warn');
    return false;
  }
  // v1.14.6 (Gabe 2:43 PM): from the end-of-day review a coach may only have the personal (review) PIN. Ask for the coach
  // PIN here instead of failing (on a phone, the one phone sign-in covers it).
  const token = coachToken() ?? (await requestPin('coach', 'Saving left-behind items needs the coach PIN.'))?.token ?? null;
  if (!token) {
    showToast('Lost & Found needs the coach PIN. Nothing was saved.', 'warn');
    return false;
  }
  if (!lostPhotos.value.length) {
    showToast('Take at least one photo first.', 'warn');
    return false;
  }
  const date = selectedDate.value;
  let item: LostFoundItem;
  try {
    lostBusy.value = 'Saving photos…';
    item = (await api.createLostItem({ note: lostNote.value.trim() || undefined, foundOn: date, requestId: `lf-${randomId()}`.slice(0, 40) }, token)).item;
    for (const p of lostPhotos.value) item = (await api.uploadLostPhoto(item.id, p.blob, token)).item;
  } catch (e) {
    lostBusy.value = null;
    showToast(errText(e, 'Saving the photos'), 'error', 4200);
    return false;
  }
  // GDB-25 (Gabe 30 Nov 2026): no more one card per guardian here. The ONE Lost & Found card in Messages picks the classes and
  // the date, shows who gets it, and sends a personal copy to each guardian (each through the per-item approve + send path).
  lostBusy.value = null;
  lostDone.value = { item, texts: 0, noPhone: 0, skipped: 0 };
  lfDate.value = date;
  for (const p of lostPhotos.value) if (p.url && typeof URL !== 'undefined' && URL.revokeObjectURL) URL.revokeObjectURL(p.url);
  lostPhotos.value = [];
  lostNote.value = '';
  showToast('Item saved. Text the families from the Lost & Found card in Messages. Nothing was sent.');
  return true;
}

// ---------- GDB-25: the ONE Lost & Found card (class + date pickers, recipients, one Send) ----------
/**
 * The class picker's slots. Real MiMA classes (Mon-Thu) start at 3:10 PM (Mini Ninjas), 4 PM (Samurai Squad) and 5 PM / 5:05 PM
 * (Mini Ninjas, Teen and Adult): a class belongs to a slot by the HOUR it starts (classTimeMinutes on the class name), so 3:10 is
 * "3 PM" and 5:05 is "5 PM". A class at any other hour (e.g. a Saturday morning class) is in no slot.
 */
export const LF_SLOTS = [
  { id: '3pm', label: '3 PM', hour: 15 },
  { id: '4pm', label: '4 PM', hour: 16 },
  { id: '5pm', label: '5 PM', hour: 17 },
] as const;
export type LfSlot = (typeof LF_SLOTS)[number]['id'];
export const LF_ALL_SLOTS: LfSlot[] = LF_SLOTS.map((s) => s.id);

/** "Mon 3:10pm Mini Ninjas" -> '3pm'; "Sat 10am …" -> null. */
export function slotOfClass(label: string | null | undefined): LfSlot | null {
  const min = classTimeMinutes(String(label ?? ''));
  if (min >= 24 * 60) return null;
  return LF_SLOTS.find((s) => Math.floor(min / 60) === s.hour)?.id ?? null;
}

/** Students marked Present that day in ANY of the picked classes (one row per student, even if in two picked classes). */
export function studentsInSlots(rows: RosterRow[], classLabels: Map<string, string>, date: string, slots: readonly LfSlot[]): RosterRow[] {
  const want = new Set(slots);
  return presentStudents(rows.filter((r) => {
    const slot = slotOfClass(classLabels.get(r.classId) ?? r.className ?? '');
    return !!slot && want.has(slot);
  }), date);
}

/** GDB-25 review fix 1: the list is only good for the date + classes it was loaded for. */
export const lfKey = (date: string, slots: readonly LfSlot[]) => `${date}|${[...slots].sort().join(',')}`;
/** GDB-25 review fix 3: the day picker reaches back 6 days at most, so the text's "on Monday" is never ambiguous. */
export const LF_MAX_DAYS_BACK = 6;
export const lfMinDate = (today = todayInStudioTz()) => addDays(today, -LF_MAX_DAYS_BACK);
export const lfDateAllowed = (date: string, today = todayInStudioTz()) => /^\d{4}-\d{2}-\d{2}$/.test(date) && date >= lfMinDate(today) && date <= today;
/** Sets the card's day (ignored outside the last 7 days, today included). */
export function setLfDate(date: string, today = todayInStudioTz()): boolean {
  if (!lfDateAllowed(date, today)) return false;
  lfDate.value = date;
  return true;
}

export interface LfRecipient { phone: string; name: string; firstName: string; students: string[] }
export const lfDate = signal<string>(todayInStudioTz());
export const lfSlots = signal<LfSlot[]>([...LF_ALL_SLOTS]);
export const lfRecipients = signal<{ key: string; list: LfRecipient[]; noPhone: number; students: number } | null>(null);
export const lfLoading = signal(false);
export const lfSending = signal(false);

export function toggleLfSlot(id: LfSlot) {
  const on = lfSlots.value.includes(id);
  lfSlots.value = LF_ALL_SLOTS.filter((s) => (s === id ? !on : lfSlots.value.includes(s)));
}

/** Who gets the Lost & Found text for this date + these classes (guardians deduped by phone across siblings and classes). */
export async function loadLfRecipients(date = lfDate.value, slots = lfSlots.value): Promise<void> {
  const key = lfKey(date, slots);
  const token = coachToken();
  if (!token || !slots.length) {
    lfRecipients.value = { key, list: [], noPhone: 0, students: 0 };
    return;
  }
  lfLoads += 1; // overlapping loads (a quick re-tick): still "loading" until the last one is done
  lfLoading.value = true;
  try {
    // The date on screen: the rows with this iPad's pending marks; another date: that day's roster from the server.
    const roster = date === selectedDate.value && liveRows.value.length && liveClasses.value.length ? { rows: liveRows.value, classes: liveClasses.value as { id: string; label: string }[] } : await api.getRoster(date);
    const labels = new Map(roster.classes.map((c) => [c.id, c.label] as [string, string]));
    const kids = studentsInSlots(roster.rows, labels, date, slots);
    const pairs: { row: RosterRow; guardians: GuardianContact[] }[] = [];
    let noPhone = 0;
    for (const row of kids) {
      try {
        const g = (await api.getGuardians(row.id, token)).guardians;
        if (!g.some((x) => phoneKey(x.phone).length === 10)) noPhone += 1;
        pairs.push({ row, guardians: g });
      } catch {
        noPhone += 1;
      }
    }
    const list = guardianTexts(pairs).map((t) => ({ ...t, firstName: firstNameOf(t.name) }));
    if (lfKey(lfDate.value, lfSlots.value) === key) lfRecipients.value = { key, list, noPhone, students: kids.length };
  } catch {
    lfRecipients.value = { key, list: [], noPhone: 0, students: 0 };
    showToast("Couldn't load that day's classes. Check wifi and try again.", 'warn');
  } finally {
    lfLoads -= 1;
    lfLoading.value = lfLoads > 0;
  }
}
let lfLoads = 0;

/** Already queued or texted for this day (proposed, approved or sent; not skipped): never a second Lost & Found text to the same number. */
export function lfAlreadyQueued(date: string): Set<string> {
  return new Set(messages.value.filter((m) => m.kind === 'lost-found' && m.date === date && m.status !== 'skipped').map((m) => phoneKey(m.guardianPhone)));
}

/**
 * ONE Send for the card. For each guardian: a personal copy goes into the queue (kind lost-found), is approved by the signed-in
 * reviewer (reviewApprove, the same per-item approval) and sent with reviewSend (the same per-item send: the server signs it,
 * applies the SMS flag and the TEST allowlist, and logs it). Stops at the first failure, like "Send all I approved".
 * Without a reviewer signed in, or with texting off, the copies wait in the queue (inside this card) for approval instead.
 */
export async function sendLostFound(origin = typeof location !== 'undefined' ? location.origin : '', today = todayInStudioTz()): Promise<{ queued: number; sent: number; held: number; failed: number; refused?: 'stale' | 'loading' | 'date' }> {
  const out: { queued: number; sent: number; held: number; failed: number; refused?: 'stale' | 'loading' | 'date' } = { queued: 0, sent: 0, held: 0, failed: 0 };
  const r = lfRecipients.value;
  if (!r || lfSending.value) return out;
  const date = lfDate.value;
  // GDB-25 review fix 1 (MUST): never text a list made for other classes or another day, or one still being reloaded.
  if (lfLoading.value || r.key !== lfKey(date, lfSlots.value) || !lfDateAllowed(date, today)) {
    out.refused = lfLoading.value ? 'loading' : r.key !== lfKey(date, lfSlots.value) ? 'stale' : 'date';
    showToast(out.refused === 'date' ? 'Pick a day in the last week.' : 'The list of families is still updating. Check the count, then tap Send again. Nothing was sent.', 'warn');
    return out;
  }
  const canSend = !!reviewersInfo.value?.smsEnabled;
  if (canSend && !activeReviewer.value) {
    reviewSignInOpen.value = true;
    return out;
  }
  lfSending.value = true;
  try {
    const already = lfAlreadyQueued(date);
    const batch = `lf-${randomId()}`.slice(0, 24);
    const ids: string[] = [];
    for (const t of r.list) {
      if (already.has(phoneKey(t.phone))) {
        out.held += 1;
        continue;
      }
      already.add(phoneKey(t.phone));
      const m = queueProposal({ kind: 'lost-found', studentName: t.students.join(', '), classLabel: 'Left-behind items', date, guardianName: t.name, guardianPhone: t.phone, text: lostFoundText(origin, { guardianFirst: t.firstName, dayword: dayWord(date, today) }), note: `Lost & Found (one Send for ${r.list.length} famil${r.list.length === 1 ? 'y' : 'ies'}, batch ${batch}).` });
      ids.push(m.id);
      out.queued += 1;
    }
    if (canSend) {
      for (const id of ids) {
        if (!reviewApprove(id)) break;
        const res = await reviewSend(id, false, true);
        if (res === 'sent') out.sent += 1;
        else if (res === 'duplicate') out.held += 1;
        else {
          out.failed += 1;
          break; // Quo may be down: stop instead of trying every text (the rest wait in the card)
        }
      }
    }
  } finally {
    lfSending.value = false;
  }
  const waiting = out.queued - out.sent - out.failed;
  showToast(
    canSend
      ? `${out.sent} Lost & Found text${out.sent === 1 ? '' : 's'} sent${out.held ? `, ${out.held} skipped (already queued or texted for this day)` : ''}${out.failed ? ', stopped at a failure: check Quo' : ''}${waiting > 0 && !out.failed ? `, ${waiting} waiting` : ''}.`
      : `${out.queued} Lost & Found text${out.queued === 1 ? '' : 's'} ready for approval in the card. Texting from the app is off: nothing was sent.`,
    out.failed ? 'error' : 'info',
    6000,
  );
  return out;
}

// ---------- Office: the Lost & Found list ----------
export async function loadLostItems() {
  const token = coachToken();
  if (!token) return;
  lostItemsError.value = null;
  try {
    lostItems.value = (await api.listLostItems(token)).items;
  } catch (e) {
    lostItemsError.value = e instanceof NetworkError ? 'No wifi: the Lost & Found list needs the internet.' : e instanceof ApiError && e.status === 403 ? 'Admin timed out. Enter your PIN again to see Lost & Found.' : 'Could not load Lost & Found. Try Refresh.';
  }
}

export async function setLostItemStatus(id: string, status: LostFoundItem['status'], claimedBy: string | null = null) {
  const token = coachToken();
  if (!token) return;
  try {
    const { item } = await api.setLostStatus(id, status, claimedBy, token);
    lostItems.value = (lostItems.value ?? []).map((x) => (x.id === id ? { ...x, ...item, claims: x.claims, photoUrls: x.photoUrls } : x));
    showToast(status === 'claimed' ? `Marked claimed by ${claimedBy}. It is off the public page.` : status === 'donated' ? 'Marked donated. It is off the public page.' : 'Back on the public page.');
  } catch (e) {
    showToast(errText(e, 'Saving'), 'error');
  }
}
