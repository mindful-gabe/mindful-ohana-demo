// v1.7.8: Add student -> New student helpers.

/** One word -> first name; two or more -> first name + the rest as the (maximal) last name. */
export function splitTypedName(q: string): { first: string; last: string } {
  const parts = q.trim().split(/\s+/).filter(Boolean);
  const cap = (w: string) => (w ? w[0].toUpperCase() + w.slice(1) : w);
  return { first: cap(parts[0] ?? ''), last: parts.slice(1).map(cap).join(' ') };
}

/** "8085550134" -> "(808) 555-0134" while typing (digits only kept). */
export function formatPhoneInput(v: string): string {
  const d = v.replace(/\D/g, '').slice(0, 11);
  const ten = d.length === 11 && d[0] === '1' ? d.slice(1) : d.slice(0, 10);
  if (ten.length <= 3) return ten;
  if (ten.length <= 6) return `(${ten.slice(0, 3)}) ${ten.slice(3)}`;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}
