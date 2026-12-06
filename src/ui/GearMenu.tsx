import { gearMenu, route, rowById } from '../state/store';
import { v15 } from '../config/v15';
import { enterCoachMode, rosterMode } from '../state/rosterMode';
import { CoachIcon, LockIcon, PersonIcon } from './icons';

const MENU_W = 212;
const MENU_H = 110;

/**
 * Card gear menu.
 * v1.5.0-dev: in Student check-in it offers Students' View or Coach mode (PIN).
 * In Coach mode and on a locked roster the gear never opens this menu (it goes
 * straight to Coach view / Students' View). No photo upload here in any mode:
 * the camera lives only in Coach view, over the profile photo.
 * Past and future dates (modes off) keep Coach view / Student view.
 */
export function GearMenu() {
  const g = gearMenu.value;
  const row = g ? rowById(g.rowId) : undefined;
  if (!g || !row) return null;
  const mode = rosterMode.value;
  // v1.5.3 attendance only: the gear menu is just "Coach mode" in Student check-in.
  if (v15.attendanceOnly && mode !== 'student') return null;

  // Prefer opening above the gear (as in the mockup); flip below near the top.
  const above = g.rect.top - MENU_H - 12 > 60;
  const left = Math.max(12, Math.min(window.innerWidth - MENU_W - 12, g.rect.right - MENU_W + 10));
  const top = above ? g.rect.top - MENU_H - 10 : g.rect.bottom + 10;
  const arrowRight = Math.max(14, Math.min(MENU_W - 26, left + MENU_W - (g.rect.left + g.rect.right) / 2 - 6));
  const close = () => (gearMenu.value = null);

  return (
    <>
      <div class="scrim" onClick={close} />
      <div
        class={`menu ${above ? '' : 'menu--below'}`}
        style={{ left: `${left}px`, top: `${top}px`, ['--arrow-right' as string]: `${arrowRight}px` }}
        role="menu"
      >
        {mode === 'student' ? (
          <>
            {!v15.attendanceOnly && (
              <button class="menu__item" role="menuitem" onClick={() => { close(); route.value = { name: 'student', rowId: row.id }; }}>
                <span class="menu__icon"><PersonIcon size={15} /></span> Students' View
              </button>
            )}
            <button class="menu__item" role="menuitem" onClick={() => void enterCoachMode()}>
              <span class="menu__icon"><LockIcon size={15} /></span> Coach mode
            </button>
          </>
        ) : (
          <>
            <button class="menu__item" role="menuitem" onClick={() => { close(); route.value = { name: 'coach', rowId: row.id }; }}>
              <span class="menu__icon"><CoachIcon size={15} /></span> Coach view
            </button>
            <button class="menu__item" role="menuitem" onClick={() => { close(); route.value = { name: 'student', rowId: row.id }; }}>
              <span class="menu__icon"><PersonIcon size={15} /></span> Student view
            </button>
          </>
        )}
      </div>
    </>
  );
}
