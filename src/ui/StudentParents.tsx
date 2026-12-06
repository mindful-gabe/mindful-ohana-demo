// v1.12.0 (Gabe t266u, 18 Nov 2026): the parents, right in the Students' View.
//  - Names + relationship show at once (the student-safe route returns only those; never a phone).
//  - Phone numbers: shown MASKED in Student mode. "Show numbers" asks for the coach PIN (re-used while a coach session is
//    open) and then reads them from the coach-only guardians route. In Coach mode they load straight away.
//  - Call: a tel: link once the number is shown. Text: the studio-line compose sheet (ParentContact.tsx; greyed while texting is off).
//    HOOK for the in-app call/text builder: swap parentContactHref() (or wrap these links) for the studio-line actions.
import { useEffect, useState } from 'preact/hooks';
import { api, type Guardian, type GuardianContact, type RosterRow } from '../api';
import { elevation, requestPin } from '../state/store';
import { coachModeOn } from '../state/rosterMode';
import { e164, refreshSmsStatus, smsStatus } from '../state/messages';
import { parentText } from './ParentContact';
import { displayClassLabel } from '../domain/className';
import { classes } from '../state/store';
import { MessageIcon, PhoneIcon } from './icons';
import { PausedChip } from './PausedChip';
import { SharedWithYou } from './SharedWithYou';

/** tel:/sms: link for a parent's number (null when the number can't be dialled). */
export function parentContactHref(kind: 'call' | 'text', phone: string | null): string | null {
  const n = e164(phone);
  if (!n) return null;
  return kind === 'call' ? `tel:${n}` : `sms:${n}`;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, ' ').trim();

/** Match the coach-route contacts (first + last name, phone) to the student-view guardians (lookup name) by name, then order. */
export function matchPhones(list: Guardian[], contacts: GuardianContact[]): (string | null)[] {
  const used = new Set<number>();
  const same = (a: string, b: string) => !!a && !!b && (a === b || a.startsWith(b + ' ') || b.startsWith(a + ' '));
  const byName = list.map((g) => {
    const i = contacts.findIndex((c, k) => !used.has(k) && same(norm(c.name || ''), norm(g.name)));
    if (i >= 0) used.add(i);
    return i;
  });
  const rest = contacts.map((_, k) => k).filter((k) => !used.has(k));
  return byName.map((i) => {
    const k = i >= 0 ? i : rest.shift();
    return k === undefined ? null : contacts[k].phone ?? null;
  });
}

/** v1.14.82 (CALAHR item 4): after this long still loading, the parents block says so (never "Loading…" forever). */
export const PARENTS_SLOW_MS = 10_000;

export function StudentParents({ row, guardians, loading, failed = false }: { row: RosterRow; guardians: Guardian[] | undefined; loading: boolean; failed?: boolean }) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!loading) return;
    const t = setTimeout(() => setSlow(true), PARENTS_SLOW_MS);
    return () => clearTimeout(t);
  }, [loading, row.id]);
  const [phones, setPhones] = useState<(string | null)[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const list = guardians ?? [];

  const reveal = async () => {
    if (busy) return;
    setErr(null);
    const s = await requestPin('coach', "Parents' phone numbers need the coach PIN."); // re-uses an open coach session
    const token = s?.token ?? null;
    if (!token) return;
    setBusy(true);
    try {
      const info = await api.getGuardians(row.id, token);
      setPhones(matchPhones(list, info.guardians));
      void refreshSmsStatus();
    } catch {
      setErr('Could not load the numbers. Check wifi and try again.');
    } finally {
      setBusy(false);
    }
  };
  // Coach mode is already PIN-checked: show the numbers straight away.
  useEffect(() => {
    const e = elevation.value;
    if (coachModeOn.value && e && e.expiresAt > Date.now() && e.role !== 'device' && list.length && !phones) void reveal();
  }, [list.length, coachModeOn.value]);

  if (!row.studentId) return <PausedChip row={row} />;
  return (
    <>
      <PausedChip row={row} />
      <div class="sv-parents" aria-label="Parents">
      <div class="section-label">Parents</div>
      {/* v1.14.82 (CALAHR item 4): a skeleton while loading (not "Loading…"), a note if it takes long, and an honest message if
          the read failed (it used to say "No parent on file"). */}
      {!list.length && loading && !slow && <div class="sv-parents__skeleton" aria-busy="true" data-testid="parents-skeleton"><span class="skel skel--line" /><span class="skel skel--line" /></div>}
      {!list.length && loading && slow && <div class="sv-parents__empty" data-testid="parents-slow">The parents are taking a while to load.</div>}
      {!list.length && !loading && <div class="sv-parents__empty">{failed ? "Couldn't load the parents. Close and open the student again." : 'No parent on file.'}</div>}
      {list.map((g, i) => {
        const phone = phones ? phones[i] ?? null : null;
        const call = parentContactHref('call', phone);
        const text = parentContactHref('text', phone);
        return (
          <div class="sv-parent" key={g.id ?? i}>
            <span class="sv-parent__name">{g.name}</span>
            {g.relationship && <span class="sv-parent__rel">{g.relationship}</span>}
            <span class="sv-parent__phone">{phones ? phone || 'No number on file' : '(•••) •••-••••'}</span>
            <span class="sv-parent__btns">
              {!phones ? (
                <button type="button" class="sv-parent__btn sv-parent__btn--reveal" disabled={busy} onClick={() => void reveal()} aria-label={`Show ${g.name}'s number (coach PIN)`}>
                  <PhoneIcon size={14} /> {busy ? 'Loading…' : 'Show number'}
                </button>
              ) : (
                <>
                  {call && (
                    <a class="sv-parent__btn sv-parent__btn--call" href={call} aria-label={`Call ${g.name}`}>
                      <PhoneIcon size={14} /> Call
                    </a>
                  )}
                  {/* v1.12.2: Text uses the other builder's studio-line compose sheet (personal PIN; greyed until
                      texting is on for this site), never the iPad's own Messages app. */}
                  {text && smsStatus.value?.enabled ? (
                    <button
                      type="button"
                      class="sv-parent__btn sv-parent__btn--text"
                      onClick={() => (parentText.value = { row, guardian: { name: g.name, phone }, classLabel: displayClassLabel(row.className || classes.value.find((c) => c.id === row.classId)?.label) })}
                      aria-label={`Text ${g.name}`}
                    >
                      <MessageIcon size={14} /> Text
                    </button>
                  ) : (
                    text && (
                      <button type="button" class="sv-parent__btn sv-parent__btn--text" disabled aria-disabled="true" aria-label={`Text ${g.name} (coming soon)`}>
                        <MessageIcon size={14} /> Text
                      </button>
                    )
                  )}
                </>
              )}
            </span>
          </div>
        );
      })}
      {err && <div class="sv-parents__empty" role="alert">{err}</div>}
    </div>
    <SharedWithYou studentId={row.studentId} />
    </>
  );
}
