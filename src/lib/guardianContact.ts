/** Plan a Call / Text from Coach view. TEST MODE never opens a scheme or sends. */
import type { Guardian } from '../api';
import { quoDialUrl, quoMessageUrl } from './quo';

export type ContactPlan =
  | { ok: false; reason: 'no-phone' }
  | { ok: false; reason: 'test-mode'; kind: 'call' | 'text'; name: string }
  | { ok: true; kind: 'call' | 'text'; url: string; name: string; phone: string };

export function planGuardianContact(kind: 'call' | 'text', g: Guardian, testMode: boolean): ContactPlan {
  const phone = g.phone ?? '';
  const url = kind === 'call' ? quoDialUrl(phone) : quoMessageUrl(phone);
  if (!url) return { ok: false, reason: 'no-phone' };
  if (testMode) return { ok: false, reason: 'test-mode', kind, name: g.name };
  return { ok: true, kind, url, name: g.name, phone };
}

export function testModeContactMessage(kind: 'call' | 'text', name: string): string {
  return `TEST MODE — nothing is sent. Would ${kind} ${name}.`;
}
