// t282u (Gabe 18 Nov 2026): "Find the booked student". The booked name (from Zapier), then up to 8 existing students,
// closest first, each with belt, class, guardian first name and why it matched; "New student from this booking" last.
// Tap one -> confirm screen (duplicate warning offers Cancel first) -> Link (coach PIN). Only this card's student link changes.
import { backToList, closeResolve, confirmResolve, pickCandidate, resolveSheet } from '../state/placeholderResolve';
import { convertEnabled, openConvert } from '../state/placeholderConvert';
import { initials } from '../domain/names';
import { CloseIcon, PersonIcon, PlusIcon } from './icons';

const STRENGTH = { strong: 'Strong match', likely: 'Likely', possible: 'Possible' } as const;

export function PlaceholderResolveSheet() {
  const c = resolveSheet.value;
  if (!c) return null;
  const info = c.info;
  const list = info?.candidates ?? [];
  const p = c.picked;
  const linkOn = info?.enabled === true;
  return (
    <div class="modal-wrap scrim--dim sp-wrap" style={{ zIndex: 86 }} onClick={closeResolve}>
      <div class="sheet sp pc pr" role="dialog" aria-modal="true" aria-labelledby="pr-title" onClick={(e) => e.stopPropagation()}>
        <div class="sp__head">
          <div>
            <h2 id="pr-title" class="sp__title">
              <PersonIcon size={18} /> {p ? 'Link this booking?' : 'Find the booked student'}
            </h2>
            <div class="sp__sub">{p ? 'Only this card moves onto the student. Attendance and the Present mark are not touched.' : 'Closest matches first. Tap the right student to link this card to them.'}</div>
          </div>
          <button class="icon-btn" onClick={closeResolve} aria-label="Close">
            <CloseIcon size={14} />
          </button>
        </div>

        {info?.booked && (
          <div class="av__booked pc__booked">
            <span class="av__booked-label">Booked as:</span> {info.booked}
            {info.guardianPhoneEnds.length > 0 && <span class="pr__contact"> · booking phone ends {info.guardianPhoneEnds.join(', ')}</span>}
          </div>
        )}

        {c.loading ? (
          <div class="sp__hint">Looking for the booked student…</div>
        ) : p ? (
          <div class="pr__confirm">
            <Candidate c={p} />
            {c.duplicate && (
              <div class="pr__warn" role="alert">
                <strong>Duplicate. Tell Renee (Admin).</strong> {p.name.split(' ')[0]} already has a row for this class on this date, so this card can't be linked to {p.name.split(' ')[0]} from the iPad. Leave this card for Renee in Admin.
              </div>
            )}
            {!linkOn && <div class="sp__hint pr__off">Coming soon: linking from the iPad turns on after the Airtable review. For now, ask Renee in Admin to link it.</div>}
          </div>
        ) : (
          <div class="pc__block">
            {list.length === 0 && !c.error && <div class="sp__hint">No close matches in the active students. Use New student from this booking, or Change student to search by hand.</div>}
            <div class="sp__results pc__list pr__list" role="list">
              {list.map((s, i) => (
                <button key={s.id} type="button" role="listitem" class="pr__item" onClick={() => pickCandidate(s)} aria-label={`${i + 1}. ${s.name}. ${STRENGTH[s.strength]}. ${s.reasons.join('. ')}`}>
                  <span class="pr__rank" aria-hidden="true">{i + 1}</span>
                  <Candidate c={s} />
                </button>
              ))}
              <div class="pr__new">
                {convertEnabled.value === true ? (
                  <button type="button" class="sp__chip pr__newbtn" onClick={() => { const rid = c.rowId; closeResolve(); void openConvert(rid); }}>
                    <PlusIcon size={14} /> New student from this booking
                  </button>
                ) : (
                  <button type="button" class="sp__chip pr__newbtn" disabled title="Coming soon">
                    <PlusIcon size={14} /> New student from this booking <span class="sp__tag">Coming soon</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {c.error && <div class="sp__error" role="alert">{c.error}</div>}
        {!c.loading && p && (
          <div class="sp__buttons">
            {c.duplicate ? (
              <>
                <button class="sp__btn btn--dark" onClick={closeResolve} disabled={c.saving}>
                  Close, don't link
                </button>
                <button class="sp__btn sp__btn--ghost" onClick={backToList} disabled={c.saving}>
                  Back
                </button>
              </>
            ) : (
              <>
                <button class="sp__btn sp__btn--ghost" onClick={backToList} disabled={c.saving}>
                  Back
                </button>
                <button class="sp__btn btn--dark" onClick={() => void confirmResolve()} disabled={c.saving || !linkOn}>
                  {c.saving ? 'Linking…' : linkOn ? `Link to ${p.name.split(' ')[0]}` : 'Link (coming soon)'}
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function Candidate({ c }: { c: NonNullable<NonNullable<typeof resolveSheet.value>['picked']> }) {
  return (
    <span class="pr__cand">
      <span class="sp__avatar sp__avatar--empty" style={{ width: 40, height: 40 }} aria-hidden="true">
        {initials(c.name) || '?'}
      </span>
      <span class="pr__meta">
        <span class="pr__line1">
          <span class="sp__name">{c.name}</span>
          <span class={`pr__strength pr__strength--${c.strength}`}>{STRENGTH[c.strength]}</span>
          {!c.active && <span class="sp__tag">Not active</span>}
          {c.alreadyOnClassRowId && <span class="sp__tag pr__dup">Already in this class today</span>}
        </span>
        <span class="pr__line2">{[c.belt, c.className, c.guardianFirst ? `Guardian: ${c.guardianFirst}` : null].filter(Boolean).join(' · ') || '—'}</span>
        <span class="pr__why">{c.reasons.join(' · ')}</span>
      </span>
    </span>
  );
}
