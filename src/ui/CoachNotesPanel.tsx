// v1.12.x (Gabe t266u, 18 Nov 2026 5:14 PM HST): "I see that the coach notes are read only here for now ... get everything
// away from read only". Coach view > Coach Notes now saves. The app writes ONLY two existing free-text fields (server side,
// by field ID): this class's in_class_coach_notes, or the student's notes_about_student. Each note goes on top with the
// time and the coach's name; earlier notes stay underneath, untouched. Admin notes to coach stay read only.
// Quick-note chips put their words in the box (they no longer need the record_coach_note automation to save).
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, NetworkError, type CoachNotes, type NoteScope, type RosterRow } from '../api';
import { FREQUENT_COACH_NOTES, coachNoteLabel, isParentMessageNote } from '../domain/coachNotes';
import { displayClassLabel } from '../domain/className';
import { proposeParentMessage } from '../state/messages';
import { classes } from '../state/store';
import { randomId } from '../lib/sha256';
import { activeReviewer, reviewerToken } from '../state/review';
import { requirePersonalCoach } from '../state/personal';
import { elevation, requestPin, showToast } from '../state/store';

/** Split a notes field into entries (newest first), on the "---" lines the app and the automation both use. */
export function noteEntries(v: string | null | undefined): string[] {
  return String(v ?? '')
    .split(/\n-{3,}\n/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function CoachNotesPanel({ row }: { row: RosterRow }) {
  const [notes, setNotes] = useState<CoachNotes | null>(null);
  const [status, setStatus] = useState<'loading' | 'ok' | 'error' | 'off'>('loading');
  const [scope, setScope] = useState<NoteScope>('row');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(() => randomId('note'));
  const who = activeReviewer.value;

  const load = async () => {
    const s = await requestPin('coach', 'Coach notes need the coach PIN.');
    if (!s) {
      setStatus('error');
      return;
    }
    try {
      setNotes(await api.getCoachNotes(row.id, s.token));
      setStatus('ok');
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setStatus('off');
      else {
        if (e instanceof ApiError && e.status === 403) elevation.value = null;
        setStatus('error');
      }
    }
  };
  useEffect(() => {
    setText('');
    setStatus('loading');
    void load();
  }, [row.id]);

  const addChip = (n: string) => setText((t) => (t.trim() ? `${t.trim()}. ${n}` : n));
  const save = async () => {
    if (!text.trim() || busy) return;
    setBusy(true);
    try {
      const s = await requestPin('coach', 'Saving a note needs the coach PIN.');
      if (!s) return;
      const r = await api.addCoachNote(row.id, { scope, text: text.trim(), requestId: reqId }, s.token, reviewerToken());
      setNotes((n) => (n ? { ...n, ...(scope === 'student' ? { studentNotes: r.notes } : { rowNotes: r.notes }) } : n));
      setText('');
      setReqId(randomId('note'));
      showToast(scope === 'student' ? "Note added to the student's file." : 'Note added to this class.');
    } catch (e) {
      // Same requestId on retry: the server never adds the note twice.
      showToast(e instanceof NetworkError ? 'No wifi: the note was not saved. Try again.' : e instanceof ApiError && e.message ? e.message : 'Could not save the note.', 'error');
    } finally {
      setBusy(false);
    }
  };

  if (status === 'off') {
    return (
      <div class="cv-panel cv-notes cv-notes--v178" aria-label="Coach Notes">
        <div class="cv-notes__banner">Saving notes is switched off on this site.</div>
      </div>
    );
  }
  const list = noteEntries(scope === 'student' ? notes?.studentNotes : notes?.rowNotes);
  const noStudent = !!notes && !notes.studentId;
  return (
    <div class="cv-panel cv-notes cv-notes--v1120" aria-label="Coach Notes">
      {notes?.adminNotes && (
        <>
          <div class="section-label">Admin notes to coach</div>
          <div class="admin-note admin-note--banner">{notes.adminNotes}</div>
        </>
      )}
      <div class="cv-notes__scope" role="radiogroup" aria-label="Where the note goes">
        <button type="button" role="radio" aria-checked={scope === 'row'} class={`chip ${scope === 'row' ? 'chip--on' : ''}`} onClick={() => setScope('row')}>
          This class (today)
        </button>
        <button type="button" role="radio" aria-checked={scope === 'student'} disabled={noStudent} class={`chip ${scope === 'student' ? 'chip--on' : ''}`} onClick={() => setScope('student')}>
          Student's file
        </button>
      </div>
      <div class="chips cv-notes__chips">
        {FREQUENT_COACH_NOTES.map((n) =>
          // v1.12.2 (Gabe t266u): "Poor Effort - Talk With Parent" is shown as "Need to send a message to parent". Besides
          // putting the words in the note box, it files a DRAFT "Message to parent" card in Messages that asks, at review
          // time, "What was the message you wanted to tell <parent>?". Nothing is sent automatically.
          isParentMessageNote(n) ? (
            <button
              key={n}
              type="button"
              class="chip chip--outline chip--parent-msg"
              onClick={() => {
                addChip(coachNoteLabel(n));
                void proposeParentMessage(row, displayClassLabel(row.className || classes.value.find((c) => c.id === row.classId)?.label));
              }}
            >
              {coachNoteLabel(n)}
            </button>
          ) : (
            <button key={n} type="button" class="chip chip--outline" onClick={() => addChip(n)}>
              {n}
            </button>
          ),
        )}
      </div>
      <textarea
        class="textarea cv-notes__text"
        rows={3}
        maxLength={1000}
        value={text}
        placeholder={scope === 'student' ? "Add a note to the student's file…" : 'Add a note about today…'}
        onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
        aria-label="New coach note"
      />
      <div class="cv-notes__bar">
        <span class="cv-notes__who">
          Signed as <b>{who ? who.label : 'Coach (shared PIN)'}</b>
          {!who && (
            <button type="button" class="msg-btn msg-btn--ghost cv-notes__me" onClick={() => void requirePersonalCoach('to put your name on notes')}>
              Use my name
            </button>
          )}
        </span>
        <button type="button" class="btn btn--dark cv-notes__save" disabled={!text.trim() || busy || status !== 'ok'} onClick={() => void save()}>
          {busy ? 'Saving…' : 'Save note'}
        </button>
      </div>
      <div class="section-label">{scope === 'student' ? "Student's file" : 'Notes on this class'} · newest first</div>
      {status === 'loading' ? (
        <div class="skel skel--line" aria-busy="true" />
      ) : status === 'error' ? (
        <div class="offline-note">
          Could not load the notes.{' '}
          <button type="button" class="btn btn--sm" onClick={() => void load()}>
            Try again
          </button>
        </div>
      ) : list.length ? (
        <ol class="cv-notes__list">
          {list.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ol>
      ) : (
        <div class="cv-notes__empty">No notes yet.</div>
      )}
    </div>
  );
}
