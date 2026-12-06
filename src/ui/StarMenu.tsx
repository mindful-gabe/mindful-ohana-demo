// v1.14.70 (Gabe, 27 Nov 2026): ONE star menu for the student's photo, wherever the photo is: the roster card (since v1.14),
// Student details (Coach Mode, top of the window) and Student view (Student details in Student Mode, and the Students' View tab
// in Coach Mode). It opens:
//   - Coach Mode: Excellent / Poor / Unacceptable (ratings), Move of the Day, Clear rating (as before, v1.14 C7);
//   - Student Mode, today: "Achieved Move of the Day" (no PIN) and "Assign performance rating" (coach PIN);
//   - then, ONLY when purchasing is on (MIMA_PURCHASES) AND Coach Mode is on: the Purchase
//     options, one per store category. A category opens the existing store on that category; checkout still needs the coach's own
//     PIN and records the sale or sends nothing until a coach confirms a consent text there. Nothing here charges a card.
// The stars in the two details views (and the Purchase options anywhere) sit behind MIMA_STAR_MENU (TEST on, LIVE off). The
// roster card's own star is unchanged when that flag is off.
import { computed } from '@preact/signals';
import type { RosterRow } from '../api';
import { officeStatus } from '../state/office';
import { purchaseButtonOn } from '../state/purchaseGate';
import { RATING_LABEL, RATING_ORDER, ratePickerFor, ratingOf, setRating } from '../state/ratings';
import { claimMoveOfDay, isMoveOfDay, toggleMoveOfDay } from '../state/moveOfDay';
import { enterCoachMode, rosterMode } from '../state/rosterMode';
import { classes, selectedMode, today } from '../state/store';
import { isPlaceholderRow } from '../domain/placeholder';
import { displayClassLabel } from '../domain/className';
import { sellableCategories, type PurchaseCategory } from '../domain/purchaseCatalog';
import { openStorePicker } from './StorePicker';
import { LockIcon, StarIcon } from './icons';

/** The site has the star menu feature (MIMA_STAR_MENU). Not loaded = off. */
export const starMenuOn = computed(() => officeStatus.value?.starMenu === true);
/** The star menu may list Purchase options: the feature, purchasing on for this site, and Coach Mode on. */
export const starPurchaseOn = computed(() => starMenuOn.value && purchaseButtonOn.value);

export type StarWhere = 'card' | 'details';

/** Which star (if any) a row gets, and what its menu holds. Pure reads of signals: safe to call in render. */
export function starState(row: RosterRow, where: StarWhere, slot = '') {
  const coach = rosterMode.value === 'coach';
  const planned = selectedMode.value === 'future';
  const student = row.role === 'student' && !isPlaceholderRow(row);
  const canMark = coach && student && !planned;
  const canRate = canMark && !!row.studentId;
  const studentStar = !coach && student && !planned && row.date === today.value;
  const canBuy = starPurchaseOn.value && student && !!row.studentId;
  // the details views only get a star with the feature on; the card keeps its pre-1.14.70 star either way
  const shown = where === 'card' ? canMark || studentStar || canBuy : starMenuOn.value && (canMark || studentStar || canBuy);
  // two details stars can be on screen at once (Coach details + its Students' View tab): each has its own menu key
  const key = where === 'card' ? row.id : `details:${slot}:${row.id}`;
  return { coach, canMark, canRate, studentStar, canBuy, shown, key, picking: shown && ratePickerFor.value === key };
}

function rowClassLabel(row: RosterRow): string {
  return displayClassLabel(row.className || classes.value.find((c) => c.id === row.classId)?.label);
}

/** Open the store for this student on one category (the store itself is unchanged: browse, then a PIN-confirmed checkout). */
export function openPurchaseFromStar(row: RosterRow, name: string, category: PurchaseCategory) {
  ratePickerFor.value = null;
  openStorePicker(name, { studentId: row.studentId, rowId: row.id, classLabel: rowClassLabel(row), date: row.date, category });
}

/** The Purchase options group (only rendered when starState().canBuy). */
export function StarPurchaseOptions({ row, name }: { row: RosterRow; name: string }) {
  return (
    <div class="rate-pick__group rate-pick__group--buy" role="group" aria-label={`Purchase for ${name}`} data-testid="star-purchase">
      <div class="rate-pick__label">Purchase</div>
      <div class="rate-pick__buy">
        {/* v1.14.71: a category with only pending items (T-shirts, Belts today) is hidden: never an empty store */}
        {sellableCategories().map((c) => (
          <button
            key={c.id}
            type="button"
            role="menuitem"
            class={`rate-pick__opt rate-pick__opt--buy ${c.common ? 'is-common' : ''}`}
            data-category={c.id}
            onClick={(e) => {
              e.stopPropagation();
              openPurchaseFromStar(row, name, c.id);
            }}
          >
            {c.label}
          </button>
        ))}
      </div>
      <div class="rate-pick__note">Opens the store. Checkout asks for your PIN; nothing is charged here.</div>
    </div>
  );
}

