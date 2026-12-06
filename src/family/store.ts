import { signal } from '@preact/signals';
import type { ClassSlot, FamilyHome, FamilyRequest, Me, PublicConfig, RequestType } from './api';
import { api } from './api';

export type Tab = 'home' | 'schedule' | 'requests' | 'messages' | 'profile';
export type Screen = { name: 'tab' } | { name: 'child'; id: string } | { name: 'sharing' } | { name: 'kids' } | { name: 'kidChats'; id: string } | { name: 'events' } | { name: 'studioEvents' } | { name: 'opportunities' } | { name: 'photos'; id?: string } | { name: 'photo'; id: string; back?: string } | { name: 'classmate'; id: string; back?: string };
export type Flow = { type: RequestType | 'cancel_intro'; childId?: string; enrollmentId?: string; classId?: string; date?: string; target?: string; field?: string } | null;

export const config = signal<PublicConfig | null>(null);
export const me = signal<Me | null>(null);
export const classes = signal<ClassSlot[]>([]);
export const requests = signal<FamilyRequest[]>([]);
export const tab = signal<Tab>('home');
export const screen = signal<Screen>({ name: 'tab' });
export const flow = signal<Flow>(null);
export const toast = signal<string | null>(null);
export const booted = signal(false);
/** Phase 7: the family's week + how we reach them (null when FAMILY_FLAG_FAMILY_HOME is off or not loaded yet). */
export const home = signal<FamilyHome | null>(null);
/** Phase 7: connection state for the offline banner. */
export const online = signal(typeof navigator === 'undefined' || navigator.onLine !== false);
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => (online.value = true));
  window.addEventListener('offline', () => (online.value = false));
}
export const authed = signal(false);
export const consented = signal(typeof localStorage !== 'undefined' && localStorage.getItem('mima-family-consent') === '1');

export function acceptConsent() {
  try {
    localStorage.setItem('mima-family-consent', '1');
  } catch {
    /* private mode */
  }
  consented.value = true;
}

export async function loadAll() {
  const canRequests = !!(config.value?.flags.requests || config.value?.flags.profileChanges);
  const [m, c, r] = await Promise.all([api.me(), api.classes(), canRequests ? api.requests() : Promise.resolve({ requests: [] })]);
  me.value = m;
  classes.value = c.classes;
  requests.value = r.requests;
  authed.value = true;
  await refreshHome();
}

/** Never throws: the home extras are optional, the core app works without them. */
export async function refreshHome() {
  if (!config.value?.flags.familyHome) {
    home.value = null;
    return;
  }
  try {
    home.value = await api.home();
  } catch {
    /* keep the last good copy (offline) */
  }
}

export async function refreshRequests() {
  if (!config.value?.flags.requests && !config.value?.flags.profileChanges) return;
  requests.value = (await api.requests()).requests;
  await refreshHome();
}

export function showToast(text: string) {
  toast.value = text;
  setTimeout(() => {
    if (toast.value === text) toast.value = null;
  }, 3200);
}

/** HST minutes past midnight right now. */
export function hstNowMinutes(): number {
  const d = new Date(Date.now() - 10 * 3600_000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
}
