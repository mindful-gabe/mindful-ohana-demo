// The Coach tools entry loads Admin on demand. The server verifies personal read and edit access.
import type { ComponentType } from 'preact';
import { signal } from '@preact/signals';
import { officeStatus } from '../state/office';
import { elevation } from '../state/store';
import { adminLimitedNow, knownNonAdmin } from '../state/adminAccess';
import { officeAdminSession } from '../state/adminSession';
import { isStaleChunkError, reloadForStaleChunk } from '../lib/staleChunk';

export interface AdminAppProps {
  onClose: () => void;
  coachToken: string | null;
  adminToken: string | null;
  /** v1.14.36 (Gabe item 8): open Admin on this screen (the coach menu's Office tile opens 'office'). */
  initialScreen?: string;
}
type AdminModule = { default?: ComponentType<AdminAppProps>; AdminApp?: ComponentType<AdminAppProps> };
// Vite resolves this at build time: an empty object when the file is not there.
const modules = import.meta.glob<AdminModule>('../admin/AdminApp.tsx');
export const adminAppLoader = (): (() => Promise<AdminModule>) | null => modules['../admin/AdminApp.tsx'] ?? null;

const liveSession = () => (elevation.value && elevation.value.expiresAt > Date.now() ? elevation.value : null);
export function adminAppVisible(): boolean {
  const role = liveSession()?.role;
  // v1.14.38 (review R9): hidden for a coach the app knows is not Gabe or Renee (the server refuses them anyway, item 9)
  return officeStatus.value?.adminApp === true && (role === 'coach' || role === 'admin') && !!adminAppLoader() && !knownNonAdmin();
}

const openApp = signal<ComponentType<AdminAppProps> | null>(null);
const openScreen = signal<string | undefined>(undefined);
const loadError = signal<string | null>(null);

export async function openAdminApp(initialScreen?: string): Promise<void> {
  openScreen.value = initialScreen;
  const load = adminAppLoader();
  if (!load || !adminAppVisible()) return;
  if (adminLimitedNow()) return; // v1.14.35 (Gabe item 9): Admin is limited to Gabe and Renee
  loadError.value = null;
  try {
    const m = await load();
    const C = m.default ?? m.AdminApp ?? null;
    if (!C) throw new Error('no component');
    openApp.value = C;
  } catch (err) {
    // Gabe 23 Nov 2026: right after a deploy the old build's Admin file is gone: reload once onto the new build.
    if (isStaleChunkError(err) && reloadForStaleChunk()) return;
    loadError.value = 'The admin screen could not be opened. Try again.';
  }
}

/** The menu tile (renders nothing unless adminAppVisible()). */
/**
 * Gabe 23 Nov 2026 (6:55 AM): "The hamburger menu has both Office and Admin and they go to the same place: drop Admin and
 * just use Office." When Office opens inside Admin (MIMA_ADMIN_OFFICE), the Office tile is the one way in and this tile is
 * hidden. Where Office is still the old separate sheet (LIVE today: MIMA_ADMIN_OFFICE off), Admin keeps its own tile.
 */
export function officeOpensAdmin(): boolean {
  const st = officeStatus.value;
  return !!st?.adminOffice && (!!st.enabled || !!st.pinsOnly) && adminAppVisible();
}

export function AdminAppTile() {
  if (!adminAppVisible()) return null;
  if (officeOpensAdmin()) return null;
  return (
    <button type="button" class="office-btn admin-app-tile" data-testid="admin-app-tile" onClick={() => void openAdminApp()} aria-label="Admin" title="Admin">
      <svg width={18} height={18} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={1.8} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="4" y="4" width="16" height="16" rx="2" />
        <path d="M8 9h8M8 13h8M8 17h5" />
      </svg>
      <span class="office-btn__label">Admin</span>
    </button>
  );
}

/** Where the lazily loaded admin app renders (stays mounted while the coach menu closes). */
export function AdminAppHost() {
  const C = openApp.value;
  const s = liveSession();
  if (loadError.value) return <div class="toast" role="alert" onClick={() => (loadError.value = null)}>{loadError.value}</div>;
  if (!C) return null;
  // v1.14.36: leaving Admin also ends the Office session unlocked inside it
  return <C onClose={() => ((openApp.value = null), (officeAdminSession.value = null))} coachToken={s?.token ?? null} adminToken={s?.role === 'admin' ? s.token : null} initialScreen={openScreen.value} />;
}
