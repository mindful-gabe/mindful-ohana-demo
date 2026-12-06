// v1.12.x (Gabe t266u, 18 Nov 2026 5:14 PM HST): "I see that phone and texting is coming soon. I want you to get that working."
//   Call  = a tel: link to the guardian's number (the iPad hands it to FaceTime / the phone). Live as soon as the number loads.
//   Text  = the coach writes (or edits) the text here and taps Send. That tap is the coach's approval for that ONE text. It
//           asks for the coach's PERSONAL PIN first (Gabe t267u) and goes out from the studio Quo line, signed with the coach's
//           name by the server, and logged. "Add to Messages" instead parks it in the end-of-day review queue.
// Texting is greyed (Coming soon) while the site says sending is off (LIVE: MIMA_PARENT_SMS + Quo key not set yet).
// On TEST it only ever reaches the allowlist number, or runs as a dry run (nothing sent).
import { signal } from '@preact/signals';
import { useEffect, useState } from 'preact/hooks';
import { api, ApiError, NetworkError, type CoachDetail, type Guardian, type GuardianContact, type RosterRow } from '../api';
import { formatPhone, toE164 } from '../domain/names';
import { telUrl } from '../lib/quo';
import { randomId } from '../lib/sha256';
import { queueProposal, refreshSmsStatus, smsStatus } from '../state/messages';
import { requirePersonalCoach } from '../state/personal';
import { requestPin, showToast } from '../state/store';
import { DisabledButton } from './Disabled';
import { MessageIcon, PhoneIcon } from './icons';
import { PausedChip } from './PausedChip';
import { SharedWithYou } from './SharedWithYou';

export const parentText = signal<{ row: RosterRow; guardian: GuardianContact; classLabel: string } | null>(null);

/** Name-match the coach-detail guardians (names + relationship) with the phones read from the coach-only guardians route. */
export function mergeGuardians(detail: Guardian[], phones: GuardianContact[]): Guardian[] {
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const out: Guardian[] = detail.map((g) => {
    const p = phones.find((x) => norm(x.name) === norm(g.name) || norm(x.name).startsWith(norm(g.name).split(' ')[0] + ' '));
    return { ...g, phone: g.phone ?? p?.phone ?? null };
  });
  for (const p of phones) if (!out.some((g) => g.phone && toE164(g.phone) === toE164(p.phone ?? ''))) if (!out.some((g) => norm(g.name) === norm(p.name))) out.push({ id: null, name: p.name, relationship: null, phone: p.phone });
  return out;
}

export function GuardianContactCards({ row, data, loading, classLabel }: { row: RosterRow; data: CoachDetail | null; loading: boolean; classLabel: string }) {
  const [phones, setPhones] = useState<GuardianContact[] | null>(null);
  useEffect(() => {
    let live = true;
    setPhones(null);
    void refreshSmsStatus();
    void (async () => {
      const s = await requestPin('coach', 'Parent phone numbers need the coach PIN.');
      if (!s) return;
      try {
        const g = await api.getGuardians(row.id, s.token);
        if (live) setPhones(g.guardians);
      } catch {
        if (live) setPhones([]);
      }
    })();
    return () => {
      live = false;
    };
  }, [row.id]);
  const list = mergeGuardians(data?.guardians ?? [], phones ?? []);
  const textingOn = !!smsStatus.value?.enabled;
  if (!list.length) {
    return (
      <>
        <PausedChip row={row} data={data} />
        <div class="cv-guardian cv-guardian--placeholder is-disabled" aria-disabled="true">
          <div class="cv-guardian__name">{(loading && !data) || phones === null ? 'Loading…' : 'No guardian on file'}</div>
        </div>
        <SharedWithYou studentId={row.studentId} />
      </>
    );
  }
  return (
    <>
      <PausedChip row={row} data={data} />
      {list.map((g, i) => {
        const tel = g.phone ? telUrl(g.phone) : null;
        return (
          <div class="cv-guardian" key={g.id ?? `${g.name}-${i}`}>
            <div class="cv-guardian__name">
              {g.name} {g.relationship && <span class="cv-guardian__rel">{g.relationship}</span>}
            </div>
            <div class="cv-guardian__phone">
              <PhoneIcon size={14} /> {g.phone ? formatPhone(g.phone) : phones === null ? 'Loading phone…' : 'No phone on file'}
            </div>
            <div class="cv-guardian__btns">
              {tel ? (
                <a class="cv-guardian__btn cv-guardian__btn--call" href={tel} aria-label={`Call ${g.name}`}>
                  <PhoneIcon size={14} /> Call
                </a>
              ) : (
                <DisabledButton class="cv-guardian__btn cv-guardian__btn--call" label={`Call ${g.name} (no phone)`}>
                  <PhoneIcon size={14} /> Call
                </DisabledButton>
              )}
              {g.phone && textingOn ? (
                <button type="button" class="cv-guardian__btn cv-guardian__btn--text" onClick={() => (parentText.value = { row, guardian: { name: g.name, phone: g.phone }, classLabel })} aria-label={`Text ${g.name}`}>
                  <MessageIcon size={14} /> Text
                </button>
              ) : (
                <DisabledButton class="cv-guardian__btn cv-guardian__btn--text" label={`Text ${g.name} (${g.phone ? 'coming soon' : 'no phone'})`} hint={!!g.phone}>
                  <MessageIcon size={14} /> Text
                </DisabledButton>
              )}
            </div>
          </div>
        );
      })}
      <SharedWithYou studentId={row.studentId} />
    </>
  );
}

