// Shared Job O/P pure contact normalization and stable deduplication.
export function normalizePhone(raw, existingEmail) {
  const text = (raw ?? '').trim();
  const email = (existingEmail ?? '').trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text)) {
    return { phone: '', email: email || text, status: 'No Number', emailMoved: !email };
  }
  if (!text) return { phone: '', email, status: 'No Number', emailMoved: false };
  const digits = text.replace(/\D/g, '');
  // Presentation punctuation is OK; letters/extensions must not silently become another number.
  const valid = /^[+\d\s().-]+$/.test(text) && (digits.length === 10 || (digits.length === 11 && digits[0] === '1'));
  return { phone: valid ? `+1${digits.slice(-10)}` : '', email, status: valid ? 'Valid' : 'Bad Number', emailMoved: false };
}


export const dedupe = (values) => [...new Set(values)];
