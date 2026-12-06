// v1.10.10 (Gabe t259u): Office > Passwords & PINs. Admin session only. PINs are typed, sent once over HTTPS and
// cleared; the app never stores them and the server only ever returns which PINs are set, not the PINs.
import { signal } from '@preact/signals';
import { api, ApiError, NetworkError, type AdminPinsStatus, type AdminPinTarget } from '../api';
import { officeStatus } from './office';

export const adminPinsData = signal<AdminPinsStatus | null>(null);
export const adminPinsError = signal<string | null>(null);
export const adminPinsLoading = signal(false);
export const adminPinsSaving = signal<AdminPinTarget | null>(null);

export const adminPinsOn = () => !!officeStatus.value?.adminPins;

// v1.14.36 (item 8): the shared Admin-session helper (Admin elevation, or Office unlocked inside Admin)
import { adminToken } from './adminSession';
const TIMED_OUT = 'Admin timed out. Close Admin and open it again.';

export const WARNING_TEXT: Record<string, string> = {
  same_as_coach: 'Heads up: this is the same as the coach PIN, so anyone who can unlock the iPad can also open Coach mode.',
  same_as_studio: 'Heads up: this is the same as the studio passcode, so anyone who can unlock the iPad can also open Coach mode.',
};

export async function loadAdminPins(force = false): Promise<void> {
  if (adminPinsLoading.value || (!force && adminPinsData.value)) return;
  const t = adminToken();
  if (!t) {
    adminPinsError.value = TIMED_OUT;
    return;
  }
  adminPinsLoading.value = true;
  adminPinsError.value = null;
  try {
    adminPinsData.value = await api.getAdminPins(t);
  } catch (e) {
    adminPinsError.value = e instanceof NetworkError ? "Couldn't reach the server. Check the wifi and try again." : e instanceof ApiError ? e.message : "Couldn't load PIN settings.";
  } finally {
    adminPinsLoading.value = false;
  }
}

/** Returns { ok, message } for the form. Never logs or keeps the PINs. */
export async function saveAdminPin(input: { action: 'set' | 'reset'; target: AdminPinTarget; currentAdminPin: string; newPin?: string; confirmPin?: string }): Promise<{ ok: boolean; message: string }> {
  const t = adminToken();
  if (!t) return { ok: false, message: TIMED_OUT };
  adminPinsSaving.value = input.target;
  try {
    const r = await api.changeAdminPin(input, t);
    adminPinsData.value = { enabled: r.enabled, pins: r.pins, audit: r.audit };
    const label = r.pins.find((p) => p.target === r.target)?.label ?? 'PIN';
    const done = r.action === 'reset' ? `${label} is back to its setup value.` : `${label} changed. From now on, every new unlock needs the new one.`;
    return { ok: true, message: [done, ...r.warnings.map((w) => WARNING_TEXT[w] ?? '')].filter(Boolean).join(' ') };
  } catch (e) {
    return { ok: false, message: e instanceof NetworkError ? "Couldn't reach the server. Nothing changed." : e instanceof ApiError ? e.message : "Couldn't save. Nothing changed." };
  } finally {
    adminPinsSaving.value = null;
  }
}
