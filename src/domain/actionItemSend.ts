// The Action Items "Send SMS message?" states in plain words for the detail screen.
// Old and new option names both read correctly. Never shows a number. Times are HST.
import { STUDIO_TZ } from './dates';

export type SendTone = 'pending' | 'ok' | 'warn';
const hst = (iso: string) => new Date(iso).toLocaleString('en-US', { timeZone: STUDIO_TZ, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' HST';

/** null when nothing is set. `scheduledAt` is the (future) "Scheduled send at" field; absent today, so the wording copes without it. */
export function sendStateText(value: string | null | undefined, o: { recipient?: string | null; sentAt?: string | null; scheduledAt?: string | null } = {}): { text: string; tone: SendTone } | null {
  const v = String(value ?? '').trim();
  if (!v) return null;
  const to = o.recipient ? ` (${o.recipient})` : '';
  if (v === 'Send Now' || v === 'Yes, send now') return { text: `Send requested${to}`, tone: 'pending' };
  if (v === '...Sending (or stalled / failed)' || v === '(Sending or failed)') return { text: `Sending${to}. If this stays, it may have gone out: check the SMS send log in Airtable and Quo before trying again.`, tone: 'warn' };
  if (v === 'Sent') return { text: o.sentAt ? `Sent${to} ${hst(o.sentAt)}` : `Sent${to}`, tone: 'ok' };
  if (v === 'Error - No Number') return { text: 'Not sent: a guardian has no phone number on file. Nothing went to anyone.', tone: 'warn' };
  if (v === 'Error - Bad Number') return { text: "Not sent: a guardian's phone number isn't valid. Nothing went to anyone.", tone: 'warn' };
  if (v === 'Blocked - not on test list') return { text: 'Not sent: a guardian is not on the test list. Nothing went to anyone.', tone: 'warn' };
  if (v === 'Retry - I checked Quo, not sent') return { text: `Retry requested${to}: Quo was checked; only guardians who did not get the text will get it.`, tone: 'pending' };
  if (v === 'Error - Not sent (see log)') return { text: 'Not sent: nothing went to anyone. The SMS send log in Airtable says why.', tone: 'warn' };
  if (v === 'Partly sent (see log)') return { text: `Partly sent${to}: some guardians got the text, the others did not. The SMS send log in Airtable names each one; a retry texts only those who did not get it.`, tone: 'warn' };
  if (v === 'Held - conversation moved on (review)') return { text: 'Held: the conversation moved on since this was drafted. Review the new suggested reply.', tone: 'warn' };
  if (v === 'Send As Scheduled After Audit') return { text: o.scheduledAt ? `Scheduled${to}: sends ${hst(o.scheduledAt)} if the conversation hasn't moved on` : `Scheduled${to}: sends at the scheduled time if the conversation hasn't moved on`, tone: 'pending' };
  return { text: `Send: ${v}`, tone: 'pending' };
}
