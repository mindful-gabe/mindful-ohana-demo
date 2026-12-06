// v1.14: "Ask AI" about the person on a Messages card.
//   POST /api/ai/ask { rowId, question }   (iPad session + coach session)  -> { answer }
// The server builds the context itself (the browser never sends or receives it): the student's Coach-view facts (class, belt,
// 60-day attendance, enrollments, start date), the row's coach notes and the student's notes, guardian NAMES, and the last
// 30 days of Quo messages with the family. Phone numbers and emails are removed first. Nothing is sent to the family; nothing
// is written. The audit line has the question LENGTH and the student id only, never the question or any message text.
import { redactContact } from './absence.mjs';

export const AI_ASK_PATH = '/api/ai/ask';
const MAX_CONTEXT = 6000;

const pct = (r) => (r && r.possible ? `${r.percent}% (${r.attended} of ${r.possible} classes)` : 'no classes counted yet');

/** Plain-text context for the model. view = buildStudentView(..., { forCoach: true }). */
export function buildAskContext({ view, notes = [], status = null, messages = [] }) {
  const row = view?.row || {};
  const lines = [];
  lines.push(`Student: ${row.studentName || 'unknown'}${row.age ? `, ${row.age}` : ''}`);
  if (row.rank) lines.push(`Belt: ${row.rank}`);
  lines.push(`Class for this card: ${row.className || 'unknown'} on ${row.date || 'unknown date'} (type: ${row.attendanceDetail || 'Regular'}; ${row.present ? 'present' : row.absent ? 'absent' : 'not marked'})`);
  if (view?.startedAttending) lines.push(`Started attending: ${view.startedAttending}`);
  if (status) lines.push(`Enrollment status: ${status}`);
  lines.push(`Attendance last 60 days, this class: ${pct(view?.thisClassAttendance)}; all classes: ${pct(view?.overallAttendance)}`);
  const missed = view?.overallAttendance?.missed || [];
  if (missed.length) lines.push(`Missed: ${missed.map((m) => `${m.date} ${m.className || ''}`.trim()).join('; ')}`);
  const mu = view?.overallAttendance?.makeupDates || [];
  if (mu.length) lines.push(`Make-ups attended: ${mu.map((m) => `${m.date} ${m.className || ''}`.trim()).join('; ')}`);
  for (const e of view?.enrollments || []) lines.push(`Enrolled: ${e.label || e.className}${e.attendanceRate ? `, ${pct(e.attendanceRate)}` : ''}`);
  const gs = (view?.guardians || []).map((g) => [g.name, g.relationship].filter(Boolean).join(' (') + (g.relationship ? ')' : '')).filter(Boolean);
  if (gs.length) lines.push(`Guardians: ${gs.join(', ')}`);
  for (const n of notes) if (n.text && n.text.trim()) lines.push(`${n.label}: ${n.text.trim().slice(0, 800)}`);
  if (messages.length) {
    lines.push('Recent text messages with the family (newest first):');
    for (const m of messages.slice(0, 20)) lines.push(`- ${m.date || ''} ${m.direction === 'outgoing' ? 'Studio' : 'Family'}: ${String(m.text || '').slice(0, 300)}`);
  }
  return redactContact(lines.join('\n')).slice(0, MAX_CONTEXT);
}

export function askSystemPrompt(voice) {
  return (
    `You help a coach at ${voice.name} (${voice.aiDescription}) with a question about one student. ` +
    'Answer only from the facts given below the question. If the facts do not answer it, say so plainly. ' +
    'Be short (at most 4 sentences), kind and factual. Never invent dates, numbers or messages. Do not write a text to the family unless asked.'
  );
}

export async function aiAsk(ai, question, context, fetchImpl = globalThis.fetch) {
  try {
    const r = await fetchImpl('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': ai.key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({
        model: ai.model,
        max_tokens: 400,
        system: askSystemPrompt(ai.voice),
        messages: [{ role: 'user', content: `Question:\n${question}\n\nFacts:\n${context}` }],
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!r.ok) return null;
    const j = await r.json();
    const out = (j?.content || []).filter((c) => c?.type === 'text').map((c) => c.text).join('').trim();
    return out ? out.slice(0, 1200) : null;
  } catch {
    return null;
  }
}
