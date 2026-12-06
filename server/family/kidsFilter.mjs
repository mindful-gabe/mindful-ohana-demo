// Message screen for kid chat. Runs on the server for every kid message, display name and custom text.
//  - Contact info (phone numbers, emails, street addresses, links, "add me on <app>") => HELD: not delivered, sent to
//    the staff moderation queue, visible to the sender's and recipients' guardians as "held".
//  - Severe unkindness / self-harm phrases => HELD + priority flag.
//  - Profanity => delivered with the word masked, flagged for staff.
// This is a safety net, not a guarantee; guardians can read every conversation and staff review the queue.

const NUM_WORDS = 'zero|oh|o|one|two|three|four|five|six|seven|eight|nine|ten|hundred';
const LEET = { 0: 'o', 1: 'i', 3: 'e', 4: 'a', 5: 's', 7: 't', '@': 'a', $: 's', '!': 'i' };

// Mild-to-strong English profanity roots (kept short on purpose; staff can extend via config later).
const PROFANITY = ['fuck', 'shit', 'bitch', 'bastard', 'asshole', 'dick', 'pussy', 'cunt', 'damn', 'crap', 'piss', 'slut', 'whore', 'fag', 'retard', 'wtf', 'stfu'];
const SEVERE = [/\bkys\b/i, /\bkill\s*(your|ur)\s*self\b/i, /\bgo\s+die\b/i, /\bhurt\s+(my|your|ur)\s*self\b/i, /\bwant\s+to\s+die\b/i, /\bnobody\s+likes\s+(you|u)\b/i];
const UNKIND = [/\b(i\s+)?hate\s+(you|u)\b/i, /\b(you'?re|ur|you\s+are)\s+(so\s+|really\s+|such\s+an?\s+)?(stupid|dumb|ugly|fat|a\s+loser|loser)\b/i, /\bshut\s+up\b/i];

const STREET = '(street|st|road|rd|avenue|ave|place|pl|way|drive|dr|lane|ln|loop|court|ct|circle|cir|highway|hwy|boulevard|blvd|parkway|pkwy|terrace|ter|alanui|ala)';
const RE = {
  email: /[A-Za-z0-9._%+-]+\s*(@|\(at\)|\[at\]|\bat\b)\s*[A-Za-z0-9-]+\s*(\.|\(dot\)|\bdot\b)\s*(com|net|org|edu|gov|us|io|me|co)\b/i,
  link: /\b(https?:\/\/|www\.)\S+|\b[a-z0-9-]{2,}\.(com|net|org|io|gg|me|co|ly|app|tv)\b/i,
  social: /\b(snap(chat)?|insta(gram)?|ig|tik\s*tok|discord|whats\s*app|telegram|kik|facetime|signal|wechat|roblox\s+(user|name|id))\b|\badd\s+me\s+on\b|\bmy\s+(user\s*name|handle|number|cell|phone|address)\b|(^|\s)@[a-z0-9_.]{3,}/i,
  address: new RegExp(`\\b\\d{1,6}\\s+([a-z'ʻ-]+\\s+){0,3}${STREET}\\b|\\bi\\s+live\\s+(at|on)\\b|\\b(apt|unit|suite)\\s*#?\\s*\\d+|\\b9\\d{4}\\b`, 'i'),
};

function normalize(t) {
  return t.toLowerCase().replace(/[013457@$!]/g, (c) => LEET[c] || c);
}

function countPhoneDigits(t) {
  // 7+ digits with only separators between them, or 5+ spelled-out number words in a row.
  const runs = t.match(/(\+?\d[\d\s().\-_/]{5,}\d)/g) || [];
  if (runs.some((r) => r.replace(/\D/g, '').length >= 7)) return true;
  const words = new RegExp(`\\b((${NUM_WORDS}|\\d)[\\s,.-]*){7,}`, 'i');
  return words.test(t);
}

/**
 * @returns {{ deliver: boolean, text: string, flags: string[], reasonForKid: string|null }}
 */
export function screenKidText(input, { maxLen = 500 } = {}) {
  const raw = String(input ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, maxLen);
  const flags = [];
  if (countPhoneDigits(raw)) flags.push('contact_phone');
  if (RE.email.test(raw)) flags.push('contact_email');
  if (RE.address.test(raw)) flags.push('contact_address');
  if (RE.link.test(raw)) flags.push('contact_link');
  if (RE.social.test(raw)) flags.push('contact_social');
  if (SEVERE.some((r) => r.test(raw))) flags.push('severe');
  if (UNKIND.some((r) => r.test(raw))) flags.push('unkind');
  const norm = normalize(raw);
  let text = raw;
  let prof = false;
  for (const w of PROFANITY) {
    const re = new RegExp(`\\b${w.split('').join('[^a-z]?')}\\w*`, 'gi');
    if (re.test(norm)) {
      prof = true;
      // Mask in the original text at the same positions (normalize keeps length).
      let out = '';
      let last = 0;
      for (const m of norm.matchAll(new RegExp(re.source, 'gi'))) {
        out += text.slice(last, m.index) + text.slice(m.index, m.index + 1) + '*'.repeat(Math.max(0, m[0].length - 1));
        last = m.index + m[0].length;
      }
      text = out + text.slice(last);
    }
  }
  if (prof) flags.push('profanity');
  const contact = flags.some((f) => f.startsWith('contact_'));
  const held = contact || flags.includes('severe');
  const reasonForKid = contact
    ? 'That looks like a phone number, address, link or app name. Only grown-ups share those, so we did not send it.'
    : flags.includes('severe')
      ? 'We held that message so a coach can check on everyone. If you feel unsafe, tell a grown-up you trust right now.'
      : prof
        ? 'Let’s keep it kind — we hid a word.'
        : null;
  return { deliver: !held && raw.length > 0, text, flags, reasonForKid };
}
