// v1.14.7: the END-OF-DAY REVIEW's CLASS-BY-CLASS EVALUATION step (after Lost & Found).
//   1. Move of the Day claims: students tap "Achieved Move of the Day" themselves on the locked screen; the coach goes down the
//      list ("Looks like Kai got Move of the Day, is that right?") and keeps or removes each one.
//   2. One card per class taught that day: the planned curriculum (or "No planned curriculum on file"), the coach speaks what
//      happened (did the plan / added to it / differed, Excellent / Poor / Unacceptable students, Move of the Day). The AI (or,
//      without the AI key, the iPad's own keyword reader) makes a transcript + picks. The coach edits by speaking an edit or by
//      typing, sets any rating / Move of the Day by hand, and nothing is saved until "Approve and save".
// Performance ratings are coach-only: this sheet is only reachable in Coach mode, and the server refuses ratings without a coach.
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, type RosterRow } from '../api';
import type { ClassEvaluation, CoachRating, CurriculumStatus } from '../api/contract';
import { v15 } from '../config/v15';
import { parseEvaluation, type EvalStudent } from '../domain/evaluationParse';
import { isPlaceholderRow } from '../domain/placeholder';
import { STUDIO_TZ } from '../domain/dates';
import { decideMotdClaim, isMoveOfDay, motdClaimed, motdDate, setMotdWithToken } from '../state/moveOfDay';
import { loadRatings, RATING_LABEL, RATING_ORDER, ratingOf, ratingsDate } from '../state/ratings';
import { classes, elevation, requestPin, rows, selectedDate, showToast } from '../state/store';
import { useDictation } from './useDictation';
import { reviewerToken } from '../state/review';
import { setEvalSaved } from '../state/evaluationStatus';
import { sha256Hex } from '../lib/sha256';

/**
 * v1.14.68 (Gemini LIVE review LOW): the note's retry key. It used the note's LENGTH, so two different notes of the same length
 * on the same row and day collided (the second was dropped as a "repeat"). Now a short hash of the text: the same note retried
 * is still one note, a different one is a new one.
 */
export const evalNoteRequestId = (rowId: string, date: string, text: string) => `eval-${rowId}-${date}-${sha256Hex(text).slice(0, 12)}`;

export const CURRICULUM_LABEL: Record<CurriculumStatus, string> = { did: 'Did the plan', added: 'Added to it', differed: 'Differed' };
export const NO_CURRICULUM = 'No planned curriculum on file. Say what you taught.';

const coachToken = async (why: string): Promise<string | null> => {
  const e = elevation.value;
  if (e && e.expiresAt > Date.now() && (e.role === 'coach' || e.role === 'admin')) return e.token;
  return (await requestPin('coach', why))?.token ?? null;
};

export function plannedCurriculum(c: { id: string; label: string }): string | null {
  const m = v15.classCurriculum ?? {};
  const v = m[c.id] ?? m[c.label];
  return v && v.trim() ? v.trim() : null;
}

/** The students who were in a class on the day (Present, real students, not the placeholder). */
export function classStudents(all: RosterRow[], classId: string, date: string): RosterRow[] {
  return all.filter((r) => r.classId === classId && r.date === date && r.present && r.role === 'student' && !isPlaceholderRow(r));
}

/** The first name, or the full name when another student that day has the same first name. */
export function clearName(r: RosterRow, all: RosterRow[]): string {
  const first = r.firstName || r.studentName.split(' ')[0];
  return all.some((x) => x.id !== r.id && x.studentId !== r.studentId && (x.firstName || x.studentName.split(' ')[0]) === first) ? r.studentName : first;
}

function MotdClaims() {
  const date = selectedDate.value;
  if (motdDate.value !== date) return null;
  const claimed = rows.value.filter((r) => r.date === date && motdClaimed.value.has(r.id));
  if (!claimed.length) return null;
  return (
    <div class="eval-claims" data-testid="motd-claims">
      <b>Move of the Day claims</b>
      <span class="eval__hint"> Students tapped these themselves. Keep or remove each one.</span>
      {claimed.map((r) => (
        <div key={r.id} class="eval-claim" data-testid="motd-claim">
          <span>
            Looks like <b>{clearName(r, rows.value.filter((x) => x.date === date))}</b> got Move of the Day{classes.value.length > 1 ? ` (${classes.value.find((c) => c.id === r.classId)?.label ?? ''})` : ''}, is that right?
          </span>
          <button type="button" class="msg-btn msg-btn--primary" onClick={() => void decideMotdClaim(r.id, date, true)}>
            Yes, keep it
          </button>
          <button type="button" class="msg-btn msg-btn--ghost" onClick={() => void decideMotdClaim(r.id, date, false)}>
            Remove
          </button>
        </div>
      ))}
    </div>
  );
}

