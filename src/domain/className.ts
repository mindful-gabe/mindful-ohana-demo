// v1.7.4 (Gabe, 16 Nov 2026): the class should never display the raw class code ("#01_Mon_3pm").
// The production proxy sends the friendly Classes.Class name ("Mon 3:10pm Mini Ninjas"); these are the
// same rules in the app, so a label that still looks like a code (an older cached roster, a fallback)
// is cleaned up before it is shown. server/mapping.mjs has the same three functions (a test keeps them equal).

function first(v: unknown): string | null {
  const x = Array.isArray(v) ? v[0] : v;
  if (x == null) return null;
  return String(x);
}

/**
 * Classes.Class -> display name. "ID_01 - Mon 3:10pm - Mini Ninjas" -> "Mon 3:10pm Mini Ninjas",
 * "ID_99 - Trial or Makeup" -> "Trial or Makeup". Drops "CLASS ENDS SOON" and "Max NN". Real times are kept.
 */
export function friendlyClassName(raw: unknown): string | null {
  let s = first(raw);
  if (!s || !s.trim()) return null;
  s = s.trim().replace(/^ID_\w+\s*-\s*/i, '');
  const parts = s
    .split(/\s+-\s+/)
    .map((p) => p.trim())
    .filter((p) => p && !/^CLASS ENDS SOON$/i.test(p) && !/^Max\s*\d+$/i.test(p));
  const out = parts
    .join(' ')
    .replace(/\s+-\s*(CLASS ENDS SOON|Max\s*\d+)\s*$/i, '')
    .replace(/(\d):(am|pm)\b/gi, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
  if (!out || /^ID_/i.test(out) || /^#\d/.test(out)) return null;
  return out;
}

/** Fallback: Classes.simple_name "#01_Mon_3pm" -> "Mon 3pm", "#04_Tue_3:10pm" -> "Tue 3:10pm". */
export function prettifySimpleName(raw: unknown): string | null {
  const s = first(raw);
  if (!s || !s.trim()) return null;
  const out = s
    .trim()
    .replace(/^#+\d*[a-z]?_?/i, '')
    .replace(/^ID_\w+\s*-\s*/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return out || null;
}

/** True for a raw code the app must not show ("#01_Mon_3pm", "ID_01 - …"). */
export function looksLikeClassCode(label: string | null | undefined): boolean {
  return !!label && (/^\s*#\d/.test(label) || /^\s*ID_\w+\s*-/i.test(label));
}

/** What a tab / view shows for a class label. Friendly labels pass through unchanged. */
export function displayClassLabel(label: string | null | undefined): string {
  if (!label || !label.trim()) return 'Class';
  if (/^\s*ID_\w+\s*-/i.test(label)) return friendlyClassName(label) ?? prettifySimpleName(label) ?? 'Class';
  if (/^\s*#\d/.test(label)) return prettifySimpleName(label) ?? 'Class';
  return label.trim();
}
