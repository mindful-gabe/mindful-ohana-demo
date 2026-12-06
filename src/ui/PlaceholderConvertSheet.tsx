// v1.11.3: "New student from this booking" sheet (Coach mode). Review the pre-filled names, see possible duplicates
// (relink instead), pick the guardian to link, then Create. Nothing is texted; the new student is flagged for admin review.
import { closeConvert, confirmConvert, convertSheet, editConvert, relinkConvert } from '../state/placeholderConvert';
import { initials } from '../domain/names';
import { CloseIcon, PlusIcon } from './icons';

const MATCH_LABEL = { phone: 'same phone', email: 'same email', name: 'same last name' } as const;

export function PlaceholderConvertSheet() {
  const c = convertSheet.value;
  if (!c) return null;
  const info = c.info;
  const students = info?.studentMatches ?? [];
  const guardians = info?.guardianMatches ?? [];
  return (
    <div class="modal-wrap scrim--dim sp-wrap" style={{ zIndex: 86 }} onClick={closeConvert}>
      <div class="sheet sp pc" role="dialog" aria-modal="true" aria-labelledby="pc-title" onClick={(e) => e.stopPropagation()}>
        <div class="sp__head">
          <div>
            <h2 id="pc-title" class="sp__title">
              <PlusIcon size={18} /> New student from this booking
            </h2>
            <div class="sp__sub">Creates one student record and moves only this card onto them. Attendance and the Present mark are not touched.</div>
          </div>
          <button class="icon-btn" onClick={closeConvert} aria-label="Close">
            <CloseIcon size={14} />
          </button>
        </div>

        {c.loading ? (
          <div class="sp__hint">Looking at the booking…</div>
        ) : (
          <>
            {info?.prefill?.booked && (
              <div class="av__booked pc__booked">
                <span class="av__booked-label">Booked as:</span> {info.prefill.booked}
              </div>
            )}
            {students.length > 0 && (
              <div class="pc__block">
                <div class="sp__label">Is this one of them already? Relink instead of making a second record</div>
                <div class="sp__results pc__list">
                  {students.map((s) => (
                    <div key={s.id} class="sp__row pc__row">
                      <span class="sp__avatar sp__avatar--empty" style={{ width: 40, height: 40 }}>{initials(s.name) || '?'}</span>
                      <span class="sp__meta">
                        <span class="sp__name">{s.name}</span>
                        {!s.active && <span class="sp__tag">Not active</span>}
                      </span>
                      <button class="sp__chip" disabled={c.saving} onClick={() => void relinkConvert(s.id, s.name)}>
                        Relink to {s.name.split(' ')[0]}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div class="pc__block">
              <div class="sp__label">New student</div>
              <div class="pc__names">
                <input class="sp__input" aria-label="First name" placeholder="First name" value={c.firstName} maxLength={40} onInput={(e) => editConvert({ firstName: (e.target as HTMLInputElement).value })} />
                <input class="sp__input" aria-label="Last name" placeholder="Last name" value={c.lastName} maxLength={60} onInput={(e) => editConvert({ lastName: (e.target as HTMLInputElement).value })} />
              </div>
            </div>

            <div class="pc__block">
              <div class="sp__label">Guardian to link{info?.prefill?.guardianName ? ` (booking says ${info.prefill.guardianName}${info.prefill.guardianPhoneEnds ? `, phone ends ${info.prefill.guardianPhoneEnds}` : ''})` : ''}</div>
              <div class="sp__chips" role="radiogroup" aria-label="Guardian to link">
                {guardians.map((g) => (
                  <button key={g.id} role="radio" aria-checked={c.guardianId === g.id} class={`sp__type pc__g ${c.guardianId === g.id ? 'is-on' : ''}`} onClick={() => editConvert({ guardianId: g.id })}>
                    {g.name}
                    <span class="pc__g-note"> · {MATCH_LABEL[g.match]}{g.phoneEnds ? ` · …${g.phoneEnds}` : ''}</span>
                  </button>
                ))}
                <button role="radio" aria-checked={c.guardianId === null} class={`sp__type pc__g ${c.guardianId === null ? 'is-on' : ''}`} onClick={() => editConvert({ guardianId: null })}>
                  No guardian link
                </button>
              </div>
              {guardians.length === 0 && <div class="sp__hint">No guardian with that phone, email or last name was found. The student is created without a guardian link; add one in Airtable.</div>}
            </div>
          </>
        )}

        {c.error && <div class="sp__error" role="alert">{c.error}</div>}
        {!c.loading && (
          <div class="sp__buttons">
            <button class="sp__btn sp__btn--ghost" onClick={closeConvert} disabled={c.saving}>
              Cancel
            </button>
            <button class="sp__btn btn--dark pc__create" onClick={() => void confirmConvert()} disabled={c.saving || !c.firstName.trim() || !c.lastName.trim()}>
              {c.saving ? 'Saving…' : c.confirmNew ? 'Yes, a different person: create' : 'Create student and move this card'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
