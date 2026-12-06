// GDB-25 (Gabe 30 Nov 2026): the missed-student default message, editable in Coach Mode (Messages > "Edit default message").
// Saved where the other Messages settings already live: on this iPad (localStorage, like the purchase links and the gi link,
// src/state/messages.ts). No Airtable write and no server change. The studio's built-in text stays the fallback.
import { signal } from '@preact/signals';
import { absenceText, setAbsenceTemplateOverride, type AbsenceKid } from '../domain/absenceTexts';
import { voice } from '../config/studio';

export const ABSENCE_TEMPLATE_KEY = 'mima.gdb25.absenceTemplate';

function read(): string | null {
  try {
    const v = globalThis.localStorage?.getItem(ABSENCE_TEMPLATE_KEY);
    return v && v.trim() ? v : null;
  } catch {
    return null;
  }
}

/** The saved text, or null = the built-in one. */
export const absenceTemplateSaved = signal<string | null>(read());
setAbsenceTemplateOverride(absenceTemplateSaved.value);
export const templateEditorOpen = signal(false);

export const builtInAbsenceTemplate = () => voice().absenceTemplate;

/** What is wrong with a template before it can be saved (empty list = OK). */
export function templateProblems(t: string): string[] {
  const p: string[] = [];
  const s = t.trim();
  if (!s) p.push('The message is empty.');
  if (s && !s.includes('{guardian}')) p.push('Add {guardian} so each text greets the guardian by name.');
  if (s && !s.includes('{student}')) p.push("Add {student} so the text says which child we missed.");
  const unknown = [...s.matchAll(/\{[^}]*\}/g)].map((m) => m[0]).filter((k) => !['{greeting}', '{guardian}', '{student}', '{class}', '{dayword}', '{obj}', '{when}'].includes(k));
  if (unknown.length) p.push(`Unknown placeholder${unknown.length === 1 ? '' : 's'}: ${[...new Set(unknown)].join(', ')}.`);
  if (s.length > 600) p.push('Keep it under 600 characters.');
  return p;
}

/** Save (or reset with null). Returns false when the text has problems. */
export function saveAbsenceTemplate(t: string | null): boolean {
  const v = t === null || t.trim() === builtInAbsenceTemplate() ? null : t.trim();
  if (v !== null && templateProblems(v).length) return false;
  try {
    if (v === null) globalThis.localStorage?.removeItem(ABSENCE_TEMPLATE_KEY);
    else globalThis.localStorage?.setItem(ABSENCE_TEMPLATE_KEY, v);
  } catch {
    // private mode / full: keep it for this session
  }
  absenceTemplateSaved.value = v;
  setAbsenceTemplateOverride(v);
  return true;
}

/** Live preview with made-up names (or the card's own names). */
export function previewAbsence(t: string, sample?: { guardian: string; kid: AbsenceKid }): string {
  const kid: AbsenceKid = sample?.kid ?? { rowId: 'preview', firstName: 'Kai', classLabel: 'Mon 3:10pm Mini Ninjas', pronoun: 'he' };
  return absenceText(sample?.guardian ?? 'Leah', [kid], undefined, t);
}
