// v1.14.7 (Gabe 20 Nov 2026 3:25 PM): the end-of-day CLASS EVALUATION. The coach speaks (browser dictation) what happened in a
// class; the AI turns it into a clean transcript + structured picks. A spoken edit ("change Kai to excellent") is applied the
// same way. Nothing is saved here: the coach reviews, edits and approves on the iPad first.
//   POST /api/ai/evaluation { transcript, instruction?, planned?, students: [{ rowId, name }] }   (iPad + coach session)
//     -> { transcript, curriculum: { status: did|added|differed|null, note }, ratings: [{ rowId, rating }], motd: [rowId] }
// Without ANTHROPIC_API_KEY: 503 ai_not_configured (the iPad then uses its own keyword parser, src/domain/evaluationParse.ts).
// Only the coach's own words and the class's student names go to the model; no phones, no emails, no records.
export const AI_EVAL_PATH = '/api/ai/evaluation';
const RATINGS = ['excellent', 'poor', 'unacceptable'];

export function evaluationPrompt() {
  return [
    'You turn a martial arts coach\'s spoken end-of-class notes into a clean transcript and structured picks.',
    'Wording: rating "excellent" = "did great today", "poor" = "minor concern", "unacceptable" = "major concern" (the coach may say either wording).',
    'Return ONLY JSON: {"transcript": string, "curriculum": {"status": "did"|"added"|"differed"|null, "note": string}, "ratings": [{"rowId": string, "rating": "excellent"|"poor"|"unacceptable"}], "motd": [rowId]}.',
    'Use only the rowIds in the student list; match names by first name; never invent students. If an "instruction" is given, apply that edit to the transcript and picks and change nothing else.',
    'Keep the coach\'s meaning; fix dictation errors; no extra commentary.',
  ].join(' ');
}

/** Keep only valid picks (known rowIds, known ratings). */
export function cleanPicks(out, students) {
  const ids = new Set((students || []).map((s) => s.rowId));
  const ratings = [];
  for (const r of Array.isArray(out?.ratings) ? out.ratings : []) if (ids.has(r?.rowId) && RATINGS.includes(r?.rating) && !ratings.some((x) => x.rowId === r.rowId)) ratings.push({ rowId: r.rowId, rating: r.rating });
  const motd = [...new Set((Array.isArray(out?.motd) ? out.motd : []).filter((id) => ids.has(id)))];
  const st = out?.curriculum?.status;
  return {
    transcript: typeof out?.transcript === 'string' ? out.transcript.slice(0, 6000) : '',
    curriculum: { status: ['did', 'added', 'differed'].includes(st) ? st : null, note: typeof out?.curriculum?.note === 'string' ? out.curriculum.note.slice(0, 1000) : '' },
    ratings,
    motd,
  };
}

export async function aiEvaluation(ai, input, fetchImpl = globalThis.fetch) {
  try {
    const user = JSON.stringify({ transcript: input.transcript, instruction: input.instruction || null, planned: input.planned || null, students: input.students });
    const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': ai.key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: ai.model, max_tokens: 1200, system: evaluationPrompt(), messages: [{ role: 'user', content: user }] }),
      signal: AbortSignal.timeout(25000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const text = (j?.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join('').trim();
    const m = /\{[\s\S]*\}/.exec(text);
    return m ? cleanPicks(JSON.parse(m[0]), input.students) : null;
  } catch {
    return null;
  }
}