/** v1.14.60 (Gabe 23 Nov): "Add more detail" under a student: speak (dictate) or type; saved as a note on this class row at Approve and save. */
function StudentDetail({ name, value, onChange }: { name: string; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(!!value);
  const said = useDictation((s) => onChange(`${value}${value && s ? ' ' : ''}${s}`.slice(0, 1000)));
  if (!open) return <button type="button" class="msg-btn eval-more" onClick={() => setOpen(true)}>Add more detail</button>;
  return (
    <div class="eval-detail">
      <textarea class="textarea textarea--short" rows={2} maxLength={1000} value={value} aria-label={`More detail about ${name}`} placeholder="Speak or type more detail…" onInput={(e) => onChange((e.target as HTMLTextAreaElement).value)} />
      <button type="button" class={`msg-btn ${said.listening ? 'msg-btn--primary' : ''}`} aria-pressed={said.listening} onClick={said.toggle}>{said.listening ? 'Stop' : 'Dictate'}</button>
      {said.note && <span class="feedback__note">{said.note}</span>}
    </div>
  );
}

type Picks = { ratings: Map<string, CoachRating | null>; motd: Map<string, boolean> };

function ClassCard({ cls, saved, onSaved }: { cls: { id: string; label: string }; saved: ClassEvaluation | null; onSaved: (e: ClassEvaluation[]) => void }) {
  const date = selectedDate.value;
  const students = classStudents(rows.value, cls.id, date);
  const planned = plannedCurriculum(cls);
  const [open, setOpen] = useState(!saved);
  const [text, setText] = useState(saved?.transcript ?? '');
  const [status, setStatus] = useState<CurriculumStatus | null>(saved?.curriculum.status ?? null);
  const [note, setNote] = useState(saved?.curriculum.note ?? '');
  const [edit, setEdit] = useState('');
  const [picks, setPicks] = useState<Picks>({ ratings: new Map(), motd: new Map() });
  const [busy, setBusy] = useState<null | 'picks' | 'edit' | 'save'>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [details, setDetails] = useState<Map<string, string>>(new Map());
  const said = useDictation((s) => setText((t) => `${t}${t && s ? ' ' : ''}${s}`.slice(0, 6000)));
  const editSaid = useDictation((s) => setEdit((t) => `${t}${t && s ? ' ' : ''}${s}`.slice(0, 600)));

  const ratingNow = (r: RosterRow) => (picks.ratings.has(r.id) ? picks.ratings.get(r.id)! : ratingsDate.value === date ? ratingOf(r) : null);
  const motdNow = (r: RosterRow) => (picks.motd.has(r.id) ? picks.motd.get(r.id)! : isMoveOfDay(r.id));
  const evalStudents: EvalStudent[] = students.map((r) => ({ rowId: r.id, first: r.firstName || r.studentName.split(' ')[0], full: r.studentName, also: r.prefers ? [r.prefers] : [] }));
  const applyPicks = (p: { curriculum: { status: CurriculumStatus | null; note: string }; ratings: { rowId: string; rating: CoachRating }[]; motd: string[] }) => {
    if (p.curriculum.status) setStatus(p.curriculum.status);
    if (p.curriculum.note) setNote(p.curriculum.note);
    setPicks((before) => {
      const ratings = new Map(before.ratings);
      const motd = new Map(before.motd);
      for (const r of p.ratings) ratings.set(r.rowId, r.rating);
      for (const id of p.motd) motd.set(id, true);
      return { ratings, motd };
    });
  };
  const runAi = async (instruction?: string) => {
    const tok = await coachToken('The class evaluation needs the coach PIN.');
    if (!tok) return;
    setBusy(instruction ? 'edit' : 'picks');
    setInfo(null);
    try {
      const out = await api.aiEvaluation({ transcript: text, instruction, planned, students: evalStudents.map((s) => ({ rowId: s.rowId, name: [s.full, ...(s.also ?? [])].join(' / ') })) }, tok);
      if (out.transcript) setText(out.transcript);
      if (instruction) {
        // A spoken edit can also take a pick away: replace the picks with the AI's full set.
        setPicks({ ratings: new Map(students.map((r) => [r.id, out.ratings.find((x) => x.rowId === r.id)?.rating ?? null])), motd: new Map(students.map((r) => [r.id, out.motd.includes(r.id)])) });
        if (out.curriculum.status) setStatus(out.curriculum.status);
        setEdit('');
        setInfo('Edit applied. Check it below.');
      } else applyPicks(out);
    } catch (err) {
      const noAi = err instanceof ApiError && (err.status === 503 || err.code === 'ai_not_configured');
      if (instruction) setInfo(noAi ? 'AI is not set up yet: make the change in the transcript by typing, or set the picks below.' : 'The edit was not applied (no answer from the AI). Type the change instead.');
      else {
        applyPicks(parseEvaluation(text, evalStudents));
        setInfo(noAi ? 'Picks made on the iPad (AI is not set up yet). Check them below.' : 'The AI did not answer, so the iPad made the picks. Check them below.');
      }
    } finally {
      setBusy(null);
    }
  };
  const save = async () => {
    const tok = await coachToken('Saving the class evaluation needs the coach PIN.');
    if (!tok) return;
    setBusy('save');
    try {
      for (const r of students) {
        if (picks.ratings.has(r.id) && picks.ratings.get(r.id) !== (ratingsDate.value === date ? ratingOf(r) : null)) await api.setRating(r.id, date, picks.ratings.get(r.id) ?? null, tok);
        if (picks.motd.has(r.id) && picks.motd.get(r.id) !== isMoveOfDay(r.id)) await setMotdWithToken(r.id, date, !!picks.motd.get(r.id), tok);
        const more = (details.get(r.id) ?? '').trim();
        if (more) await api.addCoachNote(r.id, { scope: 'row', text: more, requestId: evalNoteRequestId(r.id, date, more) }, tok, reviewerToken());
      }
      const out = await api.saveEvaluation({ date, classId: cls.id, transcript: text.trim(), curriculum: { planned, status, note: note.trim() } }, tok);
      ratingsDate.value = null;
      void loadRatings(date);
      setPicks({ ratings: new Map(), motd: new Map() });
      setDetails(new Map());
      onSaved(out.evaluations);
      setOpen(false);
      showToast(`Saved the evaluation for ${cls.label}.`);
    } catch {
      showToast('The evaluation was not saved. Check wifi and try again.', 'warn');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div class={`eval-card${open ? ' eval-card--open' : ''}`} data-testid="eval-card" data-class={cls.id}>
      <button type="button" class="eval-card__head" aria-expanded={open} onClick={() => setOpen(!open)}>
        <b>{cls.label}</b>
        <span class="eval-card__state">{saved ? `Saved ${new Date(saved.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: STUDIO_TZ })}` : `${students.length} student${students.length === 1 ? '' : 's'} · not evaluated yet`}</span>
      </button>
      {open && (
        <div class="eval-card__body">
          <div class="eval-plan" data-testid="eval-plan">
            <span class="eval__k">Planned</span> {planned ?? <i>{NO_CURRICULUM}</i>}
          </div>
          <p class="eval__hint">Say whether you did the plan, added to it or did something different; anyone who did great today or is a minor or major concern; and who got Move of the Day.</p>
          <textarea class="textarea eval-text" rows={4} maxLength={6000} value={text} aria-label={`What happened in ${cls.label}`} placeholder="Tap Dictate and talk, or type…" onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} />
          <div class="eval-row">
            <button type="button" class={`msg-btn ${said.listening ? 'msg-btn--primary' : ''}`} aria-pressed={said.listening} onClick={said.toggle}>
              {said.listening ? 'Stop dictation' : 'Dictate'}
            </button>
            <button type="button" class="msg-btn msg-btn--primary" disabled={!text.trim() || !!busy} onClick={() => void runAi()}>
              {busy === 'picks' ? 'Working…' : 'Make picks from what I said'}
            </button>
            {said.listening && <span class="feedback__live">Listening…</span>}
            {said.note && <span class="feedback__note">{said.note}</span>}
          </div>
          <div class="eval-row eval-row--edit">
            <input class="textarea textarea--short eval-edit" value={edit} maxLength={600} aria-label="Spoken edit" placeholder='Edit by voice: "change Kai to did great today"' onInput={(e) => setEdit((e.target as HTMLInputElement).value)} />
            <button type="button" class="msg-btn" aria-pressed={editSaid.listening} onClick={editSaid.toggle}>
              {editSaid.listening ? 'Stop' : 'Speak an edit'}
            </button>
            <button type="button" class="msg-btn" disabled={!edit.trim() || !text.trim() || !!busy} onClick={() => void runAi(edit.trim())}>
              {busy === 'edit' ? 'Applying…' : 'Apply edit'}
            </button>
          </div>
          {info && <div class="eval__info" role="status">{info}</div>}
          <div class="eval-cur" role="radiogroup" aria-label="Curriculum">
            <span class="eval__k">Curriculum</span>
            {(Object.keys(CURRICULUM_LABEL) as CurriculumStatus[]).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={status === k} class={`chip ${status === k ? 'chip--on' : ''}`} onClick={() => setStatus(status === k ? null : k)}>
                {CURRICULUM_LABEL[k]}
              </button>
            ))}
          </div>
          {students.length === 0 ? (
            <div class="eval__hint">No students were marked Present in this class.</div>
          ) : (
            <ul class="eval-students" aria-label={`Students in ${cls.label}`}>
              {students.map((r) => {
                const rt = ratingNow(r);
                const m = motdNow(r);
                return (
                  <li key={r.id} class="eval-student" data-testid="eval-student" data-row={r.id}>
                    <span class="eval-student__name">{r.studentName}</span>
                    <span class="chips" role="radiogroup" aria-label={`Performance for ${r.studentName}`}>
                      {RATING_ORDER.map((k) => (
                        <button key={k} type="button" role="radio" aria-checked={rt === k} class={`chip eval-rate eval-rate--${k} ${rt === k ? 'chip--on' : ''}`} onClick={() => setPicks((p) => ({ ...p, ratings: new Map(p.ratings).set(r.id, rt === k ? null : k) }))}>
                          {RATING_LABEL[k]}
                        </button>
                      ))}
                      <button type="button" aria-pressed={m} class={`chip eval-motd ${m ? 'chip--on' : ''}`} onClick={() => setPicks((p) => ({ ...p, motd: new Map(p.motd).set(r.id, !m) }))}>
                        ★ Move of the Day
                      </button>
                    </span>
                    <StudentDetail name={r.studentName} value={details.get(r.id) ?? ''} onChange={(v) => setDetails((d) => new Map(d).set(r.id, v))} />
                  </li>
                );
              })}
            </ul>
          )}
          <div class="eval-row eval-row--end">
            <button type="button" class="msg-btn msg-btn--primary" disabled={!!busy || (!text.trim() && !status && !picks.ratings.size && !picks.motd.size)} onClick={() => void save()}>
              {busy === 'save' ? 'Saving…' : 'Approve and save'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function ClassEvaluationStep() {
  const date = selectedDate.value;
  const [saved, setSaved] = useState<{ date: string; list: ClassEvaluation[] } | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const e = elevation.value;
      const tok = e && e.expiresAt > Date.now() && (e.role === 'coach' || e.role === 'admin') ? e.token : null;
      if (!tok) return;
      try {
        const r = await api.getEvaluations(date, tok);
        if (live) (setSaved({ date, list: r.evaluations }), setEvalSaved(date, r.evaluations.map((e) => e.classId)));
      } catch {
        /* not loaded: the cards still work, they just don't show "Saved" */
      }
    })();
    return () => {
      live = false;
    };
  }, [date]);
  const taught = classes.value.filter((c) => rows.value.some((r) => r.classId === c.id && r.date === date && r.present && r.role === 'student' && !isPlaceholderRow(r)));
  const list = saved?.date === date ? saved.list : [];
  return (
    <section class="eval-step" data-testid="review-evaluation" aria-label="Class evaluation">
      <h3 class="eval-step__title">
        Class evaluation
        {saved?.date === date && taught.length > 0 && (
          <span class="eval-step__progress" data-testid="eval-progress">
            {' '}· {taught.filter((c) => list.some((e) => e.classId === c.id)).length} of {taught.length} saved
          </span>
        )}
      </h3>
      <MotdClaims />
      {taught.length === 0 ? (
        <div class="eval__hint">No class with Present students on this day yet.</div>
      ) : (
        // keyed by the saved copy too: when it loads (or changes) the card starts again from the saved words
        taught.map((c) => <ClassCard key={`${date}|${c.id}|${list.find((e) => e.classId === c.id)?.at ?? ''}`} cls={c} saved={list.find((e) => e.classId === c.id) ?? null} onSaved={(l) => (setSaved({ date, list: l }), setEvalSaved(date, l.map((e) => e.classId)))} />)
      )}
    </section>
  );
}
