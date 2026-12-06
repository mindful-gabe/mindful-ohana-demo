// v1.14.129 (CALAHR on TEST 1.14.124, item f: "add photos, belt image and Member since to Messages / Action items and Check-ins"):
// one lookup of a student's photo, rank and start date from what the app has already loaded (the Check-ins student list, which
// covers every active student, and today's roster). Nothing new is fetched for it.
import { computed } from '@preact/signals';
import type { Attachment } from '../api';
import { retentionStudents } from './retention';
import { localPhotos, serverRows } from './store';

export interface PersonFace { id: string; name: string; photos: Attachment[]; localUrl: string | null; rank: string | null; startedOn: string | null }

export const peopleIndex = computed<Map<string, PersonFace>>(() => {
  const m = new Map<string, PersonFace>();
  const local = localPhotos.value;
  for (const s of retentionStudents.value?.students ?? []) {
    m.set(s.id, { id: s.id, name: s.name, photos: s.photos ?? [], localUrl: local.get(s.id) ?? null, rank: s.rank, startedOn: s.startedOn });
  }
  for (const r of serverRows.value) {
    if (!r.studentId) continue;
    const had = m.get(r.studentId);
    m.set(r.studentId, { id: r.studentId, name: had?.name ?? r.studentName, photos: r.photos?.length ? r.photos : had?.photos ?? [], localUrl: local.get(r.studentId) ?? null, rank: r.rank ?? had?.rank ?? null, startedOn: r.startedOn ?? had?.startedOn ?? null });
  }
  return m;
});

export const personFace = (studentId: string | null | undefined): PersonFace | null => (studentId ? peopleIndex.value.get(studentId) ?? null : null);