/** The star button + its menu. `where` = the roster card, or a details view (the menu is then a centred sheet, never clipped). */
export function StarMenu({ row, name, where, slot = '' }: { row: RosterRow; name: string; where: StarWhere; /** details: which star on the screen */ slot?: string }) {
  const s = starState(row, where, slot);
  if (!s.shown) return null;
  const motd = isMoveOfDay(row.id);
  const rating = s.canRate ? ratingOf(row) : null;
  const markLabel = [rating ? RATING_LABEL[rating] : null, motd ? 'Move of the Day' : null].filter(Boolean).join(' · ');
  const close = () => (ratePickerFor.value = null);
  const toggle = (e: MouseEvent) => {
    e.stopPropagation();
    ratePickerFor.value = s.picking ? null : s.key;
  };
  const pick = (e: MouseEvent, r: (typeof RATING_ORDER)[number] | null) => {
    e.stopPropagation();
    close();
    void setRating(row, r);
  };
  const onMotd = (e: MouseEvent) => {
    e.stopPropagation();
    close();
    void toggleMoveOfDay(row);
  };
  const onClaim = (e: MouseEvent) => {
    e.stopPropagation();
    close();
    void claimMoveOfDay(row);
  };
  const onAssign = async (e: MouseEvent) => {
    e.stopPropagation();
    close();
    if (await enterCoachMode()) ratePickerFor.value = s.key; // reopens as the coach menu (ratings + Move of the Day)
  };
  const details = where === 'details';
  const base = details ? 'dstar__btn' : 'card__rate card__mark';
  const btnClass = s.canMark
    ? `${base} ${rating ? `card__rate--${rating}` : ''} ${motd ? 'card__mark--motd' : ''}`
    : `${base} ${s.studentStar ? 'card__mark--student' : 'card__mark--buy'} ${motd ? 'card__mark--motd' : ''}`;
  const label = s.canMark || s.studentStar ? 'Rate' : 'Star menu';
  const menuLabel = s.canMark ? `Coach marks for ${name}` : `Star menu for ${name}`;
  const menuClass = `rate-pick ${!s.canMark && s.studentStar ? 'rate-pick--student' : ''} ${details ? 'rate-pick--sheet' : ''} ${s.canBuy ? 'rate-pick--buy' : ''}`;

  const button = (
    <button
      type="button"
      class={btnClass}
      onClick={toggle}
      aria-haspopup="true"
      aria-expanded={s.picking}
      aria-label={label}
      aria-description={s.canMark ? (markLabel ? `${name}: ${markLabel}` : name) : motd ? `${name}: Move of the Day` : name}
      title={s.canMark ? markLabel || 'Rate' : motd ? 'Move of the Day' : label}
      data-testid={details ? 'details-star' : undefined}
    >
      {/* v1.14.3 (Gabe t320u): a star (it opens Excellent / Poor / Unacceptable / Move of the Day), never the old three circles. */}
      <StarIcon size={details ? 20 : 15} filled={motd || !!rating} />
      {rating && <span class="card__rate-label">{RATING_LABEL[rating]}</span>}
    </button>
  );
  const menu = s.picking && (
    <>
      <div class={`rate-pick__scrim ${details ? 'rate-pick__scrim--dim' : ''}`} onClick={(e) => { e.stopPropagation(); close(); }} />
      <div class={menuClass} role="menu" aria-label={menuLabel} onClick={(e) => e.stopPropagation()}>
        {details && <div class="rate-pick__title">{name}</div>}
        {s.canMark && (
          <>
            {s.canRate &&
              RATING_ORDER.map((r) => (
                <button type="button" role="menuitemradio" aria-checked={rating === r} class={`rate-pick__opt rate-pick__opt--${r} ${rating === r ? 'is-on' : ''}`} onClick={(e) => pick(e, rating === r ? null : r)}>
                  <span class="rate-pick__dot" aria-hidden="true" />
                  {RATING_LABEL[r]}
                </button>
              ))}
            <button type="button" role="menuitemcheckbox" aria-checked={motd} class={`rate-pick__opt rate-pick__opt--motd ${motd ? 'is-on' : ''}`} onClick={onMotd}>
              <StarIcon size={14} filled={motd} />
              Move of the Day
            </button>
            {rating && (
              <button type="button" role="menuitem" class="rate-pick__opt rate-pick__opt--clear" onClick={(e) => pick(e, null)}>
                Clear rating
              </button>
            )}
          </>
        )}
        {!s.canMark && s.studentStar && (
          <>
            <button type="button" role="menuitemcheckbox" aria-checked={motd} class={`rate-pick__opt rate-pick__opt--motd ${motd ? 'is-on' : ''}`} onClick={onClaim}>
              <StarIcon size={14} filled={motd} />
              {motd ? 'Achieved Move of the Day ✓' : 'Achieved Move of the Day'}
            </button>
            <button type="button" role="menuitem" class="rate-pick__opt rate-pick__opt--assign" onClick={(e) => void onAssign(e)}>
              <LockIcon size={12} /> Assign performance rating
            </button>
          </>
        )}
        {s.canBuy && <StarPurchaseOptions row={row} name={name} />}
        {details && (
          <button type="button" class="rate-pick__opt rate-pick__opt--clear rate-pick__close" onClick={(e) => { e.stopPropagation(); close(); }}>
            Close
          </button>
        )}
      </div>
    </>
  );
  if (details)
    return (
      <div class="dstar">
        {button}
        {menu}
      </div>
    );
  return (
    <>
      {button}
      {menu}
    </>
  );
}
