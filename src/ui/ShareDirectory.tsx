/**
 * Job P + v1.14.71: Share My Contact Info. The family picks whose details to share (their own guardians) and which friends'
 * families get them. Picking makes no request. "Send request" (the coach's own PIN) saves an ID-only request; the server then puts
 * one consent text per picked guardian in Messages for a coach to read and send BY HAND. Only after that guardian's own reply
 * SHARE (read from Quo) are the release texts made, again as drafts a coach sends by hand. Nothing is sent automatically, and the
 * request ends after 72 hours. This screen never shows a phone number or email.
 */
import type { ContactShareCommand, ContactShareRequest } from '../api/contactShare';
import { useEffect, useState } from 'preact/hooks';
import { localPhotos, rows, shareSheet, today } from '../state/store';
import { guardianShareCommand, guardianShareOn } from '../state/guardianShare';
import { checkShareReplies, loadShareRequests, sendShareRequest, shareBusy, shareError, shareRequests } from '../state/contactShare';
import { isPlaceholderRow } from '../domain/placeholder';
import { randomId } from '../lib/sha256';
import { GuardianSharePicker, ShareChoices } from './GuardianSharePicker';

export function ShareDirectory() {
  const job = shareSheet.value;
  if (!job || !guardianShareOn.value) return null;
  return <ShareDraft key={job.studentId} job={job} />;
}

const STATUS: Record<ContactShareRequest['status'], string> = {
  pending: 'Waiting for the guardian to reply SHARE',
  approved: 'Approved: the release texts are in Messages for a coach to send',
  declined: 'The guardian said no. Nothing is shared.',
  expired: 'Ended after 72 hours with no answer. Nothing is shared.',
};

function ShareDraft({ job }: { job: NonNullable<typeof shareSheet.value> }) {
  const [guardianIds, setGuardianIds] = useState<string[]>([]);
  const [friends, setFriends] = useState<string[]>([]);
  const [draft, setDraft] = useState<ContactShareCommand | null>(null);
  const [sent, setSent] = useState<ContactShareRequest | null>(null);
  useEffect(() => { void loadShareRequests(job.studentId); }, [job.studentId]);
  // Loaded roster only. The server revalidates current enrollment for every ID before accepting a request.
  const choices = [...new Map(rows.value.filter((r) => r.studentId && r.studentId !== job.studentId && r.role === 'student' && !isPlaceholderRow(r))
    .map((r) => [r.studentId!, { id: r.studentId!, label: r.firstName || r.studentName.split(' ')[0], photos: r.photos ?? [], localUrl: localPhotos.value.get(r.studentId!) ?? null, rank: r.rank, startedOn: r.startedOn ?? null, today: today.value }])).values()];
  const close = () => { shareSheet.value = null; };
  const review = () => {
    setDraft(guardianShareCommand({ requestId: randomId('cs'), requesterStudentId: job.studentId, friendStudentIds: friends, selectedGuardianIds: guardianIds }));
  };
  const send = async () => {
    if (!draft) return;
    const r = await sendShareRequest(draft);
    if (r) setSent(r);
  };
  const earlier = shareRequests.value;
  return <div class="sheet-overlay" role="dialog" aria-modal="true" aria-labelledby="share-title">
    <div class="sheet-overlay__scrim" onClick={close} />
    <div class="share-sheet" style={{ maxHeight: '90vh', overflowY: 'auto' }}>
      <div class="share-sheet__top"><h1 id="share-title">Share My Contact Info</h1>
        <button type="button" class="icon-btn" style={{ minWidth: 48, minHeight: 48 }} onClick={close} aria-label="Close">✕</button></div>
      <p>Nothing is sent or saved until you tap Send request. Each selected guardian must reply SHARE to their own text before
        anything is shared, and every text is sent by a coach, by hand.</p>
      {earlier.length > 0 && <section class="share-earlier" data-testid="share-requests">
        <h2>Earlier requests</h2>
        <ul>{earlier.map((r) => <li key={r.requestId}>{r.friendStudentIds.length} friend(s) · {STATUS[r.status]}</li>)}</ul>
        <button type="button" class="outline-btn" style={{ minHeight: 48 }} disabled={shareBusy.value} onClick={() => void checkShareReplies(job.studentId)}>Check replies</button>
      </section>}
      {sent ? <div role="status" data-testid="share-sent"><h2>Request saved</h2>
          <p>The consent text for each chosen guardian is waiting in Messages (the bell). Read it, then send it yourself: the app
            sends nothing. When a guardian replies SHARE with the code, open Messages or tap Check replies; the texts to the friends'
            families then wait in Messages for a coach too. The request ends in 72 hours.</p>
          <button type="button" class="btn btn--dark" style={{ minHeight: 48 }} onClick={close}>Done</button>
        </div>
        : !guardianIds.length ? <GuardianSharePicker enabled={guardianShareOn.value} guardians={job.guardians ?? []} onContinue={setGuardianIds} />
        : draft ? <div role="status"><h2>Selection ready for coach review</h2>
          <p>{draft.selectedGuardianIds.length} guardian(s) selected for {draft.friendStudentIds.length} friend(s). Each guardian can approve or decline independently.
            Only details belonging to guardians who approve may be shared. No approval has been requested or recorded.</p>
          <p>Send request asks for your coach PIN, then puts a consent text for each guardian in Messages for you to send yourself.</p>
          {shareError.value && <p class="share-error" role="alert">{shareError.value}</p>}
          <button type="button" class="outline-btn" style={{ minHeight: 48 }} onClick={() => setDraft(null)}>Edit friends</button>
          <button type="button" class="btn btn--dark" style={{ minHeight: 48 }} disabled={shareBusy.value} data-testid="share-send" onClick={() => void send()}>Send request</button>
        </div> : <section><h2>Choose friends</h2><p>Students on the loaded roster. Choose up to five friends.</p>
          <ShareChoices options={choices} selected={friends} onChange={setFriends} label="Search friends" limit={5} />
          <button type="button" class="outline-btn" style={{ minHeight: 48 }} onClick={() => setGuardianIds([])}>Change guardians</button>
          <button type="button" class="btn btn--dark" style={{ minHeight: 48 }} disabled={!friends.length} onClick={review}>Review selection</button>
        </section>}
    </div>
  </div>;
}