/** The compose sheet: write, then Send (personal PIN) or Add to Messages. */
export function ParentTextSheet() {
  const job = parentText.value;
  if (!job) return null;
  // Keyed: a new student / number starts with an empty text and a fresh request id.
  return <ParentTextCompose key={`${job.row.id}|${job.guardian.phone}`} job={job} />;
}

function ParentTextCompose({ job }: { job: NonNullable<typeof parentText.value> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [reqId] = useState(() => randomId('pm'));
  const [dupAsk, setDupAsk] = useState(false);
  const close = () => (parentText.value = null);
  const first = job.guardian.name.split(' ')[0];
  const st = smsStatus.value;
  const send = async (confirmDuplicate = false) => {
    if (!text.trim() || busy) return;
    const me = await requirePersonalCoach('to send this text');
    if (!me) return;
    setBusy(true);
    try {
      const r = await api.reviewSend(
        { to: job.guardian.phone!, text: text.trim(), requestId: reqId, kind: 'parent-note', approvedAt: new Date().toISOString(), originalText: text.trim(), student: job.row.studentName, ...(confirmDuplicate ? { confirmDuplicate: true } : {}) },
        me.token,
      );
      const dry = (r as { dryRun?: boolean }).dryRun;
      showToast(dry ? `TEST dry run: nothing was sent. It would have gone to ${first}, signed by ${r.reviewer}.` : `Text sent to ${first}, signed by ${r.reviewer}.`);
      close();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'duplicate') setDupAsk(true);
      else showToast(e instanceof NetworkError ? 'No wifi: the text was not sent.' : e instanceof ApiError && e.message ? e.message : 'The text was not sent.', 'error');
    } finally {
      setBusy(false);
    }
  };
  const park = () => {
    queueProposal({ kind: 'parent-note', studentName: job.row.studentName, classLabel: job.classLabel, date: job.row.date, guardianName: job.guardian.name, guardianPhone: job.guardian.phone, text: text.trim(), rowId: job.row.id });
    showToast('Added to Messages for the end-of-day review.');
    close();
  };
  return (
    <div class="modal-wrap scrim--dim" style={{ zIndex: 90 }} onClick={close}>
      <div class="ptext" role="dialog" aria-modal="true" aria-label={`Text ${job.guardian.name}`} onClick={(e) => e.stopPropagation()}>
        <h2>
          Text {job.guardian.name} <small>{formatPhone(job.guardian.phone)}</small>
        </h2>
        <p class="ptext__lede">
          About {job.row.studentName}. Sent from the studio Quo line and signed with your name. {st?.testOnly ? (st.dryRun ? 'TEST site: dry run, nothing is sent.' : 'TEST site: only the test number can receive texts.') : ''}
        </p>
        <textarea class="textarea ptext__text" rows={5} maxLength={1200} value={text} placeholder={`Aloha ${first}, …`} onInput={(e) => setText((e.target as HTMLTextAreaElement).value)} aria-label="Text to the parent" />
        {dupAsk && (
          <div class="msg-card__note">
            This exact text already went to this number in the last 24 hours.{' '}
            <button type="button" class="msg-btn" onClick={() => void send(true)}>
              Send it again anyway
            </button>
          </div>
        )}
        <div class="ptext__actions">
          <button type="button" class="msg-btn msg-btn--ghost" onClick={close}>
            Cancel
          </button>
          <button type="button" class="msg-btn" disabled={!text.trim()} onClick={park}>
            Add to Messages
          </button>
          <button type="button" class="msg-btn msg-btn--primary" disabled={!text.trim() || busy || !st?.enabled} onClick={() => void send()}>
            {busy ? 'Sending…' : 'Send with my PIN'}
          </button>
        </div>
      </div>
    </div>
  );
}
